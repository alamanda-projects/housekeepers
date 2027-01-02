import { spawnSync } from "node:child_process";
import mysql from "mysql2/promise";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { getConnectionOverview } from "@/lib/app-data";
import { parseConfigText } from "@/lib/config/config";
import { openDatabase } from "@/lib/storage/db";
import { runSnapshot } from "@/lib/snapshot/run";
import { mapDriverError } from "./errors";
import {
  createMysqlConnector,
  createMysqlSession,
  isUnsupportedMysqlVersion,
} from "./mysql";

const PORT = Number(process.env.HK_MYSQL_PORT ?? 53306);
const HOST = "127.0.0.1";
const RO_USER = "housekeepers_ro";
const RO_PASS = "housekeepers_ro_dev";
const RO_URL = `mysql://${RO_USER}:${RO_PASS}@${HOST}:${PORT}/`;
const ADMIN_URL = `mysql://housekeepers:housekeepers_dev@${HOST}:${PORT}/sales`;
const ROOT_URL = `mysql://root:housekeepers_dev@${HOST}:${PORT}/`;

const dirs: string[] = [];
const schemas: string[] = [];
const users: string[] = [];

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-mysql-"));
  dirs.push(dir);
  return openDatabase(join(dir, "housekeepers.db"));
}

function quoteIdent(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

async function adminConnection() {
  return mysql.createConnection({
    uri: ROOT_URL,
    connectTimeout: 10_000,
    allowPublicKeyRetrieval: true,
  });
}

async function ensureRoUser(connection: mysql.Connection): Promise<void> {
  await connection.query(
    `CREATE USER IF NOT EXISTS '${RO_USER}'@'%' IDENTIFIED BY '${RO_PASS}'`,
  );
  for (const grant of [
    `GRANT SHOW VIEW ON *.* TO '${RO_USER}'@'%'`,
    `GRANT SELECT ON performance_schema.table_io_waits_summary_by_table TO '${RO_USER}'@'%'`,
    `GRANT SELECT ON performance_schema.setup_instruments TO '${RO_USER}'@'%'`,
    `GRANT SELECT ON performance_schema.setup_consumers TO '${RO_USER}'@'%'`,
    `GRANT SELECT ON performance_schema.setup_objects TO '${RO_USER}'@'%'`,
    `GRANT SELECT (CHANNEL_NAME) ON performance_schema.replication_connection_configuration TO '${RO_USER}'@'%'`,
  ]) {
    await connection.query(grant);
  }
}

async function dropTracked(): Promise<void> {
  if (schemas.length === 0 && users.length === 0) return;
  const connection = await adminConnection();
  try {
    for (const schema of schemas.splice(0)) {
      await connection.query(`DROP DATABASE IF EXISTS ${quoteIdent(schema)}`);
    }
    for (const user of users.splice(0)) {
      await connection.query(`DROP USER IF EXISTS '${user}'@'%'`);
    }
  } finally {
    await connection.end();
  }
}

function dropTrackedSync(): void {
  const sql = [
    ...schemas.splice(0).map((schema) => `DROP DATABASE IF EXISTS ${quoteIdent(schema)};`),
    ...users.splice(0).map((user) => `DROP USER IF EXISTS '${user}'@'%';`),
  ];
  if (sql.length === 0) return;
  spawnSync(
    "docker",
    [
      "exec",
      "housekeepers-dev-mysql8-1",
      "mysql",
      "-uroot",
      "-phousekeepers_dev",
      "-e",
      sql.join(" "),
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    dropTrackedSync();
    process.kill(process.pid, signal);
  });
}
process.on("exit", dropTrackedSync);

afterEach(async () => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  await dropTracked();
});

afterAll(async () => {
  await dropTracked();
});

