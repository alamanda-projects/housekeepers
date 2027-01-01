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
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-rework-storage-"));
  dirs.push(dir);
  return openDatabase(join(dir, "housekeepers.db"));
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const GB = 1_000_000_000;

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
    databaseBytes?: number;
    capacitySource?: "manual" | "node_exporter" | "unknown";
    capacityBytes?: number | null;
    availBytes?: number | null;
  } = {},
): SnapshotInput {
  const reading: SourceReading = {
    takenAt,
    databaseBytes: options.databaseBytes ?? 10_000,
    statsResetAt: options.statsResetAt ?? null,
    startedAt: options.startedAt ?? null,
    readUnit: "scan",
    writeUnit: "row",
    warnings: [],
    tables,
  };
  const capacitySource = options.capacitySource ?? "manual";
  const capacityBytes =
    options.capacityBytes !== undefined
      ? options.capacityBytes
      : capacitySource === "manual"
        ? 100_000
        : capacitySource === "node_exporter"
          ? 500 * GB
          : null;
  const availBytes =
    options.availBytes !== undefined
      ? options.availBytes
      : capacitySource === "node_exporter" && capacityBytes !== null
        ? 160 * GB
        : null;
  return {
    connection: { name: "toko", type: options.type ?? "postgres" },
    takenAt,
    reading,
    errorCode: null,
    capacity: {
      source: capacitySource,
      capacityBytes,
      availBytes,
      status: null,
      mounts: null,
    },
  };
}

function tableDeltas(db: Database.Database) {
  return db
    .prepare(
      `SELECT ts.reads_delta AS readsDelta, ts.writes_delta AS writesDelta, ts.reset AS reset
       FROM table_snapshots ts
       JOIN snapshots s ON s.id = ts.snapshot_id
       JOIN tables t ON t.id = ts.table_id
       WHERE t.name = 'orders'
       ORDER BY s.taken_at ASC, ts.id ASC`,
    )
    .all() as Array<{ readsDelta: number | null; writesDelta: number | null; reset: number }>;
}

