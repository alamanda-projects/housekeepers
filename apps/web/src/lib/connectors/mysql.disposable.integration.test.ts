import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { afterEach, describe, expect, it } from "vitest";
import { getConnectionOverview } from "@/lib/app-data";
import { parseConfigText } from "@/lib/config/config";
import { openDatabase } from "@/lib/storage/db";
import { runSnapshot } from "@/lib/snapshot/run";
import { createMysqlConnector } from "./mysql";

const HOST = "127.0.0.1";
const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));
const initFile = join(repoRoot, "ops/dev/mysql/init.sql");
const PORT_MIN = 53320;
const PORT_MAX = 53324;
const containers: string[] = [];
const dirs: string[] = [];

async function freePort(): Promise<number> {
  for (let port = PORT_MIN; port <= PORT_MAX; port += 1) {
    const available = await new Promise<boolean>((resolve) => {
      const server = createServer();
      server.once("error", () => resolve(false));
      server.listen(port, HOST, () => {
        const address = server.address() as AddressInfo;
        server.close(() => resolve(address.port === port));
      });
    });
    if (available) return port;
  }
  throw new Error("tidak ada port bebas 53320-53324");
}

function docker(args: string[], timeout = 60_000) {
  const result = spawnSync("docker", args, { encoding: "utf8", timeout });
  if (result.status !== 0) {
    throw new Error(
      `docker ${args.join(" ")} gagal: ${result.stderr || result.stdout}`,
    );
  }
  return result.stdout;
}

async function waitReady(port: number): Promise<void> {
  const deadline = Date.now() + 120_000;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      const connection = await mysql.createConnection({
        uri: `mysql://root:housekeepers_dev@${HOST}:${port}/`,
        connectTimeout: 2_000,
        allowPublicKeyRetrieval: true,
      });
      try {
        const [rows] = await connection.query(
          "SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = 'sales'",
        );
        if (Number((rows as Array<{ n: number }>)[0]?.n) > 0) return;
      } finally {
        await connection.end();
      }
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`MySQL tidak siap: ${String(lastError)}`);
}

async function startContainer(
  label: string,
  image: string,
  extraArgs: string[] = [],
): Promise<{ name: string; port: number }> {
  const port = await freePort();
  const name = `hk-m6dev-${label}-${process.pid}`;
  containers.push(name);
  docker([
    "run",
    "-d",
    "--name",
    name,
    "-p",
    `${HOST}:${port}:3306`,
    "-e",
    "MYSQL_ROOT_PASSWORD=housekeepers_dev",
    "-e",
    "MYSQL_USER=housekeepers",
    "-e",
    "MYSQL_PASSWORD=housekeepers_dev",
    "-v",
    `${initFile}:/docker-entrypoint-initdb.d/10-init.sql:ro`,
    image,
    ...extraArgs,
  ]);
  await waitReady(port);
  return { name, port };
}

function stopContainer(name: string): void {
  const index = containers.indexOf(name);
  if (index !== -1) containers.splice(index, 1);
  spawnSync("docker", ["rm", "-f", "-v", name], { encoding: "utf8", timeout: 30_000 });
}

function stopAllContainers(): void {
  for (const name of containers.splice(0)) {
    spawnSync("docker", ["rm", "-f", "-v", name], { encoding: "utf8", timeout: 30_000 });
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    stopAllContainers();
    process.kill(process.pid, signal);
  });
}
process.on("exit", stopAllContainers);

