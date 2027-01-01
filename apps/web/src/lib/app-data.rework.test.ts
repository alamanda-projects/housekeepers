import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import type { SourceReading, TableReading } from "./connectors/types";
import { parseConfigText } from "./config/config";
import { getConnectionOverview, getTableDetail } from "./app-data";
import { openDatabase } from "./storage/db";
import { saveSnapshot, type SnapshotInput } from "./storage/snapshots";

const GB = 1_000_000_000;
const DAY = 86_400_000;
const dirs: string[] = [];

function tempDb(): Database.Database {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-appdata-rework-"));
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

function table(overrides: Partial<TableReading> = {}): TableReading {
  return {
    schema: "sales",
    name: "orders",
    sourceId: "1",
    kind: "table",
    partitions: 0,
    dataBytes: 1000,
    indexBytes: 0,
    rowEstimate: 100,
    readsTotal: 10,
    writesTotal: 5,
    lastReadAt: null,
    ...overrides,
  };
}

function input(
  takenAt: number,
  options: {
    tableBytes?: number;
    databaseBytes?: number;
    lastReadAt?: number | null;
    capacitySource?: "manual" | "node_exporter" | "unknown";
    capacityBytes?: number | null;
    availBytes?: number | null;
    readsTotal?: number;
  } = {},
): SnapshotInput {
  const capacitySource = options.capacitySource ?? "node_exporter";
  const capacityBytes =
    options.capacityBytes !== undefined
      ? options.capacityBytes
      : capacitySource === "node_exporter"
        ? 500 * GB
        : capacitySource === "manual"
          ? 500 * GB
          : null;
  const availBytes =
    options.availBytes !== undefined
      ? options.availBytes
      : capacitySource === "node_exporter" && capacityBytes !== null
        ? 160 * GB
        : null;
  const tableBytes = options.tableBytes ?? 96 * GB;
  const reading: SourceReading = {
    takenAt,
    databaseBytes: options.databaseBytes ?? tableBytes + 12 * GB,
    statsResetAt: null,
    startedAt: null,
    readUnit: "scan",
    writeUnit: "row",
    warnings: [],
    tables: [
      table({
        dataBytes: tableBytes,
        readsTotal: options.readsTotal ?? 10,
        lastReadAt: options.lastReadAt ?? null,
      }),
    ],
  };
  return {
    connection: { name: "toko", type: "postgres" },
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

function failedInput(takenAt: number): SnapshotInput {
  return {
    connection: { name: "toko", type: "postgres" },
    takenAt,
    reading: null,
    errorCode: "UNREACHABLE",
    capacity: { source: "unknown", capacityBytes: null, availBytes: null, status: null, mounts: null },
  };
}

describe("perbaikan app-data M4-R3, R6, R8", () => {
  it("M4-R3 status, pertumbuhan, dan perkiraan penuh dihitung pada snapshot berhasil terakhir", () => {
    const db = tempDb();
    const now = Date.UTC(2027, 5, 30, 12, 0, 0);
    const shot = now - 200 * DAY;
    const monthAgo = shot - 30 * DAY;

    saveSnapshot(
      db,
      input(monthAgo, {
        tableBytes: 74 * GB,
        databaseBytes: 86 * GB,
        availBytes: 198 * GB,
        lastReadAt: shot - DAY,
      }),
    );
    saveSnapshot(
      db,
      input(shot, {
        tableBytes: 96 * GB,
        databaseBytes: 108 * GB,
        availBytes: 160 * GB,
        lastReadAt: shot - DAY,
      }),
    );
    saveSnapshot(db, failedInput(now));

    const overview = getConnectionOverview(db, config, "toko", now);
    expect(overview).not.toBeNull();
    const row = overview!.tables[0];
    expect(row.status.kind).toBe("active");
    expect(row.status.ageDays).toBe(1);
    expect(row.growth).toMatchObject({
      deltaBytes: 22 * GB,
      isNew: false,
      growingFast: true,
    });
    expect(overview!.usedGrowth30Bytes).toBe(38 * GB);
    expect(overview!.fullEstimate).toEqual({ days: 126, months: 4, rangeDays: 30 });

    const detail = getTableDetail(db, config, "toko", row.id, now);
    expect(detail?.table.status.kind).toBe("active");
    expect(detail?.table.status.ageDays).toBe(1);
    db.close();
  });

  it("M4-R6 riwayat pemakaian hanya membandingkan hari dengan sumber kapasitas yang sama", () => {
    const db = tempDb();
    const now = Date.UTC(2027, 5, 30, 0, 0, 0);
    const oldUsed = 240 * GB;
    const currentUsed = 340 * GB;

    for (let daysAgo = 40; daysAgo >= 1; daysAgo -= 1) {
      saveSnapshot(
        db,
        input(now - daysAgo * DAY, {
          tableBytes: 60 * GB,
          databaseBytes: oldUsed,
          capacitySource: "unknown",
          capacityBytes: null,
          availBytes: null,
        }),
      );
    }
    saveSnapshot(
      db,
      input(now, {
        tableBytes: 72 * GB,
        databaseBytes: 312 * GB,
        capacitySource: "node_exporter",
        capacityBytes: 500 * GB,
        availBytes: 500 * GB - currentUsed,
      }),
    );

    const overview = getConnectionOverview(db, config, "toko", now);
    expect(overview?.box?.source).toBe("node_exporter");
    expect(overview?.box?.usedBytes).toBe(currentUsed);
    expect(overview?.usedGrowth30Bytes).toBeNull();
    expect(overview?.fullEstimate).toBeNull();
    db.close();
  });

  it("M4-R8 setelah rincian lama dibersihkan, riwayat tetap dianggap ada", () => {
    const db = tempDb();
    const t0 = Date.UTC(2027, 5, 30);
    saveSnapshot(db, input(t0));
    const overviewOne = getConnectionOverview(db, config, "toko", t0);
    expect(overviewOne?.snapshotCount).toBe(1);
    expect(overviewOne?.hasHistory).toBe(false);

    const later = t0 + 10 * DAY;
    saveSnapshot(db, input(later, { readsTotal: 20 }));
    const overviewLater = getConnectionOverview(db, config, "toko", later);
    expect(overviewLater?.snapshotCount).toBe(1);
    expect(overviewLater?.hasHistory).toBe(true);
    db.close();
  });
});