describe("pemetaan error konektor MySQL (M6-L2)", () => {
  it("M6-L2 memetakan kode MySQL dan jaringan tanpa meneruskan pesan driver", () => {
    expect(mapDriverError({ errno: 1045, code: "ER_ACCESS_DENIED_ERROR" })).toBe("AUTH_FAILED");
    expect(mapDriverError({ code: "ER_BAD_DB_ERROR", errno: 1049 })).toBe(
      "DATABASE_NOT_FOUND",
    );
    expect(
      mapDriverError({ code: "ER_TABLEACCESS_DENIED_ERROR", errno: 1142 }),
    ).toBe("PERMISSION_DENIED");
    expect(
      mapDriverError({ code: "ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION", errno: 1792 }),
    ).toBe("PERMISSION_DENIED");
    expect(mapDriverError({ code: "ER_QUERY_TIMEOUT", errno: 3024 })).toBe("TIMEOUT");
    expect(mapDriverError({ code: "PROTOCOL_CONNECTION_LOST" })).toBe("UNREACHABLE");
    expect(mapDriverError({ code: "ER_UNKNOWN_ERROR", message: "rahasia" })).toBe("UNKNOWN");
    expect(isUnsupportedMysqlVersion("8.0.46")).toBe(false);
    expect(isUnsupportedMysqlVersion("8.4.13")).toBe(false);
    expect(isUnsupportedMysqlVersion("5.7.44")).toBe(true);
    expect(isUnsupportedMysqlVersion("10.11.6-MariaDB-0+deb12u1")).toBe(true);
    expect(isUnsupportedMysqlVersion("5.5.5-10.6.16-MariaDB")).toBe(true);
  });

  it("M6-L2 check dan collect melaporkan AUTH_FAILED, DATABASE_NOT_FOUND, UNREACHABLE, TIMEOUT", async () => {
    const admin = await adminConnection();
    try {
      await ensureRoUser(admin);
    } finally {
      await admin.end();
    }
    const wrongPassword = createMysqlConnector(
      `mysql://${RO_USER}:password-salah@${HOST}:${PORT}/`,
    );
    expect(await wrongPassword.check(AbortSignal.timeout(15_000))).toEqual({
      ok: false,
      code: "AUTH_FAILED",
    });

    const missingDb = createMysqlConnector(
      `mysql://${RO_USER}:${RO_PASS}@${HOST}:${PORT}/database_tidak_ada`,
    );
    expect(await missingDb.check(AbortSignal.timeout(15_000))).toEqual({
      ok: false,
      code: "DATABASE_NOT_FOUND",
    });

    const unreachable = createMysqlConnector(
      `mysql://${RO_USER}:${RO_PASS}@${HOST}:1/`,
    );
    expect(await unreachable.check(AbortSignal.timeout(15_000))).toEqual({
      ok: false,
      code: "UNREACHABLE",
    });

    const connector = createMysqlConnector(RO_URL);
    await expect(connector.collect(AbortSignal.abort())).rejects.toMatchObject({
      code: "TIMEOUT",
    });
  });
});