describe("perbaikan riwayat M4-R1, R2, R4, R6", () => {
  it("M4-R1 waktu baca yang diingat bukan lagi dari sumber bila snapshot terakhir tidak memberikannya", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    const oldRead = t0 - 100 * DAY;
    saveSnapshot(
      db,
      makeInput(t0, [table({ readsTotal: 100, lastReadAt: oldRead })], { statsResetAt: null }),
    );
    const t1 = t0 + 3 * DAY;
    saveSnapshot(
      db,
      makeInput(t1, [table({ readsTotal: 0, lastReadAt: null })], {
        statsResetAt: t1 - DAY,
      }),
    );

    const row = db
      .prepare(
        "SELECT observed_since, last_read_at, last_read_source FROM tables WHERE name = 'orders'",
      )
      .get() as {
      observed_since: number;
      last_read_at: number | null;
      last_read_source: string | null;
    };
    expect(row.last_read_at).toBe(oldRead);
    expect(row.last_read_source).not.toBe("source");
    expect(row.observed_since).toBe(t1);
    const status = computeStatus(
      {
        lastReadAt: row.last_read_at,
        lastReadSource:
          row.last_read_source === "source" || row.last_read_source === "delta"
            ? row.last_read_source
            : null,
        observedSince: row.observed_since,
      },
      t1 + 60_000,
      { activeDays: 7, idleDays: 90 },
    );
    expect(status.kind).not.toBe("noReads");
    expect(status.kind).toBe("notEnoughData");
    db.close();
  });

  it("M4-R2 table yang hilang dari snapshot lalu muncul dibandingkan dengan snapshot terakhir yang memuatnya", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ readsTotal: 100, sourceId: "A" })]));
    saveSnapshot(db, makeInput(t0 + 3_600_000, []));
    saveSnapshot(
      db,
      makeInput(t0 + 7_200_000, [table({ readsTotal: 105, sourceId: "A" })]),
    );
    expect(tableDeltas(db)).toEqual([
      { readsDelta: null, writesDelta: null, reset: 0 },
      { readsDelta: 5, writesDelta: 0, reset: 0 },
    ]);
    db.close();
  });

  it("M4-R2 setelah rincian lama dibersihkan, reset sourceId dan jeda >24 jam memajukan observed_since", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ readsTotal: 100, sourceId: "A" })]));
    saveSnapshot(db, makeInput(t0 + 3_600_000, []));
    const later = t0 + 10 * DAY;
    saveSnapshot(
      db,
      makeInput(later, [table({ readsTotal: 5, sourceId: "B" })]),
    );
    expect(tableDeltas(db)).toEqual([
      { readsDelta: 5, writesDelta: 0, reset: 1 },
    ]);
    const row = db
      .prepare("SELECT observed_since FROM tables WHERE name = 'orders'")
      .get() as { observed_since: number };
    expect(row.observed_since).toBe(later);
    db.close();
  });

  it("M4-R2 penghitung yang tidak bisa dibandingkan setelah jeda >24 jam memajukan observed_since", () => {
    const db = tempDb();
    const t0 = 1_800_000_000_000;
    saveSnapshot(db, makeInput(t0, [table({ readsTotal: 100, sourceId: "A" })]));
    saveSnapshot(db, makeInput(t0 + 3_600_000, []));
    const later = t0 + 2 * DAY;
    saveSnapshot(
      db,
      makeInput(later, [table({ readsTotal: null, sourceId: "A" })]),
    );
    const row = db
      .prepare("SELECT observed_since FROM tables WHERE name = 'orders'")
      .get() as { observed_since: number };
    expect(row.observed_since).toBe(later);
    expect(tableDeltas(db)[0]).toEqual({
      readsDelta: null,
      writesDelta: null,
      reset: 0,
    });
    db.close();
  });

  it("M4-R4 selisih harian yang tidak diketahui disimpan null, lalu dijumlah saat diketahui", () => {
    const db = tempDb();
    const day = Date.UTC(2027, 0, 10, 0, 0, 0);
    saveSnapshot(db, makeInput(day, [table({ readsTotal: 100, writesTotal: 10 })]));
    expect(
      db
        .prepare("SELECT day, reads_delta, writes_delta FROM table_daily")
        .all(),
    ).toEqual([{ day: "2027-01-10", reads_delta: null, writes_delta: null }]);

    saveSnapshot(
      db,
      makeInput(day + 3_600_000, [table({ readsTotal: 130, writesTotal: 15 })]),
    );
    expect(
      db
        .prepare("SELECT day, reads_delta, writes_delta FROM table_daily")
        .all(),
    ).toEqual([{ day: "2027-01-10", reads_delta: 30, writes_delta: 5 }]);
    db.close();
  });

  it("M4-R6 sumber kapasitas disimpan di ringkasan harian, kegagalan node_exporter menjadi unknown", () => {
    const db = tempDb();
    const t0 = Date.UTC(2027, 0, 10, 0, 0, 0);
    saveSnapshot(
      db,
      makeInput(t0, [table()], {
        capacitySource: "node_exporter",
        capacityBytes: 500 * GB,
        availBytes: 160 * GB,
      }),
    );
    saveSnapshot(
      db,
      makeInput(t0 + DAY, [table()], {
        capacitySource: "node_exporter",
        capacityBytes: null,
        availBytes: null,
      }),
    );
    saveSnapshot(
      db,
      makeInput(t0 + 2 * DAY, [table()], {
        capacitySource: "manual",
        capacityBytes: 500 * GB,
        availBytes: null,
      }),
    );
    expect(
      db
        .prepare("SELECT day, capacity_source FROM connection_daily ORDER BY day")
        .all(),
    ).toEqual([
      { day: "2027-01-10", capacity_source: "node_exporter" },
      { day: "2027-01-11", capacity_source: "unknown" },
      { day: "2027-01-12", capacity_source: "manual" },
    ]);
    db.close();
  });
});
