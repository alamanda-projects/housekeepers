import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { parseConfigText } from "./config/config";
import { getConnectionOverview } from "./app-data";
import { openDatabase } from "./storage/db";
import { saveSnapshot, type SnapshotInput } from "./storage/snapshots";
import type { TableReading } from "./connectors/types";

const GB = 1_000_000_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2027, 5, 30, 12, 0, 0);
const dirs: string[] = [];

function tempDb(): Database.Database {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-m5-"));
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

function reading(
  takenAt: number,
  tables: TableReading[],
): SnapshotInput {
  return {
    connection: { name: "toko", type: "postgres" },
    takenAt,
    reading: {
      takenAt,
      databaseBytes: tables.reduce((sum, t) => sum + t.dataBytes + t.indexBytes, 0) + 12 * GB,
      statsResetAt: null,
      startedAt: null,
      readUnit: "scan",
      writeUnit: "row",
      warnings: [],
      tables,
    },
    errorCode: null,
    capacity: {
      source: "manual",
      capacityBytes: 500 * GB,
      availBytes: null,
      status: null,
      mounts: null,
    },
  };
}

function tbl(
  schema: string,
  name: string,
  bytes: number,
  overrides: Partial<TableReading> = {},
): TableReading {
  return {
    schema,
    name,
    sourceId: `${schema}.${name}`,
    kind: "table",
    partitions: 0,
    dataBytes: bytes,
    indexBytes: 0,
    rowEstimate: 100,
    readsTotal: 0,
    writesTotal: 0,
    lastReadAt: null,
    ...overrides,
  };
}

describe("API perlu perhatian (M5-L1)", () => {
  it("M5-L1 overview memuat kandidat terurut dan memakai snapshot berhasil terakhir", () => {
    const db = tempDb();
    const old = NOW - 240 * DAY;
    const monthAgo = NOW - 30 * DAY;
    const audit = tbl("logs", "audit_2023", 84 * GB, {
      readsTotal: 0,
      writesTotal: 0,
      lastReadAt: old + 30 * DAY,
    });
    const ordersOld = tbl("sales", "orders", 74 * GB, {
      readsTotal: 10,
      writesTotal: 5,
      lastReadAt: monthAgo - 1000,
    });
    const orders = tbl("sales", "orders", 96 * GB, {
      readsTotal: 20,
      writesTotal: 10,
      lastReadAt: NOW - 1000,
    });
    const oldCustomers = tbl("crm", "customers_old", 5 * GB, {
      readsTotal: 0,
      writesTotal: 0,
      lastReadAt: null,
    });

    saveSnapshot(db, reading(old, [audit, oldCustomers]));
    saveSnapshot(db, reading(monthAgo, [audit, oldCustomers, ordersOld]));
    saveSnapshot(db, reading(NOW, [
      { ...audit, lastReadAt: NOW - 210 * DAY },
      { ...oldCustomers, lastReadAt: NOW - 95 * DAY },
      orders,
    ]));
    // A failed snapshot later than the last success must not change ages.
    saveSnapshot(db, {
      connection: { name: "toko", type: "postgres" },
      takenAt: NOW + 100 * DAY,
      reading: null,
      errorCode: "UNREACHABLE",
      capacity: { source: "unknown", capacityBytes: null, availBytes: null, status: null, mounts: null },
    });

    const overview = getConnectionOverview(db, config, "toko")!;
    expect(overview.snapshot?.takenAt).toBe(NOW);
    expect(overview.attention.items.map((item) => `${item.schema}.${item.name}`)).toEqual([
      "logs.audit_2023",
      "sales.orders",
      "crm.customers_old",
    ]);
    expect(overview.attention.items[1].reasons).toEqual(["growingFast"]);
    expect(overview.attention.items[1].involvedBytes).toBe(22 * GB);
    db.close();
  });
});
