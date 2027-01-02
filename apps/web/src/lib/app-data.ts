import type Database from "better-sqlite3";
import type { AppConfig, ConnectionType } from "./config/config";
import { computeOuterBox, type CapacityInfo, type OuterBox } from "./capacity/outerBox";
import {
  computeGrowth,
  computeUsedGrowth30,
  type DailySizePoint,
  type DailyUsedPoint,
  type GrowthResult,
} from "./history/growth";
import { computeFullEstimate, type FullEstimateResult } from "./history/estimate";
import { computeStatus, DAY_MS, type StatusResult } from "./history/status";
import {
  computeNeedsAttention,
  type AttentionResult,
} from "./history/attention";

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
  readsDelta: number | null;
  writesDelta: number | null;
  reset: boolean;
  lastReadAt: number | null;
  lastReadSource: "source" | "delta" | null;
  lastWriteAt: number | null;
  firstSeenAt: number;
  observedSince: number;
  resetSeenAt?: number | null;
  activityAvailable?: boolean;
  status: StatusResult;
  growth: GrowthResult;
}

type BaseTable = Omit<OverviewTable, "status" | "growth">;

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
  connectionObservedSince: number | null;
  usedGrowth30Bytes: number | null;
  fullEstimate: FullEstimateResult | null;
  hasHistory?: boolean;
  attention: AttentionResult;
}

export interface TableSeriesPoint {
  day: string;
  lastSizeBytes: number;
  readsDelta: number | null;
  writesDelta: number | null;
}

export interface TableDetailData {
  connection: { name: string; type: ConnectionType };
  snapshot: SnapshotInfo | null;
  table: OverviewTable;
  series: TableSeriesPoint[];
  connectionObservedSince: number | null;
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
  last_read_source: string | null;
  last_write_at: number | null;
  reset_seen_at: number | null;
  activity_available: number | null;
  data_bytes: number;
  index_bytes: number;
  partitions: number;
  row_estimate: number | null;
  reads_total: number | null;
  writes_total: number | null;
  reads_delta: number | null;
  writes_delta: number | null;
  reset: number;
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
         t.last_read_at, t.last_read_source, t.last_write_at, t.reset_seen_at,
         t.activity_available,
         ts.data_bytes, ts.index_bytes, ts.partitions, ts.row_estimate,
         ts.reads_total, ts.writes_total, ts.reads_delta, ts.writes_delta, ts.reset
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

function mapTable(row: TableRow): BaseTable {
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
    readsDelta: row.reads_delta,
    writesDelta: row.writes_delta,
    reset: row.reset === 1,
    lastReadAt: row.last_read_at,
    lastReadSource:
      row.last_read_source === "source" || row.last_read_source === "delta"
        ? row.last_read_source
        : null,
    lastWriteAt: row.last_write_at,
    firstSeenAt: row.first_seen_at,
    observedSince: row.observed_since,
    resetSeenAt: row.reset_seen_at,
    activityAvailable: row.activity_available !== 0,
  };
}

function connectionObservedSince(
  db: Database.Database,
  connection: string,
): number | null {
  const tableRow = db
    .prepare("SELECT MIN(first_seen_at) AS first FROM tables WHERE connection = ?")
    .get(connection) as { first: number | null } | undefined;
  if (tableRow?.first !== null && tableRow?.first !== undefined) {
    return tableRow.first;
  }
  const dailyRow = db
    .prepare("SELECT MIN(day) AS day FROM connection_daily WHERE connection = ?")
    .get(connection) as { day: string | null } | undefined;
  if (dailyRow?.day) {
    return Date.parse(`${dailyRow.day}T00:00:00.000Z`);
  }
  return null;
}

const GROWTH_WINDOW_DAYS = 30;
const GROWTH_BASELINE_TOLERANCE_DAYS = 7;

