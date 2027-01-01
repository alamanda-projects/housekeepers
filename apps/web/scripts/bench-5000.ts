import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { openDatabase } from "../src/lib/storage/db";
import { saveSnapshot, type SnapshotInput } from "../src/lib/storage/snapshots";

const GB = 1_000_000_000;
const PORT = 3200;
const BASE = `http://127.0.0.1:${PORT}`;
const SCHEMA_COUNT = 20;
const TABLES_PER_SCHEMA = 250;
const TOTAL_TABLES = SCHEMA_COUNT * TABLES_PER_SCHEMA;
const TARGET_SCHEMA = "schema_00";

if (!existsSync(".next/BUILD_ID")) {
  const built = spawnSync("npm", ["run", "build"], { stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

async function waitForMap(page: Page, schema: string | null = null): Promise<void> {
  await page.waitForFunction(
    (expectedSchema) => {
      const region = document.querySelector("[data-map-region]") as HTMLElement | null;
      if (!region) return false;
      const width = Number(region.dataset.mapWidth ?? 0);
      if (Math.abs(width - region.clientWidth) >= 2) return false;
      const boxes = [...region.querySelectorAll<HTMLElement>("[data-map-box]")];
      if (boxes.length === 0) return false;
      if (expectedSchema && !boxes.every((box) => box.dataset.schema === expectedSchema)) {
        return false;
      }
      return true;
    },
    schema,
    { timeout: 10_000 },
  );
}

function readCounts(page: Page) {
  return page.evaluate(() => {
    const region = document.querySelector("[data-map-region]") as HTMLElement;
    const tableBoxes = region.querySelectorAll('[data-map-box="table"]').length;
    const otherBoxes = [...region.querySelectorAll<HTMLElement>('[data-map-box="other"]')].map(
      (element) => Number(element.dataset.otherCount ?? 0),
    );
    const schemas = new Set(
      [...region.querySelectorAll<HTMLElement>("[data-map-box]")]
        .map((el) => el.dataset.schema)
        .filter((schema): schema is string => typeof schema === "string"),
    );
    return {
      tableBoxes,
      otherBoxes: otherBoxes.length,
      otherCount: otherBoxes.reduce((sum, count) => sum + count, 0),
      otherCounts: otherBoxes,
      schemaVisible: schemas.size,
      total: tableBoxes + otherBoxes.reduce((sum, count) => sum + count, 0),
    };
  });
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-bench-"));
  const dataDir = join(dir, "data");
  mkdirSync(dataDir, { recursive: true });
  const configFile = join(dir, "housekeepers.yaml");

  const tables = [];
  let nextId = 1;
  for (let s = 0; s < SCHEMA_COUNT; s++) {
    for (let j = 0; j < TABLES_PER_SCHEMA; j++) {
      const sizeGb = 1000 / ((j + 1) * (j + 1));
      tables.push({
        schema: `schema_${String(s).padStart(2, "0")}`,
        name: `table_${String(j).padStart(3, "0")}`,
        sourceId: String(nextId),
        kind: "table" as const,
        partitions: 0,
        dataBytes: Math.round(sizeGb * GB),
        indexBytes: 0,
        rowEstimate: 100,
        readsTotal: 0,
        writesTotal: 0,
        lastReadAt: null,
      });
      nextId += 1;
    }
  }
  const tableBytes = tables.reduce((sum, table) => sum + table.dataBytes, 0);
  const databaseBytes = Math.round(tableBytes * 1.04);
  const capacityBytes = Math.round(tableBytes * 1.3);

  writeFileSync(
    configFile,
    `language: id
connections:
  - name: bench
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: ${Math.ceil(capacityBytes / GB)}GB
`,
  );
  const db = openDatabase(join(dataDir, "housekeepers.db"));
  const takenAt = Date.now() - 5 * 60_000;
  const input: SnapshotInput = {
    connection: { name: "bench", type: "postgres" },
    takenAt,
    reading: {
      takenAt,
      databaseBytes,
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
      capacityBytes,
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
    await waitForMap(page);
    const mapMs = Date.now() - mapStart;
    const whole = await readCounts(page);

    const zoomStart = Date.now();
    await page.getByLabel("Schema", { exact: true }).selectOption(TARGET_SCHEMA);
    await page.waitForURL(new RegExp(`schema=${TARGET_SCHEMA}`));
    await waitForMap(page, TARGET_SCHEMA);
    const zoomMs = Date.now() - zoomStart;
    const zoomed = await readCounts(page);

    await page.getByRole("button", { name: "Semua schema" }).click();
    await page.waitForURL((url) => !url.searchParams.has("schema"));
    const listStart = Date.now();
    await page.getByRole("button", { name: "Daftar" }).click();
    await page.locator("tbody tr").nth(TOTAL_TABLES - 1).waitFor({ timeout: 10_000 });
    const listMs = Date.now() - listStart;
    const rowCount = await page.locator("tbody tr").count();

    const limitMs = 2000;
    const wholeNotOneMerge = whole.tableBoxes > 0 && whole.otherCounts.every((count) => count < TOTAL_TABLES);
    const ok =
      mapMs < limitMs &&
      zoomMs < limitMs &&
      listMs < limitMs &&
      whole.total === TOTAL_TABLES &&
      wholeNotOneMerge &&
      zoomed.total === TABLES_PER_SCHEMA &&
      rowCount === TOTAL_TABLES;

    console.log(
      JSON.stringify(
        {
          tables: TOTAL_TABLES,
          schemas: SCHEMA_COUNT,
          mapVisibleMs: mapMs,
          zoomVisibleMs: zoomMs,
          listVisibleMs: listMs,
          wholeMap: {
            tableBoxes: whole.tableBoxes,
            otherBoxes: whole.otherBoxes,
            otherCount: whole.otherCount,
            total: whole.total,
            schemaVisible: whole.schemaVisible,
            notOneMerge: wholeNotOneMerge,
          },
          zoomed: {
            schema: TARGET_SCHEMA,
            tableBoxes: zoomed.tableBoxes,
            otherBoxes: zoomed.otherBoxes,
            otherCount: zoomed.otherCount,
            total: zoomed.total,
          },
          rowCount,
          limitMs,
          ok,
        },
        null,
        2,
      ),
    );
    await browser.close();
    if (!ok) exitCode = 1;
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
