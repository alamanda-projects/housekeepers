import { ConfigError, databaseFile, loadConfig } from "./config/config";
import { ConnectorError } from "./connectors/errors";
import { runSnapshot, type SnapshotRunResult } from "./snapshot/run";
import { openDatabase } from "./storage/db";

export interface ScheduledSnapshotOptions {
  env?: Record<string, string | undefined>;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

/** Loads config, opens SQLite, runs one snapshot pass, and closes the database. */
export async function scheduledSnapshot(
  options: ScheduledSnapshotOptions = {},
): Promise<SnapshotRunResult> {
  const env = options.env ?? process.env;
  const config = loadConfig(env);
  const db = openDatabase(databaseFile(env));
  try {
    return await runSnapshot({
      config,
      db,
      now: options.now,
      fetchImpl: options.fetchImpl,
    });
  } finally {
    db.close();
  }
}

export interface SchedulerOptions {
  env?: Record<string, string | undefined>;
  intervalMs?: number;
  runImmediately?: boolean;
  run?: () => Promise<void>;
}

export interface SchedulerHandle {
  stop(): void;
  readonly running: boolean;
}

const GLOBAL_KEY = Symbol.for("housekeepers.scheduler.v1");

function globalStore(): Record<symbol, unknown> {
  return globalThis as unknown as Record<symbol, unknown>;
}

function safeErrorLabel(err: unknown): string {
  if (err instanceof ConnectorError) return err.code;
  if (err instanceof Error) return err.name || "Error";
  return typeof err;
}

/**
 * Starts the periodic snapshot scheduler once per process. Hot reloads reuse
 * the global handle instead of starting a second timer.
 */
export function startScheduler(options: SchedulerOptions = {}): SchedulerHandle | null {
  const store = globalStore();
  const existing = store[GLOBAL_KEY] as SchedulerHandle | undefined;
  if (existing?.running) return existing;

  const env = options.env ?? process.env;
  if (env.HOUSEKEEPERS_DISABLE_SCHEDULER === "1") return null;
  let intervalMs = options.intervalMs;
  if (intervalMs === undefined) {
    try {
      intervalMs = loadConfig(env).snapshotIntervalMs;
    } catch (err) {
      const detail = err instanceof ConfigError ? err.message : safeErrorLabel(err);
      console.error(`[scheduler] konfigurasi tidak valid: ${detail}`);
      return null;
    }
  }

  const run =
    options.run ??
    (async () => {
      await scheduledSnapshot({ env });
    });

  let active = true;
  let busy = false;

  const tick = async () => {
    if (!active || busy) return;
    busy = true;
    try {
      await run();
    } catch (err) {
      console.error(`[scheduler] snapshot gagal: ${safeErrorLabel(err)}`);
    } finally {
      busy = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);

  const handle: SchedulerHandle = {
    stop() {
      if (!active) return;
      active = false;
      clearInterval(timer);
      if (store[GLOBAL_KEY] === handle) delete store[GLOBAL_KEY];
    },
    get running() {
      return active;
    },
  };
  store[GLOBAL_KEY] = handle;

  if (options.runImmediately ?? true) {
    void tick();
  }
  return handle;
}

export function stopScheduler(): void {
  const store = globalStore();
  const existing = store[GLOBAL_KEY] as SchedulerHandle | undefined;
  if (existing) existing.stop();
  else delete store[GLOBAL_KEY];
}