function baselineRange(now: number): { from: string; to: string } {
  return {
    from: utcDay(now - (GROWTH_WINDOW_DAYS + GROWTH_BASELINE_TOLERANCE_DAYS) * DAY_MS),
    to: utcDay(now - (GROWTH_WINDOW_DAYS - GROWTH_BASELINE_TOLERANCE_DAYS) * DAY_MS),
  };
}

function loadTableDaily(
  db: Database.Database,
  connection: string,
  now: number,
  tableId?: number,
): Map<number, DailySizePoint[]> {
  const range = baselineRange(now);
  const rows =
    tableId === undefined
      ? db
          .prepare(
            `SELECT d.table_id AS tableId, d.day AS day, d.last_size_bytes AS lastSizeBytes
             FROM table_daily d
             JOIN tables t ON t.id = d.table_id
             WHERE t.connection = ? AND d.day >= ? AND d.day <= ?
             ORDER BY d.day ASC`,
          )
          .all(connection, range.from, range.to)
      : db
          .prepare(
            `SELECT d.table_id AS tableId, d.day AS day, d.last_size_bytes AS lastSizeBytes
             FROM table_daily d
             JOIN tables t ON t.id = d.table_id
             WHERE t.connection = ? AND d.table_id = ? AND d.day >= ? AND d.day <= ?
             ORDER BY d.day ASC`,
          )
          .all(connection, tableId, range.from, range.to);
  const result = rows as Array<{
    tableId: number;
    day: string;
    lastSizeBytes: number;
  }>;
  const map = new Map<number, DailySizePoint[]>();
  for (const row of result) {
    const list = map.get(row.tableId) ?? [];
    list.push({ day: row.day, lastSizeBytes: row.lastSizeBytes });
    map.set(row.tableId, list);
  }
  return map;
}

function loadUsedHistory(
  db: Database.Database,
  connection: string,
  now: number,
  capacitySource: CapacityInfo["source"],
): DailyUsedPoint[] {
  const cutoff = utcDay(now - 37 * DAY_MS);
  const end = utcDay(now);
  const rows = db
    .prepare(
      `SELECT day, used_bytes AS usedBytes
       FROM connection_daily
       WHERE connection = ? AND day >= ? AND day <= ?
         AND used_bytes IS NOT NULL AND capacity_source = ?
       ORDER BY day ASC`,
    )
    .all(connection, cutoff, end, capacitySource) as Array<{
    day: string;
    usedBytes: number;
  }>;
  return rows;
}

