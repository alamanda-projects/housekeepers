import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, SCHEMA_VERSION } from "./db";

const dirs: string[] = [];
function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-migration-"));
  dirs.push(dir);
  return join(dir, "housekeepers.db");
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const V1_SCHEMA = `
CREATE TABLE connections (name TEXT PRIMARY KEY, type TEXT NOT NULL CHECK (type IN ('postgres', 'mysql')));
CREATE TABLE snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, connection TEXT NOT NULL REFERENCES connections(name),
  taken_at INTEGER NOT NULL, ok INTEGER NOT NULL CHECK (ok IN (0, 1)), error_code TEXT,
  database_bytes INTEGER, capacity_bytes INTEGER,
  capacity_source TEXT NOT NULL CHECK (capacity_source IN ('manual', 'node_exporter', 'unknown')),
  capacity_avail_bytes INTEGER, capacity_status TEXT, capacity_mounts TEXT,
  stats_reset_at INTEGER, started_at INTEGER
);
CREATE INDEX snapshots_connection_taken ON snapshots(connection, taken_at);
CREATE TABLE tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT, connection TEXT NOT NULL REFERENCES connections(name),
  schema TEXT NOT NULL, name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('table', 'partitioned', 'materialized_view')),
  source_id TEXT, first_seen_at INTEGER NOT NULL, observed_since INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL, last_read_at INTEGER, last_read_source TEXT, last_write_at INTEGER,
  UNIQUE (connection, schema, name)
);
CREATE TABLE table_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
  table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  data_bytes INTEGER NOT NULL, index_bytes INTEGER NOT NULL, partitions INTEGER NOT NULL DEFAULT 0,
  row_estimate INTEGER, reads_total INTEGER, writes_total INTEGER,
  reads_delta INTEGER, writes_delta INTEGER, reset INTEGER NOT NULL DEFAULT 0 CHECK (reset IN (0, 1)),
  UNIQUE (snapshot_id, table_id)
);
CREATE INDEX table_snapshots_table ON table_snapshots(table_id);
CREATE TABLE table_daily (
  table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE, day TEXT NOT NULL,
  last_size_bytes INTEGER NOT NULL, reads_delta INTEGER NOT NULL DEFAULT 0,
  writes_delta INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (table_id, day)
);
CREATE TABLE connection_daily (
  connection TEXT NOT NULL REFERENCES connections(name), day TEXT NOT NULL,
  database_bytes INTEGER, used_bytes INTEGER, capacity_bytes INTEGER,
  PRIMARY KEY (connection, day)
);
`;

