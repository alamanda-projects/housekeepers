import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));
const templatesDir = join(repoRoot, "skills/data-housekeeping/templates/scripts");
const queriesDir = join(repoRoot, "skills/data-housekeeping/queries/postgres");

const CONTAINERS = {
  "14": "housekeepers-dev-postgres14-1",
  "16": "housekeepers-dev-postgres16-1",
} as const;

type Version = keyof typeof CONTAINERS;

function psql(
  version: Version,
  database: string,
  input: string,
  user = "housekeepers",
  csv = false,
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(
    "docker",
    [
      "exec",
      "-i",
      CONTAINERS[version],
      "psql",
      "-U",
      user,
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
      "--no-psqlrc",
      ...(csv ? ["--csv"] : []),
    ],
    {
      encoding: "utf8",
      input,
      timeout: 20_000,
    },
  );
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function renderScript(name: string, values: Record<string, string>): string {
  const template = readFileSync(join(templatesDir, name), "utf8");
  return template.replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`placeholder tidak terisi: ${key}`);
    return value;
  });
}

const created: Array<{ version: Version; name: string }> = [];

afterAll(() => {
  for (const { version, name } of created) {
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(name)};`);
  }
});

describe("query metadata di PostgreSQL sungguhan", () => {
  for (const version of ["14", "16"] as const) {
    it(`M2-L2 query metadata berjalan dengan user read-only di PostgreSQL ${version}`, () => {
      const inventory = psql(
        version,
        "housekeepers",
        readFileSync(join(queriesDir, "inventory.sql"), "utf8"),
        "housekeepers_ro",
        true,
      );
      expect(inventory.status, inventory.stderr).toBe(0);
      expect(inventory.stdout.split("\n")[0]).toBe(
        "schema,table,kind,source_id,partitions,data_bytes,index_bytes,row_estimate,reads_total,writes_total,last_read_at,referenced_by_fk,referenced_by_view",
      );
      expect(inventory.stdout).toContain("sales,orders");

      const refs = psql(
        version,
        "housekeepers",
        readFileSync(join(queriesDir, "references.sql"), "utf8"),
        "housekeepers_ro",
        true,
      );
      expect(refs.status, refs.stderr).toBe(0);
      expect(refs.stdout).toContain("crm,customers,view,crm.customer_summary");

      const privileges = psql(
        version,
        "housekeepers",
        readFileSync(join(queriesDir, "privileges.sql"), "utf8"),
        "housekeepers_ro",
        true,
      );
      expect(privileges.status, privileges.stderr).toBe(0);
      const lines = privileges.stdout.trim().split("\n");
      expect(lines[1]).toBe("housekeepers_ro,f,f,f,0,0,0,0,0,11");
    });
  }
});

describe("templat skrip di PostgreSQL sungguhan", () => {
  async function runScripts(version: Version) {
    const db = `hk_m2_scripts_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });

    const schema = "m2_script";
    const table = "Orders ARCHIVE";
    const quarantine = `${table}__quarantine`;
    const archiveFile = `/tmp/hk_m2_${version}_${process.pid}.csv`;
    const qualified = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA ${quoteIdent(schema)};
       CREATE TABLE ${qualified} (id int PRIMARY KEY, note text, created_at timestamptz);
       COMMENT ON TABLE ${qualified} IS 'original comment';
       INSERT INTO ${qualified} VALUES
         (1, 'alpha', '2026-01-01 00:00:00+00'),
         (2, 'beta, gamma', '2026-01-02 00:00:00+00'),
         (3, E'delta\\nepsilon', '2026-01-03 00:00:00+00');
       `,
    );
    expect(setup.status, setup.stderr).toBe(0);

    const values = {
      decision_id: `2027-01-05-${schema}.${table}`,
      approved_by: "QA Approver",
      approved_at: "2027-01-05",
      schema,
      table,
      quarantine_table: quarantine,
      schema_ident: quoteIdent(schema),
      table_ident: quoteIdent(table),
      quarantine_ident: quoteIdent(quarantine),
      archive_file: archiveFile,
      quarantine_days: "30",
    };

    const archive = psql(version, db, renderScript("1-archive.sql", values));
    expect(archive.status, archive.stderr).toBe(0);
    const verify = psql(version, db, renderScript("2-verify.sql", values));
    expect(verify.status, verify.stderr).toBe(0);
    expect(`${verify.stdout}\n${verify.stderr}`).toContain("restore verification passed: 3 rows");

    const quarantineRun = psql(version, db, renderScript("3-quarantine.sql", values));
    expect(quarantineRun.status, quarantineRun.stderr).toBe(0);
    const afterQuarantine = psql(
      version,
      db,
      `SELECT to_regclass('${schema}.${quoteIdent(table)}') IS NULL AS original_gone,
              to_regclass('${schema}.${quoteIdent(quarantine)}') IS NOT NULL AS quarantine_present;
       SELECT obj_description(c.oid, 'pg_class') LIKE '%reads_baseline%' AS has_metadata,
              obj_description(c.oid, 'pg_class') LIKE '%quarantine_days%' AS has_quarantine_days
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = '${schema}' AND c.relname = '${quarantine}';`,
      "housekeepers",
      true,
    );
    expect(afterQuarantine.status, afterQuarantine.stderr).toBe(0);
    expect(afterQuarantine.stdout).toContain("t,t");
    expect(afterQuarantine.stdout).toContain("t,t\n");

    // M2-R1: dropping before quarantine_days has elapsed is refused.
    const tooEarly = psql(version, db, renderScript("4-drop.sql", values));
    expect(tooEarly.status).not.toBe(0);
    expect(`${tooEarly.stdout}\n${tooEarly.stderr}`).toMatch(/quarantine period|quarantine_days/i);
    const stillQuarantined = psql(
      version,
      db,
      `SELECT to_regclass('${schema}.${quoteIdent(quarantine)}') IS NOT NULL AS quarantine_present;`,
      "housekeepers",
      true,
    );
    expect(stillQuarantined.stdout).toContain("t");

    const rollback = psql(version, db, renderScript("rollback.sql", values));
    expect(rollback.status, rollback.stderr).toBe(0);
    const afterRollback = psql(
      version,
      db,
      `SELECT count(*) AS rows FROM ${qualified};
       SELECT obj_description(c.oid, 'pg_class') AS comment
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = '${schema}' AND c.relname = '${table}';
       SELECT to_regclass('${schema}.${quoteIdent(quarantine)}') IS NULL AS quarantine_gone;`,
      "housekeepers",
      true,
    );
    expect(afterRollback.status, afterRollback.stderr).toBe(0);
    expect(afterRollback.stdout).toContain("rows\n3\ncomment\noriginal comment\nquarantine_gone\nt\n");

    // M2-N6: a read during quarantine must stop the drop script.
    // quarantine_days is set to 0 for the legitimate-drop cases in this test.
    const zeroDays = { ...values, quarantine_days: "0" };
    const quarantineAgain = psql(version, db, renderScript("3-quarantine.sql", zeroDays));
    expect(quarantineAgain.status, quarantineAgain.stderr).toBe(0);
    const readDuringQuarantine = psql(
      version,
      db,
      `SELECT count(*) FROM ${quoteIdent(schema)}.${quoteIdent(quarantine)};
       SELECT pg_sleep(1.5);`,
    );
    expect(readDuringQuarantine.status, readDuringQuarantine.stderr).toBe(0);
    const refused = psql(version, db, renderScript("4-drop.sql", zeroDays));
    expect(refused.status).not.toBe(0);
    expect(`${refused.stdout}\n${refused.stderr}`).toMatch(
      /read during quarantine|scan at .* after quarantine|refusing to drop/i,
    );
    const stillThere = psql(
      version,
      db,
      `SELECT to_regclass('${schema}.${quoteIdent(quarantine)}') IS NOT NULL AS quarantine_present;`,
      "housekeepers",
      true,
    );
    expect(stillThere.stdout).toContain("t");

    // A rollback still works after the refused drop, then an unread quarantine may drop.
    const rollback2 = psql(version, db, renderScript("rollback.sql", values));
    expect(rollback2.status, rollback2.stderr).toBe(0);
    const quarantine3 = psql(version, db, renderScript("3-quarantine.sql", zeroDays));
    expect(quarantine3.status, quarantine3.stderr).toBe(0);
    const dropped = psql(version, db, renderScript("4-drop.sql", zeroDays));
    expect(dropped.status, dropped.stderr).toBe(0);
    const afterDrop = psql(
      version,
      db,
      `SELECT to_regclass('${schema}.${quoteIdent(table)}') IS NULL AS original_gone,
              to_regclass('${schema}.${quoteIdent(quarantine)}') IS NULL AS quarantine_gone;`,
      "housekeepers",
      true,
    );
    expect(afterDrop.stdout).toContain("t,t");
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-L3 template skrip lima bagian berjalan di PostgreSQL ${version} termasuk M2-N6`,
      async () => {
        await runScripts(version);
      },
      35_000,
    );
  }

  async function runPartitioned(version: Version) {
    const db = `hk_m2_part_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });
    const schema = "m2 part";
    const table = "Events PART";
    const quarantine = `${table}__quarantine`;
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA ${quoteIdent(schema)};
       CREATE TABLE ${quoteIdent(schema)}.${quoteIdent(table)} (id int, d date) PARTITION BY RANGE (d);
       CREATE TABLE ${quoteIdent(schema)}.${quoteIdent(`${table}_2026`)} PARTITION OF ${quoteIdent(schema)}.${quoteIdent(table)}
         FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
       INSERT INTO ${quoteIdent(schema)}.${quoteIdent(table)} VALUES (1, '2026-06-01');`,
    );
    expect(setup.status, setup.stderr).toBe(0);
    const values = {
      decision_id: `2027-01-05-${schema}.${table}`,
      approved_by: "QA Approver",
      approved_at: "2027-01-05",
      schema,
      table,
      quarantine_table: quarantine,
      schema_ident: quoteIdent(schema),
      table_ident: quoteIdent(table),
      quarantine_ident: quoteIdent(quarantine),
      quarantine_days: "0",
      archive_file: `/tmp/hk_m2_part_${version}_${process.pid}.csv`,
    };
    const quarantineRun = psql(version, db, renderScript("3-quarantine.sql", values));
    expect(quarantineRun.status, quarantineRun.stderr).toBe(0);
    const rollback = psql(version, db, renderScript("rollback.sql", values));
    expect(rollback.status, rollback.stderr).toBe(0);
    const quarantineAgain = psql(version, db, renderScript("3-quarantine.sql", values));
    expect(quarantineAgain.status, quarantineAgain.stderr).toBe(0);
    const dropped = psql(version, db, renderScript("4-drop.sql", values));
    expect(dropped.status, dropped.stderr).toBe(0);
    const afterDrop = psql(
      version,
      db,
      `SELECT to_regclass('${quoteIdent(schema)}.${quoteIdent(table)}') IS NULL AS original_gone,
              to_regclass('${quoteIdent(schema)}.${quoteIdent(`${table}_2026`)}') IS NULL AS child_gone;`,
      "housekeepers",
      true,
    );
    expect(afterDrop.stdout).toContain("t,t");
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R1 karantina memeriksa quarantine_days dan mendukung table berpartisi di PostgreSQL ${version}`,
      async () => {
        await runPartitioned(version);
      },
      35_000,
    );
  }
});
