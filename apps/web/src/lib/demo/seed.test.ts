import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { getConnectionOverview, getTableDetail } from "../app-data";
import { parseConfigText } from "../config/config";
import { openDatabase } from "../storage/db";
import { seedDemo } from "./seed";

const GB = 1_000_000_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2027, 5, 30, 12, 0, 0);
const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-demo-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("data contoh demo (M4-L5, M4-P6)", () => {
  it("M4-P6 data contoh 240 hari cocok dengan wireframe 07", () => {
    const dir = tempDir();
    const result = seedDemo({ dir, now: NOW });
    expect(result.dbFile).toBe(join(dir, "housekeepers.db"));
    expect(readFileSync(result.configFile, "utf8")).toContain("toko-produksi");

    const config = parseConfigText(readFileSync(result.configFile, "utf8"), {
      DEMO_DB_URL: "postgresql://demo:demo@127.0.0.1:1/demo",
    });
    const db = openDatabase(result.dbFile);
    try {
      const overview = getConnectionOverview(db, config, "toko-produksi");
      expect(overview).not.toBeNull();
      expect(overview?.tables).toHaveLength(26);
      expect(overview?.connectionObservedSince).toBe(NOW - 240 * DAY);
      expect(overview?.box).toMatchObject({
        source: "node_exporter",
        tableBytes: 300 * GB,
        systemBytes: 12 * GB,
        outsideBytes: 28 * GB,
        emptyBytes: 160 * GB,
        outerBytes: 500 * GB,
        usedBytes: 340 * GB,
        usedPercent: 68,
      });
      expect(overview?.usedGrowth30Bytes).toBe(38 * GB);
      expect(overview?.fullEstimate).toEqual({ days: 126, months: 4, rangeDays: 30 });

      const byName = new Map(
        overview!.tables.map((table) => [`${table.schema}.${table.name}`, table]),
      );
      expect(byName.size).toBe(26);

      const orders = byName.get("sales.orders")!;
      expect(orders.bytes).toBe(96 * GB);
      expect(orders.growth).toMatchObject({
        deltaBytes: 22 * GB,
        isNew: false,
        growingFast: true,
      });
      expect(orders.status.kind).toBe("active");
      expect(orders.lastReadAt).toBe(NOW - 2 * 3_600_000);
      expect(orders.lastWriteAt).toBe(NOW);

      const items = byName.get("sales.items")!;
      expect(items.growth).toMatchObject({
        deltaBytes: 11 * GB,
        isNew: false,
        growingFast: true,
      });

      const audit = byName.get("logs.audit_2023")!;
      expect(audit.bytes).toBe(84 * GB);
      expect(audit.dataBytes).toBe(71 * GB);
      expect(audit.indexBytes).toBe(13 * GB);
      expect(audit.rowEstimate).toBe(412_000_000);
      expect(audit.growth).toMatchObject({
        deltaBytes: 0,
        isNew: false,
        growingFast: false,
      });
      expect(audit.status.kind).toBe("noReads");
      expect(audit.lastReadAt).toBe(NOW - 210 * DAY);
      expect(audit.lastWriteAt).toBeNull();
      expect(audit.observedSince).toBe(NOW - 240 * DAY);

      const customers = byName.get("crm.customers")!;
      expect(customers.bytes).toBe(31 * GB);
      expect(customers.growth.deltaBytes).toBe(1 * GB);
      expect(customers.growth.growingFast).toBe(false);
      expect(customers.status.kind).toBe("rare");
      expect(customers.lastReadAt).toBe(NOW - 12 * DAY);
      expect(customers.lastWriteAt).toBe(NOW - 3 * DAY);

      const oldCustomers = byName.get("crm.customers_old")!;
      expect(oldCustomers.status.kind).toBe("noReads");
      expect(oldCustomers.lastReadAt).toBe(NOW - 95 * DAY);
      expect(oldCustomers.lastWriteAt).toBe(NOW - 130 * DAY);

      const imported = byName.get("crm.import_baru")!;
      expect(imported.bytes).toBe(600_000_000);
      expect(imported.growth).toMatchObject({
        deltaBytes: 600_000_000,
        baselineBytes: 0,
        isNew: true,
        growingFast: false,
      });
      expect(imported.status.kind).toBe("notEnoughData");
      expect(imported.lastReadAt).toBeNull();
      expect(imported.lastWriteAt).toBe(NOW - DAY);

      const auditDetail = getTableDetail(db, config, "toko-produksi", audit.id);
      expect(auditDetail?.series).toHaveLength(30);
      expect(auditDetail?.series.every((point) => point.readsDelta === 0)).toBe(true);
    } finally {
      db.close();
    }
  });

  it("M4-R12 data contoh punya 26 table dengan 3 tidak terlihat dipakai dan 2 tumbuh cepat", () => {
    const dir = tempDir();
    const result = seedDemo({ dir, now: NOW });
    const config = parseConfigText(readFileSync(result.configFile, "utf8"), {
      DEMO_DB_URL: "postgresql://demo:demo@127.0.0.1:1/demo",
    });
    const db = openDatabase(result.dbFile);
    try {
      const overview = getConnectionOverview(db, config, "toko-produksi");
      expect(overview).not.toBeNull();
      expect(overview?.tables).toHaveLength(26);
      const fullName = (table: { schema: string; name: string }) =>
        `${table.schema}.${table.name}`;
      const noReads = overview!.tables
        .filter((table) => table.status.kind === "noReads")
        .map(fullName);
      expect(noReads).toHaveLength(3);
      expect(noReads).toEqual(
        expect.arrayContaining(["logs.audit_2023", "crm.customers_old"]),
      );
      const growingFast = overview!.tables
        .filter((table) => table.growth.growingFast)
        .map(fullName)
        .sort();
      expect(growingFast).toEqual(["sales.items", "sales.orders"]);
    } finally {
      db.close();
    }
  });

  it("M4-L5 demo:seed menolak menimpa database SQLite yang bukan hasil demo", () => {
    const dir = tempDir();
    const dbFile = join(dir, "housekeepers.db");
    const other = new Database(dbFile);
    other.exec("CREATE TABLE catatan (isi TEXT)");
    other.prepare("INSERT INTO catatan (isi) VALUES (?)").run("jangan dihapus");
    other.close();

    expect(() => seedDemo({ dir, now: NOW })).toThrow(/bukan hasil npm run demo:seed/);

    const check = new Database(dbFile, { readonly: true });
    expect(check.prepare("SELECT isi FROM catatan").get()).toEqual({ isi: "jangan dihapus" });
    check.close();
  });

  it("M4-L5 demo:seed boleh dijalankan ulang pada database demo", () => {
    const dir = tempDir();
    seedDemo({ dir, now: NOW - DAY });
    expect(() => seedDemo({ dir, now: NOW })).not.toThrow();
    const db = new Database(join(dir, "housekeepers.db"), { readonly: true });
    expect(db.pragma("application_id", { simple: true })).toBe(0x484b444d);
    db.close();
  });

  it("M4-L5 database demo tidak menyentuh database sumber dan hanya SQLite", () => {
    const dir = tempDir();
    const result = seedDemo({ dir, now: NOW });
    expect(result.configFile).toBe(join(dir, "housekeepers.yaml"));
    const text = readFileSync(result.configFile, "utf8");
    expect(text).toContain("url: ${DEMO_DB_URL}");
    expect(readFileSync(result.dbFile).subarray(0, 15).toString("utf8")).toBe(
      "SQLite format 3",
    );
  });
});
