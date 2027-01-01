import type Database from "better-sqlite3";
import type { AppConfig, ConnectionType } from "./config/config";
import { computeOuterBox, type CapacityInfo, type OuterBox } from "./capacity/outerBox";

export interface SnapshotAttempt {
  takenAt: number;
  ok: boolean;
  errorCode: string | null;
}

export interface ConnectionSummary {
  name: string;
  type: ConnectionType;
  capacityBytes: number | null;
  thresholdBytes: number | null;
  lastSnapshot: SnapshotAttempt | null;
  lastSuccessAt: number | null;
  snapshotCount: number;
}

export interface OverviewTable {
  id: number;
  schema: string;
  name: string;
  kind: "table" | "partitioned" | "materialized_view";
  partitions: number;
  dataBytes: number;
  indexBytes: number;
  bytes: number;
  rowEstimate: number | null;
  readsTotal: number | null;
  writesTotal: number | null;
  lastReadAt: number | null;
  lastWriteAt: number | null;
  firstSeenAt: number;
  observedSince: number;
}

export interface SnapshotInfo {
  takenAt: number;
  databaseBytes: number | null;
  statsResetAt: number | null;
  startedAt: number | null;
  warnings: string[];
}

export interface OverviewData {
  connection: { name: string; type: ConnectionType };
  snapshot: SnapshotInfo | null;
  latestAttempt: SnapshotAttempt | null;
  snapshotCount: number;
  box: OuterBox | null;
  tables: OverviewTable[];
}

export interface TableSeriesPoint {
  day: string;
  lastSizeBytes: number;
  readsDelta: number;
  writesDelta: number;
}

export interface TableDetailData {
  connection: { name: string; type: ConnectionType };
  snapshot: SnapshotInfo | null;
  table: OverviewTable;
  series: TableSeriesPoint[];
}

interface SnapshotRow {
  id: number;
  taken_at: number;
  ok: number;
  error_code: string | null;
  database_bytes: number | null;
  capacity_bytes: number | null;
  capacity_source: string;
  capacity_avail_bytes: number | null;
  stats_reset_at: number | null;
  started_at: number | null;
  warnings: string | null;
}

interface TableRow {
  id: number;
  schema: string;
  name: string;
  kind: "table" | "partitioned" | "materialized_view";
  first_seen_at: number;
  observed_since: number;
  last_read_at: number | null;
  last_write_at: number | null;
  data_bytes: number;
  index_bytes: number;
  partitions: number;
  row_estimate: number | null;
  reads_total: number | null;
  writes_total: number | null;
}

const LATEST_ATTEMPT_SQL = `
  SELECT id, taken_at, ok, error_code, database_bytes, capacity_bytes,
         capacity_source, capacity_avail_bytes, stats_reset_at, started_at, warnings
  FROM snapshots
  WHERE connection = ?
  ORDER BY taken_at DESC, id DESC
  LIMIT 1
`;

const LATEST_SUCCESS_SQL = `
  SELECT id, taken_at, ok, error_code, database_bytes, capacity_bytes,
         capacity_source, capacity_avail_bytes, stats_reset_at, started_at, warnings
  FROM snapshots
  WHERE connection = ? AND ok = 1
  ORDER BY taken_at DESC, id DESC
  LIMIT 1
`;

const OVERVIEW_TABLES_SQL = `
  SELECT t.id, t.schema, t.name, t.kind, t.first_seen_at, t.observed_since,
         t.last_read_at, t.last_write_at,
         ts.data_bytes, ts.index_bytes, ts.partitions, ts.row_estimate,
         ts.reads_total, ts.writes_total
  FROM table_snapshots ts
  JOIN tables t ON t.id = ts.table_id
  WHERE ts.snapshot_id = ?
  ORDER BY t.schema ASC, t.name ASC
`;

