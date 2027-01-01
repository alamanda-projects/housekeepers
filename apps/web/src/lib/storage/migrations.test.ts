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
});
