import postgres from "postgres";
import { toSafeInteger } from "@/lib/config/units";
import { asConnectorError, ConnectorError } from "./errors";
import { QUERIES } from "./queries.generated";
import type {
  Connector,
  ConnectorErrorCode,
  SourceReading,
  TableReading,
} from "./types";

export const POSTGRES_MIN_MAJOR_VERSION = 14;
export const STATEMENT_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_SECONDS = 10;

type PostgresClient = ReturnType<typeof postgres>;

/**
 * One connection per database, read-only, with a 30-second statement timeout.
 * Session settings come from startup parameters so no extra SQL is needed.
 */
export function createPostgresSession(url: string): PostgresClient {
  return postgres(url, {
    max: 1,
    connect_timeout: CONNECT_TIMEOUT_SECONDS,
    idle_timeout: 1,
    onnotice: () => {},
    connection: {
      default_transaction_read_only: true,
      statement_timeout: STATEMENT_TIMEOUT_MS,
    },
  });
}

async function closeSession(sql: PostgresClient, timeoutSeconds = 1): Promise<void> {
  try {
    await sql.end({ timeout: timeoutSeconds });
  } catch {
    // Closing errors never reach callers; nothing useful and may hold secrets.
  }
}

async function withReadOnlySession<T>(
  url: string,
  signal: AbortSignal | undefined,
  run: (sql: PostgresClient) => Promise<T>,
): Promise<T> {
  if (signal?.aborted) throw new ConnectorError("TIMEOUT");
  const sql = createPostgresSession(url);
  let rejectAborted: ((err: unknown) => void) | null = null;
  const aborted = new Promise<never>((_, reject) => {
    rejectAborted = reject;
  });
  const onAbort = () => {
    rejectAborted?.(new ConnectorError("TIMEOUT"));
    void closeSession(sql, 0);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([run(sql), aborted]);
  } catch (err) {
    if (signal?.aborted) throw new ConnectorError("TIMEOUT");
    throw asConnectorError(err);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await closeSession(sql);
  }
}

function toEpochMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const time = Date.parse(value);
    return Number.isFinite(time) ? time : null;
  }
  return null;
}

function toNullableNumber(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "string") {
    return toSafeInteger(value, label);
  }
  throw new Error(`nilai ${label} tidak dikenal`);
}

function majorOf(version: string): number {
  const match = /^(\d+)/.exec(version.trim());
  return match ? Number(match[1]) : 0;
}

interface DatabaseRow {
  database_bytes?: unknown;
  stats_reset?: unknown;
  started_at?: unknown;
  in_recovery?: unknown;
  version?: unknown;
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
    lastReadAt: toEpochMs(row.last_read_at),
  };
}

function mapDatabaseRow(row: DatabaseRow): {
  databaseBytes: number | null;
  statsResetAt: number | null;
  startedAt: number | null;
  inRecovery: boolean;
  version: string;
} {
  return {
    databaseBytes: toNullableNumber(row.database_bytes, "database_bytes"),
    statsResetAt: toEpochMs(row.stats_reset),
    startedAt: toEpochMs(row.started_at),
    inRecovery: row.in_recovery === true || row.in_recovery === "t",
    version: typeof row.version === "string" ? row.version : String(row.version ?? ""),
  };
}

export function createPostgresConnector(url: string): Connector {
  return {
    async check(signal) {
      try {
        const row = await withReadOnlySession(url, signal, async (sql) => {
          const rows = (await sql.unsafe(QUERIES["postgres/database.sql"])) as unknown as
            | DatabaseRow[]
            | undefined;
          return rows?.[0];
        });
        if (!row) return { ok: false, code: "UNKNOWN" };
        const db = mapDatabaseRow(row);
        if (majorOf(db.version) < POSTGRES_MIN_MAJOR_VERSION) {
          return { ok: false, code: "UNSUPPORTED_VERSION" };
        }
        return { ok: true, version: db.version };
      } catch (err) {
        const code: ConnectorErrorCode = asConnectorError(err).code;
        return { ok: false, code };
      }
    },

    async collect(signal) {
      return withReadOnlySession(url, signal, async (sql) => {
        const databaseRows = (await sql.unsafe(QUERIES["postgres/database.sql"])) as unknown as
          | DatabaseRow[]
          | undefined;
        const dbRow = databaseRows?.[0];
        if (!dbRow) throw new ConnectorError("UNKNOWN");
        const db = mapDatabaseRow(dbRow);
        if (majorOf(db.version) < POSTGRES_MIN_MAJOR_VERSION) {
          throw new ConnectorError("UNSUPPORTED_VERSION");
        }

        const tableRows = (await sql.unsafe(QUERIES["postgres/tables.sql"])) as unknown as
          | TableRow[]
          | undefined;
        const tables = (tableRows ?? [])
          .map(mapTableRow)
          .filter((table): table is TableReading => table !== null);
        const reading: SourceReading = {
          takenAt: Date.now(),
          databaseBytes: db.databaseBytes,
          statsResetAt: db.statsResetAt,
          startedAt: db.startedAt,
          readUnit: "scan",
          writeUnit: "row",
          warnings: db.inRecovery ? ["REPLICA_STATS"] : [],
          tables,
        };
        return reading;
      });
    },
  };
}
