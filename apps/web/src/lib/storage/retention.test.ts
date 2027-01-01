import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { SourceReading, TableReading } from "../connectors/types";
import { openDatabase } from "./db";
import { saveSnapshot, type SnapshotInput } from "./snapshots";

const DAY = 86_400_000;
const dirs: string[] = [];

function tempDb(): Database.Database {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-retention-"));
  dirs.push(dir);
  return openDatabase(join(dir, "housekeepers.db"));
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function table(overrides: Partial<TableReading> = {}): TableReading {
  return {
    schema: "sales",
    name: "orders",
    sourceId: "A",
    kind: "table",
    partitions: 0,
    dataBytes: 1000,
    indexBytes: 0,
    rowEstimate: 10,
    readsTotal: 0,
    writesTotal: 0,
    lastReadAt: null,
    ...overrides,
  };
}

function okInput(takenAt: number, tables: TableReading[] = [table()]): SnapshotInput {
  const reading: SourceReading = {
    takenAt,
    databaseBytes: 10_000,
    statsResetAt: null,
    startedAt: null,
    readUnit: "scan",
    writeUnit: "row",
    warnings: [],
    tables,
  };
  return {
    connection: { name: "toko", type: "postgres" },
    takenAt,
    reading,
    errorCode: null,
    capacity: {
      source: "manual",
      capacityBytes: 100_000,
      availBytes: null,
      status: null,
      mounts: null,
    },
  };
}

function failInput(takenAt: number): SnapshotInput {
  return {
    connection: { name: "toko", type: "postgres" },
    takenAt,
    reading: null,
    errorCode: "UNREACHABLE",
    capacity: { source: "unknown", capacityBytes: null, availBytes: null, status: null, mounts: null },
  };
}

describe("ringkasan harian dan pembersihan (M4-L3)", () => {
  it("M4-L3 table_daily menjumlahkan selisih baca dan tulis per hari UTC", () => {
    const db = tempDb();
    const base = Date.UTC(2027, 0, 10, 0, 0, 0);
    saveSnapshot(db, okInput(base, [table({ readsTotal: 100, writesTotal: 10 })]));
    saveSnapshot(db, okInput(base + 3_600_000, [table({ readsTotal: 130, writesTotal: 15 })]));
    saveSnapshot(db, okInput(base + 7_200_000, [table({ readsTotal: 131, writesTotal: 15 })]));
    saveSnapshot(db, okInput(base + DAY, [table({ readsTotal: 135, writesTotal: 20 })]));
    saveSnapshot(
      db,
      okInput(base + 2 * DAY, [table({ readsTotal: 2, writesTotal: 1 })], ),
    );

    const rows = db
      .prepare(
        `SELECT day, last_size_bytes, reads_delta, writes_delta
         FROM table_daily ORDER BY day`,
      )
      .all();
    expect(rows).toEqual([
      { day: "2027-01-10", last_size_bytes: 1000, reads_delta: 31, writes_delta: 5 },
      { day: "2027-01-11", last_size_bytes: 1000, reads_delta: 4, writes_delta: 5 },
      // Reset on 2027-01-12: the day's read delta is the current value after reset.
      { day: "2027-01-12", last_size_bytes: 1000, reads_delta: 2, writes_delta: 1 },
    ]);

    const connectionDaily = db
      .prepare("SELECT day, used_bytes FROM connection_daily ORDER BY day")
      .all() as Array<{ day: string; used_bytes: number }>;
    expect(connectionDaily.map((row) => row.day)).toEqual([
      "2027-01-10",
      "2027-01-11",
      "2027-01-12",
    ]);
    db.close();
  });

  it("M4-L3 rincian lebih dari 7 hari dihapus, tetapi snapshot berhasil terakhir tiap koneksi tetap ada", () => {
    const db = tempDb();
    const t0 = Date.UTC(2027, 0, 1, 0, 0, 0);
    saveSnapshot(db, okInput(t0));
    saveSnapshot(db, failInput(t0 + 10 * DAY));

    const kept = db
      .prepare("SELECT taken_at, ok FROM snapshots ORDER BY taken_at")
      .all();
    expect(kept).toEqual([
      { taken_at: t0, ok: 1 },
      { taken_at: t0 + 10 * DAY, ok: 0 },
    ]);
    expect(
      db
        .prepare(
          `SELECT count(*) AS n FROM table_snapshots ts
           JOIN snapshots s ON s.id = ts.snapshot_id WHERE s.taken_at = ?`,
        )
        .get(t0),
    ).toEqual({ n: 1 });

    const t20 = t0 + 20 * DAY;
    saveSnapshot(db, okInput(t20));
    expect(db.prepare("SELECT taken_at, ok FROM snapshots ORDER BY taken_at").all()).toEqual([
      { taken_at: t20, ok: 1 },
    ]);
    db.close();
  });

  it("M4-L3 harian 400 hari disimpan, selisih harian lebih tua dihapus", () => {
    const db = tempDb();
    const t0 = Date.UTC(2026, 0, 1, 0, 0, 0);
    saveSnapshot(db, okInput(t0, [table({ readsTotal: 1 })]));
    saveSnapshot(db, okInput(t0 + 100 * DAY, [table({ readsTotal: 2 })]));
    saveSnapshot(db, okInput(t0 + 401 * DAY, [table({ readsTotal: 3 })]));

    const days = (
      db.prepare("SELECT day FROM table_daily ORDER BY day").all() as Array<{ day: string }>
    ).map((row) => row.day);
    expect(days).toEqual([
      new Date(t0 + 100 * DAY).toISOString().slice(0, 10),
      new Date(t0 + 401 * DAY).toISOString().slice(0, 10),
    ]);
    const connectionDays = (
      db.prepare("SELECT day FROM connection_daily ORDER BY day").all() as Array<{ day: string }>
    ).map((row) => row.day);
    expect(connectionDays).toEqual(days);
    db.close();
  });
});
