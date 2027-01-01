import type Database from "better-sqlite3";
import type { ConnectionType } from "../config/config";
import { computeOuterBox, type CapacityInfo, type CapacitySource } from "../capacity/outerBox";
import type { ConnectorErrorCode, SourceReading } from "../connectors/types";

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
    `SELECT id, last_read_at, last_read_source FROM tables
     WHERE connection = ? AND schema = ? AND name = ?`,
  );
  const insertTable = db.prepare(
    `INSERT INTO tables
      (connection, schema, name, kind, source_id, first_seen_at, observed_since,
       last_seen_at, last_read_at, last_read_source, last_write_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  );
  const updateTable = db.prepare(
    `UPDATE tables
     SET kind = ?, source_id = ?, last_seen_at = ?, last_read_at = ?, last_read_source = ?
     WHERE id = ?`,
  );
  const insertTableSnapshot = db.prepare(
    `INSERT INTO table_snapshots
      (snapshot_id, table_id, data_bytes, index_bytes, partitions, row_estimate,
       reads_total, writes_total, reads_delta, writes_delta, reset)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0)`,
  );
  const upsertDaily = db.prepare(
    `INSERT INTO table_daily (table_id, day, last_size_bytes, reads_delta, writes_delta)
     VALUES (?, ?, ?, 0, 0)
     ON CONFLICT(table_id, day) DO UPDATE SET last_size_bytes = excluded.last_size_bytes`,
  );

  let tableBytes = 0;
  for (const table of reading.tables) {
    const existing = findTable.get(connection.name, table.schema, table.name) as
      | { id: number; last_read_at: number | null; last_read_source: string | null }
      | undefined;
    let tableId: number;
    if (existing) {
      tableId = existing.id;
      const lastReadAt = table.lastReadAt ?? existing.last_read_at;
      const lastReadSource =
        table.lastReadAt !== null ? "source" : existing.last_read_source;
      updateTable.run(
        table.kind,
        table.sourceId,
        takenAt,
        lastReadAt,
        lastReadSource,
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
    );

    const size = table.dataBytes + table.indexBytes;
    tableBytes += size;
    upsertDaily.run(tableId, day, size);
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
  const run = db.transaction((payload: SnapshotInput) => insertSnapshotRows(db, payload));
  return run(input);
}
