import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { SourceReading, TableReading } from "../connectors/types";
import { computeStatus } from "../history/status";
import { openDatabase } from "./db";
import { saveSnapshot, type SnapshotInput } from "./snapshots";

const DAY = 86_400_000;
const dirs: string[] = [];

function tempDb(): Database.Database {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-history-"));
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
    readsTotal: 100,
    writesTotal: 0,
    lastReadAt: null,
    ...overrides,
  };
}

function makeInput(
  takenAt: number,
  tables: TableReading[],
  options: {
    statsResetAt?: number | null;
    startedAt?: number | null;
    type?: "postgres" | "mysql";
    connection?: string;
  } = {},
): SnapshotInput {
  const reading: SourceReading = {
    takenAt,
    databaseBytes: 10_000,
    statsResetAt: options.statsResetAt ?? null,
    startedAt: options.startedAt ?? null,
    readUnit: "scan",
    writeUnit: "row",
    warnings: [],
    tables,
  };
  return {
    connection: { name: options.connection ?? "toko", type: options.type ?? "postgres" },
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

function deltas(db: Database.Database) {
  return db
    .prepare(
      `SELECT ts.reads_delta AS readsDelta, ts.writes_delta AS writesDelta, ts.reset AS reset
       FROM table_snapshots ts JOIN snapshots s ON s.id = ts.snapshot_id
       ORDER BY s.id ASC, ts.id ASC`,
    )
    .all() as Array<{ readsDelta: number | null; writesDelta: number | null; reset: number }>;
}

describe("riwayat penghitung (M4-L1)", () => {
  it("M4-P1 D1 selisih penghitung baca dan reset persis, jumlah 85", () => {
    const db = tempDb();
    const start = 1_800_000_000_000;
    const values: Array<{ value: number; sourceId: string }> = [
      { value: 100, sourceId: "A" },
      { value: 130, sourceId: "A" },
      { value: 130, sourceId: "A" },
      { value: 5, sourceId: "A" },
      { value: 5, sourceId: "A" },
      { value: 50, sourceId: "B" },
    ];
    values.forEach((entry, index) => {
      saveSnapshot(db, makeInput(start + index * 3_600_000, [table({ readsTotal: entry.value, sourceId: entry.sourceId })]));
    });

    const rows = deltas(db);
    expect(rows.map((row) => [row.readsDelta, row.reset])).toEqual([
      [null, 0],
      [30, 0],
      [0, 0],
      [5, 1],
      [0, 0],
      [50, 1],
    ]);
    const sum = rows.reduce((total, row) => total + (row.readsDelta ?? 0), 0);
    expect(sum).toBe(85);
    db.close();
  });

  it("M4-N1 statistik direset di antara snapshot tidak menghasilkan selisih negatif dan reset tercatat", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ readsTotal: 100, writesTotal: 50 })], { statsResetAt: null }));
    saveSnapshot(
      db,
      makeInput(t0 + 3_600_000, [table({ readsTotal: 5, writesTotal: 2 })], { statsResetAt: t0 + 3_000_000 }),
    );
    saveSnapshot(
      db,
      makeInput(t0 + 7_200_000, [table({ readsTotal: 8, writesTotal: 4 })], { statsResetAt: t0 + 3_000_000 }),
    );
    saveSnapshot(
      db,
      makeInput(t0 + 10_800_000, [table({ readsTotal: 2, writesTotal: 1 })], { statsResetAt: t0 + 3_000_000 }),
    );

    const rows = deltas(db);
    expect(rows).toEqual([
      { readsDelta: null, writesDelta: null, reset: 0 },
      { readsDelta: 5, writesDelta: 2, reset: 1 },
      { readsDelta: 3, writesDelta: 2, reset: 0 },
      { readsDelta: 2, writesDelta: 1, reset: 1 },
    ]);
    for (const row of rows) {
      expect(row.readsDelta === null || row.readsDelta >= 0).toBe(true);
      expect(row.writesDelta === null || row.writesDelta >= 0).toBe(true);
    }
    db.close();
  });

  it("M4-N3 table dibuat ulang dengan nama yang sama: riwayat berlanjut dan penghitung dianggap reset", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ sourceId: "oid-1", readsTotal: 100 })]));
    const firstTableId = (db.prepare("SELECT id FROM tables").get() as { id: number }).id;
    saveSnapshot(
      db,
      makeInput(t0 + 3_600_000, [table({ sourceId: "oid-2", readsTotal: 1 })]),
    );

    const tables = db.prepare("SELECT id, first_seen_at, observed_since FROM tables").all() as Array<{
      id: number;
      first_seen_at: number;
      observed_since: number;
    }>;
    expect(tables).toEqual([{ id: firstTableId, first_seen_at: t0, observed_since: t0 }]);
    expect(deltas(db).map((row) => [row.readsDelta, row.reset])).toEqual([
      [null, 0],
      [1, 1],
    ]);
    expect(
      db
        .prepare("SELECT count(*) AS n FROM table_snapshots WHERE table_id = ?")
        .get(firstTableId),
    ).toEqual({ n: 2 });
    db.close();
  });

  it("M4-N2 aplikasi mati 3 hari dan ada reset: observed_since maju; tanpa reset tidak maju", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ readsTotal: 100, name: "orders" })], { statsResetAt: null }));
    saveSnapshot(
      db,
      makeInput(t0 + 3 * DAY, [table({ readsTotal: 0, name: "orders" })], {
        statsResetAt: t0 + 2 * DAY,
      }),
    );
    // Second table stays unchanged without any reset.
    saveSnapshot(
      db,
      makeInput(t0 + 3 * DAY + 1000, [table({ readsTotal: 0, name: "orders" })], {
        statsResetAt: t0 + 2 * DAY,
      }),
    );

    const observed = db
      .prepare("SELECT observed_since, last_read_at, last_read_source FROM tables WHERE name = 'orders'")
      .get() as {
      observed_since: number;
      last_read_at: number | null;
      last_read_source: string | null;
    };
    expect(observed.observed_since).toBe(t0 + 3 * DAY);
    const status = computeStatus(
      {
        lastReadAt: observed.last_read_at,
        lastReadSource:
          observed.last_read_source === "source" || observed.last_read_source === "delta"
            ? observed.last_read_source
            : null,
        observedSince: observed.observed_since,
      },
      t0 + 3 * DAY + 60_000,
      { activeDays: 7, idleDays: 90 },
    );
    expect(status.kind).not.toBe("noReads");
    db.close();

    const db2 = tempDb();
    saveSnapshot(db2, makeInput(t0, [table({ readsTotal: 100 })], { statsResetAt: null }));
    saveSnapshot(
      db2,
      makeInput(t0 + 3 * DAY, [table({ readsTotal: 120 })], { statsResetAt: null }),
    );
    const observed2 = db2
      .prepare("SELECT observed_since FROM tables")
      .get() as { observed_since: number };
    expect(observed2.observed_since).toBe(t0);
    const row = deltas(db2)[1];
    expect(row).toEqual({ readsDelta: 20, writesDelta: 0, reset: 0 });
    db2.close();
  });

  it("M4-L1 startedAt berubah pada MySQL dianggap reset, pada PostgreSQL tidak", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(
      db,
      makeInput(t0, [table({ readsTotal: 100 })], { type: "mysql", startedAt: 1000 }),
    );
    saveSnapshot(
      db,
      makeInput(t0 + 3_600_000, [table({ readsTotal: 110 })], { type: "mysql", startedAt: 2000 }),
    );
    expect(deltas(db)[1]).toEqual({ readsDelta: 110, writesDelta: 0, reset: 1 });

    const pg = tempDb();
    saveSnapshot(pg, makeInput(t0, [table({ readsTotal: 100 })], { startedAt: 1000 }));
    saveSnapshot(
      pg,
      makeInput(t0 + 3_600_000, [table({ readsTotal: 110 })], { startedAt: 2000 }),
    );
    expect(deltas(pg)[1]).toEqual({ readsDelta: 10, writesDelta: 0, reset: 0 });
    db.close();
    pg.close();
  });

  it("M4-N5 snapshot gagal di tengah tidak membuat table dianggap hilang", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ name: "orders" }), table({ name: "items" })]));
    saveSnapshot(db, {
      connection: { name: "toko", type: "postgres" },
      takenAt: t0 + 3_600_000,
      reading: null,
      errorCode: "UNREACHABLE",
      capacity: {
        source: "unknown",
        capacityBytes: null,
        availBytes: null,
        status: null,
        mounts: null,
      },
    });

    const latestSuccess = db
      .prepare(
        `SELECT id FROM snapshots WHERE connection = 'toko' AND ok = 1
         ORDER BY taken_at DESC, id DESC LIMIT 1`,
      )
      .get() as { id: number };
    const liveTables = db
      .prepare(
        `SELECT t.name FROM table_snapshots ts JOIN tables t ON t.id = ts.table_id
         WHERE ts.snapshot_id = ? ORDER BY t.name`,
      )
      .all(latestSuccess.id) as Array<{ name: string }>;
    expect(liveTables.map((row) => row.name)).toEqual(["items", "orders"]);
    expect(db.prepare("SELECT count(*) AS n FROM tables").get()).toEqual({ n: 2 });
    db.close();
  });

  it("M4-L1 nilai sebelumnya null menghasilkan selisih null, bukan 0", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ readsTotal: null, writesTotal: null })]));
    saveSnapshot(
      db,
      makeInput(t0 + 3_600_000, [table({ readsTotal: 10, writesTotal: null })]),
    );
    expect(deltas(db)).toEqual([
      { readsDelta: null, writesDelta: null, reset: 0 },
      { readsDelta: null, writesDelta: null, reset: 0 },
    ]);
    db.close();
  });

  it("M4-L1 last_read_at dari sumber diutamakan; tanpa sumber memakai waktu snapshot selisih baca > 0", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ readsTotal: 10, lastReadAt: t0 - 5000 })]));
    saveSnapshot(db, makeInput(t0 + 3_600_000, [table({ readsTotal: 10, lastReadAt: null })]));
    saveSnapshot(db, makeInput(t0 + 7_200_000, [table({ readsTotal: 13, lastReadAt: null })]));
    saveSnapshot(db, makeInput(t0 + 10_800_000, [table({ readsTotal: 13, lastReadAt: null })]));
    const row = db
      .prepare("SELECT last_read_at, last_read_source FROM tables")
      .get() as { last_read_at: number | null; last_read_source: string | null };
    expect(row).toEqual({
      last_read_at: t0 + 7_200_000,
      last_read_source: "delta",
    });

    const db2 = tempDb();
    saveSnapshot(db2, makeInput(t0, [table({ readsTotal: 10, lastReadAt: null })], {}));
    saveSnapshot(
      db2,
      makeInput(t0 + 3_600_000, [table({ readsTotal: 12, lastReadAt: t0 + 3_000_000 })]),
    );
    expect(
      db2.prepare("SELECT last_read_at, last_read_source FROM tables").get(),
    ).toEqual({ last_read_at: t0 + 3_000_000, last_read_source: "source" });
    db.close();
    db2.close();
  });
});