function enrichTable(
  base: BaseTable,
  config: AppConfig,
  connectionObserved: number | null,
  daily: DailySizePoint[],
  now: number,
): OverviewTable {
  const status = computeStatus(
    {
      lastReadAt: base.lastReadAt,
      lastReadSource: base.lastReadSource,
      observedSince: base.observedSince,
      activityAvailable: base.activityAvailable,
    },
    now,
    { activeDays: config.rules.activeDays, idleDays: config.rules.idleDays },
  );
  const growth = computeGrowth(
    {
      currentBytes: base.bytes,
      firstSeenAt: base.firstSeenAt,
      connectionObservedSince: connectionObserved ?? base.firstSeenAt,
      daily,
    },
    now,
    config.rules.minSizeBytes,
  );
  return { ...base, status, growth };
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
  // Calculations follow the last successful snapshot, not the wall clock (M4-R3).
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
      connectionObservedSince: null,
      usedGrowth30Bytes: null,
      fullEstimate: null,
      hasHistory: false,
      attention: { items: [], unassessedCount: 0 },
    };
  }

  // Status, growth, and estimates age with the last successful snapshot, not
  // with the wall clock while the source is unreachable.
  const referenceNow = success.taken_at;
  const tableRows = db.prepare(OVERVIEW_TABLES_SQL).all(success.id) as TableRow[];
  const baseTables = tableRows.map(mapTable);
  const observed = connectionObservedSince(db, name);
  const tableDaily = loadTableDaily(db, name, referenceNow);
  const tables = baseTables.map((base) =>
    enrichTable(base, config, observed, tableDaily.get(base.id) ?? [], referenceNow),
  );
  const tableBytes = baseTables.reduce((sum, table) => sum + table.bytes, 0);
  const capacity = capacityInfoOf(success);
  const box =
    success.database_bytes === null
      ? null
      : computeOuterBox({
          databaseBytes: success.database_bytes,
          tableBytes,
          capacity,
        });

  const usedHistory = loadUsedHistory(db, name, referenceNow, capacity.source);
  const usedGrowth30Bytes =
    box && observed !== null
      ? computeUsedGrowth30(usedHistory, box.usedBytes, observed, referenceNow)
      : null;
  const fullEstimate = box
    ? computeFullEstimate(
        {
          history: usedHistory,
          currentUsedBytes: box.usedBytes,
          emptyBytes: box.emptyBytes,
        },
        referenceNow,
      )
    : null;

  const attention = computeNeedsAttention(tables, referenceNow, {
    idleDays: config.rules.idleDays,
    minSizeBytes: config.rules.minSizeBytes,
  });

  return {
    connection: { name, type },
    snapshot: snapshotInfo(success),
    latestAttempt: attempt ? attemptInfo(attempt) : null,
    snapshotCount: countSuccessfulSnapshots(db, name),
    box,
    tables,
    connectionObservedSince: observed,
    usedGrowth30Bytes,
    fullEstimate,
    hasHistory: hasEarlierHistory(db, name, success),
    attention,
  };
}

function hasEarlierHistory(
  db: Database.Database,
  connection: string,
  success: SnapshotRow,
): boolean {
  const table = db
    .prepare(
      `SELECT 1 AS found FROM tables
       WHERE connection = ? AND first_seen_at < ? LIMIT 1`,
    )
    .get(connection, success.taken_at);
  if (table) return true;
  const daily = db
    .prepare(
      `SELECT 1 AS found FROM connection_daily
       WHERE connection = ? AND day < ? LIMIT 1`,
    )
    .get(connection, utcDay(success.taken_at));
  return Boolean(daily);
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
  // Calculations follow the last successful snapshot, not the wall clock (M4-R3).
  const type = typeOfConnection(db, config, connectionName);
  if (!type) return null;
  const success = getLatestSuccess(db, connectionName);
  if (!success) return null;

  const row = db
    .prepare(
      `SELECT t.id, t.schema, t.name, t.kind, t.first_seen_at, t.observed_since,
              t.last_read_at, t.last_read_source, t.last_write_at, t.reset_seen_at,
              t.activity_available,
              ts.data_bytes, ts.index_bytes, ts.partitions, ts.row_estimate,
              ts.reads_total, ts.writes_total, ts.reads_delta, ts.writes_delta, ts.reset
       FROM table_snapshots ts
       JOIN tables t ON t.id = ts.table_id
       WHERE ts.snapshot_id = ? AND t.id = ? AND t.connection = ?`,
    )
    .get(success.id, tableId, connectionName) as TableRow | undefined;
  if (!row) return null;

  const referenceNow = success.taken_at;
  const observed = connectionObservedSince(db, connectionName);
  const dailyMap = loadTableDaily(db, connectionName, referenceNow, tableId);
  const table = enrichTable(
    mapTable(row),
    config,
    observed,
    dailyMap.get(tableId) ?? [],
    referenceNow,
  );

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
    reads_delta: number | null;
    writes_delta: number | null;
  }[];

  return {
    connection: { name: connectionName, type },
    snapshot: snapshotInfo(success),
    table,
    series: seriesRows.map((point) => ({
      day: point.day,
      lastSizeBytes: point.last_size_bytes,
      readsDelta: point.reads_delta,
      writesDelta: point.writes_delta,
    })),
    connectionObservedSince: observed,
  };
}
