import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "./storage/db";
import { scheduledSnapshot, startScheduler, stopScheduler } from "./scheduler";

const dirs: string[] = [];

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-scheduler-"));
  dirs.push(dir);
  const dataDir = join(dir, "data");
  mkdirSync(dataDir, { recursive: true });
  const configFile = join(dir, "housekeepers.yaml");
  writeFileSync(
    configFile,
    `connections:
  - name: toko
    type: postgres
    url: \${PG_URL}
`,
  );
  const env = {
    HOUSEKEEPERS_CONFIG: configFile,
    HOUSEKEEPERS_DATA: dataDir,
    PG_URL:
      "postgresql://housekeepers_ro:housekeepers_ro_dev@127.0.0.1:55416/housekeepers",
  };
  return { dir, dataDir, configFile, env };
}

const GLOBAL_KEY = Symbol.for("housekeepers.scheduler.v1");

afterEach(() => {
  stopScheduler();
  vi.useRealTimers();
  delete (globalThis as Record<symbol, unknown>)[GLOBAL_KEY];
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("penjadwal", () => {
  it("M1-L6 berjalan berkala dan tidak berjalan ganda meski dipanggil ulang", async () => {
    vi.useFakeTimers();
    let runs = 0;
    const run = async () => {
      runs += 1;
    };
    const first = startScheduler({ intervalMs: 1000, runImmediately: false, run });
    const second = startScheduler({ intervalMs: 1000, runImmediately: false, run });
    expect(second).toBe(first);

    await vi.advanceTimersByTimeAsync(2500);
    expect(runs).toBe(2);

    first?.stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(runs).toBe(2);
  });

  it("M4-L5 HOUSEKEEPERS_DISABLE_SCHEDULER=1 tidak memulai penjadwal", () => {
    let runs = 0;
    const handle = startScheduler({
      env: { HOUSEKEEPERS_DISABLE_SCHEDULER: "1" },
      intervalMs: 1000,
      run: async () => {
        runs += 1;
      },
    });
    expect(handle).toBeNull();
    expect(runs).toBe(0);
  });

  it("M1-L6 scheduledSnapshot membaca env dan menulis snapshot", async () => {
    const { env, dataDir } = workspace();
    const result = await scheduledSnapshot({ env, now: () => 1_800_000_000_000 });
    expect(result.connections).toEqual([{ name: "toko", ok: true, errorCode: null }]);

    const dbFile = join(dataDir, "housekeepers.db");
    expect(existsSync(dbFile)).toBe(true);
    const db = openDatabase(dbFile);
    expect(db.prepare("SELECT ok FROM snapshots").all()).toEqual([{ ok: 1 }]);
    expect(db.prepare("SELECT count(*) AS n FROM table_snapshots").get()).toMatchObject({
      n: expect.any(Number),
    });
    db.close();
  });

  it("M1-L6 instrumentation hanya memulai penjadwal saat runtime nodejs", async () => {
    const { register } = await import("../instrumentation");
    const previousRuntime = process.env.NEXT_RUNTIME;

    process.env.NEXT_RUNTIME = "edge";
    await register();
    expect((globalThis as Record<symbol, unknown>)[GLOBAL_KEY]).toBeUndefined();

    const { env, dataDir } = workspace();
    const previousEnv = { ...process.env };
    try {
      process.env.NEXT_RUNTIME = "nodejs";
      process.env.HOUSEKEEPERS_CONFIG = env.HOUSEKEEPERS_CONFIG;
      process.env.HOUSEKEEPERS_DATA = env.HOUSEKEEPERS_DATA;
      process.env.PG_URL = env.PG_URL;

      await register();
      expect((globalThis as Record<symbol, unknown>)[GLOBAL_KEY]).toBeDefined();

      const dbFile = join(dataDir, "housekeepers.db");
      let found = false;
      for (let i = 0; i < 80; i++) {
        if (existsSync(dbFile)) {
          const db = openDatabase(dbFile);
          const row = db.prepare("SELECT count(*) AS n FROM snapshots").get() as {
            n: number;
          };
          db.close();
          if (row.n > 0) {
            found = true;
            break;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(found).toBe(true);
    } finally {
      stopScheduler();
      process.env = previousEnv;
      if (previousRuntime === undefined) delete process.env.NEXT_RUNTIME;
      else process.env.NEXT_RUNTIME = previousRuntime;
    }
  });
});
