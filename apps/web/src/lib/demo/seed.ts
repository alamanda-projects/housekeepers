import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import type { SourceReading, TableReading } from "../connectors/types";
import { openDatabase } from "../storage/db";
import { saveSnapshot, type SnapshotInput } from "../storage/snapshots";

const GB = 1_000_000_000;
const DAY = 86_400_000;
const OBSERVED_DAYS = 240;
const CAPACITY_BYTES = 500 * GB;
const SYSTEM_BYTES = 12 * GB;
const DEMO_APPLICATION_ID = 0x484b444d;

interface DemoTableDef {
  schema: string;
  name: string;
  sourceId: string;
  firstSeenDaysAgo: number;
  rowEstimate: number;
  dataBytes(dayAgo: number): number;
  indexBytes?: number;
  readsTotal?(dayAgo: number): number;
  writesTotal?(dayAgo: number): number;
  lastReadAt?(now: number): number;
}

const linearSize = (startBytes: number, growthBytes: number) => (dayAgo: number) =>
  dayAgo >= 30
    ? startBytes
    : Math.round(startBytes + (growthBytes * (30 - dayAgo)) / 30);

function demoTableDefs(): DemoTableDef[] {
  const defs: DemoTableDef[] = [
    {
      schema: "sales",
      name: "orders",
      sourceId: "1001",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 12_000_000,
      dataBytes: linearSize(74 * GB, 22 * GB),
      readsTotal: (dayAgo) =>
        1000 + Math.max(0, 30 - Math.min(dayAgo, 30)) * 100,
      writesTotal: (dayAgo) => (dayAgo === 0 ? 50 : 0),
      lastReadAt: (now) => now - 2 * 3_600_000,
    },
    {
      schema: "sales",
      name: "items",
      sourceId: "1002",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 3_000_000,
      dataBytes: linearSize(47 * GB, 11 * GB),
      readsTotal: (dayAgo) =>
        2000 + Math.max(0, 30 - Math.min(dayAgo, 30)) * 50,
      writesTotal: (dayAgo) => (dayAgo === 0 ? 40 : 0),
      lastReadAt: (now) => now - 2 * 3_600_000,
    },
  ];

  for (let index = 0; index < 14; index += 1) {
    defs.push({
      schema: "sales",
      name: `other_${String(index).padStart(2, "0")}`,
      sourceId: String(1003 + index),
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 1000,
      dataBytes: () => 1 * GB,
      lastReadAt: (now) => now - 2 * 3_600_000,
    });
  }

  defs.push(
    {
      schema: "logs",
      name: "audit_2023",
      sourceId: "2001",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 412_000_000,
      dataBytes: () => 71 * GB,
      indexBytes: 13 * GB,
      readsTotal: () => 0,
      writesTotal: () => 0,
      lastReadAt: (now) => now - 210 * DAY,
    },
    {
      schema: "logs",
      name: "log_a",
      sourceId: "2002",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 1000,
      dataBytes: () => 2_666_666_667,
      lastReadAt: (now) => now - 2 * 3_600_000,
    },
    {
      schema: "logs",
      name: "log_b",
      sourceId: "2003",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 1000,
      dataBytes: () => 2_666_666_667,
      lastReadAt: (now) => now - 20 * DAY,
    },
    {
      schema: "logs",
      name: "log_c",
      sourceId: "2004",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 1000,
      dataBytes: () => 2_666_666_666,
    },
    {
      schema: "crm",
      name: "customers",
      sourceId: "3001",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 800_000,
      dataBytes: linearSize(30 * GB, 1 * GB),
      readsTotal: (dayAgo) =>
        dayAgo <= 12 ? 100 * (13 - dayAgo) : 0,
      writesTotal: (dayAgo) => (dayAgo <= 3 ? 5 : 0),
      lastReadAt: (now) => now - 12 * DAY,
    },
    {
      schema: "crm",
      name: "customers_old",
      sourceId: "3002",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 1000,
      dataBytes: () => 5 * GB,
      readsTotal: () => 0,
      writesTotal: (dayAgo) => (dayAgo <= 130 ? 1 : 0),
      lastReadAt: (now) => now - 95 * DAY,
    },
    {
      schema: "crm",
      name: "old_a",
      sourceId: "3003",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 1000,
      dataBytes: () => 1_200_000_000,
      lastReadAt: (now) => now - 10 * DAY,
    },
    {
      schema: "crm",
      name: "old_b",
      sourceId: "3004",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 1000,
      dataBytes: () => 1_100_000_000,
      lastReadAt: (now) => now - 3 * DAY,
    },
    {
      schema: "crm",
      name: "old_c",
      sourceId: "3005",
      firstSeenDaysAgo: OBSERVED_DAYS,
      rowEstimate: 1000,
      dataBytes: () => 1_100_000_000,
      lastReadAt: (now) => now - 50 * DAY,
    },
    {
      schema: "crm",
      name: "import_baru",
      sourceId: "3006",
      firstSeenDaysAgo: 2,
      rowEstimate: 1000,
      dataBytes: () => 600_000_000,
      readsTotal: () => 0,
      writesTotal: (dayAgo) => (dayAgo <= 1 ? 7 : 0),
    },
  );

  return defs;
}

