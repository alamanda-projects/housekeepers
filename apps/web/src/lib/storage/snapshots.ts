import type Database from "better-sqlite3";
import type { ConnectionType } from "../config/config";
import { computeOuterBox, type CapacityInfo, type CapacitySource } from "../capacity/outerBox";
import type { ConnectorErrorCode, SourceReading } from "../connectors/types";
import { pruneOldData } from "./retention";

export interface SnapshotCapacity {
  source: CapacitySource;
  capacityBytes: number | null;
  availBytes: number | null;
  status: string | null;
  mounts: string[] | null;
}

export interface SnapshotInput {
  connection: { name: string; type: ConnectionType };
  takenAt: number;
  reading: SourceReading | null;
  errorCode: ConnectorErrorCode | null;
  capacity: SnapshotCapacity;
}

function utcDay(takenAt: number): string {
  return new Date(takenAt).toISOString().slice(0, 10);
}

function capacityInfoForOuterBox(capacity: SnapshotCapacity): CapacityInfo {
  if (capacity.source === "manual" && capacity.capacityBytes !== null) {
    return { source: "manual", capacityBytes: capacity.capacityBytes };
  }
  if (
    capacity.source === "node_exporter" &&
    capacity.capacityBytes !== null &&
    capacity.availBytes !== null
  ) {
    return {
      source: "node_exporter",
      capacityBytes: capacity.capacityBytes,
      availBytes: capacity.availBytes,
    };
  }
  return { source: "unknown" };
}

/**
 * Writes one snapshot and all of its rows. Must be called inside a transaction;
 * `saveSnapshot` provides that wrapper. Other tables are never deleted here.
 */