describe("migrasi SQLite M1 ke M3", () => {
  it("M3-L1 membuka database versi M1 lalu menambahkan kolom warnings tanpa kehilangan data", () => {
    const file = tempFile();
    const old = new Database(file);
    old.exec(V1_SCHEMA);
    old.pragma("user_version = 1");
    old.prepare("INSERT INTO connections (name, type) VALUES (?, ?)").run("toko", "postgres");
    old
      .prepare(
        `INSERT INTO snapshots (connection, taken_at, ok, error_code, database_bytes, capacity_bytes,
          capacity_source, capacity_avail_bytes, capacity_status, capacity_mounts, stats_reset_at, started_at)
         VALUES ('toko', 1000, 1, NULL, 100, NULL, 'unknown', NULL, NULL, NULL, NULL, NULL)`,
      )
      .run();
    old.close();

    const db = openDatabase(file);
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThan(1);
    expect(db.prepare("SELECT connection, taken_at, warnings FROM snapshots").all()).toEqual([
      { connection: "toko", taken_at: 1000, warnings: null },
    ]);
    db.close();
  });

  it("M4-R4 database versi M3 beserta isinya terbuka utuh setelah migrasi baru", () => {
    const file = tempFile();
    const old = new Database(file);
    old.exec(V1_SCHEMA);
    old.exec("ALTER TABLE snapshots ADD COLUMN warnings TEXT;");
    old.pragma("user_version = 2");
    old.prepare("INSERT INTO connections (name, type) VALUES (?, ?)").run("toko", "postgres");
    const oldTaken = Date.UTC(2027, 0, 1);
    old
      .prepare(
        `INSERT INTO snapshots (connection, taken_at, ok, error_code, database_bytes, capacity_bytes,
          capacity_source, capacity_avail_bytes, capacity_status, capacity_mounts, stats_reset_at, started_at, warnings)
         VALUES ('toko', ?, 1, NULL, 100, 500, 'manual', NULL, NULL, NULL, NULL, NULL, NULL)`,
      )
      .run(oldTaken);
    old
      .prepare(
        `INSERT INTO tables (connection, schema, name, kind, source_id, first_seen_at, observed_since,
          last_seen_at, last_read_at, last_read_source, last_write_at)
         VALUES ('toko', 'sales', 'orders', 'table', '1', 1000, 1000, 1000, NULL, NULL, NULL)`,
      )
      .run();
    old
      .prepare(
        `INSERT INTO table_snapshots (snapshot_id, table_id, data_bytes, index_bytes, partitions,
          row_estimate, reads_total, writes_total, reads_delta, writes_delta, reset)
         VALUES (1, 1, 100, 0, 0, 10, 5, 2, NULL, NULL, 0)`,
      )
      .run();
    old
      .prepare(
        `INSERT INTO table_daily (table_id, day, last_size_bytes, reads_delta, writes_delta)
         VALUES (1, '2027-01-01', 100, 7, 3)`,
      )
      .run();
    old
      .prepare(
        `INSERT INTO connection_daily (connection, day, database_bytes, used_bytes, capacity_bytes)
         VALUES ('toko', '2027-01-01', 100, 100, 500)`,
      )
      .run();
    old.close();

    const db = openDatabase(file);
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThan(2);
    expect(db.prepare("SELECT connection, taken_at, warnings FROM snapshots").all()).toEqual([
      { connection: "toko", taken_at: oldTaken, warnings: null },
    ]);
    expect(db.prepare("SELECT schema, name, source_id FROM tables").all()).toEqual([
      { schema: "sales", name: "orders", source_id: "1" },
    ]);
    expect(
      db
        .prepare("SELECT table_id, day, last_size_bytes, reads_delta, writes_delta FROM table_daily")
        .all(),
    ).toEqual([
      { table_id: 1, day: "2027-01-01", last_size_bytes: 100, reads_delta: 7, writes_delta: 3 },
    ]);
    expect(
      db
        .prepare("SELECT connection, day, database_bytes, used_bytes, capacity_bytes, capacity_source FROM connection_daily")
        .all(),
    ).toEqual([
      {
        connection: "toko",
        day: "2027-01-01",
        database_bytes: 100,
        used_bytes: 100,
        capacity_bytes: 500,
        capacity_source: "manual",
      },
    ]);
    db.prepare(
      `INSERT INTO table_daily (table_id, day, last_size_bytes, reads_delta, writes_delta)
       VALUES (1, '2027-01-02', 100, NULL, NULL)`,
    ).run();
    db.close();
  });

  it("M4-R11 migrasi mengosongkan selisih harian 0 dan memajukan observed_since tanpa waktu baca", () => {
    const file = tempFile();
    const old = new Database(file);
    old.exec(V1_SCHEMA);
    old.exec("ALTER TABLE snapshots ADD COLUMN warnings TEXT;");
    old.pragma("user_version = 2");
    old.prepare("INSERT INTO connections (name, type) VALUES (?, ?)").run("toko", "postgres");
    const insertTable = old.prepare(
      `INSERT INTO tables (connection, schema, name, kind, source_id, first_seen_at,
        observed_since, last_seen_at, last_read_at, last_read_source, last_write_at)
       VALUES ('toko', 'sales', ?, 'table', '1', 1000, 1000, ?, ?, ?, NULL)`,
    );
    insertTable.run("orders", 5000, null, null);
    insertTable.run("items", 5000, 4000, "source");
    const insertDaily = old.prepare(
      `INSERT INTO table_daily (table_id, day, last_size_bytes, reads_delta, writes_delta)
       VALUES (?, ?, ?, ?, ?)`,
    );
    insertDaily.run(1, "2027-01-01", 100, 0, 0);
    insertDaily.run(1, "2027-01-02", 110, 0, 0);
    insertDaily.run(2, "2027-01-01", 200, 7, 3);
    old.close();

    const db = openDatabase(file);
    expect(
      db
        .prepare(
          "SELECT name, observed_since FROM tables ORDER BY name",
        )
        .all(),
    ).toEqual([
      { name: "items", observed_since: 1000 },
      { name: "orders", observed_since: 5000 },
    ]);
    expect(
      db
        .prepare(
          "SELECT table_id, day, reads_delta, writes_delta FROM table_daily ORDER BY table_id, day",
        )
        .all(),
    ).toEqual([
      { table_id: 1, day: "2027-01-01", reads_delta: null, writes_delta: null },
      { table_id: 1, day: "2027-01-02", reads_delta: null, writes_delta: null },
      { table_id: 2, day: "2027-01-01", reads_delta: 7, writes_delta: 3 },
    ]);
    db.close();
  });

  it("M4-R9 kolom hari ringkasan harian punya indeks untuk pembersihan", () => {
    const db = openDatabase(tempFile());
    for (const tableName of ["table_daily", "connection_daily"]) {
      const indexes = db
        .prepare(`PRAGMA index_list(${tableName})`)
        .all() as Array<{ name: string }>;
      const hasDayIndex = indexes.some((index) => {
        const columns = db
          .prepare(`PRAGMA index_info(${index.name})`)
          .all() as Array<{ name: string }>;
        return columns.length === 1 && columns[0]?.name === "day";
      });
      expect(hasDayIndex, `${tableName}(day)`).toBe(true);
    }
    db.close();
  });
});
