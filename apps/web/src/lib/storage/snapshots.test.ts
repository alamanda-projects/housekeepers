import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { SourceReading } from "../connectors/types";
import { openDatabase } from "./db";
import { insertSnapshotRows, saveSnapshot, type SnapshotInput } from "./snapshots";

const dirs: string[] = [];
const webRoot = fileURLToPath(new URL("../../../", import.meta.url));

function tempDb(): { file: string; db: Database.Database } {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-snapshot-"));
  dirs.push(dir);
  const file = join(dir, "housekeepers.db");
  return { file, db: openDatabase(file) };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const reading: SourceReading = {
  takenAt: 1_800_000_000_000,
  databaseBytes: 312_000_000_000,
  statsResetAt: 1_700_000_000_000,
  startedAt: 1_600_000_000_000,
  readUnit: "scan",
  writeUnit: "row",
  warnings: [],
  tables: [
    {
      schema: "sales",
      name: "orders",
      sourceId: "12345",
      kind: "table",
      partitions: 0,
      dataBytes: 96_000_000_000,
      indexBytes: 4_000_000_000,
      rowEstimate: 1234,
      readsTotal: 10,
      writesTotal: 20,
      lastReadAt: 1_799_000_000_000,
    },
    {
      schema: "sales",
      name: "events",
      sourceId: "12346",
      kind: "partitioned",
      partitions: 2,
      dataBytes: 20_000_000_000,
      indexBytes: 1_000_000_000,
      rowEstimate: null,
      readsTotal: 0,
      writesTotal: 5,
      lastReadAt: null,
    },
  ],
};

const input: SnapshotInput = {
  connection: { name: "toko", type: "postgres" },
  takenAt: 1_800_000_000_000,
  reading,
  errorCode: null,
  capacity: {
    source: "manual",
    capacityBytes: 500_000_000_000,
    availBytes: null,
    status: null,
    mounts: null,
  },
};

describe("penulisan snapshot SQLite", () => {
  it("M1-L5 menulis snapshot, table, table_snapshots, dan ringkasan harian", () => {
    const { db } = tempDb();
    const id = saveSnapshot(db, input);

    expect(db.prepare("SELECT * FROM snapshots WHERE id = ?").get(id)).toMatchObject({
      connection: "toko",
      taken_at: 1_800_000_000_000,
      ok: 1,
      error_code: null,
      database_bytes: 312_000_000_000,
      capacity_bytes: 500_000_000_000,
      capacity_source: "manual",
      stats_reset_at: 1_700_000_000_000,
      started_at: 1_600_000_000_000,
    });
    expect(db.prepare("SELECT name, type FROM connections").all()).toEqual([
      { name: "toko", type: "postgres" },
    ]);

    const tables = db
      .prepare(
        `SELECT schema, name, kind, source_id, partitions FROM tables t
         JOIN table_snapshots ts ON ts.table_id = t.id
         WHERE ts.snapshot_id = ? ORDER BY name`,
      )
      .all(id);
    expect(tables).toEqual([
      {
        schema: "sales",
        name: "events",
        kind: "partitioned",
        source_id: "12346",
        partitions: 2,
      },
      {
        schema: "sales",
        name: "orders",
        kind: "table",
        source_id: "12345",
        partitions: 0,
      },
    ]);

    const snapshotsRows = db
      .prepare(
        `SELECT t.name, ts.data_bytes, ts.index_bytes, ts.row_estimate,
                ts.reads_total, ts.writes_total, ts.reads_delta, ts.writes_delta
         FROM table_snapshots ts JOIN tables t ON t.id = ts.table_id
         WHERE ts.snapshot_id = ? ORDER BY t.name`,
      )
      .all(id);
    expect(snapshotsRows).toEqual([
      {
        name: "events",
        data_bytes: 20_000_000_000,
        index_bytes: 1_000_000_000,
        row_estimate: null,
        reads_total: 0,
        writes_total: 5,
        reads_delta: null,
        writes_delta: null,
      },
      {
        name: "orders",
        data_bytes: 96_000_000_000,
        index_bytes: 4_000_000_000,
        row_estimate: 1234,
        reads_total: 10,
        writes_total: 20,
        reads_delta: null,
        writes_delta: null,
      },
    ]);

    const daily = db
      .prepare(
        `SELECT t.name, d.day, d.last_size_bytes, d.reads_delta, d.writes_delta
         FROM table_daily d JOIN tables t ON t.id = d.table_id ORDER BY t.name`,
      )
      .all();
    expect(daily).toEqual([
      {
        name: "events",
        day: "2027-01-15",
        last_size_bytes: 21_000_000_000,
        reads_delta: null,
        writes_delta: null,
      },
      {
        name: "orders",
        day: "2027-01-15",
        last_size_bytes: 100_000_000_000,
        reads_delta: null,
        writes_delta: null,
      },
    ]);

    expect(db.prepare("SELECT * FROM connection_daily").get()).toMatchObject({
      connection: "toko",
      day: "2027-01-15",
      database_bytes: 312_000_000_000,
      used_bytes: 312_000_000_000,
      capacity_bytes: 500_000_000_000,
    });
    db.close();
  });

  it("M1-R2 connection_daily.capacity_bytes menyimpan kapasitas sebenarnya, bukan kotak luar", () => {
    const unknown = tempDb();
    saveSnapshot(unknown.db, {
      ...input,
      capacity: {
        source: "unknown",
        capacityBytes: null,
        availBytes: null,
        status: null,
        mounts: null,
      },
    });
    expect(
      unknown.db
        .prepare("SELECT database_bytes, capacity_bytes FROM connection_daily")
        .get(),
    ).toEqual({ database_bytes: 312_000_000_000, capacity_bytes: null });
    unknown.db.close();

    const exceeded = tempDb();
    saveSnapshot(exceeded.db, {
      ...input,
      capacity: {
        source: "manual",
        capacityBytes: 300_000_000_000,
        availBytes: null,
        status: null,
        mounts: null,
      },
    });
    expect(
      exceeded.db
        .prepare("SELECT database_bytes, used_bytes, capacity_bytes FROM connection_daily")
        .get(),
    ).toEqual({
      database_bytes: 312_000_000_000,
      used_bytes: 312_000_000_000,
      capacity_bytes: 300_000_000_000,
    });
    exceeded.db.close();
  });

  it("M1-L5 snapshot berikutnya mempertahankan first_seen_at dan observed_since", () => {
    const { db } = tempDb();
    saveSnapshot(db, input);
    const second = saveSnapshot(db, {
      ...input,
      takenAt: 1_800_000_600_000,
      reading: { ...reading, takenAt: 1_800_000_600_000 },
    });
    expect(second).toBeGreaterThan(0);

    const rows = db
      .prepare(
        `SELECT name, first_seen_at, observed_since, last_seen_at, last_read_at, last_read_source
         FROM tables ORDER BY name`,
      )
      .all();
    expect(rows).toEqual([
      {
        name: "events",
        first_seen_at: 1_800_000_000_000,
        observed_since: 1_800_000_000_000,
        last_seen_at: 1_800_000_600_000,
        last_read_at: null,
        last_read_source: null,
      },
      {
        name: "orders",
        first_seen_at: 1_800_000_000_000,
        observed_since: 1_800_000_000_000,
        last_seen_at: 1_800_000_600_000,
        last_read_at: 1_799_000_000_000,
        last_read_source: "source",
      },
    ]);
    expect(db.prepare("SELECT count(*) AS n FROM table_snapshots").get()).toEqual({ n: 4 });
    db.close();
  });

  it("M1-L5 snapshot gagal dicatat tanpa menghapus table lama", () => {
    const { db } = tempDb();
    saveSnapshot(db, input);
    const failedId = saveSnapshot(db, {
      connection: { name: "toko", type: "postgres" },
      takenAt: 1_800_000_600_000,
      reading: null,
      errorCode: "AUTH_FAILED",
      capacity: {
        source: "unknown",
        capacityBytes: null,
        availBytes: null,
        status: null,
        mounts: null,
      },
    });

    expect(db.prepare("SELECT * FROM snapshots WHERE id = ?").get(failedId)).toMatchObject({
      ok: 0,
      error_code: "AUTH_FAILED",
      database_bytes: null,
      capacity_bytes: null,
    });
    expect(db.prepare("SELECT count(*) AS n FROM tables").get()).toEqual({ n: 2 });
    expect(db.prepare("SELECT count(*) AS n FROM table_snapshots").get()).toEqual({ n: 2 });
    db.close();
  });

  it("M1-N8 proses dibunuh paksa saat menulis tidak meninggalkan snapshot setengah jadi", () => {
    const { file, db } = tempDb();
    saveSnapshot(db, input);
    const before = {
      snapshots: (db.prepare("SELECT count(*) AS n FROM snapshots").get() as { n: number }).n,
      tables: (db.prepare("SELECT count(*) AS n FROM tables").get() as { n: number }).n,
      tableSnapshots: (
        db.prepare("SELECT count(*) AS n FROM table_snapshots").get() as { n: number }
      ).n,
    };
    db.close();

    const moduleHref = pathToFileURL(join(webRoot, "src/lib/storage/snapshots.ts")).href;
    const dbHref = pathToFileURL(join(webRoot, "src/lib/storage/db.ts")).href;
    const childInput: SnapshotInput = {
      connection: { name: "toko", type: "postgres" },
      takenAt: 1_800_001_200_000,
      reading: {
        ...reading,
        takenAt: 1_800_001_200_000,
        tables: [
          ...reading.tables,
          {
            schema: "crm",
            name: "customers",
            sourceId: "99",
            kind: "table",
            partitions: 0,
            dataBytes: 1,
            indexBytes: 1,
            rowEstimate: 1,
            readsTotal: 0,
            writesTotal: 0,
            lastReadAt: null,
          },
        ],
      },
      errorCode: null,
      capacity: input.capacity,
    };
    const code = `
      import { openDatabase } from ${JSON.stringify(dbHref)};
      import { insertSnapshotRows } from ${JSON.stringify(moduleHref)};
      const db = openDatabase(${JSON.stringify(file)});
      db.exec("BEGIN IMMEDIATE");
      insertSnapshotRows(db, ${JSON.stringify(childInput)});
      process.kill(process.pid, "SIGKILL");
    `;
    const child = spawnSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", code],
      { cwd: webRoot, encoding: "utf8" },
    );
    expect(child.signal, `status=${child.status} stderr=${child.stderr} stdout=${child.stdout}`).toBe(
      "SIGKILL",
    );

    const reopened = openDatabase(file);
    expect(reopened.prepare("SELECT count(*) AS n FROM snapshots").get()).toEqual({
      n: before.snapshots,
    });
    expect(reopened.prepare("SELECT count(*) AS n FROM tables").get()).toEqual({
      n: before.tables,
    });
    expect(reopened.prepare("SELECT count(*) AS n FROM table_snapshots").get()).toEqual({
      n: before.tableSnapshots,
    });
    expect(reopened.prepare("SELECT count(*) AS n FROM tables WHERE name = 'customers'").get()).toEqual({
      n: 0,
    });
    reopened.close();
  });

  it("M1-L5 insertSnapshotRows tidak boleh dipakai tanpa kode error saat gagal", () => {
    const { db } = tempDb();
    expect(() =>
      insertSnapshotRows(db, { ...input, reading: null, errorCode: null }),
    ).toThrow();
    db.close();
  });

  it("M1-L5 database SQLite tidak memuat URL atau rahasia koneksi", () => {
    const { file, db } = tempDb();
    saveSnapshot(db, input);
    db.close();
    const bytes = readFileSync(file);
    expect(bytes.includes(Buffer.from("postgresql://"))).toBe(false);
    expect(bytes.includes(Buffer.from("password"))).toBe(false);
  });
});
