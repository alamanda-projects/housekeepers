import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  db.close();
  process.env.HOUSEKEEPERS_CONFIG = configFile;
  process.env.HOUSEKEEPERS_DATA = dataDir;
  process.env.TOKO_DB_URL = "postgresql://ro:pass@127.0.0.1:1/toko";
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

const badChild = spawn(
  "./node_modules/.bin/next",
  ["start", "-p", "3201", "-H", "127.0.0.1"],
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
  ["start", "-p", "3200", "-H", "127.0.0.1"],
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