afterEach(() => {
  for (const name of containers.splice(0)) {
    spawnSync("docker", ["rm", "-f", "-v", name], { encoding: "utf8", timeout: 30_000 });
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-mysql-disposable-"));
  dirs.push(dir);
  return openDatabase(join(dir, "housekeepers.db"));
}

function roUrl(port: number) {
  return `mysql://housekeepers_ro:housekeepers_ro_dev@${HOST}:${port}/`;
}

function rootConnection(port: number) {
  return mysql.createConnection({
    uri: `mysql://root:housekeepers_dev@${HOST}:${port}/`,
    connectTimeout: 10_000,
    allowPublicKeyRetrieval: true,
  });
}

function configFor(url: string) {
  return parseConfigText(
    `connections:
  - name: erp
    type: mysql
    url: \${ERP_URL}
    capacity: 500GB
`,
    { ERP_URL: url },
  );
}

describe("MySQL sekali pakai (M6-N1, M6-N2, 8.4)", () => {
  it(
    "M6-N1 restart MySQL di antara snapshot dianggap reset dan tidak ada selisih negatif",
    async () => {
      const { name, port } = await startContainer("restart", "mysql:8.0");
      const config = configFor(roUrl(port));
      const db = tempDb();
      try {
        let clock = Date.UTC(2027, 0, 10, 0, 0, 0);
        await runSnapshot({ config, db, now: () => clock });
        const beforeRead = await rootConnection(port);
        try {
          for (let i = 0; i < 2; i += 1) {
            await beforeRead.query("SELECT * FROM sales.orders");
          }
        } finally {
          await beforeRead.end();
        }
        clock += 60_000;
        await runSnapshot({ config, db, now: () => clock });

        const first = db
          .prepare(
            `SELECT ts.reads_total, ts.reads_delta, ts.reset, s.started_at
               FROM table_snapshots ts
               JOIN snapshots s ON s.id = ts.snapshot_id
               JOIN tables t ON t.id = ts.table_id
              WHERE t.connection = 'erp' AND t.schema = 'sales' AND t.name = 'orders'
              ORDER BY s.taken_at DESC, s.id DESC LIMIT 1`,
          )
          .get() as {
          reads_total: number;
          reads_delta: number;
          reset: number;
          started_at: number;
        };
        expect(first.reads_delta).toBeGreaterThan(0);
        expect(first.reset).toBe(0);

        await new Promise((resolve) => setTimeout(resolve, 1500));
        docker(["restart", "-t", "20", name]);
        await waitReady(port);

        const afterRead = await rootConnection(port);
        try {
          await afterRead.query("SELECT * FROM sales.orders");
        } finally {
          await afterRead.end();
        }
        clock += 60_000;
        await runSnapshot({ config, db, now: () => clock });

        const second = db
          .prepare(
            `SELECT ts.reads_total, ts.reads_delta, ts.writes_delta, ts.reset, s.started_at
               FROM table_snapshots ts
               JOIN snapshots s ON s.id = ts.snapshot_id
               JOIN tables t ON t.id = ts.table_id
              WHERE t.connection = 'erp' AND t.schema = 'sales' AND t.name = 'orders'
              ORDER BY s.taken_at DESC, s.id DESC LIMIT 1`,
          )
          .get() as {
          reads_total: number;
          reads_delta: number;
          writes_delta: number;
          reset: number;
          started_at: number;
        };
        expect(second.reset).toBe(1);
        expect(second.reads_delta).toBeLessThanOrEqual(second.reads_total);
        expect(second.reads_delta).toBeGreaterThanOrEqual(0);
        expect(second.reads_delta).not.toBe(
          second.reads_total - first.reads_total,
        );
        expect(second.started_at).not.toBe(first.started_at);
      } finally {
        db.close();
        stopContainer(name);
      }
    },
    120_000,
  );

  it(
    "M6-N2 performance_schema mati: aktivitas tidak tersedia, ukuran tetap tampil",
    async () => {
      const { name, port } = await startContainer("psoff", "mysql:8.0", [
        "--performance-schema=OFF",
      ]);
      const db = tempDb();
      try {
        const config = configFor(roUrl(port));
        const connector = createMysqlConnector(roUrl(port));
        const reading = await connector.collect(AbortSignal.timeout(15_000));
        expect(reading.databaseBytes).toBeGreaterThan(0);
        expect(reading.tables.length).toBeGreaterThanOrEqual(8);
        expect(reading.tables.find((t) => t.name === "orders")).toMatchObject({
          readsTotal: null,
          writesTotal: null,
        });
        expect(
          (reading.tables.find((t) => t.name === "orders")?.dataBytes ?? 0) +
            (reading.tables.find((t) => t.name === "orders")?.indexBytes ?? 0),
        ).toBeGreaterThan(0);

        const takenAt = Date.UTC(2027, 0, 1);
        // Simulate 100 days of snapshots with no activity counters.
        const firstReading = { ...reading, takenAt };
        const { saveSnapshot } = await import("@/lib/storage/snapshots");
        saveSnapshot(db, {
          connection: { name: "erp", type: "mysql" },
          takenAt,
          reading: firstReading,
          errorCode: null,
          capacity: {
            source: "manual",
            capacityBytes: 500_000_000_000,
            availBytes: null,
            status: null,
            mounts: null,
          },
        });
        const later = takenAt + 100 * 86_400_000;
        saveSnapshot(db, {
          connection: { name: "erp", type: "mysql" },
          takenAt: later,
          reading: { ...reading, takenAt: later },
          errorCode: null,
          capacity: {
            source: "manual",
            capacityBytes: 500_000_000_000,
            availBytes: null,
            status: null,
            mounts: null,
          },
        });
        const overview = getConnectionOverview(db, config, "erp");
        const orders = overview?.tables.find(
          (t) => t.schema === "sales" && t.name === "orders",
        );
        expect(orders?.readsTotal).toBeNull();
        expect(orders?.status.kind).toBe("notEnoughData");
      } finally {
        db.close();
        stopContainer(name);
      }
    },
    120_000,
  );

  it(
    "M6-L2 MySQL 8.4 didukung: check dan ukuran sama dengan query langsung",
    async () => {
      const { name, port } = await startContainer("84", "mysql:8.4");
      try {
        const connector = createMysqlConnector(roUrl(port));
        const check = await connector.check(AbortSignal.timeout(15_000));
        expect(check).toEqual({
          ok: true,
          version: expect.stringMatching(/^8\.4\./),
        });
        const reading = await connector.collect(AbortSignal.timeout(15_000));
        const root = await rootConnection(port);
        try {
          await root.query("SET SESSION information_schema_stats_expiry = 0");
          const [rows] = await root.query(
            `SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS table_name,
                    DATA_LENGTH + INDEX_LENGTH AS total
               FROM information_schema.TABLES
              WHERE TABLE_TYPE = 'BASE TABLE'
                AND TABLE_SCHEMA IN ('sales', 'logs', 'crm')`,
          );
          const direct = new Map(
            (rows as Array<{ schema_name: string; table_name: string; total: unknown }>).map(
              (row) => [`${row.schema_name}.${row.table_name}`, Number(row.total)],
            ),
          );
          for (const table of reading.tables) {
            expect(
              table.dataBytes + table.indexBytes,
              `${table.schema}.${table.name}`,
            ).toBe(direct.get(`${table.schema}.${table.name}`));
          }
        } finally {
          await root.end();
        }
      } finally {
        stopContainer(name);
      }
    },
    120_000,
  );
});
