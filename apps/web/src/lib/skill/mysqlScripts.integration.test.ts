import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { afterEach, describe, expect, it } from "vitest";

const HOST = "127.0.0.1";
const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));
const skillRoot = join(repoRoot, "skills/data-housekeeping");
const queriesDir = join(skillRoot, "queries");
const templatesDir = join(skillRoot, "templates/scripts/mysql");
const initFile = join(repoRoot, "ops/dev/mysql/init.sql");
const PORT_MIN = 53325;
const PORT_MAX = 53329;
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
  throw new Error("tidak ada port bebas 53325-53329");
}

function docker(args: string[], input?: string, env?: Record<string, string>) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    timeout: 60_000,
    input,
    env: env ? { ...process.env, ...env } : process.env,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function dockerOrThrow(args: string[], input?: string): string {
  const result = docker(args, input);
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(" ")} gagal: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

async function waitReady(port: number): Promise<void> {
  const deadline = Date.now() + 60_000;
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
  serverArgs: string[] = [],
) {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const port = await freePort();
    const name = `hk-m6dev-skill-${label}-${process.pid}-${attempt}`;
    containers.push(name);
    try {
      dockerOrThrow([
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
        ...serverArgs,
      ]);
      await waitReady(port);
      dockerOrThrow([
        "exec",
        name,
        "sh",
        "-c",
        "printf '[client]\\nhost=127.0.0.1\\nport=3306\\nuser=root\\npassword=housekeepers_dev\\n' > /tmp/hk-root.cnf && chmod 600 /tmp/hk-root.cnf && printf '[client]\\nhost=127.0.0.1\\nport=3306\\nuser=housekeepers_ro\\npassword=housekeepers_ro_dev\\n' > /tmp/hk-ro.cnf && chmod 600 /tmp/hk-ro.cnf",
      ]);
      dockerOrThrow(["cp", queriesDir, `${name}:/tmp/hk-queries`]);
      dockerOrThrow(["exec", name, "mkdir", "-p", "/tmp/hk-scripts"]);
      return { name, port };
    } catch (err) {
      lastError = err;
      stopContainer(name);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("container MySQL gagal dimulai");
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
  for (const name of containers.splice(0)) stopContainer(name);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function rootConnection(port: number) {
  return mysql.createConnection({
    uri: `mysql://root:housekeepers_dev@${HOST}:${port}/`,
    connectTimeout: 10_000,
    allowPublicKeyRetrieval: true,
  });
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const clean = text.replace(/\r\n/g, "\n");
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function ident(name: string) {
  return `\`${name.replace(/`/g, "``")}\``;
}

function sqlLiteral(name: string) {
  return name.replace(/\\/g, "\\\\").replace(/'/g, "''");
}

function shellSingle(name: string) {
  return name.replace(/'/g, "'\\''");
}

const PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

function renderTemplates(values: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-mysql-scripts-"));
  dirs.push(dir);
  for (const name of [
    "1-archive.sh",
    "2-verify.sh",
    "3-quarantine.sql",
    "4-drop.sql",
    "rollback.sql",
  ]) {
    const template = readFileSync(join(templatesDir, name), "utf8");
    const rendered = template.replace(PLACEHOLDER, (_, key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`placeholder tidak terisi: ${key}`);
      return value;
    });
    writeFileSync(join(dir, name), rendered, {
      mode: name.endsWith(".sh") ? 0o755 : 0o644,
    });
  }
  return dir;
}

function scriptValues(
  schema: string,
  table: string,
  quarantineDays: string,
  overrides: Record<string, string> = {},
) {
  const quarantine = `${table}__quarantine`;
  return {
    decision_id: `2027-01-05-${sqlLiteral(schema)}.${sqlLiteral(table)}`,
    approved_by: "QA Approver",
    approved_at: "2027-01-05",
    schema: sqlLiteral(schema),
    table: sqlLiteral(table),
    quarantine_table: sqlLiteral(quarantine),
    schema_shell: shellSingle(schema),
    table_shell: shellSingle(table),
    schema_ident: ident(schema),
    table_ident: ident(table),
    quarantine_ident: ident(quarantine),
    quarantine_days: quarantineDays,
    archive_file: shellSingle("/tmp/hk-scripts/archive.sql"),
    ...overrides,
  };
}

function runSqlScript(
  container: string,
  renderedDir: string,
  name: string,
  cnf = "/tmp/hk-root.cnf",
) {
  dockerOrThrow(["cp", `${renderedDir}/.`, `${container}:/tmp/hk-scripts/`]);
  return docker([
    "exec",
    container,
    "sh",
    "-c",
    `mysql --defaults-extra-file=${cnf} < /tmp/hk-scripts/${name}`,
  ]);
}

function runArchiveScript(
  container: string,
  renderedDir: string,
  name: string,
  withAuth = true,
  cnf = "/tmp/hk-root.cnf",
  extraEnv: Record<string, string> = {},
) {
  dockerOrThrow(["cp", `${renderedDir}/.`, `${container}:/tmp/hk-scripts/`]);
  const envArgs = withAuth
    ? ["-e", `HOUSEKEEPERS_MYSQL_DEFAULTS=${cnf}`]
    : [
        "-e",
        "HOUSEKEEPERS_MYSQL_DEFAULTS=",
        "-e",
        "HOUSEKEEPERS_MYSQL_LOGIN_PATH=",
      ];
  for (const [key, value] of Object.entries(extraEnv)) {
    envArgs.push("-e", `${key}=${value}`);
  }
  return docker(["exec", ...envArgs, container, "bash", `/tmp/hk-scripts/${name}`]);
}

describe("skill MySQL di container sekali pakai (M6-P4, M6-L3)", () => {
  it(
    "M6-P4 query MySQL minimum user menghasilkan inventory CSV benar dan privileges/ references",
    async () => {
      const { name, port } = await startContainer("queries", "mysql:8.0");
      const root = await rootConnection(port);
      try {
        await root.query("CREATE DATABASE `hk_m6 names`");
        await root.query(
          'CREATE TABLE `hk_m6 names`.`weird, "name"` (id INT PRIMARY KEY, note VARCHAR(50))',
        );
        await root.query('INSERT INTO `hk_m6 names`.`weird, "name"` VALUES (1, \'a\')');
        await root.query("CREATE DATABASE hk_m6_fk");
        await root.query("CREATE TABLE hk_m6_fk.parent (id INT PRIMARY KEY)");
        await root.query(
          "CREATE TABLE hk_m6_fk.child (id INT PRIMARY KEY, pid INT, CONSTRAINT fk_child FOREIGN KEY (pid) REFERENCES hk_m6_fk.parent(id))",
        );
      } finally {
        await root.end();
      }

      const ro = await mysql.createConnection({
        uri: `mysql://housekeepers_ro:housekeepers_ro_dev@${HOST}:${port}/`,
        connectTimeout: 10_000,
        allowPublicKeyRetrieval: true,
      });
      try {
        await expect(
          ro.query('SELECT * FROM `hk_m6 names`.`weird, "name"`'),
        ).rejects.toMatchObject({ errno: 1142 });
        await expect(
          ro.query("SELECT * FROM `sales`.`orders` LIMIT 1"),
        ).rejects.toMatchObject({ errno: 1142 });
      } finally {
        await ro.end();
      }

      const runQuery = (file: string, cnf = "/tmp/hk-ro.cnf") =>
        dockerOrThrow([
          "exec",
          name,
          "sh",
          "-c",
          `mysql --defaults-extra-file=${cnf} --batch --raw < /tmp/hk-queries/mysql/${file}`,
        ]);
      const inventoryResult = docker([
        "exec",
        name,
        "sh",
        "-c",
        "cat /tmp/hk-queries/mysql/session.sql /tmp/hk-queries/mysql/inventory.sql | mysql --defaults-extra-file=/tmp/hk-ro.cnf --batch --raw --skip-column-names",
      ]);
      expect(inventoryResult.status, inventoryResult.stderr).toBe(0);
      const rows = parseCsv(inventoryResult.stdout);
      expect(rows[0]).toEqual([
        "schema",
        "table",
        "kind",
        "source_id",
        "partitions",
        "data_bytes",
        "index_bytes",
        "row_estimate",
        "reads_total",
        "writes_total",
        "last_read_at",
        "referenced_by_fk",
        "referenced_by_view",
        "stats_reset",
      ]);
      const weird = rows.find((row) => row[0] === "hk_m6 names" && row[1] === 'weird, "name"');
      expect(weird).toBeDefined();
      expect(weird?.[2]).toBe("table");
      expect(weird?.[3]).toBe("");
      expect(weird?.[10]).toBe("");
      expect(weird?.[12]).toBe("unknown");
      expect(weird?.[13]).toBe("");
      expect(Number(weird?.[5])).toBeGreaterThan(0);

      const parentRow = rows.find((row) => row[0] === "hk_m6_fk" && row[1] === "parent");
      expect(parentRow?.[11]).toBe("hk_m6_fk.child.fk_child");
      const events = rows.find((row) => row[0] === "sales" && row[1] === "events");
      expect(events?.[2]).toBe("partitioned");
      expect(events?.[4]).toBe("2");

      const privileges = runQuery("privileges.sql").trim().split("\n");
      const privilegeHeader = privileges[0].split("\t");
      const privilegeValues = privileges[1].split("\t");
      const valueOf = (column: string) =>
        privilegeValues[privilegeHeader.indexOf(column)];
      expect(privilegeValues[0]).toBe("housekeepers_ro@%");
      for (const column of [
        "is_superuser",
        "can_create_database",
        "can_create_schema",
        "insert_tables",
        "update_tables",
        "delete_tables",
        "truncate_tables",
      ]) {
        expect(valueOf(column), column).toBe("0");
      }
      expect(Number(valueOf("total_tables"))).toBeGreaterThanOrEqual(10);

      const references = runQuery("references.sql");
      expect(references).toContain("hk_m6_fk\tparent\tforeign_key\thk_m6_fk.child.fk_child");
      expect(references).not.toContain("hk_m6_fk\tparent\tforeign_key\thk_m6_fk.parent.");
      stopContainer(name);
    },
    120_000,
  );

  it(
    "M6-P4 templat skrip MySQL: arsip, uji pulih, karantina, hapus, rollback, dan penolakan",
    async () => {
      const { name, port } = await startContainer("scripts", "mysql:8.0");
      const root = await rootConnection(port);
      const originalComment = "orig 'quoted' line1\nline2 \"double\"";
      try {
        await root.query("CREATE DATABASE hk_m6_s");
        await root.query(
          `CREATE TABLE hk_m6_s.\`Orders ARCHIVE\` (id INT PRIMARY KEY, note VARCHAR(255)) COMMENT = ?`,
          [originalComment],
        );
        await root.query(
          "INSERT INTO hk_m6_s.`Orders ARCHIVE` VALUES (1, 'alpha'), (2, 'beta, gamma')",
        );
        await root.query("CREATE TABLE hk_m6_s.empty_t (id INT PRIMARY KEY)");
        await root.query("CREATE TABLE hk_m6_s.parent (id INT PRIMARY KEY)");
        await root.query(
          "CREATE TABLE hk_m6_s.child (id INT PRIMARY KEY, pid INT, CONSTRAINT fk_p FOREIGN KEY (pid) REFERENCES hk_m6_s.parent(id))",
        );
        const longComment = "a".repeat(2000);
        await root.query("CREATE TABLE hk_m6_s.long_c (id INT PRIMARY KEY)");
        await root.query(
          `ALTER TABLE hk_m6_s.long_c COMMENT = '${longComment}'`,
        );
      } finally {
        await root.end();
      }

      const values = scriptValues("hk_m6_s", "Orders ARCHIVE", "30");
      const rendered = renderTemplates(values);

      const missingAuth = runArchiveScript(name, rendered, "1-archive.sh", false);
      expect(missingAuth.status).not.toBe(0);
      expect(missingAuth.stderr).toContain("HOUSEKEEPERS_MYSQL_DEFAULTS");

      const archive = runArchiveScript(name, rendered, "1-archive.sh");
      expect(archive.status, archive.stderr).toBe(0);
      const verify = runArchiveScript(name, rendered, "2-verify.sh");
      expect(verify.status, verify.stderr).toBe(0);
      expect(verify.stdout).toContain("restore verification passed: 2 rows");

      // Tampered archive must fail verification and clean up the temporary schema.
      dockerOrThrow([
        "exec",
        name,
        "sh",
        "-c",
        "cp /tmp/hk-scripts/archive.sql /tmp/hk-scripts/archive.backup && sed -i 's/alpha/omega/' /tmp/hk-scripts/archive.sql",
      ]);
      const tampered = runArchiveScript(name, rendered, "2-verify.sh");
      expect(tampered.status).not.toBe(0);
      expect(`${tampered.stdout}\n${tampered.stderr}`).toContain(
        "restore verification failed",
      );
      const leftover = dockerOrThrow([
        "exec",
        name,
        "sh",
        "-c",
        "mysql --defaults-extra-file=/tmp/hk-root.cnf -N -e \"SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE 'hk_verify_%'\"",
      ]).trim();
      expect(leftover).toBe("0");
      dockerOrThrow([
        "exec",
        name,
        "sh",
        "-c",
        "cp /tmp/hk-scripts/archive.backup /tmp/hk-scripts/archive.sql",
      ]);

      const quarantine = runSqlScript(name, rendered, "3-quarantine.sql");
      expect(quarantine.status, quarantine.stderr).toBe(0);
      expect(quarantine.stdout).toContain("quarantine complete");

      const meta = await (async () => {
        const connection = await rootConnection(port);
        try {
          const [rows] = await connection.query(
            "SELECT TABLE_NAME, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'hk_m6_s'",
          );
          return rows as Array<{ TABLE_NAME: string; TABLE_COMMENT: string }>;
        } finally {
          await connection.end();
        }
      })();
      const quarantined = meta.find((row) => row.TABLE_NAME === "Orders ARCHIVE__quarantine");
      expect(quarantined).toBeDefined();
      expect(meta.some((row) => row.TABLE_NAME === "Orders ARCHIVE")).toBe(false);
      const parsed = JSON.parse(quarantined!.TABLE_COMMENT) as Record<string, unknown>;
      expect(parsed.quarantine_days).toBe(30);
      expect(parsed.original_comment).toBe(originalComment);
      expect(parsed.reads_baseline).toBe(0);
      expect(typeof parsed.started_at).toBe("number");
      expect(typeof parsed.server_started_at).toBe("number");

      const tooEarly = runSqlScript(name, rendered, "4-drop.sql");
      expect(tooEarly.status).not.toBe(0);
      expect(`${tooEarly.stdout}\n${tooEarly.stderr}`).toContain("quarantine period");
      const stillThere = await (async () => {
        const connection = await rootConnection(port);
        try {
          const [rows] = await connection.query(
            "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'hk_m6_s' AND TABLE_NAME = 'Orders ARCHIVE__quarantine'",
          );
          return Number((rows as Array<{ n: number }>)[0]?.n);
        } finally {
          await connection.end();
        }
      })();
      expect(stillThere).toBe(1);

      const rollback = runSqlScript(name, rendered, "rollback.sql");
      expect(rollback.status, rollback.stderr).toBe(0);
      const afterRollback = await (async () => {
        const connection = await rootConnection(port);
        try {
          const [rows] = await connection.query(
            "SELECT TABLE_NAME, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'hk_m6_s'",
          );
          return rows as Array<{ TABLE_NAME: string; TABLE_COMMENT: string }>;
        } finally {
          await connection.end();
        }
      })();
      const restored = afterRollback.find((row) => row.TABLE_NAME === "Orders ARCHIVE");
      expect(restored?.TABLE_COMMENT).toBe(originalComment);
      expect(afterRollback.some((row) => row.TABLE_NAME === "Orders ARCHIVE__quarantine")).toBe(
        false,
      );

      const zeroDays = renderTemplates(scriptValues("hk_m6_s", "Orders ARCHIVE", "0"));
      expect(runSqlScript(name, zeroDays, "3-quarantine.sql").status).toBe(0);
      const reader = await rootConnection(port);
      try {
        await reader.query('SELECT * FROM hk_m6_s.`Orders ARCHIVE__quarantine`');
      } finally {
        await reader.end();
      }
      const readRefusal = runSqlScript(name, zeroDays, "4-drop.sql");
      expect(readRefusal.status).not.toBe(0);
      expect(`${readRefusal.stdout}\n${readRefusal.stderr}`).toContain(
        "read during quarantine",
      );
      expect(runSqlScript(name, zeroDays, "rollback.sql").status).toBe(0);
      expect(runSqlScript(name, zeroDays, "3-quarantine.sql").status).toBe(0);
      const dropped = runSqlScript(name, zeroDays, "4-drop.sql");
      expect(dropped.status, dropped.stderr).toBe(0);
      expect(dropped.stdout).toContain("drop complete");

      // Empty table: drops and says reads are not recorded.
      const emptyValues = scriptValues("hk_m6_s", "empty_t", "0");
      const emptyRendered = renderTemplates(emptyValues);
      expect(runSqlScript(name, emptyRendered, "3-quarantine.sql").status).toBe(0);
      const emptyDrop = runSqlScript(name, emptyRendered, "4-drop.sql");
      expect(emptyDrop.status, emptyDrop.stderr).toBe(0);
      expect(emptyDrop.stdout).toContain("table was empty");
      expect(emptyDrop.stdout).toContain("not recorded");

      // Foreign key referencing the quarantined table refuses the drop.
      const parentValues = scriptValues("hk_m6_s", "parent", "0");
      const parentRendered = renderTemplates(parentValues);
      expect(runSqlScript(name, parentRendered, "3-quarantine.sql").status).toBe(0);
      const fkRefusal = runSqlScript(name, parentRendered, "4-drop.sql");
      expect(fkRefusal.status).not.toBe(0);
      expect(`${fkRefusal.stdout}\n${fkRefusal.stderr}`).toContain("foreign key");
      expect(runSqlScript(name, parentRendered, "rollback.sql").status).toBe(0);

      // Comment that cannot fit in 2048 characters refuses quarantine.
      const longValues = scriptValues("hk_m6_s", "long_c", "0");
      const longRendered = renderTemplates(longValues);
      const longQuarantine = runSqlScript(name, longRendered, "3-quarantine.sql");
      expect(longQuarantine.status).not.toBe(0);
      expect(`${longQuarantine.stdout}\n${longQuarantine.stderr}`).toContain("2048");
      const longStillOriginal = await (async () => {
        const connection = await rootConnection(port);
        try {
          const [rows] = await connection.query(
            "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'hk_m6_s' AND TABLE_NAME = 'long_c'",
          );
          return Number((rows as Array<{ n: number }>)[0]?.n);
        } finally {
          await connection.end();
        }
      })();
      expect(longStillOriginal).toBe(1);

      // Server restart between quarantine and drop refuses the drop.
      dockerOrThrow(["exec", name, "sh", "-c", "mysql --defaults-extra-file=/tmp/hk-root.cnf -e 'CREATE TABLE hk_m6_s.restart_t (id INT PRIMARY KEY); INSERT INTO hk_m6_s.restart_t VALUES (1);'"]);
      const restartValues = scriptValues("hk_m6_s", "restart_t", "0");
      const restartRendered = renderTemplates(restartValues);
      expect(runSqlScript(name, restartRendered, "3-quarantine.sql").status).toBe(0);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      dockerOrThrow(["restart", "-t", "20", name]);
      await waitReady(port);
      const restartRefusal = runSqlScript(name, restartRendered, "4-drop.sql");
      expect(restartRefusal.status).not.toBe(0);
      expect(`${restartRefusal.stdout}\n${restartRefusal.stderr}`).toContain(
        "server restarted",
      );
      stopContainer(name);
    },
    180_000,
  );

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R6 daftar rujukan FK inventory.sql memuat semua 40 table perujuk di MySQL ${image}`,
      async () => {
        const { name, port } = await startContainer(`r6-${label}`, image);
        const root = await rootConnection(port);
        try {
          await root.query("CREATE DATABASE hk_m6_r6");
          await root.query(
            "CREATE TABLE hk_m6_r6.parent_reference_target_table (id INT PRIMARY KEY)",
          );
          for (let i = 0; i < 40; i += 1) {
            const n = String(i).padStart(2, "0");
            const child = `referencing_child_table_${n}`;
            const fk = `fk_referencing_child_${n}_x`;
            await root.query(
              `CREATE TABLE hk_m6_r6.${child} (id INT PRIMARY KEY, pid INT, CONSTRAINT ${fk} FOREIGN KEY (pid) REFERENCES hk_m6_r6.parent_reference_target_table(id))`,
            );
          }
        } finally {
          await root.end();
        }
        const inventory = docker([
          "exec",
          name,
          "sh",
          "-c",
          "cat /tmp/hk-queries/mysql/session.sql /tmp/hk-queries/mysql/inventory.sql | mysql --defaults-extra-file=/tmp/hk-ro.cnf --batch --raw --skip-column-names",
        ]);
        expect(inventory.status, inventory.stderr).toBe(0);
        const rows = parseCsv(inventory.stdout);
        const parent = rows.find(
          (row) => row[0] === "hk_m6_r6" && row[1] === "parent_reference_target_table",
        );
        expect(parent).toBeDefined();
        const refs = (parent?.[11] ?? "").split(";").filter((entry) => entry.length > 0);
        expect(refs).toHaveLength(40);
        expect(new Set(refs).size).toBe(40);
        expect(parent?.[11]?.length ?? 0).toBeGreaterThan(1024);
        for (let i = 0; i < 40; i += 1) {
          const n = String(i).padStart(2, "0");
          expect(refs).toContain(`hk_m6_r6.referencing_child_table_${n}.fk_referencing_child_${n}_x`);
        }
        stopContainer(name);
      },
      120_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R12 table berpartisi dan generated column didukung semua skrip MySQL di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r12-${label}`, image);
        const root = await rootConnection(port);
        try {
          await root.query("CREATE DATABASE hk_m6_r12");
          await root.query(
            "CREATE TABLE hk_m6_r12.part (id INT NOT NULL, d DATE NOT NULL, note VARCHAR(30), PRIMARY KEY (id, d)) PARTITION BY RANGE (YEAR(d)) (PARTITION p2025 VALUES LESS THAN (2026), PARTITION p2026 VALUES LESS THAN (2027))",
          );
          await root.query(
            "INSERT INTO hk_m6_r12.part VALUES (1, '2025-06-01', 'a'), (2, '2026-06-01', 'b')",
          );
          await root.query(
            "CREATE TABLE hk_m6_r12.gen (id INT PRIMARY KEY, a INT NOT NULL, b INT GENERATED ALWAYS AS (a * 2) STORED, note VARCHAR(30)) COMMENT = 'orig gen'",
          );
          await root.query(
            "INSERT INTO hk_m6_r12.gen (id, a, note) VALUES (1, 3, 'x'), (2, 4, 'y')",
          );
          for (const [table, archiveName] of [
            ["part", "/tmp/hk-scripts/r12-part.sql"],
            ["gen", "/tmp/hk-scripts/r12-gen.sql"],
          ] as const) {
            const values = scriptValues("hk_m6_r12", table, "0", {
              archive_file: shellSingle(archiveName),
            });
            const rendered = renderTemplates(values);
            const archive = runArchiveScript(name, rendered, "1-archive.sh");
            expect(archive.status, `${table}: ${archive.stderr}`).toBe(0);
            const verify = runArchiveScript(name, rendered, "2-verify.sh");
            expect(verify.status, `${table}: ${verify.stderr}`).toBe(0);
            expect(verify.stdout).toContain("restore verification passed: 2 rows");
            const quarantine = runSqlScript(name, rendered, "3-quarantine.sql");
            expect(quarantine.status, `${table}: ${quarantine.stderr}`).toBe(0);
            const rollback = runSqlScript(name, rendered, "rollback.sql");
            expect(rollback.status, `${table}: ${rollback.stderr}`).toBe(0);
            expect(runSqlScript(name, rendered, "3-quarantine.sql").status).toBe(0);
            const dropped = runSqlScript(name, rendered, "4-drop.sql");
            expect(dropped.status, `${table}: ${dropped.stderr}`).toBe(0);
          }
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R7 karantina menolak aktivitas tidak tersedia, drop memeriksa ulang sesudah lock dan menyalakan foreign_key_checks di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r7-${label}`, image);
        const root = await rootConnection(port);
        try {
          await root.query("CREATE DATABASE hk_m6_r7");
          await root.query("CREATE TABLE hk_m6_r7.t (id INT PRIMARY KEY, note VARCHAR(50))");
          await root.query("INSERT INTO hk_m6_r7.t VALUES (1, 'alpha')");
          const values = scriptValues("hk_m6_r7", "t", "0");
          const rendered = renderTemplates(values);
          dockerOrThrow(["cp", `${rendered}/.`, `${name}:/tmp/hk-scripts/`]);

          await root.query(
            "UPDATE performance_schema.setup_instruments SET ENABLED = 'NO' WHERE NAME = 'wait/io/table/sql/handler'",
          );
          const refusedQuarantine = runSqlScript(name, rendered, "3-quarantine.sql");
          expect(refusedQuarantine.status).not.toBe(0);
          expect(`${refusedQuarantine.stdout}\n${refusedQuarantine.stderr}`).toMatch(
            /activity is unavailable/i,
          );
          const [stillOriginal] = await root.query(
            "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'hk_m6_r7' AND TABLE_NAME = 't'",
          );
          expect(Number((stillOriginal as Array<{ n: number }>)[0]?.n)).toBe(1);

          await root.query(
            "UPDATE performance_schema.setup_instruments SET ENABLED = 'YES' WHERE NAME = 'wait/io/table/sql/handler'",
          );
          const quarantine = runSqlScript(name, rendered, "3-quarantine.sql");
          expect(quarantine.status, quarantine.stderr).toBe(0);

          // The post-lock activity check must still refuse when counters go away after the lock.
          const slowRun = docker([
            "exec",
            name,
            "sh",
            "-c",
            "sed '/^LOCK TABLES /i SELECT SLEEP(2);' /tmp/hk-scripts/4-drop.sql > /tmp/hk-scripts/4-drop-slow.sql; (sleep 1; mysql --defaults-extra-file=/tmp/hk-root.cnf -e \"UPDATE performance_schema.setup_instruments SET ENABLED='NO' WHERE NAME='wait/io/table/sql/handler'\") & bg=$!; mysql --defaults-extra-file=/tmp/hk-root.cnf < /tmp/hk-scripts/4-drop-slow.sql; status=$?; wait $bg; exit $status",
          ]);
          expect(slowRun.status).not.toBe(0);
          expect(`${slowRun.stdout}\n${slowRun.stderr}`).toMatch(/activity is unavailable/i);
          const [stillQuarantined] = await root.query(
            "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'hk_m6_r7' AND TABLE_NAME = 't__quarantine'",
          );
          expect(Number((stillQuarantined as Array<{ n: number }>)[0]?.n)).toBe(1);
          await root.query(
            "UPDATE performance_schema.setup_instruments SET ENABLED = 'YES' WHERE NAME = 'wait/io/table/sql/handler'",
          );

          // The script turns foreign_key_checks on for its own session before dropping.
          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            "cp /tmp/hk-root.cnf /tmp/hk-fk.cnf && printf 'init-command=SET SESSION foreign_key_checks=0\\n' >> /tmp/hk-fk.cnf && cp /tmp/hk-scripts/4-drop.sql /tmp/hk-scripts/4-drop-fk.sql && printf '\\nSELECT @@session.foreign_key_checks AS hk_fk_checks;\\n' >> /tmp/hk-scripts/4-drop-fk.sql",
          ]);
          const dropped = docker([
            "exec",
            name,
            "sh",
            "-c",
            "mysql --defaults-extra-file=/tmp/hk-fk.cnf < /tmp/hk-scripts/4-drop-fk.sql",
          ]);
          expect(dropped.status, dropped.stderr).toBe(0);
          expect(dropped.stdout).toContain("drop complete");
          expect(dropped.stdout).toMatch(/hk_fk_checks\s*\n1\b/);
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R4 2-verify.sh hanya menghapus schema buatannya, menolak checksum NULL/kosong, dan membandingkan struktur di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r4-${label}`, image);
        const root = await rootConnection(port);
        try {
          await root.query("CREATE DATABASE hk_m6_r4");
          await root.query(
            "CREATE TABLE hk_m6_r4.t (id INT PRIMARY KEY, note VARCHAR(50) NOT NULL, CONSTRAINT chk_note CHECK (note <> ''), KEY idx_note (note))",
          );
          await root.query("INSERT INTO hk_m6_r4.t VALUES (1, 'alpha'), (2, 'beta')");
          await root.query(
            "CREATE TRIGGER hk_m6_r4.t_bi BEFORE INSERT ON hk_m6_r4.t FOR EACH ROW SET NEW.note = UPPER(NEW.note)",
          );
          const archivePath = "/tmp/hk-scripts/r4.sql";
          const values = scriptValues("hk_m6_r4", "t", "0", {
            archive_file: shellSingle(archivePath),
          });
          const rendered = renderTemplates(values);
          const archive = runArchiveScript(name, rendered, "1-archive.sh");
          expect(archive.status, archive.stderr).toBe(0);
          const verify = runArchiveScript(name, rendered, "2-verify.sh");
          expect(verify.status, verify.stderr).toBe(0);
          expect(verify.stdout).toContain("restore verification passed: 2 rows");

          const backup = () =>
            dockerOrThrow([
              "exec",
              name,
              "sh",
              "-c",
              `cp /tmp/hk-scripts/r4.sql /tmp/hk-scripts/r4.orig && cp /tmp/hk-scripts/r4.orig /tmp/hk-scripts/r4.sql`,
            ]);
          backup();
          const restore = () =>
            dockerOrThrow([
              "exec",
              name,
              "sh",
              "-c",
              "cp /tmp/hk-scripts/r4.orig /tmp/hk-scripts/r4.sql",
            ]);
          const tamper = (expression: string) =>
            dockerOrThrow([
              "exec",
              name,
              "sh",
              "-c",
              `sed -i "${expression}" /tmp/hk-scripts/r4.sql`,
            ]);

          // Columns differ, data checksum still matches.
          tamper("s/varchar(50)/varchar(60)/");
          let result = runArchiveScript(name, rendered, "2-verify.sh");
          expect(result.status).not.toBe(0);
          expect(`${result.stdout}\n${result.stderr}`).toMatch(/structure|column/i);
          restore();

          // Indexes differ, data checksum still matches.
          tamper("s/idx_note/idx_other/");
          result = runArchiveScript(name, rendered, "2-verify.sh");
          expect(result.status).not.toBe(0);
          expect(`${result.stdout}\n${result.stderr}`).toMatch(/structure|index/i);
          restore();

          // Constraints differ, data checksum still matches.
          tamper("s/chk_note/chk_other/");
          result = runArchiveScript(name, rendered, "2-verify.sh");
          expect(result.status).not.toBe(0);
          expect(`${result.stdout}\n${result.stderr}`).toMatch(/structure|constraint/i);
          restore();

          // Triggers differ, data checksum still matches.
          tamper("s/t_bi/t_bi2/g");
          result = runArchiveScript(name, rendered, "2-verify.sh");
          expect(result.status).not.toBe(0);
          expect(`${result.stdout}\n${result.stderr}`).toMatch(/structure|trigger/i);
          restore();

          // CHECKSUM TABLE returning NULL or empty must fail, not compare equal.
          dockerOrThrow(["exec", name, "mkdir", "-p", "/tmp/hk-fakebin"]);
          docker(
            [
              "exec",
              "-i",
              name,
              "sh",
              "-c",
              "cat > /tmp/hk-fakebin/mysql && chmod +x /tmp/hk-fakebin/mysql",
            ],
            `#!/usr/bin/env bash
for arg in "$@"; do
  if [[ "$arg" == *"CHECKSUM TABLE"* ]]; then
    printf 'ignored\t%s\n' "\${FAKE_CHECKSUM:-NULL}"
    exit 0
  fi
done
exec /usr/bin/mysql "$@"
`,
          );
          for (const fake of ["NULL", ""]) {
            const fakeRun = docker([
              "exec",
              "-e",
              "HOUSEKEEPERS_MYSQL_DEFAULTS=/tmp/hk-root.cnf",
              "-e",
              `FAKE_CHECKSUM=${fake}`,
              "-e",
              "PATH=/tmp/hk-fakebin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
              name,
              "bash",
              "/tmp/hk-scripts/2-verify.sh",
            ]);
            expect(fakeRun.status).not.toBe(0);
            expect(`${fakeRun.stdout}\n${fakeRun.stderr}`).toMatch(/checksum.*(NULL|empty)|empty or NULL/i);
          }

          // If hk_verify_<pid> already exists, CREATE fails and cleanup must not drop it.
          const preexisting = docker([
            "exec",
            name,
            "bash",
            "-c",
            `mysql --defaults-extra-file=/tmp/hk-root.cnf -e "CREATE DATABASE hk_verify_$$" && export HOUSEKEEPERS_MYSQL_DEFAULTS=/tmp/hk-root.cnf && . /tmp/hk-scripts/2-verify.sh`,
          ]);
          expect(preexisting.status).not.toBe(0);
          const [left] = await root.query(
            "SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE 'hk_verify_%'",
          );
          expect(Number((left as Array<{ n: number }>)[0]?.n)).toBe(1);
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R2 trigger ikut diarsipkan, diperiksa di uji pulih, dan penolakan bila tidak terlihat di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r2-${label}`, image);
        const root = await rootConnection(port);
        try {
          await root.query("CREATE DATABASE hk_m6_r2");
          await root.query("CREATE TABLE hk_m6_r2.t (id INT PRIMARY KEY, note VARCHAR(50))");
          await root.query("INSERT INTO hk_m6_r2.t VALUES (1, 'alpha'), (2, 'beta')");
          await root.query(
            "CREATE TRIGGER hk_m6_r2.t_bi BEFORE INSERT ON hk_m6_r2.t FOR EACH ROW SET NEW.note = UPPER(NEW.note)",
          );
          await root.query("CREATE USER 'hk_r2_exec'@'%' IDENTIFIED BY 'p'");
          await root.query("GRANT SELECT ON hk_m6_r2.* TO 'hk_r2_exec'@'%'");

          const archivePath = "/tmp/hk-scripts/r2.sql";
          const values = scriptValues("hk_m6_r2", "t", "0", {
            archive_file: shellSingle(archivePath),
          });
          const rendered = renderTemplates(values);

          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            "printf '[client]\\nhost=127.0.0.1\\nuser=hk_r2_exec\\npassword=p\\n' > /tmp/hk-r2.cnf && chmod 600 /tmp/hk-r2.cnf",
          ]);
          const hidden = runArchiveScript(
            name,
            rendered,
            "1-archive.sh",
            true,
            "/tmp/hk-r2.cnf",
          );
          expect(hidden.status).not.toBe(0);
          expect(`${hidden.stdout}\n${hidden.stderr}`).toMatch(/trigger/i);

          const archive = runArchiveScript(name, rendered, "1-archive.sh");
          expect(archive.status, archive.stderr).toBe(0);
          const dump = dockerOrThrow(["exec", name, "cat", archivePath]);
          expect(dump).toContain("TRIGGER `t_bi`");
          const verify = runArchiveScript(name, rendered, "2-verify.sh");
          expect(verify.status, verify.stderr).toBe(0);
          expect(verify.stdout).toContain("restore verification passed: 2 rows");

          // Remove the trigger from the archive: structure verification must fail.
          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            `cp ${archivePath} /tmp/hk-r2.backup && sed -i '/TRIGGER/d' ${archivePath}`,
          ]);
          const tampered = runArchiveScript(name, rendered, "2-verify.sh");
          expect(tampered.status).not.toBe(0);
          expect(`${tampered.stdout}\n${tampered.stderr}`).toMatch(/trigger.*mismatch|structure/i);
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R3 1-archive.sh menolak menimpa file arsip dan membuat file hanya untuk pemiliknya di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r3-${label}`, image);
        const root = await rootConnection(port);
        try {
          await root.query("CREATE DATABASE hk_m6_r3");
          await root.query("CREATE TABLE hk_m6_r3.t (id INT PRIMARY KEY, note VARCHAR(50))");
          await root.query("INSERT INTO hk_m6_r3.t VALUES (1, 'alpha')");
          const archivePath = "/tmp/hk-scripts/r3.sql";
          const values = scriptValues("hk_m6_r3", "t", "0", {
            archive_file: shellSingle(archivePath),
          });
          const rendered = renderTemplates(values);
          const archive = runArchiveScript(name, rendered, "1-archive.sh");
          expect(archive.status, archive.stderr).toBe(0);
          const mode = dockerOrThrow([
            "exec",
            name,
            "stat",
            "-c",
            "%a",
            archivePath,
          ]).trim();
          expect(mode).toBe("600");
          const before = dockerOrThrow(["exec", name, "cat", archivePath]);

          const again = runArchiveScript(name, rendered, "1-archive.sh");
          expect(again.status).not.toBe(0);
          expect(`${again.stdout}\n${again.stderr}`).toMatch(/already exists|refused/i);
          const after = dockerOrThrow(["exec", name, "cat", archivePath]);
          expect(after).toBe(before);
          const tmpLeftovers = dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            "ls /tmp/hk-scripts/r3.sql.tmp.* 2>/dev/null || true",
          ]).trim();
          expect(tmpLeftovers).toBe("");
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      120_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R5 skrip aman untuk nama berisi kutip, backtick, garis miring terbalik, spasi, dan dolar di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r5-${label}`, image);
        const root = await rootConnection(port);
        const schema = "hk m6 $'q";
        const table = "weird ' ` \\ $ name";
        try {
          await root.query(`CREATE DATABASE ${ident(schema)}`);
          await root.query(
            `CREATE TABLE ${ident(schema)}.${ident(table)} (id INT PRIMARY KEY, note VARCHAR(100)) COMMENT = 'orig weird'`,
          );
          await root.query(
            `INSERT INTO ${ident(schema)}.${ident(table)} VALUES (1, 'alpha'), (2, 'beta')`,
          );
          const archivePath = "/tmp/hk-scripts/arch ' $ .sql";
          const values = scriptValues(schema, table, "0", {
            archive_file: shellSingle(archivePath),
          });
          const rendered = renderTemplates(values);

          const archive = runArchiveScript(name, rendered, "1-archive.sh");
          expect(archive.status, archive.stderr).toBe(0);
          const verify = runArchiveScript(name, rendered, "2-verify.sh");
          expect(verify.status, verify.stderr).toBe(0);
          expect(verify.stdout).toContain("restore verification passed: 2 rows");

          const quarantine = runSqlScript(name, rendered, "3-quarantine.sql");
          expect(quarantine.status, quarantine.stderr).toBe(0);
          expect(quarantine.stdout).toContain("quarantine complete");

          const rollback = runSqlScript(name, rendered, "rollback.sql");
          expect(rollback.status, rollback.stderr).toBe(0);
          const [restored] = await root.query(
            `SELECT TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
            [schema, table],
          );
          expect(
            (restored as Array<{ TABLE_COMMENT: string }>)[0]?.TABLE_COMMENT,
          ).toBe("orig weird");

          expect(runSqlScript(name, rendered, "3-quarantine.sql").status).toBe(0);
          const dropped = runSqlScript(name, rendered, "4-drop.sql");
          expect(dropped.status, dropped.stderr).toBe(0);
          expect(dropped.stdout).toContain("drop complete");
          const [remaining] = await root.query(
            `SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME LIKE '%quarantine%'`,
            [schema],
          );
          expect(Number((remaining as Array<{ n: number }>)[0]?.n)).toBe(0);
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R1 privileges.sql menghitung role, pola schema, nama khusus, dan semua hak non-baca di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r1-${label}`, image);
        const root = await rootConnection(port);
        const q = (value: string) =>
          `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
        const ident = (value: string) => `\`${value.replace(/`/g, "``")}\``;
        const users = new Map<string, { password: string }>();
        const createUser = async (user: string) => {
          users.set(user, { password: "p" });
          await root.query(`CREATE USER ${q(user)}@'%' IDENTIFIED BY 'p'`);
          return `${q(user)}@'%'`;
        };
        try {
          await root.query("CREATE DATABASE app_one");
          await root.query("CREATE TABLE app_one.t (id INT PRIMARY KEY)");
          await root.query("CREATE DATABASE appXone");
          await root.query("CREATE TABLE appXone.t (id INT PRIMARY KEY)");

          await root.query("CREATE ROLE hk_r1_inner");
          await root.query("GRANT UPDATE ON crm.* TO hk_r1_inner");
          await root.query("CREATE ROLE hk_r1_outer");
          await root.query("GRANT hk_r1_inner TO hk_r1_outer");
          const roleGrantee = await createUser("hk_r1_role");
          await root.query(`GRANT hk_r1_outer TO ${roleGrantee}`);
          await root.query(`SET DEFAULT ROLE ALL TO ${roleGrantee}`);

          await root.query("CREATE ROLE hk_r1_mand");
          await root.query("GRANT DELETE ON crm.* TO hk_r1_mand");
          await createUser("hk_r1_mand_user");

          const patGrantee = await createUser("hk_r1_pat");
          await root.query(
            `GRANT INSERT ON ${ident("app\\_%")}.* TO ${patGrantee}`,
          );

          const atGrantee = await createUser("hk_r1@at");
          await root.query(`GRANT SELECT ON sales.orders TO ${atGrantee}`);
          const quoteGrantee = await createUser("hk_r1'quote");
          await root.query(`GRANT SELECT ON sales.orders TO ${quoteGrantee}`);
          const slashGrantee = await createUser("hk_r1\\slash");
          await root.query(`GRANT SELECT ON sales.orders TO ${slashGrantee}`);

          const altGrantee = await createUser("hk_r1_alt");
          await root.query(`GRANT ALTER ON *.* TO ${altGrantee}`);

          const extraGrantee = await createUser("hk_r1_extra");
          await root.query(
            `GRANT CREATE, DROP, EVENT, TRIGGER, EXECUTE, FILE, PROCESS, RELOAD ON *.* TO ${extraGrantee}`,
          );
          await root.query(
            `GRANT INDEX, SELECT ON sales.* TO ${extraGrantee} WITH GRANT OPTION`,
          );

          const sql = readFileSync(join(queriesDir, "mysql/privileges.sql"), "utf8");
          const runAs = (user: string, password = "p") => {
            const result = docker(
              [
                "exec",
                "-i",
                name,
                "mysql",
                "--host=127.0.0.1",
                `--user=${user}`,
                `--password=${password}`,
                "--batch",
                "--raw",
              ],
              sql,
            );
            expect(result.status, result.stderr).toBe(0);
            const lines = result.stdout.trim().split("\n");
            const header = lines[0].split("\t");
            const values = lines[1].split("\t");
            const row: Record<string, string> = {};
            header.forEach((column, index) => {
              row[column] = values[index] ?? "";
            });
            return { row, output: result.stdout, lines };
          };

          const ro = runAs("housekeepers_ro", "housekeepers_ro_dev");
          expect(ro.row.is_read_only).toBe("1");
          expect(ro.row.other_privileges).toBe("");
          expect(ro.row.is_superuser).toBe("0");
          expect(Number(ro.row.total_tables)).toBeGreaterThanOrEqual(10);
          expect(ro.lines.length).toBeGreaterThan(2);
          expect(ro.output).toContain("Grants for housekeepers_ro@%");

          const role = runAs("hk_r1_role");
          expect(role.row.is_read_only).toBe("0");
          expect(role.row.other_privileges).toContain("UNRESOLVED_ROLES");
          expect(role.row.applicable_roles).toContain("hk_r1_inner");
          expect(role.row.applicable_roles).toContain("hk_r1_outer");
          expect(role.output).toContain("UPDATE ON `crm`.*");

          await root.query("SET GLOBAL mandatory_roles = 'hk_r1_mand'");
          const mandatory = runAs("hk_r1_mand_user");
          await root.query("SET GLOBAL mandatory_roles = ''");
          expect(mandatory.row.is_read_only).toBe("0");
          expect(mandatory.row.other_privileges).toContain("UNRESOLVED_ROLES");
          expect(mandatory.row.applicable_roles).toContain("hk_r1_mand");

          const pattern = runAs("hk_r1_pat");
          expect(pattern.row.insert_tables).toBe("1");
          expect(pattern.row.is_read_only).toBe("0");
          expect(pattern.row.other_privileges).toContain("INSERT");

          for (const user of ["hk_r1@at", "hk_r1'quote", "hk_r1\\slash"]) {
            const result = runAs(user);
            expect(result.row.select_tables, user).toBe("1");
            expect(result.row.is_read_only, user).toBe("1");
          }

          const alter = runAs("hk_r1_alt");
          expect(alter.row.is_read_only).toBe("0");
          expect(alter.row.other_privileges.split(",")).toContain("ALTER");

          const extra = runAs("hk_r1_extra");
          expect(extra.row.is_read_only).toBe("0");
          const tokens = extra.row.other_privileges.split(",");
          for (const token of [
            "CREATE",
            "DROP",
            "INDEX",
            "TRIGGER",
            "EVENT",
            "EXECUTE",
            "FILE",
            "GRANT OPTION",
            "PROCESS",
          ]) {
            expect(tokens, token).toContain(token);
          }
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R13 arsip memastikan hak TRIGGER berlaku untuk table yang diarsipkan di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r13-${label}`, image);
        const root = await rootConnection(port);
        try {
          await root.query("CREATE DATABASE hk_m6_r13");
          await root.query("CREATE DATABASE hk_m6_r13_other");
          await root.query("CREATE TABLE hk_m6_r13.t (id INT PRIMARY KEY, note VARCHAR(50))");
          await root.query("INSERT INTO hk_m6_r13.t VALUES (1, 'alpha'), (2, 'beta')");
          await root.query(
            "CREATE TRIGGER hk_m6_r13.t_bi BEFORE INSERT ON hk_m6_r13.t FOR EACH ROW SET NEW.note = UPPER(NEW.note)",
          );
          await root.query("CREATE USER 'hk_r13_exec'@'%' IDENTIFIED BY 'p'");
          await root.query("GRANT SELECT ON hk_m6_r13.* TO 'hk_r13_exec'@'%'");
          await root.query(
            "GRANT TRIGGER ON hk_m6_r13_other.* TO 'hk_r13_exec'@'%'",
          );
          await root.query("CREATE USER 'hk_r13_ok'@'%' IDENTIFIED BY 'p'");
          await root.query("GRANT SELECT ON hk_m6_r13.* TO 'hk_r13_ok'@'%'");
          await root.query("GRANT TRIGGER ON hk_m6_r13.t TO 'hk_r13_ok'@'%'");
          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            "printf '[client]\\nhost=127.0.0.1\\nuser=hk_r13_exec\\npassword=p\\n' > /tmp/hk-r13-exec.cnf && chmod 600 /tmp/hk-r13-exec.cnf && printf '[client]\\nhost=127.0.0.1\\nuser=hk_r13_ok\\npassword=p\\n' > /tmp/hk-r13-ok.cnf && chmod 600 /tmp/hk-r13-ok.cnf",
          ]);

          const refusedValues = scriptValues("hk_m6_r13", "t", "0", {
            archive_file: shellSingle("/tmp/hk-scripts/r13-refused.sql"),
          });
          const refusedRendered = renderTemplates(refusedValues);
          const refused = runArchiveScript(
            name,
            refusedRendered,
            "1-archive.sh",
            true,
            "/tmp/hk-r13-exec.cnf",
          );
          expect(refused.status).not.toBe(0);
          expect(`${refused.stdout}\n${refused.stderr}`).toMatch(/trigger/i);
          const refusedArchive = docker([
            "exec",
            name,
            "sh",
            "-c",
            "test -e /tmp/hk-scripts/r13-refused.sql",
          ]);
          expect(refusedArchive.status).not.toBe(0);

          const okValues = scriptValues("hk_m6_r13", "t", "0", {
            archive_file: shellSingle("/tmp/hk-scripts/r13-ok.sql"),
          });
          const okRendered = renderTemplates(okValues);
          const allowed = runArchiveScript(
            name,
            okRendered,
            "1-archive.sh",
            true,
            "/tmp/hk-r13-ok.cnf",
          );
          expect(allowed.status, allowed.stderr).toBe(0);
          const dump = dockerOrThrow([
            "exec",
            name,
            "cat",
            "/tmp/hk-scripts/r13-ok.sql",
          ]);
          expect(dump).toContain("TRIGGER `t_bi`");
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R14 2-verify.sh meloloskan table ber-foreign key bila isinya sama dan menolak definisi FK berbeda di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r14-${label}`, image);
        const root = await rootConnection(port);
        try {
          await root.query("CREATE DATABASE hk_m6_r14");
          await root.query("CREATE TABLE hk_m6_r14.parent (id INT PRIMARY KEY)");
          await root.query(
            "CREATE TABLE hk_m6_r14.child (id INT PRIMARY KEY, pid INT, CONSTRAINT fk_p FOREIGN KEY (pid) REFERENCES hk_m6_r14.parent(id))",
          );
          await root.query("INSERT INTO hk_m6_r14.parent VALUES (1), (2)");
          await root.query("INSERT INTO hk_m6_r14.child VALUES (1, 1), (2, 2)");
          const archivePath = "/tmp/hk-scripts/r14.sql";
          const values = scriptValues("hk_m6_r14", "child", "0", {
            archive_file: shellSingle(archivePath),
          });
          const rendered = renderTemplates(values);
          const archive = runArchiveScript(name, rendered, "1-archive.sh");
          expect(archive.status, archive.stderr).toBe(0);
          const verify = runArchiveScript(name, rendered, "2-verify.sh");
          expect(verify.status, verify.stderr).toBe(0);
          expect(verify.stdout).toContain("restore verification passed: 2 rows");

          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            "cp /tmp/hk-scripts/r14.sql /tmp/hk-scripts/r14.orig && sed -i 's/REFERENCES `parent` (`id`)/REFERENCES `parent` (`id`) ON DELETE CASCADE/' /tmp/hk-scripts/r14.sql && grep -q 'ON DELETE CASCADE' /tmp/hk-scripts/r14.sql",
          ]);
          const tampered = runArchiveScript(name, rendered, "2-verify.sh");
          expect(tampered.status).not.toBe(0);
          expect(`${tampered.stdout}\n${tampered.stderr}`).toMatch(/structure.*constraint|constraint/i);
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R16 kelima skrip MySQL berjalan dengan akun yang hanya punya hak tertulis di mysql.md di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r16-${label}`, image);
        const root = await rootConnection(port);
        try {
          const schema = "hk_m6_r16";
          const user = "hk_r16_exec";
          await root.query(`CREATE DATABASE ${ident(schema)}`);
          await root.query(
            `CREATE TABLE ${ident(schema)}.t (id INT PRIMARY KEY, note VARCHAR(50) NOT NULL, KEY idx_note (note)) COMMENT = 'orig r16'`,
          );
          await root.query(
            `INSERT INTO ${ident(schema)}.t VALUES (1, 'alpha'), (2, 'beta')`,
          );

          const mysqlDoc = readFileSync(
            join(skillRoot, "references/mysql.md"),
            "utf8",
          );
          const section = /### Privileges needed by the human running the scripts\r?\n([\s\S]*?)(?=\r?\n### |\r?\n## |$)/.exec(
            mysqlDoc,
          );
          expect(section, "bagian hak skrip di mysql.md").not.toBeNull();
          const block = /```sql\r?\n([\s\S]*?)```/.exec(section?.[1] ?? "");
          expect(block, "blok GRANT eksekutor di mysql.md").not.toBeNull();
          const statements = (block?.[1] ?? "")
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0 && !line.startsWith("--"))
            .map((line) =>
              line
                .replace(/IDENTIFIED BY '[^']*'/g, "IDENTIFIED BY 'p'")
                .replace(/housekeeping_exec/g, user)
                .replace(/`sales`/g, `\`${schema}\``),
            );
          expect(statements.length).toBeGreaterThanOrEqual(6);
          for (const statement of statements) {
            await root.query(statement);
          }

          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            `printf '[client]\\nhost=127.0.0.1\\nuser=${user}\\npassword=p\\n' > /tmp/hk-r16.cnf && chmod 600 /tmp/hk-r16.cnf`,
          ]);
          const values = scriptValues(schema, "t", "0", {
            archive_file: shellSingle("/tmp/hk-scripts/r16.sql"),
          });
          const rendered = renderTemplates(values);

          const archive = runArchiveScript(
            name,
            rendered,
            "1-archive.sh",
            true,
            "/tmp/hk-r16.cnf",
          );
          expect(archive.status, archive.stderr).toBe(0);
          const verify = runArchiveScript(
            name,
            rendered,
            "2-verify.sh",
            true,
            "/tmp/hk-r16.cnf",
          );
          expect(verify.status, verify.stderr).toBe(0);
          expect(verify.stdout).toContain("restore verification passed: 2 rows");

          const quarantine = runSqlScript(
            name,
            rendered,
            "3-quarantine.sql",
            "/tmp/hk-r16.cnf",
          );
          expect(quarantine.status, quarantine.stderr).toBe(0);
          expect(quarantine.stdout).toContain("quarantine complete");

          const rollback = runSqlScript(
            name,
            rendered,
            "rollback.sql",
            "/tmp/hk-r16.cnf",
          );
          expect(rollback.status, rollback.stderr).toBe(0);
          expect(rollback.stdout).toContain("rollback complete");

          const quarantineAgain = runSqlScript(
            name,
            rendered,
            "3-quarantine.sql",
            "/tmp/hk-r16.cnf",
          );
          expect(quarantineAgain.status, quarantineAgain.stderr).toBe(0);

          const dropped = runSqlScript(
            name,
            rendered,
            "4-drop.sql",
            "/tmp/hk-r16.cnf",
          );
          expect(dropped.status, dropped.stderr).toBe(0);
          expect(dropped.stdout).toContain("drop complete");
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R18 1-archive.sh hanya menerima hak TRIGGER yang pasti berlaku di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r18-${label}`, image);
        const root = await rootConnection(port);
        const schema = "hkr18a";
        const setupUser = async (user: string, grants: string[]) => {
          await root.query(`CREATE USER '${user}'@'%' IDENTIFIED BY 'p'`);
          for (const grant of grants) await root.query(grant);
          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            `printf '[client]\\nhost=127.0.0.1\\nuser=${user}\\npassword=p\\n' > /tmp/${user}.cnf && chmod 600 /tmp/${user}.cnf`,
          ]);
          return `/tmp/${user}.cnf`;
        };
        const archiveAs = async (cnf: string, archiveName: string) => {
          const archivePath = `/tmp/hk-scripts/${archiveName}`;
          const rendered = renderTemplates(
            scriptValues(schema, "t", "0", {
              archive_file: shellSingle(archivePath),
            }),
          );
          const result = runArchiveScript(name, rendered, "1-archive.sh", true, cnf);
          return { result, archivePath };
        };
        const archiveExists = (archivePath: string) =>
          docker(["exec", name, "sh", "-c", `test -e ${archivePath}`]).status === 0;
        try {
          await root.query(`CREATE DATABASE ${schema}`);
          await root.query(`CREATE TABLE ${schema}.t (id INT PRIMARY KEY, note VARCHAR(50))`);
          await root.query(`INSERT INTO ${schema}.t VALUES (1, 'alpha'), (2, 'beta')`);
          await root.query(
            `CREATE TRIGGER ${schema}.t_bi BEFORE INSERT ON ${schema}.t FOR EACH ROW SET NEW.note = UPPER(NEW.note)`,
          );

          // (a) a specific schema grant hides the pattern grant.
          const patternPlusSpecific = await setupUser("r18_ps", [
            "GRANT SELECT ON `hkr18a`.* TO 'r18_ps'@'%'",
            "GRANT TRIGGER ON `hkr18%`.* TO 'r18_ps'@'%'",
          ]);
          const ps = await archiveAs(patternPlusSpecific, "r18-ps.sql");
          expect(ps.result.status).not.toBe(0);
          expect(`${ps.result.stdout}\n${ps.result.stderr}`).toMatch(/trigger/i);
          expect(archiveExists(ps.archivePath)).toBe(false);

          const exactTable = await setupUser("r18_table", [
            "GRANT SELECT ON `hkr18a`.* TO 'r18_table'@'%'",
            "GRANT TRIGGER ON `hkr18a`.`t` TO 'r18_table'@'%'",
          ]);
          const et = await archiveAs(exactTable, "r18-table.sql");
          expect(et.result.status, et.result.stderr).toBe(0);
          expect(dockerOrThrow(["exec", name, "cat", et.archivePath])).toContain(
            "TRIGGER `t_bi`",
          );

          const exactSchema = await setupUser("r18_schema", [
            "GRANT SELECT, TRIGGER ON `hkr18a`.* TO 'r18_schema'@'%'",
          ]);
          const es = await archiveAs(exactSchema, "r18-schema.sql");
          expect(es.result.status, es.result.stderr).toBe(0);
          expect(dockerOrThrow(["exec", name, "cat", es.archivePath])).toContain(
            "TRIGGER `t_bi`",
          );

          const patternOnly = await setupUser("r18_pattern", [
            "GRANT SELECT, TRIGGER ON `hkr18%`.* TO 'r18_pattern'@'%'",
          ]);
          const po = await archiveAs(patternOnly, "r18-pattern.sql");
          expect(po.result.status, po.result.stderr).toBe(0);
          expect(dockerOrThrow(["exec", name, "cat", po.archivePath])).toContain(
            "TRIGGER `t_bi`",
          );

          const global = await setupUser("r18_global", [
            "GRANT SELECT, TRIGGER ON *.* TO 'r18_global'@'%'",
          ]);
          const gl = await archiveAs(global, "r18-global.sql");
          expect(gl.result.status, gl.result.stderr).toBe(0);
          expect(dockerOrThrow(["exec", name, "cat", gl.archivePath])).toContain(
            "TRIGGER `t_bi`",
          );

          // (b) partial revokes override the global grant. The server must
          // start with --partial-revokes=ON; SET GLOBAL at runtime does not
          // apply fully.
          const revokeInfo = await startContainer(
            `r18rev-${label}`,
            image,
            ["--partial-revokes=ON"],
          );
          const revokeRoot = await rootConnection(revokeInfo.port);
          try {
            await revokeRoot.query(`CREATE DATABASE ${schema}`);
            await revokeRoot.query(
              `CREATE TABLE ${schema}.t (id INT PRIMARY KEY, note VARCHAR(50))`,
            );
            await revokeRoot.query(
              `INSERT INTO ${schema}.t VALUES (1, 'alpha'), (2, 'beta')`,
            );
            await revokeRoot.query(
              `CREATE TRIGGER ${schema}.t_bi BEFORE INSERT ON ${schema}.t FOR EACH ROW SET NEW.note = UPPER(NEW.note)`,
            );
            await revokeRoot.query(
              "CREATE USER 'r18_revoke'@'%' IDENTIFIED BY 'p'",
            );
            await revokeRoot.query("GRANT TRIGGER ON *.* TO 'r18_revoke'@'%'");
            await revokeRoot.query(
              `GRANT SELECT ON \`${schema}\`.* TO 'r18_revoke'@'%'`,
            );
            await revokeRoot.query(
              `REVOKE TRIGGER ON \`${schema}\`.* FROM 'r18_revoke'@'%'`,
            );
            dockerOrThrow([
              "exec",
              revokeInfo.name,
              "sh",
              "-c",
              "printf '[client]\\nhost=127.0.0.1\\nuser=r18_revoke\\npassword=p\\n' > /tmp/r18_revoke.cnf && chmod 600 /tmp/r18_revoke.cnf",
            ]);
            const revokeArchivePath = "/tmp/hk-scripts/r18-revoke.sql";
            const revokeRendered = renderTemplates(
              scriptValues(schema, "t", "0", {
                archive_file: shellSingle(revokeArchivePath),
              }),
            );
            const pr = runArchiveScript(
              revokeInfo.name,
              revokeRendered,
              "1-archive.sh",
              true,
              "/tmp/r18_revoke.cnf",
            );
            expect(pr.status).not.toBe(0);
            expect(`${pr.stdout}\n${pr.stderr}`).toMatch(/trigger/i);
            const revokeExists = docker([
              "exec",
              revokeInfo.name,
              "sh",
              "-c",
              `test -e ${revokeArchivePath}`,
            ]);
            expect(revokeExists.status).not.toBe(0);
          } finally {
            await revokeRoot.end();
            stopContainer(revokeInfo.name);
          }
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      240_000,
    );
  }

  for (const [label, image] of [
    ["80", "mysql:8.0"],
    ["84", "mysql:8.4"],
  ] as const) {
    it(
      `M6-R20 server partial_revokes=ON menolak TRIGGER lewat pola dan menerima nama persis di ${image}`,
      async () => {
        const { name, port } = await startContainer(`r20-${label}`, image, [
          "--partial-revokes=ON",
        ]);
        const root = await rootConnection(port);
        const schema = "hkr20a";
        const setupUser = async (user: string, grants: string[]) => {
          await root.query(`CREATE USER '${user}'@'%' IDENTIFIED BY 'p'`);
          for (const grant of grants) await root.query(grant);
          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            `printf '[client]\\nhost=127.0.0.1\\nuser=${user}\\npassword=p\\n' > /tmp/${user}.cnf && chmod 600 /tmp/${user}.cnf`,
          ]);
          return `/tmp/${user}.cnf`;
        };
        const archiveAs = (
          cnf: string,
          archiveName: string,
          extraEnv: Record<string, string> = {},
        ) => {
          const archivePath = `/tmp/hk-scripts/${archiveName}`;
          const rendered = renderTemplates(
            scriptValues(schema, "t", "0", {
              archive_file: shellSingle(archivePath),
            }),
          );
          const result = runArchiveScript(
            name,
            rendered,
            "1-archive.sh",
            true,
            cnf,
            extraEnv,
          );
          return { result, archivePath };
        };
        const archiveExists = (archivePath: string) =>
          docker(["exec", name, "sh", "-c", `test -e ${archivePath}`]).status === 0;
        try {
          const [flagRows] = await root.query(
            "SELECT @@global.partial_revokes AS p",
          );
          expect(Number((flagRows as Array<{ p: number }>)[0]?.p)).toBe(1);
          await root.query(`CREATE DATABASE ${schema}`);
          await root.query(
            `CREATE TABLE ${schema}.t (id INT PRIMARY KEY, note VARCHAR(50))`,
          );
          await root.query(
            `INSERT INTO ${schema}.t VALUES (1, 'alpha'), (2, 'beta')`,
          );
          await root.query(
            `CREATE TRIGGER ${schema}.t_bi BEFORE INSERT ON ${schema}.t FOR EACH ROW SET NEW.note = UPPER(NEW.note)`,
          );

          const pattern = await setupUser("r20_pattern", [
            "GRANT SELECT, LOCK TABLES ON *.* TO 'r20_pattern'@'%'",
            "GRANT TRIGGER ON `hkr20%`.* TO 'r20_pattern'@'%'",
          ]);
          const pt = archiveAs(pattern, "r20-pattern.sql");
          expect(pt.result.status).not.toBe(0);
          expect(`${pt.result.stdout}\n${pt.result.stderr}`).toMatch(/trigger/i);
          expect(archiveExists(pt.archivePath)).toBe(false);

          const exactSchema = await setupUser("r20_schema", [
            "GRANT SELECT, LOCK TABLES ON *.* TO 'r20_schema'@'%'",
            `GRANT TRIGGER ON \`${schema}\`.* TO 'r20_schema'@'%'`,
          ]);
          const es = archiveAs(exactSchema, "r20-schema.sql");
          expect(es.result.status, es.result.stderr).toBe(0);
          expect(dockerOrThrow(["exec", name, "cat", es.archivePath])).toContain(
            "TRIGGER `t_bi`",
          );

          const exactTable = await setupUser("r20_table", [
            "GRANT SELECT, LOCK TABLES ON *.* TO 'r20_table'@'%'",
            `GRANT TRIGGER ON \`${schema}\`.\`t\` TO 'r20_table'@'%'`,
          ]);
          const et = archiveAs(exactTable, "r20-table.sql");
          expect(et.result.status, et.result.stderr).toBe(0);
          expect(dockerOrThrow(["exec", name, "cat", et.archivePath])).toContain(
            "TRIGGER `t_bi`",
          );

          const global = await setupUser("r20_global", [
            "GRANT SELECT, LOCK TABLES, TRIGGER ON *.* TO 'r20_global'@'%'",
          ]);
          const gl = archiveAs(global, "r20-global.sql");
          expect(gl.result.status, gl.result.stderr).toBe(0);
          expect(dockerOrThrow(["exec", name, "cat", gl.archivePath])).toContain(
            "TRIGGER `t_bi`",
          );

          // If @@global.partial_revokes cannot be read, a pattern grant must
          // be refused rather than assumed harmless.
          const containerPath = dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            "printf '%s' \"$PATH\"",
          ]).trim();
          const mysqlPath = dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            "command -v mysql",
          ]).trim();
          const wrapper = `#!/bin/sh\nfor a in "$@"; do\n  case "$a" in\n    *partial_revokes*) echo "ERROR 1227 (42000): Access denied" >&2; exit 1;;\n  esac\ndone\nexec ${mysqlPath} "$@"\n`;
          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            `mkdir -p /tmp/hk-r20-bin && printf '%s' '${shellSingle(wrapper)}' > /tmp/hk-r20-bin/mysql && chmod 755 /tmp/hk-r20-bin/mysql`,
          ]);
          const unreadable = archiveAs(
            pattern,
            "r20-unreadable.sql",
            { PATH: `/tmp/hk-r20-bin:${containerPath}` },
          );
          expect(unreadable.result.status).not.toBe(0);
          expect(
            `${unreadable.result.stdout}\n${unreadable.result.stderr}`,
          ).toMatch(/trigger/i);
          expect(archiveExists(unreadable.archivePath)).toBe(false);
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      240_000,
    );
  }

  for (const [label, image, dynamicPrivilege] of [
    ["80", "mysql:8.0", "SET_USER_ID"],
    ["84", "mysql:8.4", "SET_ANY_DEFINER"],
  ] as const) {
    it(
      `M6-R19 panduan dan 2-verify.sh memulihkan trigger dengan hak definer ${image} memakai akun bukan root`,
      async () => {
        const { name, port } = await startContainer(`r19-${label}`, image);
        const root = await rootConnection(port);
        try {
          const schema = "hk_r19";
          const user = "hk_r19_exec";
          await root.query(`CREATE DATABASE ${schema}`);
          await root.query(`CREATE TABLE ${schema}.t (id INT PRIMARY KEY, note VARCHAR(50))`);
          await root.query(`INSERT INTO ${schema}.t VALUES (1, 'alpha'), (2, 'beta')`);
          await root.query(
            `CREATE TRIGGER ${schema}.t_bi BEFORE INSERT ON ${schema}.t FOR EACH ROW SET NEW.note = UPPER(NEW.note)`,
          );
          await root.query(`CREATE USER '${user}'@'%' IDENTIFIED BY 'p'`);
          await root.query(
            `GRANT SELECT, INSERT, ALTER, CREATE, DROP, REFERENCES, TRIGGER, LOCK TABLES ON \`${schema}\`.* TO '${user}'@'%'`,
          );
          await root.query(
            `GRANT SELECT, INSERT, ALTER, CREATE, DROP, REFERENCES, TRIGGER, LOCK TABLES ON \`hk_verify_%\`.* TO '${user}'@'%'`,
          );
          await root.query("SET GLOBAL log_bin_trust_function_creators = 1");
          dockerOrThrow([
            "exec",
            name,
            "sh",
            "-c",
            `printf '[client]\\nhost=127.0.0.1\\nuser=${user}\\npassword=p\\n' > /tmp/hk-r19.cnf && chmod 600 /tmp/hk-r19.cnf`,
          ]);

          const mysqlDoc = readFileSync(join(skillRoot, "references/mysql.md"), "utf8");
          const dynamicMatch = new RegExp(
            `GRANT ${dynamicPrivilege}, SYSTEM_USER ON \\*\\.\\* TO 'housekeeping_exec'@'%';`,
          ).exec(mysqlDoc);
          expect(
            dynamicMatch,
            `mysql.md harus memuat GRANT ${dynamicPrivilege}, SYSTEM_USER untuk ${image}`,
          ).not.toBeNull();

          const archivePath = "/tmp/hk-scripts/r19.sql";
          const rendered = renderTemplates(
            scriptValues(schema, "t", "0", {
              archive_file: shellSingle(archivePath),
            }),
          );
          const archive = runArchiveScript(
            name,
            rendered,
            "1-archive.sh",
            true,
            "/tmp/hk-r19.cnf",
          );
          expect(archive.status, archive.stderr).toBe(0);
          expect(dockerOrThrow(["exec", name, "cat", archivePath])).toContain(
            "TRIGGER `t_bi`",
          );

          const missing = runArchiveScript(
            name,
            rendered,
            "2-verify.sh",
            true,
            "/tmp/hk-r19.cnf",
          );
          expect(missing.status).not.toBe(0);
          expect(`${missing.stdout}\n${missing.stderr}`).toMatch(/access denied|privilege/i);

          const grantStatement = dynamicMatch![0]
            .replace(/housekeeping_exec/g, user)
            .replace(/;$/, "");
          await root.query(grantStatement);
          const verify = runArchiveScript(
            name,
            rendered,
            "2-verify.sh",
            true,
            "/tmp/hk-r19.cnf",
          );
          expect(verify.status, verify.stderr).toBe(0);
          expect(verify.stdout).toContain("restore verification passed: 2 rows");
        } finally {
          await root.end();
          stopContainer(name);
        }
      },
      180_000,
    );
  }
});
