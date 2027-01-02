import { spawn, spawnSync } from "node:child_process";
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

function startPsql(
  version: Version,
  database: string,
  input: string,
  user = "housekeepers",
): {
  child: ReturnType<typeof spawn>;
  done: Promise<{ status: number | null; stdout: string; stderr: string }>;
} {
  const child = spawn(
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
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  child.stdin.end(input);
  const done = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    child.on("close", (code) => resolve({ status: code, stdout, stderr }));
  });
  return { child, done };
}

function readContainerFile(version: Version, path: string): string {
  const result = spawnSync("docker", ["exec", CONTAINERS[version], "cat", path], {
    encoding: "utf8",
    timeout: 10_000,
  });
  if (result.status !== 0) throw new Error(`gagal membaca ${path}: ${result.stderr}`);
  return result.stdout;
}

function writeContainerFile(version: Version, path: string, content: string, append = false): void {
  const result = spawnSync(
    "docker",
    [
      "exec",
      "-i",
      CONTAINERS[version],
      "sh",
      "-c",
      append ? `cat >> '${path}'` : `cat > '${path}'`,
    ],
    { encoding: "utf8", input: content, timeout: 10_000 },
  );
  if (result.status !== 0) throw new Error(`gagal menulis ${path}: ${result.stderr}`);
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

function dropDatabase(version: Version, name: string): void {
  const index = created.findIndex(
    (entry) => entry.version === version && entry.name === name,
  );
  if (index !== -1) created.splice(index, 1);
  psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE);`);
}

function dropCreated(): void {
  for (const { version, name } of created.splice(0)) {
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE);`);
  }
}

async function withTempDatabaseCleanup(run: () => Promise<void>): Promise<void> {
  const mark = created.length;
  try {
    await run();
  } finally {
    for (const entry of created.slice(mark)) dropDatabase(entry.version, entry.name);
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    dropCreated();
    process.kill(process.pid, signal);
  });
}
process.on("exit", dropCreated);

