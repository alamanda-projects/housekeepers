import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE connections (
    name TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('postgres', 'mysql'))
  );

  CREATE TABLE snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    connection TEXT NOT NULL REFERENCES connections(name),
    taken_at INTEGER NOT NULL,
    ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
    error_code TEXT,
    database_bytes INTEGER,
    capacity_bytes INTEGER,
    capacity_source TEXT NOT NULL CHECK (capacity_source IN ('manual', 'node_exporter', 'unknown')),
    capacity_avail_bytes INTEGER,
    capacity_status TEXT,
    capacity_mounts TEXT,
    stats_reset_at INTEGER,
    started_at INTEGER
  );
  CREATE INDEX snapshots_connection_taken ON snapshots(connection, taken_at);

  CREATE TABLE tables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    connection TEXT NOT NULL REFERENCES connections(name),
    schema TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('table', 'partitioned', 'materialized_view')),
    source_id TEXT,
    first_seen_at INTEGER NOT NULL,
    observed_since INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    last_read_at INTEGER,
    last_read_source TEXT,
    last_write_at INTEGER,
    UNIQUE (connection, schema, name)
  );

  CREATE TABLE table_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
    table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
    data_bytes INTEGER NOT NULL,
    index_bytes INTEGER NOT NULL,
    partitions INTEGER NOT NULL DEFAULT 0,
    row_estimate INTEGER,
    reads_total INTEGER,
    writes_total INTEGER,
    reads_delta INTEGER,
    writes_delta INTEGER,
    reset INTEGER NOT NULL DEFAULT 0 CHECK (reset IN (0, 1)),
    UNIQUE (snapshot_id, table_id)
  );
  CREATE INDEX table_snapshots_table ON table_snapshots(table_id);

  CREATE TABLE table_daily (
    table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    last_size_bytes INTEGER NOT NULL,
    reads_delta INTEGER NOT NULL DEFAULT 0,
    writes_delta INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (table_id, day)
  );

  CREATE TABLE connection_daily (
    connection TEXT NOT NULL REFERENCES connections(name),
    day TEXT NOT NULL,
    database_bytes INTEGER,
    used_bytes INTEGER,
    capacity_bytes INTEGER,
    PRIMARY KEY (connection, day)
  );
  `,
  // M3: warnings reported by the source (for example REPLICA_STATS).
  // Kept as a new migration so databases created by M1 still open unchanged.
  `
  ALTER TABLE snapshots ADD COLUMN warnings TEXT;
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function migrate(db: Database.Database): void {
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let version = current; version < MIGRATIONS.length; version++) {
    const apply = db.transaction(() => {
      db.exec(MIGRATIONS[version]);
      db.pragma(`user_version = ${version + 1}`);
    });
    apply();
  }
}

/** Opens the SQLite database, enables WAL, and runs migrations. */
export function openDatabase(file: string): Database.Database {
  if (file !== ":memory:") {
    mkdirSync(path.dirname(file), { recursive: true });
  }
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}