function usedBytesForDay(dayAgo: number): number {
  if (dayAgo >= 30) return 302 * GB;
  return Math.round(340 * GB - (38 * GB * dayAgo) / 30);
}

export interface SeedDemoOptions {
  dir: string;
  now?: number;
}

export interface SeedDemoResult {
  dbFile: string;
  configFile: string;
}

function assertDemoDatabase(file: string): void {
  if (!existsSync(file)) return;
  let applicationId: number;
  try {
    const existing = new Database(file, { readonly: true, fileMustExist: true });
    applicationId = existing.pragma("application_id", { simple: true }) as number;
    existing.close();
  } catch {
    throw new Error("database yang ada tidak bisa dibaca dan bukan database demo");
  }
  if (applicationId !== DEMO_APPLICATION_ID) {
    throw new Error(
      "database ini bukan hasil npm run demo:seed; menolak menimpanya",
    );
  }
}

/** Writes a demo SQLite database with 240 days of history matching 07. */
export function seedDemo(options: SeedDemoOptions): SeedDemoResult {
  const dir = options.dir;
  const now = options.now ?? Date.now();
  const dbFile = join(dir, "housekeepers.db");
  const configFile = join(dir, "housekeepers.yaml");

  mkdirSync(dir, { recursive: true });
  assertDemoDatabase(dbFile);
  for (const suffix of ["", "-wal", "-shm"]) {
    const file = `${dbFile}${suffix}`;
    if (existsSync(file)) rmSync(file, { force: true });
  }

  const db = openDatabase(dbFile);
  db.pragma(`application_id = ${DEMO_APPLICATION_ID}`);
  try {
    const defs = demoTableDefs();
    for (let dayAgo = OBSERVED_DAYS; dayAgo >= 0; dayAgo -= 1) {
      const takenAt = now - dayAgo * DAY;
      const tables: TableReading[] = [];
      for (const def of defs) {
        if (dayAgo > def.firstSeenDaysAgo) continue;
        const dataBytes = def.dataBytes(dayAgo);
        const indexBytes = def.indexBytes ?? 0;
        tables.push({
          schema: def.schema,
          name: def.name,
          sourceId: def.sourceId,
          kind: "table",
          partitions: 0,
          dataBytes,
          indexBytes,
          rowEstimate: def.rowEstimate,
          readsTotal: def.readsTotal ? def.readsTotal(dayAgo) : null,
          writesTotal: def.writesTotal ? def.writesTotal(dayAgo) : null,
          lastReadAt:
            dayAgo === 0 && def.lastReadAt ? def.lastReadAt(now) : null,
        });
      }
      const tableBytes = tables.reduce(
        (sum, table) => sum + table.dataBytes + table.indexBytes,
        0,
      );
      const usedBytes = usedBytesForDay(dayAgo);
      const reading: SourceReading = {
        takenAt,
        databaseBytes: tableBytes + SYSTEM_BYTES,
        statsResetAt: null,
        startedAt: null,
        readUnit: "scan",
        writeUnit: "row",
        warnings: [],
        tables,
      };
      const snapshot: SnapshotInput = {
        connection: { name: "toko-produksi", type: "postgres" },
        takenAt,
        reading,
        errorCode: null,
        capacity: {
          source: "node_exporter",
          capacityBytes: CAPACITY_BYTES,
          availBytes: CAPACITY_BYTES - usedBytes,
          status: null,
          mounts: null,
        },
      };
      saveSnapshot(db, snapshot);
    }
  } finally {
    db.close();
  }

  writeFileSync(
    configFile,
    `# Dibuat oleh npm run demo:seed. Hanya untuk data contoh.
language: id
snapshot_interval: 24h
connections:
  - name: toko-produksi
    type: postgres
    url: \${DEMO_DB_URL}
    capacity: 500GB
`,
  );

  return { dbFile, configFile };
}
