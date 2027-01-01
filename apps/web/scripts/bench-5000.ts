import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { openDatabase } from "../src/lib/storage/db";
import { saveSnapshot, type SnapshotInput } from "../src/lib/storage/snapshots";

const GB = 1_000_000_000;
const PORT = 3200;
const BASE = `http://127.0.0.1:${PORT}`;

if (!existsSync(".next/BUILD_ID")) {
  const built = spawnSync("npm", ["run", "build"], { stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

async function main(): Promise<void> {
const dir = mkdtempSync(join(tmpdir(), "housekeepers-bench-"));
const dataDir = join(dir, "data");
mkdirSync(dataDir, { recursive: true });
const configFile = join(dir, "housekeepers.yaml");
writeFileSync(
  configFile,
  `language: id
connections:
  - name: bench
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 10000GB
`,
);
const db = openDatabase(join(dataDir, "housekeepers.db"));
const takenAt = Date.now() - 5 * 60_000;
const tables = Array.from({ length: 5000 }, (_, i) => ({
  schema: "besar",
  name: `table_${String(i).padStart(5, "0")}`,
  sourceId: String(i + 1),
  kind: "table" as const,
  partitions: 0,
  dataBytes: 1 * GB,
  indexBytes: 0,
  rowEstimate: 100,
  readsTotal: 0,
  writesTotal: 0,
  lastReadAt: null,
}));
const input: SnapshotInput = {
  connection: { name: "bench", type: "postgres" },
  takenAt,
  reading: {
    takenAt,
    databaseBytes: 5012 * GB,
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
    capacityBytes: 10000 * GB,
    availBytes: null,
    status: null,
    mounts: null,
  },
};
saveSnapshot(db, input);
db.close();

const child = spawn(
  "./node_modules/.bin/next",
  ["start", "-p", String(PORT), "-H", "127.0.0.1"],
  {
    stdio: "ignore",
    env: {
      ...process.env,
      HOUSEKEEPERS_CONFIG: configFile,
      HOUSEKEEPERS_DATA: dataDir,
      TOKO_DB_URL: "postgresql://ro:pass@127.0.0.1:1/toko",
    },
  },
);

async function waitForHealth(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("server did not start");
}

let exitCode = 0;
try {
  await waitForHealth();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  const mapStart = Date.now();
  await page.goto(`${BASE}/?connection=bench`);
  await page.getByRole("group", { name: "Peta storage" }).waitFor();
  await page.getByText("+5000 lain").waitFor();
  const mapMs = Date.now() - mapStart;
  const otherLabel = await page.getByText("+5000 lain").innerText();

  const listStart = Date.now();
  await page.getByRole("button", { name: "Daftar" }).click();
  await page.locator("tbody tr").nth(4999).waitFor();
  const listMs = Date.now() - listStart;
  const rowCount = await page.locator("tbody tr").count();

  console.log(
    JSON.stringify(
      {
        tables: 5000,
        mapVisibleMs: mapMs,
        listVisibleMs: listMs,
        otherLabel,
        rowCount,
        limitMs: 2000,
        ok: mapMs < 2000 && listMs < 2000 && rowCount === 5000,
      },
      null,
      2,
    ),
  );
  await browser.close();
  if (!(mapMs < 2000 && listMs < 2000 && rowCount === 5000)) exitCode = 1;
} catch (err) {
  console.error(err);
  exitCode = 1;
} finally {
  child.kill("SIGTERM");
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);

}

void main();
