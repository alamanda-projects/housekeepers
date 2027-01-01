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
  const previousSnapshot = db
    .prepare(
      `SELECT id, taken_at, stats_reset_at, started_at
       FROM snapshots
       WHERE connection = ? AND ok = 1
         AND (taken_at < ? OR (taken_at = ? AND id < ?))
       ORDER BY taken_at DESC, id DESC
       LIMIT 1`,
    )
    .get(connection.name, takenAt, takenAt, snapshotId) as
    | { id: number; taken_at: number; stats_reset_at: number | null; started_at: number | null }
    | undefined;

  const findTable = db.prepare(
    `SELECT id, source_id, observed_since, last_read_at, last_read_source, last_write_at
     FROM tables
     WHERE connection = ? AND schema = ? AND name = ?`,
  );
  const findPreviousTableSnapshot = db.prepare(
    `SELECT reads_total, writes_total
     FROM table_snapshots
     WHERE snapshot_id = ? AND table_id = ?`,
  );
  const insertTable = db.prepare(
    `INSERT INTO tables
      (connection, schema, name, kind, source_id, first_seen_at, observed_since,
       last_seen_at, last_read_at, last_read_source, last_write_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  );
  const updateTable = db.prepare(
    `UPDATE tables
     SET kind = ?, source_id = ?, observed_since = ?, last_seen_at = ?,
         last_read_at = ?, last_read_source = ?, last_write_at = ?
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
       reads_delta = table_daily.reads_delta + excluded.reads_delta,
       writes_delta = table_daily.writes_delta + excluded.writes_delta`,
  );

  let tableBytes = 0;
  for (const table of reading.tables) {
    const existing = findTable.get(connection.name, table.schema, table.name) as
      | {
          id: number;
          source_id: string | null;
          observed_since: number;
          last_read_at: number | null;
          last_read_source: string | null;
          last_write_at: number | null;
        }
      | undefined;

    let readsDelta: number | null = null;
    let writesDelta: number | null = null;
    let reset = false;

    if (existing && previousSnapshot) {
      const previous = findPreviousTableSnapshot.get(previousSnapshot.id, existing.id) as
        | { reads_total: number | null; writes_total: number | null }
        | undefined;
      if (previous) {
        const sourceChanged = table.sourceId !== existing.source_id;
        const statsResetChanged =
          (previousSnapshot.stats_reset_at ?? null) !== (reading.statsResetAt ?? null);
        const startedChanged =
          connection.type === "mysql" &&
          (previousSnapshot.started_at ?? null) !== (reading.startedAt ?? null);
        const readsDecreased =
          table.readsTotal !== null &&
          previous.reads_total !== null &&
          table.readsTotal < previous.reads_total;
        const writesDecreased =
          table.writesTotal !== null &&
          previous.writes_total !== null &&
          table.writesTotal < previous.writes_total;
        const metadataReset = sourceChanged || statsResetChanged || startedChanged;
        reset = metadataReset || readsDecreased || writesDecreased;

        if (metadataReset || readsDecreased || writesDecreased) {
          readsDelta = table.readsTotal;
          writesDelta = table.writesTotal;
        } else {
          readsDelta =
            table.readsTotal !== null && previous.reads_total !== null
              ? table.readsTotal - previous.reads_total
              : null;
          writesDelta =
            table.writesTotal !== null && previous.writes_total !== null
              ? table.writesTotal - previous.writes_total
              : null;
        }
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
      } else if (readsDelta !== null && readsDelta > 0) {
        lastReadAt = takenAt;
        lastReadSource = "delta";
      }
      let lastWriteAt = existing.last_write_at;
      if (writesDelta !== null && writesDelta > 0) {
        lastWriteAt = takenAt;
      }
      let observedSince = existing.observed_since;
      if (reset && previousSnapshot && takenAt - previousSnapshot.taken_at > 86_400_000) {
        observedSince = takenAt;
      }
      updateTable.run(
        table.kind,
        table.sourceId,
        observedSince,
        takenAt,
        lastReadAt,
        lastReadSource,
        lastWriteAt,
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
    upsertDaily.run(tableId, day, size, readsDelta ?? 0, writesDelta ?? 0);
  }

  if (reading.databaseBytes !== null) {
    const box = computeOuterBox({
      databaseBytes: reading.databaseBytes,
      tableBytes,
      capacity: capacityInfoForOuterBox(capacity),
    });
    db.prepare(
      `INSERT INTO connection_daily
        (connection, day, database_bytes, used_bytes, capacity_bytes)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(connection, day) DO UPDATE SET
         database_bytes = excluded.database_bytes,
         used_bytes = excluded.used_bytes,
         capacity_bytes = excluded.capacity_bytes`,
    ).run(connection.name, day, reading.databaseBytes, box.usedBytes, capacity.capacityBytes);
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
