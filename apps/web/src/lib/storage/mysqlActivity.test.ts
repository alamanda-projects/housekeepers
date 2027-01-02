import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { TableReading } from "../connectors/types";
import { parseConfigText } from "../config/config";
import { getConnectionOverview } from "../app-data";
import { computeStatus } from "../history/status";
import { openDatabase } from "./db";
import { saveSnapshot, type SnapshotInput } from "./snapshots";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const dirs: string[] = [];

function tempDb(): Database.Database {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-mysql-activity-"));
  dirs.push(dir);
  return openDatabase(join(dir, "housekeepers.db"));
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const config = parseConfigText(
  `connections:
  - name: erp
    type: mysql
    url: \${ERP_URL}
    capacity: 500GB
`,
  { ERP_URL: "mysql://ro:pass@127.0.0.1:1/" },
);

function table(readsTotal: number | null, writesTotal: number | null): TableReading {
  return {
    schema: "sales",
    name: "orders",
    sourceId: null,
    kind: "table",
    partitions: 0,
    dataBytes: 1000,
    indexBytes: 0,
    rowEstimate: 10,
    readsTotal,
    writesTotal,
    lastReadAt: null,
  };
}

function input(
  takenAt: number,
  readsTotal: number | null,
  options: { startedAt?: number | null } = {},
): SnapshotInput {
  return {
    connection: { name: "erp", type: "mysql" },
    takenAt,
    reading: {
      takenAt,
      databaseBytes: 2000,
      statsResetAt: null,
      startedAt: options.startedAt ?? 1000,
      readUnit: "row",
      writeUnit: "row",
      warnings: [],
      tables: [table(readsTotal, readsTotal === null ? null : 0)],
    },
    errorCode: null,
    capacity: {
      source: "manual",
      capacityBytes: 500_000,
      availBytes: null,
      status: null,
      mounts: null,
    },
  };
}

function statusOf(db: Database.Database) {
  return getConnectionOverview(db, config, "erp")?.tables[0];
}

describe("M6-L2 masa tanpa penghitung bukan masa pengamatan", () => {
  it("M6-L2 120 hari tanpa penghitung tetap belum cukup data, bukan tidak terlihat dipakai", () => {
    const db = tempDb();
    const t0 = Date.UTC(2027, 0, 1);
    for (let step = 0; step <= 120 * 2; step += 1) {
      saveSnapshot(db, input(t0 + step * 12 * HOUR, null));
    }
    const row = statusOf(db);
    expect(row?.activityAvailable).toBe(false);
    expect(row?.status.kind).toBe("notEnoughData");
    expect(row?.status.kind).not.toBe("noReads");
    expect(
      computeStatus(
        {
          lastReadAt: null,
          lastReadSource: null,
          observedSince: t0,
          activityAvailable: false,
        },
        t0 + 120 * DAY,
        { activeDays: 7, idleDays: 90 },
      ).kind,
    ).toBe("notEnoughData");
    db.close();
  });

  it("M6-L2 jeda tanpa penghitung sampai 24 jam tidak menghapus masa pengamatan sebelumnya", () => {
    const db = tempDb();
    const t0 = Date.UTC(2027, 0, 1);
    saveSnapshot(db, input(t0, 100));
    saveSnapshot(db, input(t0 + 1 * HOUR, null));
    saveSnapshot(db, input(t0 + 2 * HOUR, 105));
    const row = db
      .prepare("SELECT observed_since, activity_available, unavailable_since FROM tables")
      .get() as {
      observed_since: number;
      activity_available: number;
      unavailable_since: number | null;
    };
    expect(row).toEqual({
      observed_since: t0,
      activity_available: 1,
      unavailable_since: null,
    });
    db.close();
  });

  it("M6-R11 jeda lebih dari 24 jam dihitung dari snapshot terakhir yang punya penghitung", () => {
    const db = tempDb();
    const t0 = Date.UTC(2027, 0, 1);
    saveSnapshot(db, input(t0, 100));
    saveSnapshot(db, input(t0 + 12 * HOUR, null));
    const tReturn = t0 + 36 * HOUR;
    saveSnapshot(db, input(tReturn, 100));
    const row = db
      .prepare("SELECT observed_since, activity_available, unavailable_since FROM tables")
      .get() as {
      observed_since: number;
      activity_available: number;
      unavailable_since: number | null;
    };
    expect(row).toEqual({
      observed_since: tReturn,
      activity_available: 1,
      unavailable_since: null,
    });
    db.close();
  });

  it("M6-R11 jeda tepat 24 jam sejak snapshot terakhir yang punya penghitung tetap mempertahankan pengamatan", () => {
    const db = tempDb();
    const t0 = Date.UTC(2027, 0, 1);
    saveSnapshot(db, input(t0, 100));
    saveSnapshot(db, input(t0 + 12 * HOUR, null));
    const tReturn = t0 + 24 * HOUR;
    saveSnapshot(db, input(tReturn, 100));
    const row = db
      .prepare("SELECT observed_since, activity_available, unavailable_since FROM tables")
      .get() as {
      observed_since: number;
      activity_available: number;
      unavailable_since: number | null;
    };
    expect(row).toEqual({
      observed_since: t0,
      activity_available: 1,
      unavailable_since: null,
    });
    db.close();
  });

  it("M6-L2 masa tanpa penghitung lebih dari 24 jam tidak ikut dihitung sesudah menyala lagi", () => {
    const db = tempDb();
    const t0 = Date.UTC(2027, 0, 1);
    saveSnapshot(db, input(t0, 100));
    for (let step = 1; step <= 10; step += 1) {
      saveSnapshot(db, input(t0 + step * 12 * HOUR, null));
    }
    // Before counters return, the long-unavailable table is still not assessed.
    expect(statusOf(db)?.status.kind).toBe("notEnoughData");

    const tReturn = t0 + 10 * 12 * HOUR + 12 * HOUR;
    saveSnapshot(db, input(tReturn, 0));
    const row = db
      .prepare("SELECT observed_since, activity_available, unavailable_since FROM tables")
      .get() as {
      observed_since: number;
      activity_available: number;
      unavailable_since: number | null;
    };
    expect(row).toEqual({
      observed_since: tReturn,
      activity_available: 1,
      unavailable_since: null,
    });
    // New observation restarts at the return time, so it is not noReads yet.
    const overview = getConnectionOverview(db, config, "erp");
    expect(overview?.tables[0]?.status.kind).toBe("notEnoughData");
    db.close();
  });
});
