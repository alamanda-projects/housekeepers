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
  // M4: unknown daily deltas stay null, history comparison survives pruning,
  // daily summaries remember the capacity source, and day columns get indexes.
  // One migration keeps older databases intact when opened.
  `
  CREATE TABLE table_daily_m4 (
    table_id INTEGER NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    last_size_bytes INTEGER NOT NULL,
    reads_delta INTEGER,
    writes_delta INTEGER,
    PRIMARY KEY (table_id, day)
  );
  INSERT INTO table_daily_m4 (table_id, day, last_size_bytes, reads_delta, writes_delta)
  SELECT
    table_id,
    day,
    last_size_bytes,
    CASE WHEN reads_delta = 0 AND writes_delta = 0 THEN NULL ELSE reads_delta END,
    CASE WHEN reads_delta = 0 AND writes_delta = 0 THEN NULL ELSE writes_delta END
  FROM table_daily;
  DROP TABLE table_daily;
  ALTER TABLE table_daily_m4 RENAME TO table_daily;
  CREATE INDEX table_daily_day ON table_daily(day);

  ALTER TABLE tables ADD COLUMN last_reads_total INTEGER;
  ALTER TABLE tables ADD COLUMN last_writes_total INTEGER;
  ALTER TABLE tables ADD COLUMN last_stats_reset_at INTEGER;
  ALTER TABLE tables ADD COLUMN last_started_at INTEGER;
  ALTER TABLE tables ADD COLUMN reset_seen_at INTEGER;

  UPDATE tables SET
    last_reads_total = (
      SELECT ts.reads_total FROM table_snapshots ts
      JOIN snapshots s ON s.id = ts.snapshot_id
      WHERE ts.table_id = tables.id
      ORDER BY s.taken_at DESC, s.id DESC, ts.id DESC LIMIT 1
    ),
    last_writes_total = (
      SELECT ts.writes_total FROM table_snapshots ts
      JOIN snapshots s ON s.id = ts.snapshot_id
      WHERE ts.table_id = tables.id
      ORDER BY s.taken_at DESC, s.id DESC, ts.id DESC LIMIT 1
    ),
    last_stats_reset_at = (
      SELECT s.stats_reset_at FROM table_snapshots ts
      JOIN snapshots s ON s.id = ts.snapshot_id
      WHERE ts.table_id = tables.id
      ORDER BY s.taken_at DESC, s.id DESC, ts.id DESC LIMIT 1
    ),
    last_started_at = (
      SELECT s.started_at FROM table_snapshots ts
      JOIN snapshots s ON s.id = ts.snapshot_id
      WHERE ts.table_id = tables.id
      ORDER BY s.taken_at DESC, s.id DESC, ts.id DESC LIMIT 1
    ),
    reset_seen_at = (
      SELECT MAX(s.taken_at) FROM table_snapshots ts
      JOIN snapshots s ON s.id = ts.snapshot_id
      WHERE ts.table_id = tables.id AND ts.reset = 1
    );

  UPDATE tables
  SET observed_since = last_seen_at
  WHERE last_read_at IS NULL;

  CREATE TABLE connection_daily_m4 (
    connection TEXT NOT NULL REFERENCES connections(name),
    day TEXT NOT NULL,
    database_bytes INTEGER,
    used_bytes INTEGER,
    capacity_bytes INTEGER,
    capacity_source TEXT NOT NULL DEFAULT 'unknown'
      CHECK (capacity_source IN ('manual', 'node_exporter', 'unknown')),
    PRIMARY KEY (connection, day)
  );
  INSERT INTO connection_daily_m4
    (connection, day, database_bytes, used_bytes, capacity_bytes, capacity_source)
  SELECT
    c.connection, c.day, c.database_bytes, c.used_bytes, c.capacity_bytes,
    COALESCE((
      SELECT CASE
        WHEN s.capacity_source = 'manual' AND s.capacity_bytes IS NOT NULL THEN 'manual'
        WHEN s.capacity_source = 'node_exporter' AND s.capacity_bytes IS NOT NULL
             AND s.capacity_avail_bytes IS NOT NULL THEN 'node_exporter'
        ELSE 'unknown'
      END
      FROM snapshots s
      WHERE s.connection = c.connection AND s.ok = 1
        AND date(s.taken_at / 1000, 'unixepoch') = c.day
      ORDER BY s.taken_at DESC, s.id DESC LIMIT 1
    ), 'unknown')
  FROM connection_daily c;
  DROP TABLE connection_daily;
  ALTER TABLE connection_daily_m4 RENAME TO connection_daily;
  CREATE INDEX connection_daily_day ON connection_daily(day);
  `,
  // M6: MySQL activity can be unavailable (performance_schema off or missing
  // privileges). Periods without counters are not observation time.
  `
  ALTER TABLE tables ADD COLUMN activity_available INTEGER NOT NULL DEFAULT 1
    CHECK (activity_available IN (0, 1));
  ALTER TABLE tables ADD COLUMN unavailable_since INTEGER;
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