function parseWarnings(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

function snapshotInfo(row: SnapshotRow): SnapshotInfo {
  return {
    takenAt: row.taken_at,
    databaseBytes: row.database_bytes,
    statsResetAt: row.stats_reset_at,
    startedAt: row.started_at,
    warnings: parseWarnings(row.warnings),
  };
}

function attemptInfo(row: SnapshotRow): SnapshotAttempt {
  return { takenAt: row.taken_at, ok: row.ok === 1, errorCode: row.error_code };
}

function capacityInfoOf(row: SnapshotRow): CapacityInfo {
  if (row.capacity_source === "manual" && row.capacity_bytes !== null) {
    return { source: "manual", capacityBytes: row.capacity_bytes };
  }
  if (
    row.capacity_source === "node_exporter" &&
    row.capacity_bytes !== null &&
    row.capacity_avail_bytes !== null
  ) {
    return {
      source: "node_exporter",
      capacityBytes: row.capacity_bytes,
      availBytes: row.capacity_avail_bytes,
    };
  }
  return { source: "unknown" };
}

function mapTable(row: TableRow): OverviewTable {
  const dataBytes = row.data_bytes;
  const indexBytes = row.index_bytes;
  return {
    id: row.id,
    schema: row.schema,
    name: row.name,
    kind: row.kind,
    partitions: row.partitions,
    dataBytes,
    indexBytes,
    bytes: dataBytes + indexBytes,
    rowEstimate: row.row_estimate,
    readsTotal: row.reads_total,
    writesTotal: row.writes_total,
    lastReadAt: row.last_read_at,
    lastWriteAt: row.last_write_at,
    firstSeenAt: row.first_seen_at,
    observedSince: row.observed_since,
  };
}

function getLatestAttempt(db: Database.Database, connection: string): SnapshotRow | undefined {
  return db.prepare(LATEST_ATTEMPT_SQL).get(connection) as SnapshotRow | undefined;
}

function getLatestSuccess(db: Database.Database, connection: string): SnapshotRow | undefined {
  return db.prepare(LATEST_SUCCESS_SQL).get(connection) as SnapshotRow | undefined;
}

function countSuccessfulSnapshots(db: Database.Database, connection: string): number {
  const row = db
    .prepare("SELECT count(*) AS n FROM snapshots WHERE connection = ? AND ok = 1")
    .get(connection) as { n: number };
  return row.n;
}

function typeOfConnection(
  db: Database.Database,
  config: AppConfig,
  name: string,
): ConnectionType | null {
  const configured = config.connections.find((connection) => connection.name === name);
  if (configured) return configured.type;
  const row = db.prepare("SELECT type FROM connections WHERE name = ?").get(name) as
    | { type: ConnectionType }
    | undefined;
  return row?.type ?? null;
}

/** Configured connections with their latest snapshot attempt, without any secrets. */
export function listConnections(db: Database.Database, config: AppConfig): ConnectionSummary[] {
  return config.connections.map((connection) => {
    const attempt = getLatestAttempt(db, connection.name);
    const success = getLatestSuccess(db, connection.name);
    return {
      name: connection.name,
      type: connection.type,
      capacityBytes: connection.capacityBytes,
      thresholdBytes: connection.thresholdBytes,
      lastSnapshot: attempt ? attemptInfo(attempt) : null,
      lastSuccessAt: success ? success.taken_at : null,
      snapshotCount: countSuccessfulSnapshots(db, connection.name),
    };
  });
}

/** Overview for one connection, using only the latest successful snapshot. */
export function getConnectionOverview(
  db: Database.Database,
  config: AppConfig,
  name: string,
): OverviewData | null {
  const type = typeOfConnection(db, config, name);
  if (!type) return null;

  const attempt = getLatestAttempt(db, name);
  const success = getLatestSuccess(db, name);
  if (!success) {
    return {
      connection: { name, type },
      snapshot: null,
      latestAttempt: attempt ? attemptInfo(attempt) : null,
      snapshotCount: 0,
      box: null,
      tables: [],
    };
  }

  const tableRows = db.prepare(OVERVIEW_TABLES_SQL).all(success.id) as TableRow[];
  const tables = tableRows.map(mapTable);
  const tableBytes = tables.reduce((sum, table) => sum + table.bytes, 0);
  const box =
    success.database_bytes === null
      ? null
      : computeOuterBox({
          databaseBytes: success.database_bytes,
          tableBytes,
          capacity: capacityInfoOf(success),
        });

  return {
    connection: { name, type },
    snapshot: snapshotInfo(success),
    latestAttempt: attempt ? attemptInfo(attempt) : null,
    snapshotCount: countSuccessfulSnapshots(db, name),
    box,
    tables,
  };
}

function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/** Detail for one table from the latest successful snapshot of its connection. */
export function getTableDetail(
  db: Database.Database,
  config: AppConfig,
  connectionName: string,
  tableId: number,
): TableDetailData | null {
  const type = typeOfConnection(db, config, connectionName);
  if (!type) return null;
  const success = getLatestSuccess(db, connectionName);
  if (!success) return null;

  const row = db
    .prepare(
      `SELECT t.id, t.schema, t.name, t.kind, t.first_seen_at, t.observed_since,
              t.last_read_at, t.last_write_at,
              ts.data_bytes, ts.index_bytes, ts.partitions, ts.row_estimate,
              ts.reads_total, ts.writes_total
       FROM table_snapshots ts
       JOIN tables t ON t.id = ts.table_id
       WHERE ts.snapshot_id = ? AND t.id = ? AND t.connection = ?`,
    )
    .get(success.id, tableId, connectionName) as TableRow | undefined;
  if (!row) return null;

  const cutoff = utcDay(success.taken_at - 29 * 86_400_000);
  const end = utcDay(success.taken_at);
  const seriesRows = db
    .prepare(
      `SELECT day, last_size_bytes, reads_delta, writes_delta
       FROM table_daily
       WHERE table_id = ? AND day >= ? AND day <= ?
       ORDER BY day ASC`,
    )
    .all(tableId, cutoff, end) as {
    day: string;
    last_size_bytes: number;
    reads_delta: number;
    writes_delta: number;
  }[];

  return {
    connection: { name: connectionName, type },
    snapshot: snapshotInfo(success),
    table: mapTable(row),
    series: seriesRows.map((point) => ({
      day: point.day,
      lastSizeBytes: point.last_size_bytes,
      readsDelta: point.reads_delta,
      writesDelta: point.writes_delta,
    })),
  };
}
