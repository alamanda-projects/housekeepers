import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../src/lib/storage/db";
import { saveSnapshot, type SnapshotInput } from "../src/lib/storage/snapshots";
import type { SourceReading, TableReading } from "../src/lib/connectors/types";

const GB = 1_000_000_000;

function makeTable(
  id: string,
  schema: string,
  name: string,
  bytes: number,
  rowEstimate: number | null = 100,
): TableReading {
  return {
    schema,
    name,
    sourceId: id,
    kind: "table",
    partitions: 0,
    dataBytes: bytes,
    indexBytes: 0,
    rowEstimate,
    readsTotal: 0,
    writesTotal: 0,
    lastReadAt: null,
  };
}

function seedFixture(db: import("better-sqlite3").Database): void {
  const inventoryDir = fileURLToPath(
    new URL("../../../ops/v1/fixtures/attention/repo/housekeeping/inventory", import.meta.url),
  );
  const files = readdirSync(inventoryDir)
    .filter((name) => name.endsWith(".csv"))
    .sort();
  for (const file of files) {
    const date = file.replace(".csv", "");
    const takenAt = Date.parse(`${date}T00:00:00.000Z`);
    const [headerLine, ...lines] = readFileSync(join(inventoryDir, file), "utf8")
      .trim()
      .split(/\r?\n/);
    const headers = headerLine.split(",");
    const tables: TableReading[] = lines.map((line) => {
      const cells = line.split(",");
      const row: Record<string, string> = {};
      headers.forEach((header, index) => {
        row[header] = cells[index] ?? "";
      });
      const nullable = (value: string) => (value === "" ? null : Number(value));
      return {
        schema: row.schema,
        name: row.table,
        sourceId: row.source_id,
        kind: row.kind as TableReading["kind"],
        partitions: Number(row.partitions),
        dataBytes: Number(row.data_bytes),
        indexBytes: Number(row.index_bytes),
        rowEstimate: nullable(row.row_estimate),
        readsTotal: nullable(row.reads_total),
        writesTotal: nullable(row.writes_total),
        lastReadAt: row.last_read_at === "" ? null : Date.parse(row.last_read_at),
      };
    });
    const tableBytes = tables.reduce((sum, t) => sum + t.dataBytes + t.indexBytes, 0);
    saveSnapshot(db, {
      connection: { name: "fixture", type: "postgres" },
      takenAt,
      reading: {
        takenAt,
        databaseBytes: tableBytes + 12 * GB,
        statsResetAt: Date.parse("2025-12-31T00:00:00Z"),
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
    });
  }
}

function seedContoh(db: import("better-sqlite3").Database, now: number): void {
  const DAY = 86_400_000;
  const observed = now - 240 * DAY;
  const monthAgo = now - 30 * DAY;
  const defs: Array<{
    schema: string;
    name: string;
    sourceId: string;
    size: (at: "old" | "month" | "now") => number;
    reads?: (at: "old" | "month" | "now") => number;
    writes?: (at: "old" | "month" | "now") => number | null;
    lastReadAt?: (at: "old" | "month" | "now") => number | null;
    firstSeenAt?: number;
  }> = [
    {
      schema: "sales",
      name: "orders",
      sourceId: "c1001",
      size: (at) => (at === "old" || at === "month" ? 74 * GB : 96 * GB),
      reads: (at) => (at === "now" ? 1300 : at === "month" ? 1000 : 0),
      writes: (at) => (at === "now" ? 50 : 0),
      lastReadAt: (at) => (at === "now" ? now - 2 * 3_600_000 : null),
    },
    {
      schema: "sales",
      name: "items",
      sourceId: "c1002",
      size: (at) => (at === "old" || at === "month" ? 47 * GB : 58 * GB),
      reads: (at) => (at === "now" ? 2050 : at === "month" ? 2000 : 0),
      writes: (at) => (at === "now" ? 40 : 0),
      lastReadAt: (at) => (at === "now" ? now - 2 * 3_600_000 : null),
    },
    ...Array.from({ length: 14 }, (_, index) => ({
      schema: "sales",
      name: `other_${String(index).padStart(2, "0")}`,
      sourceId: String(1003 + index),
      size: () => 1 * GB,
      reads: () => 1,
      readsValue: (at: "old" | "month" | "now") => (at === "now" ? 1 : 0),
      lastReadAt: (at: "old" | "month" | "now") =>
        at === "now" ? now - 2 * 3_600_000 : null,
    })),
    {
      schema: "logs",
      name: "audit_2023",
      sourceId: "c2001",
      size: () => 84 * GB,
      reads: () => 0,
      writes: () => 0,
      lastReadAt: (at) => (at === "now" ? now - 210 * DAY : null),
    },
    {
      schema: "logs",
      name: "log_a",
      sourceId: "c2002",
      size: () => 2_666_666_667,
      reads: (at) => (at === "now" ? 10 : 0),
      writes: () => 0,
      lastReadAt: (at) => (at === "now" ? now - 2 * 3_600_000 : null),
    },
    {
      schema: "logs",
      name: "log_b",
      sourceId: "c2003",
      size: () => 2_666_666_667,
      reads: () => 0,
      writes: () => 0,
      lastReadAt: (at) => (at === "now" ? now - 20 * DAY : null),
    },
    {
      schema: "logs",
      name: "log_c",
      sourceId: "c2004",
      size: () => 2_666_666_666,
      reads: () => 0,
      writes: () => 0,
      lastReadAt: () => null,
    },
    {
      schema: "crm",
      name: "customers",
      sourceId: "c3001",
      size: (at) => (at === "old" || at === "month" ? 30 * GB : 31 * GB),
      reads: (at) => (at === "now" ? 100 : 0),
      writes: (at) => (at === "now" ? 5 : 0),
      lastReadAt: (at) => (at === "now" ? now - 12 * DAY : null),
    },
    {
      schema: "crm",
      name: "customers_old",
      sourceId: "c3002",
      size: () => 5 * GB,
      reads: () => 0,
      writes: (at) => (at === "month" ? 1 : 1),
      lastReadAt: (at) => (at === "now" ? now - 95 * DAY : null),
    },
    {
      schema: "crm",
      name: "old_a",
      sourceId: "c3003",
      size: () => 1_200_000_000,
      reads: () => 0,
      writes: () => 0,
      lastReadAt: (at) => (at === "now" ? now - 10 * DAY : null),
    },
    {
      schema: "crm",
      name: "old_b",
      sourceId: "c3004",
      size: () => 1_100_000_000,
      reads: () => 0,
      writes: () => 0,
      lastReadAt: (at) => (at === "now" ? now - 3 * DAY : null),
    },
    {
      schema: "crm",
      name: "old_c",
      sourceId: "c3005",
      size: () => 1_100_000_000,
      reads: () => 0,
      writes: () => 0,
      lastReadAt: (at) => (at === "now" ? now - 50 * DAY : null),
    },
    {
      schema: "crm",
      name: "import_baru",
      sourceId: "c3006",
      size: () => 600_000_000,
      reads: () => 0,
      writes: (at) => (at === "now" ? 7 : 0),
      lastReadAt: () => null,
      firstSeenAt: now,
    },
  ];

  const snapshotTimes: Array<{ at: "old" | "month" | "now"; takenAt: number }> = [
    { at: "old", takenAt: observed },
    { at: "month", takenAt: monthAgo },
    { at: "now", takenAt: now },
  ];
  // An extra write snapshot 130 days ago records customers_old's last write.
  snapshotTimes.splice(1, 0, { at: "month", takenAt: now - 130 * DAY });

  for (const { at, takenAt } of snapshotTimes) {
    const tables: TableReading[] = [];
    for (const def of defs) {
      if (def.firstSeenAt !== undefined && at !== "now") continue;
      const size = def.size(at);
      const dataBytes = def.schema === "logs" && def.name === "audit_2023" ? 71 * GB : size;
      const indexBytes = def.schema === "logs" && def.name === "audit_2023" ? 13 * GB : 0;
      const readsTotal =
        "readsValue" in def && typeof def.readsValue === "function"
          ? def.readsValue(at)
          : def.reads?.(at) ?? 0;
      const writesTotal =
        def.name === "customers_old"
          ? at === "old"
            ? 0
            : 1
          : def.writes?.(at) ?? 0;
      tables.push({
        schema: def.schema,
        name: def.name,
        sourceId: def.sourceId,
        kind: "table",
        partitions: 0,
        dataBytes,
        indexBytes,
        rowEstimate: 1000,
        readsTotal,
        writesTotal,
        lastReadAt: def.lastReadAt?.(at) ?? null,
      });
    }
    const tableBytes = tables.reduce((sum, t) => sum + t.dataBytes + t.indexBytes, 0);
    saveSnapshot(db, {
      connection: { name: "contoh", type: "postgres" },
      takenAt,
      reading: {
        takenAt,
        databaseBytes: tableBytes + 12 * GB,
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
    });
  }
}

function seed(dir: string): void {
  const dataDir = join(dir, "data");
  mkdirSync(dataDir, { recursive: true });
  const configFile = join(dir, "housekeepers.yaml");
  writeFileSync(
    configFile,
    `language: id
connections:
  - name: toko-produksi
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 500GB
  - name: kecil
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 500GB
  - name: baru
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 500GB
  - name: kecil-app
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 500GB
  - name: contoh
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 500GB
  - name: fixture
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 500GB
  - name: erp
    type: mysql
    url: \${ERP_DB_URL}
    capacity: 500GB
`,
  );
  const db = openDatabase(join(dataDir, "housekeepers.db"));
  const tables: TableReading[] = [
    makeTable("1", "sales", "orders", 96 * GB),
    makeTable("2", "sales", "items", 58 * GB),
    ...Array.from({ length: 14 }, (_, i) =>
      makeTable(`${3 + i}`, "sales", `other_${String(i).padStart(2, "0")}`, 1 * GB),
    ),
    makeTable("30", "logs", "audit_2023", 84 * GB),
    makeTable("31", "logs", "log_a", (8 / 3) * GB),
    makeTable("32", "logs", "log_b", (8 / 3) * GB),
    makeTable("33", "logs", "log_c", (8 / 3) * GB),
    makeTable("40", "crm", "customers", 31 * GB),
    ...Array.from({ length: 5 }, (_, i) =>
      makeTable(`${41 + i}`, "crm", `old_${i}`, (9 / 5) * GB),
    ),
    makeTable("50", "crm", "<b>", 20 * GB, null),
    makeTable("51", "crm", "a/b \"c\" 日本", 0),
  ];
  const now = Date.now();
  for (const takenAt of [now - 10 * 60_000, now - 5 * 60_000]) {
    const reading: SourceReading = {
      takenAt,
      databaseBytes: 332 * GB,
      statsResetAt: null,
      startedAt: null,
      readUnit: "scan",
      writeUnit: "row",
      warnings: [],
      tables,
    };
    const input: SnapshotInput = {
      connection: { name: "toko-produksi", type: "postgres" },
      takenAt,
      reading,
      errorCode: null,
      capacity: {
        source: "manual",
        capacityBytes: 500 * GB,
        availBytes: null,
        status: null,
        mounts: null,
      },
    };
    saveSnapshot(db, input);
  }
  const kecilTakenAt = now - 5 * 60_000;
  saveSnapshot(db, {
    connection: { name: "kecil", type: "postgres" },
    takenAt: kecilTakenAt,
    reading: {
      takenAt: kecilTakenAt,
      databaseBytes: 300_000_000,
      statsResetAt: null,
      startedAt: null,
      readUnit: "scan",
      writeUnit: "row",
      warnings: [],
      tables: [makeTable("k1", "sales", "orders", 100_000_000)],
    },
    errorCode: null,
    capacity: {
      source: "manual",
      capacityBytes: 500 * GB,
      availBytes: null,
      status: null,
      mounts: null,
    },
  });
  const kecilAppTakenAt = now - 5 * 60_000;
  saveSnapshot(db, {
    connection: { name: "kecil-app", type: "postgres" },
    takenAt: kecilAppTakenAt,
    reading: {
      takenAt: kecilAppTakenAt,
      databaseBytes: 300_000_000,
      statsResetAt: null,
      startedAt: null,
      readUnit: "scan",
      writeUnit: "row",
      warnings: [],
      tables: [
        makeTable("ka", "app", "a", 200_000_000),
        makeTable("kb", "app", "b", 90_000_000),
      ],
    },
    errorCode: null,
    capacity: {
      source: "manual",
      capacityBytes: 500 * GB,
      availBytes: null,
      status: null,
      mounts: null,
    },
  });

  const erpTakenAt = now - 3 * 60_000;
  saveSnapshot(db, {
    connection: { name: "erp", type: "mysql" },
    takenAt: erpTakenAt,
    reading: {
      takenAt: erpTakenAt,
      databaseBytes: 60 * GB,
      statsResetAt: null,
      startedAt: now - 2 * 86_400_000,
      readUnit: "row",
      writeUnit: "row",
      warnings: [],
      tables: [
        makeTable("m1", "sales", "orders", 48 * GB, 1500),
        makeTable("m2", "logs", "audit_2023", 12 * GB, 40),
      ],
    },
    errorCode: null,
    capacity: {
      source: "manual",
      capacityBytes: 500 * GB,
      availBytes: null,
      status: null,
      mounts: null,
    },
  });

  seedContoh(db, now);
  seedFixture(db);
  db.close();
  process.env.HOUSEKEEPERS_CONFIG = configFile;
  process.env.HOUSEKEEPERS_DATA = dataDir;
  process.env.TOKO_DB_URL = "postgresql://ro:pass@127.0.0.1:1/toko";
  process.env.ERP_DB_URL = "mysql://ro:pass@127.0.0.1:1/";
}

if (!existsSync(".next/BUILD_ID")) {
  const built = spawnSync("npm", ["run", "build"], { stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

const dir = mkdtempSync(join(tmpdir(), "housekeepers-e2e-"));
seed(dir);

const badDir = mkdtempSync(join(tmpdir(), "housekeepers-e2e-bad-"));
const badConfig = join(badDir, "housekeepers.yaml");
writeFileSync(
  badConfig,
  `language: fr
connections:
  - name: toko
    type: postgres
    url: \${TOKO_DB_URL}
`,
);

const basePort = Number(process.env.HOUSEKEEPERS_E2E_PORT ?? 3200);
const badChild = spawn(
  "./node_modules/.bin/next",
  ["start", "-p", String(basePort + 1), "-H", "127.0.0.1"],
  {
    stdio: "ignore",
    env: {
      ...process.env,
      HOUSEKEEPERS_CONFIG: badConfig,
      HOUSEKEEPERS_DATA: badDir,
    },
  },
);

const child = spawn(
  "./node_modules/.bin/next",
  ["start", "-p", String(basePort), "-H", "127.0.0.1"],
  { stdio: "inherit", env: { ...process.env } },
);

const cleanup = () => {
  if (!child.killed) child.kill("SIGTERM");
  if (!badChild.killed) badChild.kill("SIGTERM");
  rmSync(dir, { recursive: true, force: true });
  rmSync(badDir, { recursive: true, force: true });
};
process.on("exit", () => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(badDir, { recursive: true, force: true });
});
process.on("SIGTERM", () => {
  cleanup();
  process.exit(0);
});
process.on("SIGINT", () => {
  cleanup();
  process.exit(0);
});
child.on("exit", (code) => {
  if (!badChild.killed) badChild.kill("SIGTERM");
  rmSync(dir, { recursive: true, force: true });
  rmSync(badDir, { recursive: true, force: true });
  process.exit(code ?? 0);
});
