import mysql, { type Connection } from "mysql2/promise";
import { toSafeInteger } from "@/lib/config/units";
import { asConnectorError, ConnectorError } from "./errors";
import { QUERIES } from "./queries.generated";
import type {
  Connector,
  ConnectorErrorCode,
  SourceReading,
  TableReading,
} from "./types";

export const MYSQL_MIN_MAJOR_VERSION = 8;
export const MYSQL_STATEMENT_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 10_000;

/**
 * One connection per database, read-only, with a 30-second statement timeout.
 * Session settings come from queries/mysql/session.sql.
 */
export async function createMysqlSession(url: string): Promise<Connection> {
  const connection = await mysql.createConnection({
    uri: url,
    connectTimeout: CONNECT_TIMEOUT_MS,
    multipleStatements: true,
    // MySQL 8 defaults to caching_sha2_password. Without TLS the client needs
    // the server's public key to authenticate; TLS deployments ignore this.
    allowPublicKeyRetrieval: true,
  });
  try {
    await connection.query(QUERIES["mysql/session.sql"]);
  } catch (err) {
    destroySession(connection);
    throw err;
  }
  return connection;
}

function destroySession(connection: Connection | null): void {
  if (!connection) return;
  try {
    connection.destroy();
  } catch {
    // Closing errors never reach callers.
  }
}

async function closeSession(connection: Connection | null): Promise<void> {
  if (!connection) return;
  try {
    await connection.end();
  } catch {
    destroySession(connection);
  }
}

async function withReadOnlySession<T>(
  url: string,
  signal: AbortSignal | undefined,
  run: (connection: Connection) => Promise<T>,
): Promise<T> {
  if (signal?.aborted) throw new ConnectorError("TIMEOUT");
  let connection: Connection | null = null;
  let aborted = false;
  let rejectAborted: ((err: unknown) => void) | null = null;
  const abortedPromise = new Promise<never>((_, reject) => {
    rejectAborted = reject;
  });
  const onAbort = () => {
    aborted = true;
    rejectAborted?.(new ConnectorError("TIMEOUT"));
    destroySession(connection);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const connectPromise = createMysqlSession(url).then(
    (opened) => {
      connection = opened;
      if (aborted) destroySession(opened);
      return opened;
    },
    (err) => {
      throw err;
    },
  );
  connectPromise.catch(() => {});

  try {
    return await Promise.race([
      (async () => {
        const opened = await connectPromise;
        if (aborted) throw new ConnectorError("TIMEOUT");
        return run(opened);
      })(),
      abortedPromise,
    ]);
  } catch (err) {
    if (signal?.aborted || aborted) throw new ConnectorError("TIMEOUT");
    throw asConnectorError(err);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await closeSession(connection);
  }
}

function toNullableNumber(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "string") {
    return toSafeInteger(value, label);
  }
  throw new Error(`nilai ${label} tidak dikenal`);
}

function toBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "1" || value.toLowerCase() === "true";
  return false;
}

function majorOf(version: string): number {
  const match = /^(\d+)/.exec(version.trim());
  return match ? Number(match[1]) : 0;
}

export function isUnsupportedMysqlVersion(version: string): boolean {
  if (/mariadb/i.test(version)) return true;
  return majorOf(version) < MYSQL_MIN_MAJOR_VERSION;
}

interface DatabaseRow {
  database_bytes?: unknown;
  stats_reset?: unknown;
  started_at?: unknown;
  version?: unknown;
  performance_schema?: unknown;
  user_schemas?: unknown;
}

interface TableRow {
  schema_name?: unknown;
  table_name?: unknown;
  source_id?: unknown;
  kind?: unknown;
  partitions?: unknown;
  data_bytes?: unknown;
  index_bytes?: unknown;
  row_estimate?: unknown;
  reads_total?: unknown;
  writes_total?: unknown;
  last_read_at?: unknown;
}

interface ReplicationRow {
  replication_channels?: unknown;
  innodb_read_only?: unknown;
}

function asKind(value: unknown): TableReading["kind"] {
  if (value === "partitioned" || value === "materialized_view") return value;
  return "table";
}

function mapTableRow(row: TableRow): TableReading | null {
  const dataBytes = toNullableNumber(row.data_bytes, "data_bytes");
  const indexBytes = toNullableNumber(row.index_bytes, "index_bytes");
  // A table dropped while the query runs can report null sizes; skip it
  // instead of recording 0 bytes.
  if (dataBytes === null || indexBytes === null) return null;
  return {
    schema: String(row.schema_name ?? ""),
    name: String(row.table_name ?? ""),
    sourceId: row.source_id === null || row.source_id === undefined ? null : String(row.source_id),
    kind: asKind(row.kind),
    partitions: toNullableNumber(row.partitions, "partitions") ?? 0,
    dataBytes,
    indexBytes,
    rowEstimate: toNullableNumber(row.row_estimate, "row_estimate"),
    readsTotal: toNullableNumber(row.reads_total, "reads_total"),
    writesTotal: toNullableNumber(row.writes_total, "writes_total"),
    lastReadAt: null,
  };
}

