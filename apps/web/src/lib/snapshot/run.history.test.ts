import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterEach, describe, expect, it } from "vitest";
import { getConnectionOverview } from "../app-data";
import { parseConfigText } from "../config/config";
import { createPostgresConnector } from "../connectors/postgres";
import { openDatabase } from "../storage/db";
import { runSnapshot } from "./run";

const dirs: string[] = [];
const databases: Array<{ port: number; name: string }> = [];

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-m4-integration-"));
  dirs.push(dir);
  return openDatabase(join(dir, "housekeepers.db"));
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  while (databases.length) {
    const entry = databases[0];
    await dropTempDatabase(entry.port, entry.name);
  }
});

function dropTempDatabasesSync(): void {
  for (const { port, name } of databases.splice(0)) {
    const container =
      port === 55414
        ? "housekeepers-dev-postgres14-1"
        : "housekeepers-dev-postgres16-1";
    spawnSync(
      "docker",
      [
        "exec",
        container,
        "psql",
        "-U",
        "housekeepers",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        `DROP DATABASE IF EXISTS "${name}" WITH (FORCE);`,
      ],
      { encoding: "utf8", timeout: 10_000 },
    );
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    dropTempDatabasesSync();
    process.kill(process.pid, signal);
  });
}
process.on("exit", dropTempDatabasesSync);

function controlUrl(port: number) {
  return `postgresql://housekeepers:housekeepers_dev@127.0.0.1:${port}/postgres`;
}

function adminUrl(port: number, database: string) {
  return `postgresql://housekeepers:housekeepers_dev@127.0.0.1:${port}/${database}`;
}

function roUrl(port: number, database: string) {
  return `postgresql://housekeepers_ro:housekeepers_ro_dev@127.0.0.1:${port}/${database}`;
}

function configFor(url: string) {
  return parseConfigText(
    `connections:
  - name: toko
    type: postgres
    url: \${PG_URL}
    capacity: 500GB
`,
    { PG_URL: url },
  );
}

async function createTempDatabase(port: number, prefix: string): Promise<string> {
  const name = `${prefix}_${process.pid}_${Date.now()}`.toLowerCase();
  const control = postgres(controlUrl(port), { max: 1 });
  try {
    await control.unsafe(`CREATE DATABASE ${name}`);
  } finally {
    await control.end({ timeout: 1 });
  }
  databases.push({ port, name });
  return name;
}

async function dropTempDatabase(port: number, name: string): Promise<void> {
  const index = databases.findIndex(
    (entry) => entry.port === port && entry.name === name,
  );
  if (index !== -1) databases.splice(index, 1);
  const control = postgres(controlUrl(port), { max: 1 });
  try {
    await control.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  } finally {
    await control.end({ timeout: 1 });
  }
}

describe("riwayat dengan PostgreSQL sungguhan (M4-P4, M4-P5)", () => {
  it("M4-P4 PostgreSQL 14: snapshot, baca table 3 kali, snapshot menghasilkan selisih baca 3 dan status aktif", async () => {
    const port = 55414;
    const database = await createTempDatabase(port, "hk_m4_p4");
    const admin = postgres(adminUrl(port, database), { max: 1 });
    const db = tempDb();
    try {
      await admin.unsafe(`CREATE TABLE public.buku (id int PRIMARY KEY, isi text)`);
      await admin.unsafe(
        `INSERT INTO public.buku SELECT g, 'baris ' || g FROM generate_series(1, 5) g`,
      );
      const config = configFor(roUrl(port, database));
      let clock = Date.now();
      await runSnapshot({ config, db, now: () => clock });

      for (let i = 0; i < 3; i += 1) {
        const reader = postgres(adminUrl(port, database), { max: 1 });
        await reader.unsafe(`SELECT * FROM public.buku`);
        await reader.end({ timeout: 1 });
      }
      // PostgreSQL 14 flushes session statistics shortly after the session ends.
      await new Promise((resolve) => setTimeout(resolve, 1000));

      clock += 60_000;
      await runSnapshot({ config, db, now: () => clock });

      const row = db
        .prepare(
          `SELECT ts.reads_delta AS readsDelta, ts.reset AS reset, t.last_read_at AS lastReadAt,
                  t.last_read_source AS lastReadSource
           FROM table_snapshots ts
           JOIN snapshots s ON s.id = ts.snapshot_id
           JOIN tables t ON t.id = ts.table_id
           WHERE t.connection = 'toko' AND t.schema = 'public' AND t.name = 'buku'
           ORDER BY s.id DESC LIMIT 1`,
        )
        .get() as {
        readsDelta: number;
        reset: number;
        lastReadAt: number;
        lastReadSource: string;
      };
      expect(row.readsDelta).toBe(3);
      expect(row.lastReadSource).toBe("delta");
      expect(row.lastReadAt).toBe(clock);

      const overview = getConnectionOverview(db, config, "toko");
      const table = overview?.tables.find(
        (item) => item.schema === "public" && item.name === "buku",
      );
      expect(table?.status.kind).toBe("active");
    } finally {
      db.close();
      await admin.end({ timeout: 1 });
      await dropTempDatabase(port, database);
    }
  });

  it("M4-P5 PostgreSQL 16: waktu baca sama dengan last_seq_scan atau last_idx_scan", async () => {
    const port = 55416;
    const database = await createTempDatabase(port, "hk_m4_p5");
    const admin = postgres(adminUrl(port, database), { max: 1 });
    try {
      await admin.unsafe(`CREATE TABLE public.catatan (id int PRIMARY KEY, isi text)`);
      await admin.unsafe(
        `INSERT INTO public.catatan SELECT g, 'isi ' || g FROM generate_series(1, 5) g`,
      );
      const reader = postgres(adminUrl(port, database), { max: 1 });
      await reader.unsafe(`SELECT * FROM public.catatan`);
      await reader.end({ timeout: 1 });
      await new Promise((resolve) => setTimeout(resolve, 600));

      const expectedRows = await admin.unsafe(
        `SELECT max(greatest((to_jsonb(s)->>'last_seq_scan')::timestamptz,
                            (to_jsonb(s)->>'last_idx_scan')::timestamptz)) AS last_read
         FROM pg_stat_user_tables s
         WHERE s.schemaname = 'public' AND s.relname = 'catatan'`,
      );
      const expected = expectedRows[0]?.last_read as Date | string | null;
      const expectedMs =
        expected instanceof Date ? expected.getTime() : Date.parse(String(expected));
      expect(Number.isFinite(expectedMs)).toBe(true);

      const connector = createPostgresConnector(roUrl(port, database));
      const reading = await connector.collect(AbortSignal.timeout(15_000));
      const table = reading.tables.find(
        (item) => item.schema === "public" && item.name === "catatan",
      );
      expect(table?.lastReadAt).toBe(expectedMs);
    } finally {
      await admin.end({ timeout: 1 });
      await dropTempDatabase(port, database);
    }
  });
});