describe("konektor MySQL sungguhan", () => {
  it("M6-P1 snapshot dengan user hak minimum: ukuran sama query langsung dan bukan cache lama", async () => {
    const admin = await adminConnection();
    const schema = `hk_m6_p1_${process.pid}`.toLowerCase();
    schemas.push(schema);
    try {
      await ensureRoUser(admin);
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(schema)}`);
      await admin.query(`CREATE DATABASE ${quoteIdent(schema)}`);
      await admin.query(
        `CREATE TABLE ${quoteIdent(schema)}.grow (
           id INT PRIMARY KEY AUTO_INCREMENT,
           payload VARCHAR(255) NOT NULL
         )`,
      );
      await admin.query("SET SESSION cte_max_recursion_depth = 2000");
      await admin.query(
        `INSERT INTO ${quoteIdent(schema)}.grow (payload)
         WITH RECURSIVE seq (n) AS (
           SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 1500
         )
         SELECT REPEAT('x', 200) FROM seq`,
      );

      await admin.query("SET SESSION information_schema_stats_expiry = 0");
      let direct = 0;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const [directRows] = await admin.query(
          `SELECT DATA_LENGTH + INDEX_LENGTH AS total
             FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'grow'`,
          [schema],
        );
        direct = Number((directRows as Array<{ total: unknown }>)[0]?.total);
        if (direct > 16_384) break;
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      expect(direct).toBeGreaterThan(16_384);

      const connector = createMysqlConnector(RO_URL);
      const reading = await connector.collect(AbortSignal.timeout(15_000));
      expect(reading.readUnit).toBe("row");
      expect(reading.writeUnit).toBe("row");
      expect(reading.statsResetAt).toBeNull();
      expect(reading.startedAt).not.toBeNull();
      expect(reading.databaseBytes).toBeGreaterThan(0);
      expect(reading.warnings).toEqual([]);

      const table = reading.tables.find(
        (item) => item.schema === schema && item.name === "grow",
      );
      expect(table).toBeDefined();
      expect(table?.sourceId).toBeNull();
      expect(table?.lastReadAt).toBeNull();
      expect(table?.dataBytes).toBeGreaterThan(16_384);
      expect((table?.dataBytes ?? 0) + (table?.indexBytes ?? 0)).toBe(direct);
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(schema)}`);
      await admin.end();
    }
  });

  it("M6-P1 check melaporkan versi MySQL 8", async () => {
    const connector = createMysqlConnector(RO_URL);
    const result = await connector.check(AbortSignal.timeout(15_000));
    expect(result).toEqual({ ok: true, version: expect.stringMatching(/^8\./) });
  });

  it("M6-P2 baca table 3 kali di antara snapshot: selisih baca > 0 dan status aktif", async () => {
    const admin = await adminConnection();
    const schema = `hk_m6_p2_${process.pid}`.toLowerCase();
    const db = tempDb();
    schemas.push(schema);
    try {
      await ensureRoUser(admin);
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(schema)}`);
      await admin.query(`CREATE DATABASE ${quoteIdent(schema)}`);
      await admin.query(
        `CREATE TABLE ${quoteIdent(schema)}.buku (id INT PRIMARY KEY, isi VARCHAR(100))`,
      );
      await admin.query(
        `INSERT INTO ${quoteIdent(schema)}.buku VALUES (1, 'a'), (2, 'b'), (3, 'c')`,
      );

      const config = parseConfigText(
        `connections:
  - name: erp
    type: mysql
    url: \${ERP_URL}
    capacity: 500GB
`,
        { ERP_URL: RO_URL },
      );
      let clock = Date.UTC(2027, 0, 10, 0, 0, 0);
      await runSnapshot({ config, db, now: () => clock });

      for (let i = 0; i < 3; i += 1) {
        await admin.query(`SELECT * FROM ${quoteIdent(schema)}.buku`);
      }

      clock += 60_000;
      await runSnapshot({ config, db, now: () => clock });
      const overview = getConnectionOverview(db, config, "erp");
      const table = overview?.tables.find(
        (item) => item.schema === schema && item.name === "buku",
      );
      expect(table).toBeDefined();
      expect(table?.readsDelta).toBeGreaterThan(0);
      expect(table?.status.kind).toBe("active");
      expect(table?.lastReadSource).toBe("delta");
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(schema)}`);
      await admin.end();
      db.close();
    }
  });

  it("M6-N3 tulis lewat sesi konektor ditolak karena read-only", async () => {
    const admin = await adminConnection();
    try {
      const session = await createMysqlSession(ADMIN_URL);
      try {
        await expect(
          session.query(
            `INSERT INTO sales.orders (id, customer_id, amount, created_at)
             VALUES (-999999, 1, 0, '2026-01-01 00:00:00')`,
          ),
        ).rejects.toMatchObject({ errno: 1792 });
        await expect(
          session.query("CREATE TABLE sales.hk_m6_readonly (id INT)"),
        ).rejects.toMatchObject({ errno: 1792 });
      } finally {
        await session.end();
      }
      const [rows] = await admin.query(
        "SELECT COUNT(*) AS n FROM sales.orders WHERE id = -999999",
      );
      expect(Number((rows as Array<{ n: number }>)[0]?.n)).toBe(0);
    } finally {
      await admin.end();
    }
  });

  it("M6-L2 sesi memakai pengaturan session.sql (read only, timeout, stats expiry)", async () => {
    const admin = await adminConnection();
    try {
      await ensureRoUser(admin);
    } finally {
      await admin.end();
    }
    const session = await createMysqlSession(RO_URL);
    try {
      const [rows] = await session.query(
        "SELECT @@session.transaction_read_only AS ro, @@session.max_execution_time AS t, @@session.information_schema_stats_expiry AS e",
      );
      expect(rows).toEqual([{ ro: 1, t: 30000, e: 0 }]);
    } finally {
      await session.end();
    }
  });

  it("M6-L2 hak performance_schema kurang: aktivitas null, ukuran tetap tampil", async () => {
    const admin = await adminConnection();
    const user = `hk_m6_sv_${process.pid}`.toLowerCase();
    users.push(user);
    try {
      await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
      await admin.query(`CREATE USER '${user}'@'%' IDENTIFIED BY 'ro'`);
      await admin.query(`GRANT SHOW VIEW ON *.* TO '${user}'@'%'`);
      const connector = createMysqlConnector(`mysql://${user}:ro@${HOST}:${PORT}/`);
      const reading = await connector.collect(AbortSignal.timeout(15_000));
      expect(reading.databaseBytes).toBeGreaterThan(0);
      expect(reading.tables.length).toBeGreaterThanOrEqual(8);
      for (const table of reading.tables) {
        expect(table.dataBytes).toBeGreaterThan(0);
        expect(table.readsTotal).toBeNull();
        expect(table.writesTotal).toBeNull();
      }
    } finally {
      await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
      await admin.end();
    }
  });

  it("M6-L2 user tanpa SHOW VIEW: PERMISSION_DENIED, bukan 0 table", async () => {
    const admin = await adminConnection();
    const user = `hk_m6_none_${process.pid}`.toLowerCase();
    users.push(user);
    try {
      await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
      await admin.query(`CREATE USER '${user}'@'%' IDENTIFIED BY 'ro'`);
      const connector = createMysqlConnector(`mysql://${user}:ro@${HOST}:${PORT}/`);
      expect(await connector.check(AbortSignal.timeout(15_000))).toEqual({
        ok: false,
        code: "PERMISSION_DENIED",
      });
      await expect(connector.collect(AbortSignal.timeout(15_000))).rejects.toMatchObject({
        code: "PERMISSION_DENIED",
      });
    } finally {
      await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
      await admin.end();
    }
  });

  it("M6-R10 hak replication_connection_configuration kurang: aktivitas null, ukuran tetap tampil", async () => {
    const admin = await adminConnection();
    const user = `hk_m6_norepl_${process.pid}`.toLowerCase();
    users.push(user);
    try {
      await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
      await admin.query(`CREATE USER '${user}'@'%' IDENTIFIED BY 'ro'`);
      for (const grant of [
        `GRANT SHOW VIEW ON *.* TO '${user}'@'%'`,
        `GRANT SELECT ON performance_schema.table_io_waits_summary_by_table TO '${user}'@'%'`,
        `GRANT SELECT ON performance_schema.setup_instruments TO '${user}'@'%'`,
        `GRANT SELECT ON performance_schema.setup_consumers TO '${user}'@'%'`,
        `GRANT SELECT ON performance_schema.setup_objects TO '${user}'@'%'`,
      ]) {
        await admin.query(grant);
      }
      const connector = createMysqlConnector(`mysql://${user}:ro@${HOST}:${PORT}/`);
      const reading = await connector.collect(AbortSignal.timeout(15_000));
      expect(reading.databaseBytes).toBeGreaterThan(0);
      expect(reading.tables.length).toBeGreaterThanOrEqual(8);
      for (const table of reading.tables) {
        expect(table.readsTotal, `${table.schema}.${table.name}`).toBeNull();
        expect(table.writesTotal, `${table.schema}.${table.name}`).toBeNull();
        expect(table.dataBytes + table.indexBytes).toBeGreaterThan(0);
      }
    } finally {
      await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
      await admin.end();
    }
  });

  it("M6-L2 koneksi TLS dengan parameter ssl bekerja dan memakai cipher", async () => {
    const admin = await adminConnection();
    try {
      await ensureRoUser(admin);
    } finally {
      await admin.end();
    }
    const url = `${RO_URL}?ssl=${encodeURIComponent(
      JSON.stringify({ rejectUnauthorized: false }),
    )}`;
    const session = await createMysqlSession(url);
    try {
      const [rows] = await session.query("SHOW STATUS LIKE 'Ssl_cipher'");
      const value = (rows as Array<{ Value?: string }>)[0]?.Value ?? "";
      expect(value).not.toBe("");
    } finally {
      await session.end();
    }
  });
});