function mapDatabaseRow(row: DatabaseRow): {
  databaseBytes: number | null;
  startedAt: number | null;
  version: string;
  performanceSchema: boolean;
  userSchemas: number;
} {
  const startedSeconds = toNullableNumber(row.started_at, "started_at");
  return {
    databaseBytes: toNullableNumber(row.database_bytes, "database_bytes"),
    startedAt: startedSeconds === null ? null : startedSeconds * 1000,
    version: typeof row.version === "string" ? row.version : String(row.version ?? ""),
    performanceSchema: toBoolean(row.performance_schema),
    userSchemas: toNullableNumber(row.user_schemas, "user_schemas") ?? 0,
  };
}

async function queryRows<T>(connection: Connection, sql: string): Promise<T[]> {
  const [rows] = await connection.query(sql);
  return Array.isArray(rows) ? (rows as T[]) : [];
}

export function createMysqlConnector(url: string): Connector {
  return {
    async check(signal) {
      try {
        const result = await withReadOnlySession(url, signal, async (connection) => {
          const rows = await queryRows<DatabaseRow>(connection, QUERIES["mysql/database.sql"]);
          return rows[0];
        });
        if (!result) return { ok: false, code: "UNKNOWN" };
        const db = mapDatabaseRow(result);
        if (isUnsupportedMysqlVersion(db.version)) {
          return { ok: false, code: "UNSUPPORTED_VERSION" };
        }
        if (db.userSchemas === 0) {
          return { ok: false, code: "PERMISSION_DENIED" };
        }
        return { ok: true, version: db.version };
      } catch (err) {
        const code: ConnectorErrorCode = asConnectorError(err).code;
        return { ok: false, code };
      }
    },

    async collect(signal) {
      return withReadOnlySession(url, signal, async (connection) => {
        const databaseRows = await queryRows<DatabaseRow>(
          connection,
          QUERIES["mysql/database.sql"],
        );
        const dbRow = databaseRows[0];
        if (!dbRow) throw new ConnectorError("UNKNOWN");
        const db = mapDatabaseRow(dbRow);
        if (isUnsupportedMysqlVersion(db.version)) {
          throw new ConnectorError("UNSUPPORTED_VERSION");
        }
        if (db.userSchemas === 0) {
          throw new ConnectorError("PERMISSION_DENIED");
        }

        let warnings: SourceReading["warnings"] = [];
        let activityBlocked = false;
        try {
          const replicationRows = await queryRows<ReplicationRow>(
            connection,
            QUERIES["mysql/replication.sql"],
          );
          const replication = replicationRows[0];
          if (
            replication &&
            ((toNullableNumber(replication.replication_channels, "replication_channels") ?? 0) > 0 ||
              toBoolean(replication.innodb_read_only))
          ) {
            warnings = ["REPLICA_STATS"];
          }
        } catch (err) {
          const mapped = asConnectorError(err);
          if (mapped.code !== "PERMISSION_DENIED") throw mapped;
          // A missing grant on replication_connection_configuration means we
          // cannot tell whether this is a replica, so activity must be null
          // while sizes stay visible (02 §4, M6-R10).
          activityBlocked = true;
        }

        let tableRows: TableRow[];
        if (activityBlocked) {
          tableRows = await queryRows<TableRow>(
            connection,
            QUERIES["mysql/tables-sizes.sql"],
          );
        } else {
          try {
            tableRows = await queryRows<TableRow>(connection, QUERIES["mysql/tables.sql"]);
          } catch (err) {
            const mapped = asConnectorError(err);
            if (mapped.code !== "PERMISSION_DENIED") throw mapped;
            // Missing performance_schema privileges must not fail the snapshot:
            // sizes stay visible and activity becomes unknown (null).
            tableRows = await queryRows<TableRow>(
              connection,
              QUERIES["mysql/tables-sizes.sql"],
            );
          }
        }
        const tables = tableRows
          .map(mapTableRow)
          .filter((table): table is TableReading => table !== null);

        const reading: SourceReading = {
          takenAt: Date.now(),
          databaseBytes: db.databaseBytes,
          statsResetAt: null,
          startedAt: db.startedAt,
          readUnit: "row",
          writeUnit: "row",
          warnings,
          tables,
        };
        return reading;
      });
    },
  };
}
