import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { SourceReading } from "./connectors/types";
import { parseConfigText } from "./config/config";
import { getConnectionOverview, getTableDetail } from "./app-data";
import { openDatabase } from "./storage/db";
import { saveSnapshot, type SnapshotInput } from "./storage/snapshots";

const GB = 1_000_000_000;
const DAY = 86_400_000;
const dirs: string[] = [];

function tempDb(): Database.Database {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-appdata-"));
  dirs.push(dir);
  return openDatabase(join(dir, "housekeepers.db"));
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const config = parseConfigText(
  `connections:
  - name: toko
    type: postgres
    url: \${PG_URL}
`,
  { PG_URL: "postgresql://ro:pass@127.0.0.1:1/db" },
);

function input(
  takenAt: number,
  tableBytes: number,
  databaseBytes: number,
  availBytes: number,
  lastReadAt: number,
): SnapshotInput {
  const reading: SourceReading = {
    takenAt,
    databaseBytes,
    statsResetAt: null,
    startedAt: null,
    readUnit: "scan",
    writeUnit: "row",
    warnings: [],
    tables: [
      {
        schema: "sales",
        name: "orders",
        sourceId: "1",
        kind: "table",
        partitions: 0,
        dataBytes: tableBytes,
        indexBytes: 0,
        rowEstimate: 100,
        readsTotal: 10,
        writesTotal: 5,
        lastReadAt,
      },
    ],
  };
  return {
    connection: { name: "toko", type: "postgres" },
    takenAt,
    reading,
    errorCode: null,
    capacity: {
      source: "node_exporter",
      capacityBytes: 500 * GB,
      availBytes,
      status: null,
      mounts: null,
    },
  };
}

describe("app-data riwayat (M4-L4)", () => {
  it("M4-L4 overview memuat status, pertumbuhan, perkiraan penuh, dan seri detail", () => {
    const db = tempDb();
    const now = Date.UTC(2027, 5, 30);
    const old = now - 60 * DAY;
    const monthAgo = now - 30 * DAY;
    saveSnapshot(db, input(old, 74 * GB, 86 * GB, 198 * GB, now - 2 * DAY));
    saveSnapshot(db, input(monthAgo, 74 * GB, 86 * GB, 198 * GB, now - 2 * DAY));
    saveSnapshot(db, input(now, 96 * GB, 108 * GB, 160 * GB, now - 2 * DAY));

    const overview = getConnectionOverview(db, config, "toko", now);
    expect(overview).not.toBeNull();
    expect(overview?.connectionObservedSince).toBe(old);
    expect(overview?.usedGrowth30Bytes).toBe(38 * GB);
    expect(overview?.fullEstimate).toEqual({ days: 126, months: 4, rangeDays: 30 });
    const table = overview?.tables[0];
    expect(table?.bytes).toBe(96 * GB);
    expect(table?.growth).toMatchObject({
      deltaBytes: 22 * GB,
      isNew: false,
      growingFast: true,
    });
    expect(table?.status.kind).toBe("active");
    expect(table?.lastReadAt).toBe(now - 2 * DAY);
    expect(table?.lastReadSource).toBe("source");

    const detail = getTableDetail(db, config, "toko", table!.id, now);
    expect(detail?.table.status.kind).toBe("active");
    expect(detail?.table.growth.deltaBytes).toBe(22 * GB);
    expect(detail?.connectionObservedSince).toBe(old);
    expect(detail?.series.length).toBeGreaterThan(0);
    db.close();
  });

  it("M4-L4 selisih yang tidak diketahui tetap null dan tampil tidak tersedia", () => {
    const db = tempDb();
    const now = Date.UTC(2027, 5, 30);
    const reading: SourceReading = {
      takenAt: now,
      databaseBytes: 10 * GB,
      statsResetAt: null,
      startedAt: null,
      readUnit: "scan",
      writeUnit: "row",
      warnings: [],
      tables: [
        {
          schema: "sales",
          name: "orders",
          sourceId: "1",
          kind: "table",
          partitions: 0,
          dataBytes: 5 * GB,
          indexBytes: 0,
          rowEstimate: null,
          readsTotal: null,
          writesTotal: null,
          lastReadAt: null,
        },
      ],
    };
    saveSnapshot(db, {
      connection: { name: "toko", type: "postgres" },
      takenAt: now,
      reading,
      errorCode: null,
      capacity: {
        source: "manual",
        capacityBytes: 500 * GB,
        availBytes: null,
        status: null,
        mounts: null,
      },
    });

    const overview = getConnectionOverview(db, config, "toko", now);
    expect(overview?.tables[0].readsDelta).toBeNull();
    expect(overview?.tables[0].writesDelta).toBeNull();
    expect(overview?.tables[0].growth.deltaBytes).toBeNull();
    expect(overview?.fullEstimate).toBeNull();
    db.close();
  });
});
