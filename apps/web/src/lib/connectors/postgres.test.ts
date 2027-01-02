import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { mapDriverError } from "./errors";
import { createPostgresConnector, createPostgresSession } from "./postgres";

const PORTS = { "14": 55414, "16": 55416 } as const;

function url(port: number, user: string, password: string, database = "housekeepers") {
  return `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`;
}

function roUrl(port: number) {
  return url(port, "housekeepers_ro", "housekeepers_ro_dev");
}

function adminUrl(port: number, database = "housekeepers") {
  return url(port, "housekeepers", "housekeepers_dev", database);
}

function ident(name: string) {
  return `"${name.replace(/"/g, '""')}"`;
}

function qualified(schema: string, name: string) {
  return `${ident(schema)}.${ident(name)}`;
}

const POSTGRES_CONTAINERS: Record<number, string> = {
  55414: "housekeepers-dev-postgres14-1",
  55416: "housekeepers-dev-postgres16-1",
};
const tempDatabases: Array<{ port: number; name: string }> = [];

function controlUrl(port: number) {
  return url(port, "housekeepers", "housekeepers_dev", "postgres");
}

async function createTempDatabase(port: number, prefix: string): Promise<string> {
  const name = `${prefix}_${process.pid}`.toLowerCase();
  const control = postgres(controlUrl(port), { max: 1 });
  try {
    await control.unsafe(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
    await control.unsafe(`CREATE DATABASE ${ident(name)}`);
  } finally {
    await control.end({ timeout: 1 });
  }
  tempDatabases.push({ port, name });
  return name;
}

async function dropTempDatabase(port: number, name: string): Promise<void> {
  const index = tempDatabases.findIndex(
    (entry) => entry.port === port && entry.name === name,
  );
  if (index !== -1) tempDatabases.splice(index, 1);
  const control = postgres(controlUrl(port), { max: 1 });
  try {
    await control.unsafe(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
  } finally {
    await control.end({ timeout: 1 });
  }
}

function dropTempDatabasesSync(): void {
  for (const { port, name } of tempDatabases.splice(0)) {
    spawnSync(
      "docker",
      [
        "exec",
        POSTGRES_CONTAINERS[port],
        "psql",
        "-U",
        "housekeepers",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        `DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE);`,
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

afterAll(async () => {
  while (tempDatabases.length) {
    const entry = tempDatabases[0];
    await dropTempDatabase(entry.port, entry.name);
  }
});

async function totalSize(
  sql: ReturnType<typeof postgres>,
  schema: string,
  name: string,
  kind: string,
): Promise<number> {
  if (kind === "partitioned") {
    const rows = await sql.unsafe(
      `SELECT coalesce(sum(pg_total_relation_size(c.oid)), 0)::bigint AS total
       FROM pg_inherits i
       JOIN pg_class p ON p.oid = i.inhparent
       JOIN pg_namespace n ON n.oid = p.relnamespace
       JOIN pg_class c ON c.oid = i.inhrelid
       WHERE n.nspname = $1 AND p.relname = $2`,
      [schema, name],
    );
    return Number(rows[0].total);
  }
  const rows = await sql.unsafe(
    "SELECT pg_total_relation_size($1::regclass)::bigint AS total",
    [qualified(schema, name)],
  );
  return Number(rows[0].total);
}

const EXPECTED_TABLES = [
  "crm.Customers Lama:table",
  "crm.customer_summary:materialized_view",
  "crm.customers:table",
  "logs.Tabel <b>:table",
  "logs.audit_2023:table",
  "logs.empty_table:table",
  "sales.Orders ARCHIVE:table",
  "sales.events:partitioned",
  "sales.orders:table",
].sort();

describe("pemetaan error konektor", () => {
  it("M1-L3 memetakan kode SQLSTATE dan jaringan tanpa meneruskan pesan driver", () => {
    expect(mapDriverError({ code: "28P01" })).toBe("AUTH_FAILED");
    expect(mapDriverError({ code: "28000" })).toBe("AUTH_FAILED");
    expect(mapDriverError({ code: "3D000" })).toBe("DATABASE_NOT_FOUND");
    expect(mapDriverError({ code: "42501" })).toBe("PERMISSION_DENIED");
    expect(mapDriverError({ code: "25006" })).toBe("PERMISSION_DENIED");
    expect(mapDriverError({ code: "57014" })).toBe("TIMEOUT");
    expect(mapDriverError({ code: "ECONNREFUSED" })).toBe("UNREACHABLE");
    expect(mapDriverError({ code: "ENOTFOUND" })).toBe("UNREACHABLE");
    expect(mapDriverError({ errno: -111 })).toBe("UNKNOWN");
    expect(mapDriverError({ code: "XX000", message: "rahasia" })).toBe("UNKNOWN");
  });
});

for (const version of ["14", "16"] as const) {
  describe(`PostgreSQL ${version}`, () => {
    const port = PORTS[version];
    const admin = postgres(adminUrl(port), { max: 1 });

    afterAll(async () => {
      await admin.end({ timeout: 1 });
    });

    it(`M1-P1 ${version}: snapshot dengan user tanpa grant cocok dengan pg_total_relation_size`, async () => {
      const connector = createPostgresConnector(roUrl(port));
      const reading = await connector.collect(AbortSignal.timeout(15_000));

      expect(reading.readUnit).toBe("scan");
      expect(reading.writeUnit).toBe("row");
      expect(reading.databaseBytes).toBeGreaterThan(0);
      expect(reading.warnings).toEqual([]);

      const actual = reading.tables
        .map((table) => `${table.schema}.${table.name}:${table.kind}`)
        .sort();
      expect(actual).toEqual(EXPECTED_TABLES);

      for (const table of reading.tables) {
        const direct = await totalSize(admin, table.schema, table.name, table.kind);
        expect(
          table.dataBytes + table.indexBytes,
          `${table.schema}.${table.name}`,
        ).toBe(direct);
      }
    });

    it(`M1-P2 ${version}: table berpartisi satu baris, ukuran jumlah partisi, baris tidak dihitung dua kali`, async () => {
      const connector = createPostgresConnector(roUrl(port));
      const reading = await connector.collect(AbortSignal.timeout(15_000));

      const events = reading.tables.filter(
        (t) => t.schema === "sales" && t.name.startsWith("events"),
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        schema: "sales",
        name: "events",
        kind: "partitioned",
        partitions: 2,
      });
      const direct = await totalSize(admin, "sales", "events", "partitioned");
      expect(events[0].dataBytes + events[0].indexBytes).toBe(direct);

      const db = await createTempDatabase(port, `hk_m1_p2_${version}`);
      const tempAdmin = postgres(adminUrl(port, db), { max: 1 });
      try {
        await tempAdmin.unsafe(
          `CREATE TABLE public.part (id int, k int) PARTITION BY RANGE (k)`,
        );
        await tempAdmin.unsafe(
          `CREATE TABLE public.part_a PARTITION OF public.part FOR VALUES FROM (0) TO (10)`,
        );
        await tempAdmin.unsafe(
          `CREATE TABLE public.part_b PARTITION OF public.part FOR VALUES FROM (10) TO (20)`,
        );
        await tempAdmin.unsafe(
          `INSERT INTO public.part (id, k)
           SELECT g, g % 20 FROM generate_series(1, 10) g`,
        );
        await tempAdmin.unsafe(`ANALYZE public.part`);
        await tempAdmin.unsafe(`ANALYZE public.part_a`);
        await tempAdmin.unsafe(`ANALYZE public.part_b`);

        const tempConnector = createPostgresConnector(url(port, "housekeepers_ro", "housekeepers_ro_dev", db));
        const withPart = await tempConnector.collect(AbortSignal.timeout(15_000));
        const part = withPart.tables.find((t) => t.schema === "public" && t.name === "part");
        expect(part).toBeDefined();
        expect(part?.partitions).toBe(2);
        expect(part?.rowEstimate).toBe(10);

        const children = await tempAdmin.unsafe(
          `SELECT coalesce(sum(c.reltuples), 0)::bigint AS rows
           FROM pg_inherits i
           JOIN pg_class p ON p.oid = i.inhparent
           JOIN pg_namespace n ON n.oid = p.relnamespace
           JOIN pg_class c ON c.oid = i.inhrelid
           WHERE n.nspname = $1 AND p.relname = $2`,
          ["public", "part"],
        );
        expect(part?.rowEstimate).toBe(Number(children[0].rows));
      } finally {
        await tempAdmin.end({ timeout: 1 });
        await dropTempDatabase(port, db);
      }
    });

    it(`M1-N7 ${version}: table yang belum di-analyze memberi rowEstimate null`, async () => {
      const db = await createTempDatabase(port, `hk_m1_n7_${version}`);
      const tempAdmin = postgres(adminUrl(port, db), { max: 1 });
      try {
        await tempAdmin.unsafe(
          `CREATE TABLE public.baru (id int PRIMARY KEY, note text)`,
        );
        await tempAdmin.unsafe(
          `INSERT INTO public.baru (id, note) VALUES (1, 'a'), (2, 'b')`,
        );
        const connector = createPostgresConnector(
          url(port, "housekeepers_ro", "housekeepers_ro_dev", db),
        );
        const reading = await connector.collect(AbortSignal.timeout(15_000));
        const table = reading.tables.find((t) => t.schema === "public" && t.name === "baru");
        expect(table).toBeDefined();
        expect(table?.rowEstimate).toBeNull();
      } finally {
        await tempAdmin.end({ timeout: 1 });
        await dropTempDatabase(port, db);
      }
    });

    it(`M1-L3 ${version}: check melaporkan versi`, async () => {
      const connector = createPostgresConnector(roUrl(port));
      const result = await connector.check(AbortSignal.timeout(15_000));
      expect(result).toEqual({
        ok: true,
        version: expect.stringMatching(new RegExp(`^${version}\\.`)),
      });
    });

    it(`M1-N1 ${version}: password salah, host salah, database tidak ada`, async () => {
      const wrongPassword = createPostgresConnector(
        url(port, "housekeepers_ro", "password-salah"),
      );
      expect(await wrongPassword.check(AbortSignal.timeout(15_000))).toEqual({
        ok: false,
        code: "AUTH_FAILED",
      });

      const wrongHost = createPostgresConnector(
        `postgresql://housekeepers_ro:housekeepers_ro_dev@127.0.0.1:55499/housekeepers`,
      );
      expect(await wrongHost.check(AbortSignal.timeout(15_000))).toEqual({
        ok: false,
        code: "UNREACHABLE",
      });

      const missingDb = createPostgresConnector(
        url(port, "housekeepers_ro", "housekeepers_ro_dev", "database_tidak_ada"),
      );
      expect(await missingDb.check(AbortSignal.timeout(15_000))).toEqual({
        ok: false,
        code: "DATABASE_NOT_FOUND",
      });
    });

    it(`M1-N2 ${version}: log dan error tidak memuat password, user, atau host`, async () => {
      const user = "user-rahasia-m1";
      const password = "password-rahasia-m1";
      const host = "127.0.0.1";
      const spies = [
        vi.spyOn(console, "log").mockImplementation(() => {}),
        vi.spyOn(console, "warn").mockImplementation(() => {}),
        vi.spyOn(console, "error").mockImplementation(() => {}),
        vi.spyOn(console, "info").mockImplementation(() => {}),
      ];
      try {
        const connector = createPostgresConnector(
          `postgresql://${user}:${password}@${host}:${port}/housekeepers`,
        );
        const checkResult = await connector.check(AbortSignal.timeout(15_000));
        expect(checkResult).toEqual({ ok: false, code: "AUTH_FAILED" });

        let thrown: unknown;
        try {
          await connector.collect(AbortSignal.timeout(15_000));
        } catch (err) {
          thrown = err;
        }
        expect(thrown).toBeInstanceOf(Error);
        const serialized = [
          JSON.stringify(checkResult),
          String(thrown),
          thrown instanceof Error ? thrown.stack ?? "" : "",
          ...spies.flatMap((spy) => spy.mock.calls.flat().map((v) => String(v))),
        ].join("\n");
        for (const secret of [user, password, host]) {
          expect(serialized).not.toContain(secret);
        }
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });

    it(`M1-N3 ${version}: sesi konektor menolak CREATE TABLE walau user punya hak tulis`, async () => {
      const db = await createTempDatabase(port, `hk_m1_n3_${version}`);
      const tempAdmin = postgres(adminUrl(port, db), { max: 1 });
      try {
        const sql = createPostgresSession(adminUrl(port, db));
        const tableName = `hk_readonly_${version}_${process.pid}`;
        try {
          await expect(
            sql.unsafe(`CREATE TABLE public.${ident(tableName)} (id int)`),
          ).rejects.toMatchObject({ code: "25006" });
        } finally {
          await sql.end({ timeout: 1 });
        }
        const check = await tempAdmin.unsafe("SELECT to_regclass($1) AS oid", [
          `public.${tableName}`,
        ]);
        expect(check[0].oid).toBeNull();
      } finally {
        await tempAdmin.end({ timeout: 1 });
        await dropTempDatabase(port, db);
      }
    });
  });
}