export function insertSnapshotRows(db: Database.Database, input: SnapshotInput): number {
  const { connection, takenAt, reading, errorCode, capacity } = input;

  if (reading === null && errorCode === null) {
    throw new Error("snapshot gagal harus punya kode error");
  }
  if (reading !== null && errorCode !== null) {
    throw new Error("snapshot berhasil tidak boleh punya kode error");
  }

  db.prepare(
    `INSERT INTO connections (name, type) VALUES (?, ?)
     ON CONFLICT(name) DO UPDATE SET type = excluded.type`,
  ).run(connection.name, connection.type);

  const snapshotResult = db
    .prepare(
      `INSERT INTO snapshots
        (connection, taken_at, ok, error_code, database_bytes, capacity_bytes,
         capacity_source, capacity_avail_bytes, capacity_status, capacity_mounts,
         stats_reset_at, started_at, warnings)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      connection.name,
      takenAt,
      reading !== null ? 1 : 0,
      errorCode,
      reading?.databaseBytes ?? null,
      reading !== null ? capacity.capacityBytes : null,
      reading !== null ? capacity.source : "unknown",
      reading !== null ? capacity.availBytes : null,
      reading !== null ? capacity.status : null,
      reading !== null && capacity.mounts ? JSON.stringify(capacity.mounts) : null,
      reading?.statsResetAt ?? null,
      reading?.startedAt ?? null,
      reading !== null && reading.warnings.length > 0 ? JSON.stringify(reading.warnings) : null,
    );
  const snapshotId = Number(snapshotResult.lastInsertRowid);

  if (reading === null) return snapshotId;

  const day = utcDay(takenAt);

  const findTable = db.prepare(
    `SELECT id, source_id, observed_since, last_seen_at, last_read_at, last_read_source,
            last_write_at, last_reads_total, last_writes_total,
            last_stats_reset_at, last_started_at, reset_seen_at,
            activity_available, unavailable_since
     FROM tables
     WHERE connection = ? AND schema = ? AND name = ?`,
  );
  const insertTable = db.prepare(
    `INSERT INTO tables
      (connection, schema, name, kind, source_id, first_seen_at, observed_since,
       last_seen_at, last_read_at, last_read_source, last_write_at,
       last_reads_total, last_writes_total, last_stats_reset_at, last_started_at,
       reset_seen_at, activity_available, unavailable_since)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?)`,
  );
  const updateTable = db.prepare(
    `UPDATE tables
     SET kind = ?, source_id = ?, observed_since = ?, last_seen_at = ?,
         last_read_at = ?, last_read_source = ?, last_write_at = ?,
         last_reads_total = ?, last_writes_total = ?, last_stats_reset_at = ?,
         last_started_at = ?, reset_seen_at = ?, activity_available = ?,
         unavailable_since = ?
     WHERE id = ?`,
  );
  const insertTableSnapshot = db.prepare(
    `INSERT INTO table_snapshots
      (snapshot_id, table_id, data_bytes, index_bytes, partitions, row_estimate,
       reads_total, writes_total, reads_delta, writes_delta, reset)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const upsertDaily = db.prepare(
    `INSERT INTO table_daily (table_id, day, last_size_bytes, reads_delta, writes_delta)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(table_id, day) DO UPDATE SET
       last_size_bytes = excluded.last_size_bytes,
       reads_delta = CASE
         WHEN table_daily.reads_delta IS NULL AND excluded.reads_delta IS NULL THEN NULL
         WHEN table_daily.reads_delta IS NULL THEN excluded.reads_delta
         WHEN excluded.reads_delta IS NULL THEN table_daily.reads_delta
         ELSE table_daily.reads_delta + excluded.reads_delta
       END,
       writes_delta = CASE
         WHEN table_daily.writes_delta IS NULL AND excluded.writes_delta IS NULL THEN NULL
         WHEN table_daily.writes_delta IS NULL THEN excluded.writes_delta
         WHEN excluded.writes_delta IS NULL THEN table_daily.writes_delta
         ELSE table_daily.writes_delta + excluded.writes_delta
       END`,
  );

  let tableBytes = 0;
  for (const table of reading.tables) {
    const existing = findTable.get(connection.name, table.schema, table.name) as
      | {
          id: number;
          source_id: string | null;
          observed_since: number;
          last_seen_at: number;
          last_read_at: number | null;
          last_read_source: string | null;
          last_write_at: number | null;
          last_reads_total: number | null;
          last_writes_total: number | null;
          last_stats_reset_at: number | null;
          last_started_at: number | null;
          reset_seen_at: number | null;
          activity_available: number;
          unavailable_since: number | null;
        }
      | undefined;

    let readsDelta: number | null = null;
    let writesDelta: number | null = null;
    let reset = false;
    const activityAvailable =
      connection.type === "mysql"
        ? table.readsTotal !== null || table.writesTotal !== null
        : true;

    if (existing) {
      const sourceChanged = table.sourceId !== existing.source_id;
      const statsResetChanged =
        (existing.last_stats_reset_at ?? null) !== (reading.statsResetAt ?? null);
      const startedChanged =
        connection.type === "mysql" &&
        (existing.last_started_at ?? null) !== (reading.startedAt ?? null);
      const readsDecreased =
        table.readsTotal !== null &&
        existing.last_reads_total !== null &&
        table.readsTotal < existing.last_reads_total;
      const writesDecreased =
        table.writesTotal !== null &&
        existing.last_writes_total !== null &&
        table.writesTotal < existing.last_writes_total;
      const metadataReset = sourceChanged || statsResetChanged || startedChanged;
      reset = metadataReset || readsDecreased || writesDecreased;

      if (reset) {
        readsDelta = table.readsTotal;
        writesDelta = table.writesTotal;
      } else {
        readsDelta =
          table.readsTotal !== null && existing.last_reads_total !== null
            ? table.readsTotal - existing.last_reads_total
            : null;
        writesDelta =
          table.writesTotal !== null && existing.last_writes_total !== null
            ? table.writesTotal - existing.last_writes_total
            : null;
      }
    }

    let tableId: number;
    if (existing) {
      tableId = existing.id;
      let lastReadAt = existing.last_read_at;
      let lastReadSource = existing.last_read_source;
      if (table.lastReadAt !== null) {
        lastReadAt = table.lastReadAt;
        lastReadSource = "source";
      } else {
        // The remembered read time stays visible, but only the latest snapshot
        // can make it count as coming from the source.
        if (lastReadSource === "source") lastReadSource = null;
        if (readsDelta !== null && readsDelta > 0) {
          lastReadAt = takenAt;
          lastReadSource = "delta";
        }
      }
      let lastWriteAt = existing.last_write_at;
      if (writesDelta !== null && writesDelta > 0) {
        lastWriteAt = takenAt;
      }
      const readsComparable =
        table.readsTotal !== null && existing.last_reads_total !== null;
      let observedSince = existing.observed_since;
      let unavailableSince = existing.unavailable_since;
      if (!activityAvailable) {
        if (existing.activity_available === 1) {
          // The gap is measured from the last snapshot that still had
          // counters, not from the first snapshot without them (M6-R11).
          unavailableSince = existing.last_seen_at;
        }
      } else if (existing.activity_available === 0) {
        // Counters came back. A long period without counters is not
        // observation time; a short gap (up to 24h) keeps the earlier
        // observation period.
        const unavailableStarted = existing.unavailable_since ?? existing.last_seen_at;
        if (takenAt - unavailableStarted > 86_400_000) {
          observedSince = takenAt;
        }
        unavailableSince = null;
      }
      if (
        (reset || !readsComparable) &&
        takenAt - existing.last_seen_at > 86_400_000
      ) {
        observedSince = takenAt;
      }
      let resetSeenAt = existing.reset_seen_at;
      if (reset && takenAt > observedSince) {
        resetSeenAt = takenAt;
      }
      updateTable.run(
        table.kind,
        table.sourceId,
        observedSince,
        takenAt,
        lastReadAt,
        lastReadSource,
        lastWriteAt,
        table.readsTotal,
        table.writesTotal,
        reading.statsResetAt,
        reading.startedAt,
        resetSeenAt,
        activityAvailable ? 1 : 0,
        unavailableSince,
        tableId,
      );
    } else {
      const inserted = insertTable.run(
        connection.name,
        table.schema,
        table.name,
        table.kind,
        table.sourceId,
        takenAt,
        takenAt,
        takenAt,
        table.lastReadAt,
        table.lastReadAt !== null ? "source" : null,
        table.readsTotal,
        table.writesTotal,
        reading.statsResetAt,
        reading.startedAt,
        activityAvailable ? 1 : 0,
        activityAvailable ? null : takenAt,
      );
      tableId = Number(inserted.lastInsertRowid);
    }

    insertTableSnapshot.run(
      snapshotId,
      tableId,
      table.dataBytes,
      table.indexBytes,
      table.partitions,
      table.rowEstimate,
      table.readsTotal,
      table.writesTotal,
      readsDelta,
      writesDelta,
      reset ? 1 : 0,
    );

    const size = table.dataBytes + table.indexBytes;
    tableBytes += size;
    upsertDaily.run(tableId, day, size, readsDelta, writesDelta);
  }

  if (reading.databaseBytes !== null) {
    const box = computeOuterBox({
      databaseBytes: reading.databaseBytes,
      tableBytes,
      capacity: capacityInfoForOuterBox(capacity),
    });
    db.prepare(
      `INSERT INTO connection_daily
        (connection, day, database_bytes, used_bytes, capacity_bytes, capacity_source)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(connection, day) DO UPDATE SET
         database_bytes = excluded.database_bytes,
         used_bytes = excluded.used_bytes,
         capacity_bytes = excluded.capacity_bytes,
         capacity_source = excluded.capacity_source`,
    ).run(
      connection.name,
      day,
      reading.databaseBytes,
      box.usedBytes,
      capacity.capacityBytes,
      box.source,
    );
  }

  return snapshotId;
}

/** Writes a snapshot in one transaction: all rows or none. */
export function saveSnapshot(db: Database.Database, input: SnapshotInput): number {
  const run = db.transaction((payload: SnapshotInput) => {
    const id = insertSnapshotRows(db, payload);
    pruneOldData(db, payload.takenAt);
    return id;
  });
  return run(input);
}