afterAll(() => {
  dropCreated();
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
        "schema,table,kind,source_id,partitions,data_bytes,index_bytes,row_estimate,reads_total,writes_total,last_read_at,referenced_by_fk,referenced_by_view,stats_reset",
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
      archive_schema_file: `${archiveFile}.schema.sql`,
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
        await withTempDatabaseCleanup(() => runScripts(version));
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
        await withTempDatabaseCleanup(() => runPartitioned(version));
      },
      35_000,
    );
  }

  async function runArchiveStructure(version: Version) {
    const db = `hk_m2_archive_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });
    const schema = "Ops Schema";
    const table = "Mixed Case Table";
    const qualified = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA ${quoteIdent(schema)};
       CREATE TABLE ${qualified} (
         id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
         sku text NOT NULL CONSTRAINT sku_not_empty CHECK (sku <> ''),
         qty integer NOT NULL DEFAULT 7,
         total integer GENERATED ALWAYS AS (qty * 3) STORED,
         created_at timestamptz NOT NULL DEFAULT '2026-01-01 00:00:00+00'
       );
       ALTER TABLE ${qualified} ADD CONSTRAINT sku_unique UNIQUE (sku);
       CREATE INDEX "Mixed Case qty idx" ON ${qualified} (qty);
       COMMENT ON TABLE ${qualified} IS 'table comment';
       COMMENT ON COLUMN ${qualified}.sku IS 'sku comment';
       INSERT INTO ${qualified} (id, sku, qty) OVERRIDING SYSTEM VALUE
         VALUES (5, 'A', 2), (9, 'B', 3), (12, 'C', 4);
       CREATE TABLE ${quoteIdent(schema)}.events_part (id int, d date) PARTITION BY RANGE (d);
       CREATE TABLE ${quoteIdent(schema)}.events_part_2026 PARTITION OF ${quoteIdent(schema)}.events_part
         FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
       CREATE MATERIALIZED VIEW ${quoteIdent(schema)}.summary AS SELECT count(*) AS n FROM ${qualified};`,
    );
    expect(setup.status, setup.stderr).toBe(0);

    const archiveFile = `/tmp/hk_m2_r2_${version}_${process.pid}.csv`;
    const schemaFile = `${archiveFile}.schema.sql`;
    const values = {
      decision_id: `2027-01-05-${schema}.${table}`,
      approved_by: "QA Approver",
      approved_at: "2027-01-05",
      schema,
      table,
      quarantine_table: `${table}__quarantine`,
      schema_ident: quoteIdent(schema),
      table_ident: quoteIdent(table),
      quarantine_ident: quoteIdent(`${table}__quarantine`),
      archive_file: archiveFile,
      archive_schema_file: schemaFile,
      quarantine_days: "0",
    };

    const archive = psql(version, db, renderScript("1-archive.sql", values));
    expect(archive.status, archive.stderr).toBe(0);
    const structure = readContainerFile(version, schemaFile);
    expect(structure).toContain('CREATE TABLE "Mixed Case Table"');
    expect(structure).toContain("GENERATED ALWAYS AS IDENTITY");
    expect(structure).toContain("GENERATED ALWAYS AS");
    expect(structure).toContain("DEFAULT 7");
    expect(structure).toContain("PRIMARY KEY");
    expect(structure).toContain("CHECK");
    expect(structure).toContain("CONSTRAINT sku_unique UNIQUE");
    expect(structure).toContain("CREATE INDEX");
    expect(structure).toContain("COMMENT ON TABLE");
    expect(structure).toContain("COMMENT ON COLUMN");
    expect(structure).not.toContain("Ops Schema");
    expect(readContainerFile(version, archiveFile)).toContain("5,A,2,6,2026-01-01");

    const verify = psql(version, db, renderScript("2-verify.sql", values));
    expect(verify.status, verify.stderr).toBe(0);
    expect(`${verify.stdout}\n${verify.stderr}`).toContain("restore verification passed: 3 rows");

    // Restoring the structure alone in a separate schema reproduces columns,
    // defaults, identity, generated expression, constraints, indexes, and comments.
    const restore = psql(
      version,
      db,
      `CREATE SCHEMA restored_only;
       SET search_path TO restored_only, ${quoteIdent(schema)}, pg_catalog;
       \\i '${schemaFile}'
       SELECT attname, format_type(atttypid, atttypmod), attidentity, attgenerated,
              pg_get_expr(d.adbin, d.adrelid)
       FROM pg_attribute a
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'restored_only."Mixed Case Table"'::regclass
         AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY a.attnum;
       SELECT count(*) FROM pg_indexes WHERE schemaname = 'restored_only';
       SELECT obj_description('restored_only."Mixed Case Table"'::regclass, 'pg_class');`,
      "housekeepers",
      true,
    );
    expect(restore.status, restore.stderr).toBe(0);
    expect(restore.stdout).toContain("id,bigint,a,,");
    expect(restore.stdout).toContain("qty,integer,,,7");
    expect(restore.stdout).toContain("total,integer,,s,(qty * 3)");
    expect(restore.stdout).toContain("sku,text,,,");
    // primary key + unique + explicit index = 3 indexes
    expect(restore.stdout).toMatch(/\n3\n/);
    expect(restore.stdout).toContain("table comment");

    // Tampered archive data must fail verification.
    const data = readContainerFile(version, archiveFile);
    const tamperedText = data.replace("5,A,2,6,", "5,A,99,297,");
    expect(tamperedText).not.toBe(data);
    writeContainerFile(version, archiveFile, tamperedText);
    const failed = psql(version, db, renderScript("2-verify.sql", values));
    writeContainerFile(version, archiveFile, data);
    expect(failed.status).not.toBe(0);
    expect(`${failed.stdout}\n${failed.stderr}`).toMatch(/restore verification failed|row checksum mismatch/i);

    // Unsupported kinds stop with a clear message, not silently.
    for (const [kindTable, pattern] of [
      ["events_part", /partitioned table.*not supported/i],
      ["summary", /materialized view.*not supported/i],
    ] as const) {
      const bad = psql(
        version,
        db,
        renderScript("1-archive.sql", {
          ...values,
          table: kindTable,
          table_ident: quoteIdent(kindTable),
        }),
      );
      expect(`${kindTable}: ${bad.status}`, `${kindTable}: ${bad.stderr}`).not.toBe(0);
      expect(`${kindTable}: ${bad.stdout}\n${bad.stderr}`).toMatch(pattern);
    }
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R2 arsip memuat struktur dan uji pulih membangun dari arsip saja di PostgreSQL ${version}`,
      async () => {
        await withTempDatabaseCleanup(() => runArchiveStructure(version));
      },
      45_000,
    );
  }

  async function runDuplicateChecksum(version: Version) {
    const db = `hk_m2_checksum_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });
    const schema = "chk";
    const table = "Plain Rows";
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA ${quoteIdent(schema)};
       CREATE TABLE ${quoteIdent(schema)}.${quoteIdent(table)} (a int, b text);
       INSERT INTO ${quoteIdent(schema)}.${quoteIdent(table)} VALUES (1, 'alpha'), (2, 'beta'), (3, 'gamma');`,
    );
    expect(setup.status, setup.stderr).toBe(0);
    const archiveFile = `/tmp/hk_m2_r3_${version}_${process.pid}.csv`;
    const values = {
      decision_id: `2027-01-05-${schema}.${table}`,
      approved_by: "QA Approver",
      approved_at: "2027-01-05",
      schema,
      table,
      quarantine_table: `${table}__quarantine`,
      schema_ident: quoteIdent(schema),
      table_ident: quoteIdent(table),
      quarantine_ident: quoteIdent(`${table}__quarantine`),
      archive_file: archiveFile,
      archive_schema_file: `${archiveFile}.schema.sql`,
      quarantine_days: "0",
    };
    const archive = psql(version, db, renderScript("1-archive.sql", values));
    expect(archive.status, archive.stderr).toBe(0);
    const verify = psql(version, db, renderScript("2-verify.sql", values));
    expect(verify.status, verify.stderr).toBe(0);

    // Same row count, same order, but one row duplicated and another missing:
    // only the values checksum can catch this.
    const data = readContainerFile(version, archiveFile);
    const lines = data.trimEnd().split("\n");
    expect(lines).toHaveLength(4);
    const tampered = [lines[0], lines[1], lines[1], lines[2]].join("\n") + "\n";
    writeContainerFile(version, archiveFile, tampered);
    const failed = psql(version, db, renderScript("2-verify.sql", values));
    writeContainerFile(version, archiveFile, data);
    expect(failed.status).not.toBe(0);
    expect(`${failed.stdout}\n${failed.stderr}`).toContain("row checksum mismatch");
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R3 checksum urutan-bebas mendeteksi baris ganda di PostgreSQL ${version}`,
      async () => {
        await withTempDatabaseCleanup(() => runDuplicateChecksum(version));
      },
      35_000,
    );
  }

  async function runSelfReferences(version: Version) {
    const db = `hk_m2_fk_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA r4;
       CREATE TABLE r4.solo (id int PRIMARY KEY, parent_id int REFERENCES r4.solo(id));
       CREATE TABLE r4.tree (id int PRIMARY KEY, parent_id int REFERENCES r4.tree(id));
       CREATE TABLE r4.child (id int PRIMARY KEY, tree_id int REFERENCES r4.tree(id));`,
    );
    expect(setup.status, setup.stderr).toBe(0);
    const inventory = psql(
      version,
      db,
      readFileSync(join(queriesDir, "inventory.sql"), "utf8"),
      "housekeepers_ro",
      true,
    );
    expect(inventory.status, inventory.stderr).toBe(0);
    const rows = inventory.stdout
      .trim()
      .split("\n")
      .slice(1)
      .map((line) => line.split(","));
    const header = inventory.stdout.trim().split("\n")[0].split(",");
    const fkColumn = header.indexOf("referenced_by_fk");
    expect(fkColumn).toBeGreaterThanOrEqual(0);
    const solo = rows.find((cells) => cells[0] === "r4" && cells[1] === "solo");
    const tree = rows.find((cells) => cells[0] === "r4" && cells[1] === "tree");
    expect(solo?.[fkColumn]).toBe("");
    expect(tree?.[fkColumn]).toContain("r4.child");
    expect(tree?.[fkColumn]).not.toContain("r4.tree");

    const refs = psql(
      version,
      db,
      readFileSync(join(queriesDir, "references.sql"), "utf8"),
      "housekeepers_ro",
      true,
    );
    expect(refs.status, refs.stderr).toBe(0);
    expect(refs.stdout).not.toContain("r4.solo,r4.solo");
    expect(refs.stdout).not.toContain("r4.tree,r4.tree");
    expect(refs.stdout).toContain("r4,tree,foreign_key,r4.child.");
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R4 rujukan FK ke diri sendiri tidak dihitung di PostgreSQL ${version}`,
      async () => {
        await withTempDatabaseCleanup(() => runSelfReferences(version));
      },
      30_000,
    );
  }

  async function runSerialRestore(version: Version) {
    const db = `hk_m2_r8_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });
    const schema = "r8";
    const table = "Serial Table";
    const qualified = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA ${quoteIdent(schema)};
       CREATE TABLE ${qualified} (
         id serial PRIMARY KEY,
         label text NOT NULL DEFAULT 'x'
       );
       INSERT INTO ${qualified} (label) VALUES ('one'), ('two'), ('three');
       SELECT nextval(pg_get_serial_sequence('r8."Serial Table"', 'id'));
       CREATE TYPE r8.mood AS ENUM ('ok', 'sad');
       CREATE FUNCTION r8.norm(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower($1) $$;
       CREATE TABLE r8.external_dep (
         id int,
         feeling r8.mood,
         label text DEFAULT r8.norm('X')
       );
       INSERT INTO r8.external_dep (id, feeling) VALUES (1, 'ok');`,
    );
    expect(setup.status, setup.stderr).toBe(0);

    const archiveFile = `/tmp/hk_m2_r8_${version}_${process.pid}.csv`;
    const schemaFile = `${archiveFile}.schema.sql`;
    const values = {
      decision_id: `2027-01-05-${schema}.${table}`,
      approved_by: "QA Approver",
      approved_at: "2027-01-05",
      schema,
      table,
      quarantine_table: `${table}__quarantine`,
      schema_ident: quoteIdent(schema),
      table_ident: quoteIdent(table),
      quarantine_ident: quoteIdent(`${table}__quarantine`),
      archive_file: archiveFile,
      archive_schema_file: schemaFile,
      quarantine_days: "0",
    };

    // Empty serial table: sequence starts fresh (is_called false) and must stay fresh.
    const emptySetup = psql(
      version,
      db,
      `CREATE TABLE r8.empty_serial (id serial PRIMARY KEY, note text);`,
    );
    expect(emptySetup.status, emptySetup.stderr).toBe(0);
    const emptyArchiveFile = `/tmp/hk_m2_r8_empty_${version}_${process.pid}.csv`;
    const emptySchemaFile = `${emptyArchiveFile}.schema.sql`;
    const emptyValues = {
      ...values,
      decision_id: `2027-01-05-${schema}.empty_serial`,
      table: "empty_serial",
      table_ident: quoteIdent("empty_serial"),
      quarantine_table: "empty_serial__quarantine",
      quarantine_ident: quoteIdent("empty_serial__quarantine"),
      archive_file: emptyArchiveFile,
      archive_schema_file: emptySchemaFile,
    };
    const emptyArchive = psql(version, db, renderScript("1-archive.sql", emptyValues));
    expect(emptyArchive.status, emptyArchive.stderr).toBe(0);
    const emptyStructure = readContainerFile(version, emptySchemaFile);
    expect(emptyStructure).toContain("CREATE SEQUENCE");
    expect(emptyStructure).toContain("OWNED BY");
    expect(emptyStructure).toContain("pg_get_serial_sequence('empty_serial', 'id'), 1, false)");

    const archive = psql(version, db, renderScript("1-archive.sql", values));
    expect(archive.status, archive.stderr).toBe(0);
    const structure = readContainerFile(version, schemaFile);
    expect(structure).toContain('CREATE SEQUENCE "Serial Table_id_seq"');
    expect(structure).toContain("ALTER SEQUENCE");
    expect(structure).toContain("OWNED BY \"Serial Table\".id");
    expect(structure).toContain(
      "pg_get_serial_sequence('\"Serial Table\"', 'id'), 4, true)",
    );

    const verify = psql(version, db, renderScript("2-verify.sql", values));
    expect(verify.status, verify.stderr).toBe(0);
    expect(`${verify.stdout}\n${verify.stderr}`).toContain("restore verification passed: 3 rows");

    // Drop the original table; its owned sequence is dropped with it.
    const drop = psql(
      version,
      db,
      `DROP TABLE ${qualified};
       SELECT to_regclass('r8."Serial Table_id_seq"') IS NULL AS sequence_gone,
              to_regclass('r8."Serial Table"') IS NULL AS table_gone;`,
      "housekeepers",
      true,
    );
    expect(drop.status, drop.stderr).toBe(0);
    expect(drop.stdout).toContain("t,t");

    // Restore only from the archive files into a fresh schema, with no access to r8.
    const restore = psql(
      version,
      db,
      `CREATE SCHEMA restored_r8;
       SET search_path TO restored_r8, pg_catalog;
       \\i '${schemaFile}'
       CREATE TEMP TABLE hk_restore AS SELECT * FROM "Serial Table" WITH NO DATA;
       \\copy hk_restore FROM '${archiveFile}' WITH (FORMAT csv, HEADER true)
       INSERT INTO "Serial Table" (id, label) SELECT id, label FROM pg_temp.hk_restore;
       DROP TABLE pg_temp.hk_restore;
       SELECT id || ':' || label AS row_text FROM restored_r8."Serial Table" ORDER BY id;
       SELECT nextval(pg_get_serial_sequence('restored_r8."Serial Table"', 'id')) AS next_id;
       SELECT pg_get_serial_sequence('restored_r8."Serial Table"', 'id') AS seq_name;
       DROP TABLE restored_r8."Serial Table";
       SELECT to_regclass('restored_r8."Serial Table_id_seq"') IS NULL AS restored_sequence_owned;`,
      "housekeepers",
      true,
    );
    expect(restore.status, restore.stderr).toBe(0);
    expect(restore.stdout).toContain("1:one");
    expect(restore.stdout).toContain("2:two");
    expect(restore.stdout).toContain("3:three");
    expect(restore.stdout).toContain("5");
    expect(restore.stdout).toContain("Serial Table_id_seq");
    expect(restore.stdout).toContain("restored_sequence_owned\nt\n");

    // External objects are named in the archive output and schema-qualified in the
    // structure, so verification resolves them explicitly instead of guessing.
    const extArchiveFile = `/tmp/hk_m2_r8_ext_${version}_${process.pid}.csv`;
    const extSchemaFile = `${extArchiveFile}.schema.sql`;
    const extValues = {
      ...values,
      decision_id: `2027-01-05-${schema}.external_dep`,
      table: "external_dep",
      table_ident: quoteIdent("external_dep"),
      quarantine_table: "external_dep__quarantine",
      quarantine_ident: quoteIdent("external_dep__quarantine"),
      archive_file: extArchiveFile,
      archive_schema_file: extSchemaFile,
    };
    const extArchive = psql(version, db, renderScript("1-archive.sql", extValues));
    expect(extArchive.status, extArchive.stderr).toBe(0);
    const extOutput = `${extArchive.stdout}\n${extArchive.stderr}`;
    expect(extOutput).toContain("r8.mood");
    expect(extOutput).toContain("r8.norm");
    const extStructure = readContainerFile(version, extSchemaFile);
    expect(extStructure).toContain("r8.mood");
    expect(extStructure).toContain("r8.norm");
    const extVerify = psql(version, db, renderScript("2-verify.sql", extValues));
    expect(extVerify.status, extVerify.stderr).toBe(0);
    expect(`${extVerify.stdout}\n${extVerify.stderr}`).toContain("restore verification passed: 1 rows");
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R8 arsip memuat sequence dan uji pulih tidak memakai schema asli di PostgreSQL ${version}`,
      async () => {
        await withTempDatabaseCleanup(() => runSerialRestore(version));
      },
      45_000,
    );
  }

  async function runForeignKeys(version: Version) {
    const db = `hk_m2_r9_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });
    const schema = "r9";
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA ${quoteIdent(schema)};
       CREATE TABLE r9.ref (id int PRIMARY KEY, label text);
       CREATE TABLE r9.child (
         id int PRIMARY KEY,
         ref_id int NOT NULL REFERENCES r9.ref(id)
       );
       CREATE TABLE r9.selfref (
         id int PRIMARY KEY,
         parent_id int REFERENCES r9.selfref(id)
       );
       INSERT INTO r9.ref VALUES (1, 'a'), (2, 'b');
       INSERT INTO r9.child VALUES (10, 1), (11, 2);`,
    );
    expect(setup.status, setup.stderr).toBe(0);

    const archiveFile = `/tmp/hk_m2_r9_${version}_${process.pid}.csv`;
    const schemaFile = `${archiveFile}.schema.sql`;
    const fkFile = `${schemaFile}.foreign_keys.sql`;
    const values = {
      decision_id: `2027-01-05-${schema}.child`,
      approved_by: "QA Approver",
      approved_at: "2027-01-05",
      schema,
      table: "child",
      quarantine_table: "child__quarantine",
      schema_ident: quoteIdent(schema),
      table_ident: quoteIdent("child"),
      quarantine_ident: quoteIdent("child__quarantine"),
      archive_file: archiveFile,
      archive_schema_file: schemaFile,
      quarantine_days: "0",
    };

    const archive = psql(version, db, renderScript("1-archive.sql", values));
    expect(archive.status, archive.stderr).toBe(0);
    const structure = readContainerFile(version, schemaFile);
    expect(structure).toContain("PRIMARY KEY");
    expect(structure).not.toMatch(/FOREIGN KEY/i);
    expect(structure).not.toMatch(/\bREFERENCES\b/i);
    const fkText = readContainerFile(version, fkFile);
    expect(fkText).toMatch(/ALTER TABLE "?child"? ADD CONSTRAINT/);
    expect(fkText).toMatch(/FOREIGN KEY \(ref_id\) REFERENCES (r9\.)?"?ref"?\(id\)/);
    expect(fkText).not.toContain("CASCADE");

    // Hold a ROW EXCLUSIVE lock on the referenced table (like an uncommitted
    // writer). Verification must still finish: creating an FK would request
    // SHARE ROW EXCLUSIVE, block on this lock, and be visible in pg_locks.
    const blocker = startPsql(
      version,
      db,
      `BEGIN; LOCK TABLE r9.ref IN ROW EXCLUSIVE MODE; SELECT pg_sleep(6); COMMIT;`,
    );
    let lockSeen = false;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const lockCheck = psql(
        version,
        db,
        `SELECT count(*)::int AS n
         FROM pg_locks l
         JOIN pg_class c ON c.oid = l.relation
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'r9' AND c.relname = 'ref'
           AND l.mode = 'RowExclusiveLock' AND l.granted;`,
        "housekeepers",
        true,
      );
      if (Number(lockCheck.stdout.trim().split("\n").pop()) > 0) {
        lockSeen = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(lockSeen, "lock on r9.ref never appeared in pg_locks").toBe(true);

    const verifier = startPsql(
      version,
      db,
      `SET statement_timeout = 4000;\n${renderScript("2-verify.sql", values)}`,
    );
    const observedModes = new Set<string>();
    while (verifier.child.exitCode === null) {
      const locks = psql(
        version,
        db,
        `SELECT DISTINCT l.mode
         FROM pg_locks l
         JOIN pg_class c ON c.oid = l.relation
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'r9' AND c.relname = 'ref';`,
        "housekeepers",
        true,
      );
      for (const line of locks.stdout.trim().split("\n").slice(1)) {
        if (line) observedModes.add(line);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const verifyOutcome = await verifier.done;
    await blocker.done;

    expect(verifyOutcome.status, verifyOutcome.stderr).toBe(0);
    expect(`${verifyOutcome.stdout}\n${verifyOutcome.stderr}`).toContain(
      "restore verification passed: 2 rows",
    );
    for (const mode of observedModes) {
      expect(["RowExclusiveLock", "AccessShareLock"], mode).toContain(mode);
    }
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R9 uji pulih tidak membuat FK atau mengunci table lain di PostgreSQL ${version}`,
      async () => {
        await withTempDatabaseCleanup(() => runForeignKeys(version));
      },
      60_000,
    );
  }

  async function runInventoryCommand(version: Version) {
    const postgresDoc = readFileSync(
      join(repoRoot, "skills/data-housekeeping/references/postgres.md"),
      "utf8",
    );
    const shBlocks = [...postgresDoc.matchAll(/```sh\n([\s\S]*?)```/g)].map((match) => match[1]);
    const commandBlock = shBlocks.find(
      (block) =>
        block.includes("queries/postgres/inventory.sql") &&
        block.includes("HOUSEKEEPERS_DATABASE_URL"),
    );
    expect(commandBlock, "inventory command block not found").toBeDefined();
    const command = commandBlock!.trim();
    expect(command).not.toMatch(/-c\s+["']SET/i);

    const workdir = `/tmp/hk_r10_${version}_${process.pid}`;
    const prepare = spawnSync(
      "docker",
      [
        "exec",
        CONTAINERS[version],
        "sh",
        "-c",
        `rm -rf '${workdir}' && mkdir -p '${workdir}/housekeeping/inventory'`,
      ],
      { encoding: "utf8", timeout: 10_000 },
    );
    expect(prepare.status, prepare.stderr).toBe(0);
    const copy = spawnSync(
      "docker",
      [
        "cp",
        join(repoRoot, "skills/data-housekeeping/queries"),
        `${CONTAINERS[version]}:${workdir}/queries`,
      ],
      { encoding: "utf8", timeout: 10_000 },
    );
    expect(copy.status, copy.stderr).toBe(0);
    try {
      const run = spawnSync(
        "docker",
        [
          "exec",
          "-i",
          "-w",
          workdir,
          "-e",
          "HOUSEKEEPERS_DATABASE_URL=postgresql://housekeepers_ro@/housekeepers",
          CONTAINERS[version],
          "sh",
          "-c",
          command,
        ],
        { encoding: "utf8", timeout: 20_000 },
      );
      expect(run.status, run.stderr).toBe(0);
      const csv = readContainerFile(
        version,
        `${workdir}/housekeeping/inventory/2027-01-05.csv`,
      );
      const lines = csv.split("\n");
      expect(lines[0]).toBe(
        "schema,table,kind,source_id,partitions,data_bytes,index_bytes,row_estimate,reads_total,writes_total,last_read_at,referenced_by_fk,referenced_by_view,stats_reset",
      );
      expect(lines.some((line) => /^SET(\s|$)/i.test(line))).toBe(false);
      expect(csv).toContain("sales,orders");
    } finally {
      spawnSync("docker", ["exec", CONTAINERS[version], "rm", "-rf", workdir], {
        encoding: "utf8",
        timeout: 10_000,
      });
    }
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R10 perintah inventaris di dokumen tidak mencetak SET ke CSV di PostgreSQL ${version}`,
      async () => {
        await runInventoryCommand(version);
      },
      30_000,
    );
  }

  async function runExternalObjects(version: Version) {
    const db = `hk_m2_r11_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });
    const schema = "r11";
    const table = "External Table";
    const qualified = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA ${quoteIdent(schema)};
       CREATE SCHEMA r11_ext;
       CREATE EXTENSION citext SCHEMA r11_ext;
       CREATE EXTENSION "uuid-ossp" SCHEMA r11_ext;
       CREATE TYPE r11.mood AS ENUM ('ok', 'sad');
       CREATE FUNCTION r11.norm(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower($1) $$;
       CREATE TABLE ${qualified} (
         id serial PRIMARY KEY,
         feeling r11.mood NOT NULL DEFAULT 'ok',
         label text NOT NULL DEFAULT r11.norm('X'),
         email r11_ext.citext,
         token uuid NOT NULL DEFAULT r11_ext.uuid_generate_v4(),
         CONSTRAINT external_label_ck CHECK (r11.norm(label) <> '')
       );
       INSERT INTO ${qualified} (feeling, label, email)
         VALUES ('ok', 'A', 'User@Example.com'), ('sad', 'B', 'b@example.com');
       SELECT nextval(pg_get_serial_sequence('r11."External Table"', 'id'));`,
    );
    expect(setup.status, setup.stderr).toBe(0);

    const archiveFile = `/tmp/hk_m2_r11_${version}_${process.pid}.csv`;
    const schemaFile = `${archiveFile}.schema.sql`;
    const values = {
      decision_id: `2027-01-05-${schema}.${table}`,
      approved_by: "QA Approver",
      approved_at: "2027-01-05",
      schema,
      table,
      quarantine_table: `${table}__quarantine`,
      schema_ident: quoteIdent(schema),
      table_ident: quoteIdent(table),
      quarantine_ident: quoteIdent(`${table}__quarantine`),
      archive_file: archiveFile,
      archive_schema_file: schemaFile,
      quarantine_days: "0",
    };

    const archive = psql(version, db, renderScript("1-archive.sql", values));
    expect(archive.status, archive.stderr).toBe(0);
    const archiveOutput = `${archive.stdout}\n${archive.stderr}`;
    for (const expected of [
      "type r11.mood",
      "function r11.norm(text)",
      "type r11_ext.citext",
      "function r11_ext.uuid_generate_v4()",
      "extension citext",
      "extension uuid-ossp",
    ]) {
      expect(archiveOutput, expected).toContain(expected);
    }

    const structure = readContainerFile(version, schemaFile);
    expect(structure).toContain("r11.mood");
    expect(structure).toContain("r11.norm");
    expect(structure).toContain("r11_ext.citext");
    expect(structure).toContain("r11_ext.uuid_generate_v4()");
    expect(structure).toContain('CREATE TABLE "External Table"');
    expect(structure).not.toContain('CREATE TABLE r11."External Table"');
    expect(structure).toContain('CREATE SEQUENCE "External Table_id_seq"');
    expect(structure).not.toContain("nextval('r11.");
    expect(structure).toContain('nextval(\'"External Table_id_seq"\'::regclass)');

    const verify = psql(version, db, renderScript("2-verify.sql", values));
    expect(verify.status, verify.stderr).toBe(0);
    expect(`${verify.stdout}\n${verify.stderr}`).toContain("restore verification passed: 2 rows");

    // Drop the original table and its owned sequence, then restore from the archive
    // into a fresh schema. The enum/function/extension objects stay in their named
    // schemas and are referenced explicitly, not borrowed from the original schema.
    const drop = psql(
      version,
      db,
      `DROP TABLE ${qualified};
       SELECT to_regclass('r11."External Table_id_seq"') IS NULL AS sequence_gone,
              to_regclass('r11."External Table"') IS NULL AS table_gone;`,
      "housekeepers",
      true,
    );
    expect(drop.status, drop.stderr).toBe(0);
    expect(drop.stdout).toContain("t,t");

    const restore = psql(
      version,
      db,
      `CREATE SCHEMA restored_r11;
       SET search_path TO restored_r11, pg_catalog;
       \\i '${schemaFile}'
       CREATE TEMP TABLE hk_restore AS SELECT * FROM "External Table" WITH NO DATA;
       \\copy hk_restore FROM '${archiveFile}' WITH (FORMAT csv, HEADER true)
       INSERT INTO "External Table" (id, feeling, label, email, token)
         SELECT id, feeling, label, email, token FROM pg_temp.hk_restore;
       DROP TABLE pg_temp.hk_restore;
       SELECT id || ':' || label || ':' || email FROM restored_r11."External Table" ORDER BY id;
       SELECT nextval(pg_get_serial_sequence('restored_r11."External Table"', 'id')) AS next_id;
       SELECT pg_get_serial_sequence('restored_r11."External Table"', 'id') AS seq_name;
       SELECT to_regclass('r11."External Table_id_seq"') IS NULL AS original_sequence_still_gone;
       DROP TABLE restored_r11."External Table";
       SELECT to_regclass('restored_r11."External Table_id_seq"') IS NULL AS restored_sequence_owned;`,
      "housekeepers",
      true,
    );
    expect(restore.status, restore.stderr).toBe(0);
    expect(restore.stdout).toContain("1:A:User@Example.com");
    expect(restore.stdout).toContain("2:B:b@example.com");
    expect(restore.stdout).toContain("next_id\n4\n");
    expect(restore.stdout).toContain("External Table_id_seq");
    expect(restore.stdout).toContain("original_sequence_still_gone\nt\n");
    expect(restore.stdout).toContain("restored_sequence_owned\nt\n");
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R11 arsip menyebut objek luar lengkap dengan schema dan memulihkan table serial/enum/fungsi/extension di PostgreSQL ${version}`,
      async () => {
        await withTempDatabaseCleanup(() => runExternalObjects(version));
      },
      45_000,
    );
  }

  async function runArchiveNamePreservation(version: Version) {
    const db = `hk_m2_r14_${version}_${process.pid}`.toLowerCase();
    psql(version, "postgres", `DROP DATABASE IF EXISTS ${quoteIdent(db)};`);
    psql(version, "postgres", `CREATE DATABASE ${quoteIdent(db)};`);
    created.push({ version, name: db });
    const schema = "app";
    const table = "log";
    const qualified = `${quoteIdent(schema)}.${quoteIdent(table)}`;
    const setup = psql(
      version,
      db,
      `CREATE SCHEMA ${quoteIdent(schema)};
       CREATE FUNCTION app.format_note(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT 'app.log:' || $1 $$;
       CREATE TABLE app.log_type (id int PRIMARY KEY);
       CREATE SEQUENCE app.event_id_seq_ext;
       CREATE TABLE ${qualified} (
         id serial PRIMARY KEY,
         l int REFERENCES app.log_type(id),
         parent_id int REFERENCES app.log(id),
         note text NOT NULL DEFAULT 'app.log app.log_type app.log_id_seq',
         formatted text NOT NULL DEFAULT app.format_note('app.log')
       );
       COMMENT ON TABLE ${qualified} IS 'app.log refers to app.log_type and app.log_id_seq; app.log_type stays literal';
       COMMENT ON COLUMN ${qualified}.l IS 'app.log app.log_id_seq app.log_type';
       INSERT INTO app.log_type VALUES (1), (2);
       INSERT INTO ${qualified} (l, parent_id) VALUES (1, NULL), (2, 1);
       CREATE TABLE app.event (
         id serial PRIMARY KEY,
         external_seq bigint NOT NULL DEFAULT nextval('app.event_id_seq_ext'::regclass),
         note text NOT NULL DEFAULT 'app.event_id_seq app.event_id_seq_ext'
       );
       COMMENT ON TABLE app.event IS 'app.event uses app.event_id_seq and external app.event_id_seq_ext';
       INSERT INTO app.event (external_seq, note)
         VALUES (nextval('app.event_id_seq_ext'), 'one');
       CREATE SCHEMA ${quoteIdent("Quoted Schema")};
       CREATE TABLE ${quoteIdent("Quoted Schema")}.${quoteIdent("Log 'Table")} (
         id serial PRIMARY KEY,
         parent_id int REFERENCES ${quoteIdent("Quoted Schema")}.${quoteIdent("Log 'Table")}(id),
         label text NOT NULL DEFAULT 'app.log'
       );
       INSERT INTO ${quoteIdent("Quoted Schema")}.${quoteIdent("Log 'Table")} (parent_id, label)
         VALUES (NULL, 'one');`,
    );
    expect(setup.status, setup.stderr).toBe(0);

    const archiveFile = `/tmp/hk_m2_r14_${version}_${process.pid}.csv`;
    const schemaFile = `${archiveFile}.schema.sql`;
    const fkFile = `${schemaFile}.foreign_keys.sql`;
    const values = {
      decision_id: `2027-01-05-${schema}.${table}`,
      approved_by: "QA Approver",
      approved_at: "2027-01-05",
      schema,
      table,
      quarantine_table: `${table}__quarantine`,
      schema_ident: quoteIdent(schema),
      table_ident: quoteIdent(table),
      quarantine_ident: quoteIdent(`${table}__quarantine`),
      archive_file: archiveFile,
      archive_schema_file: schemaFile,
      quarantine_days: "0",
    };

    const archive = psql(version, db, renderScript("1-archive.sql", values));
    expect(archive.status, archive.stderr).toBe(0);
    const structure = readContainerFile(version, schemaFile);
    const structureLines = structure.split("\n");
    const externalLine = structureLines.find((line) =>
      line.startsWith("-- External objects required"),
    );
    expect(externalLine).toBeDefined();
    expect(externalLine).toContain("function app.format_note(text)");
    expect(externalLine).toContain("table app.log_type");

    expect(structure).toContain("CREATE TABLE log");
    expect(structure).toContain("nextval('log_id_seq'::regclass)");
    expect(structure).toContain(
      "DEFAULT 'app.log app.log_type app.log_id_seq'::text",
    );
    expect(structure).toContain("app.format_note('app.log'::text)");
    expect(structure).toContain(
      "COMMENT ON TABLE log IS 'app.log refers to app.log_type and app.log_id_seq; app.log_type stays literal';",
    );
    expect(structure).toContain(
      "COMMENT ON COLUMN log.l IS 'app.log app.log_id_seq app.log_type';",
    );

    const fkText = readContainerFile(version, fkFile);
    expect(fkText).toContain("FOREIGN KEY (l) REFERENCES app.log_type(id)");
    expect(fkText).not.toMatch(/REFERENCES log_type\(id\)/);
    expect(fkText).toMatch(/FOREIGN KEY \(parent_id\) REFERENCES log\(id\)/);
    expect(fkText).not.toContain("REFERENCES app.log(id)");

    const verify = psql(version, db, renderScript("2-verify.sql", values));
    expect(verify.status, verify.stderr).toBe(0);
    expect(`${verify.stdout}\n${verify.stderr}`).toContain("restore verification passed: 2 rows");

    // A table with an owned sequence whose name is a prefix of an external
    // sequence keeps the external sequence and its comment/default intact.
    const eventFile = `/tmp/hk_m2_r14_event_${version}_${process.pid}.csv`;
    const eventSchemaFile = `${eventFile}.schema.sql`;
    const eventValues = {
      ...values,
      decision_id: "2027-01-05-app.event",
      table: "event",
      table_ident: quoteIdent("event"),
      quarantine_table: "event__quarantine",
      quarantine_ident: quoteIdent("event__quarantine"),
      archive_file: eventFile,
      archive_schema_file: eventSchemaFile,
    };
    const eventArchive = psql(version, db, renderScript("1-archive.sql", eventValues));
    expect(eventArchive.status, eventArchive.stderr).toBe(0);
    const eventStructure = readContainerFile(version, eventSchemaFile);
    const eventExternalLine = eventStructure
      .split("\n")
      .find((line) => line.startsWith("-- External objects required"));
    expect(eventExternalLine).toBeDefined();
    expect(eventExternalLine).toContain("sequence app.event_id_seq_ext");
    expect(eventExternalLine).not.toContain("sequence event_id_seq_ext");
    expect(eventStructure).toContain("nextval('event_id_seq'::regclass)");
    expect(eventStructure).toContain("nextval('app.event_id_seq_ext'::regclass)");
    expect(eventStructure).not.toContain("nextval('event_id_seq_ext'::regclass)");
    expect(eventStructure).toContain(
      "DEFAULT 'app.event_id_seq app.event_id_seq_ext'::text",
    );
    expect(eventStructure).toContain(
      "COMMENT ON TABLE event IS 'app.event uses app.event_id_seq and external app.event_id_seq_ext';",
    );
    const eventVerify = psql(version, db, renderScript("2-verify.sql", eventValues));
    expect(eventVerify.status, eventVerify.stderr).toBe(0);

    // A quoted schema and table name with uppercase letters, spaces, and a single
    // quote keep their local self-reference and owned sequence default intact.
    const quotedTable = "Log 'Table";
    const quotedRawTable = "Log ''Table";
    const quotedFile = `/tmp/hk_m2_r14_quoted_${version}_${process.pid}.csv`;
    const quotedSchemaFile = `${quotedFile}.schema.sql`;
    const quotedFkFile = `${quotedSchemaFile}.foreign_keys.sql`;
    const quotedValues = {
      ...values,
      decision_id: `2027-01-05-Quoted Schema.${quotedTable}`,
      schema: "Quoted Schema",
      table: quotedRawTable,
      schema_ident: quoteIdent("Quoted Schema"),
      table_ident: quoteIdent(quotedTable),
      quarantine_table: `${quotedRawTable}__quarantine`,
      quarantine_ident: quoteIdent(`${quotedTable}__quarantine`),
      archive_file: quotedFile,
      archive_schema_file: quotedSchemaFile,
    };
    const quotedArchive = psql(version, db, renderScript("1-archive.sql", quotedValues));
    expect(quotedArchive.status, quotedArchive.stderr).toBe(0);
    const quotedStructure = readContainerFile(version, quotedSchemaFile);
    expect(quotedStructure).toContain("nextval('\"Log ''Table_id_seq\"'::regclass)");
    expect(quotedStructure).not.toContain("Quoted Schema");
    expect(quotedStructure).toContain("DEFAULT 'app.log'::text");
    const quotedFk = readContainerFile(version, quotedFkFile);
    expect(quotedFk).toMatch(/REFERENCES "Log 'Table"\(id\)/);
    expect(quotedFk).not.toContain("Quoted Schema");
    const quotedVerify = psql(version, db, renderScript("2-verify.sql", quotedValues));
    expect(quotedVerify.status, quotedVerify.stderr).toBe(0);

    // Restore after dropping the original table, then install the foreign keys by
    // hand. The external reference must stay in the original schema while the
    // self-reference resolves to the restored table.
    const drop = psql(
      version,
      db,
      `DROP TABLE ${qualified};
       SELECT to_regclass('app.log') IS NULL AS table_gone,
              to_regclass('app.log_id_seq') IS NULL AS owned_sequence_gone;`,
      "housekeepers",
      true,
    );
    expect(drop.status, drop.stderr).toBe(0);
    expect(drop.stdout).toContain("t,t");

    const restore = psql(
      version,
      db,
      `CREATE SCHEMA restored_r14;
       SET search_path TO restored_r14, pg_catalog;
       \\i '${schemaFile}'
       CREATE TEMP TABLE hk_restore AS SELECT * FROM log WITH NO DATA;
       \\copy hk_restore FROM '${archiveFile}' WITH (FORMAT csv, HEADER true)
       INSERT INTO log (id, l, parent_id, note, formatted)
         SELECT id, l, parent_id, note, formatted FROM pg_temp.hk_restore;
       DROP TABLE pg_temp.hk_restore;
       \\i '${fkFile}'
       SELECT con.conname || ':' || rn.nspname || '.' || rc.relname AS fk
       FROM pg_constraint con
       JOIN pg_class rc ON rc.oid = con.confrelid
       JOIN pg_namespace rn ON rn.oid = rc.relnamespace
       WHERE con.conrelid = 'restored_r14.log'::regclass AND con.contype = 'f'
       ORDER BY con.conname;
       SELECT id || ':' || note || ':' || formatted FROM restored_r14.log ORDER BY id;`,
      "housekeepers",
      true,
    );
    expect(restore.status, restore.stderr).toBe(0);
    expect(restore.stdout).toContain("log_l_fkey:app.log_type");
    expect(restore.stdout).toContain("log_parent_id_fkey:restored_r14.log");
    expect(restore.stdout).toContain(
      "1:app.log app.log_type app.log_id_seq:app.log:app.log",
    );

    // Restoring the event table after its original table is dropped keeps the
    // external sequence qualified and the owned sequence local.
    const dropEvent = psql(
      version,
      db,
      `DROP TABLE app.event;
       SELECT to_regclass('app.event') IS NULL AS table_gone,
              to_regclass('app.event_id_seq') IS NULL AS owned_sequence_gone,
              to_regclass('app.event_id_seq_ext') IS NOT NULL AS external_sequence_kept;`,
      "housekeepers",
      true,
    );
    expect(dropEvent.status, dropEvent.stderr).toBe(0);
    expect(dropEvent.stdout).toContain("t,t,t");
    const restoreEvent = psql(
      version,
      db,
      `CREATE SCHEMA restored_r14_event;
       SET search_path TO restored_r14_event, pg_catalog;
       \\i '${eventSchemaFile}'
       CREATE TEMP TABLE hk_restore AS SELECT * FROM event WITH NO DATA;
       \\copy hk_restore FROM '${eventFile}' WITH (FORMAT csv, HEADER true)
       INSERT INTO event (id, external_seq, note)
         SELECT id, external_seq, note FROM pg_temp.hk_restore;
       DROP TABLE pg_temp.hk_restore;
       SELECT nextval(pg_get_serial_sequence('restored_r14_event.event', 'id')) AS next_id;
       SELECT column_default FROM information_schema.columns
       WHERE table_schema = 'restored_r14_event' AND table_name = 'event'
         AND column_name = 'external_seq';`,
      "housekeepers",
      true,
    );
    expect(restoreEvent.status, restoreEvent.stderr).toBe(0);
    expect(restoreEvent.stdout).toContain("nextval('app.event_id_seq_ext'::regclass)");
  }

  for (const version of ["14", "16"] as const) {
    it(
      `M2-R14 arsip mempertahankan nama objek luar dan memasang FK setelah table asli dihapus di PostgreSQL ${version}`,
      async () => {
        await withTempDatabaseCleanup(() => runArchiveNamePreservation(version));
      },
      45_000,
    );
  }
});
