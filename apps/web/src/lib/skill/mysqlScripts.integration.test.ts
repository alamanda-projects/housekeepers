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
  const deadline = Date.now() + 90_000;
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

async function startContainer(label: string, image: string) {
  const port = await freePort();
  const name = `hk-m6dev-skill-${label}-${process.pid}`;
  containers.push(name);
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
}

function stopContainer(name: string): void {
  const index = containers.indexOf(name);
  if (index !== -1) containers.splice(index, 1);
  spawnSync("docker", ["rm", "-f", name], { encoding: "utf8", timeout: 30_000 });
}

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
    decision_id: `2027-01-05-${schema}.${table}`,
    approved_by: "QA Approver",
    approved_at: "2027-01-05",
    schema,
    table,
    quarantine_table: quarantine,
    schema_ident: ident(schema),
    table_ident: ident(table),
    quarantine_ident: ident(quarantine),
    quarantine_days: quarantineDays,
    archive_file: "/tmp/hk-scripts/archive.sql",
    ...overrides,
  };
}

function runSqlScript(container: string, renderedDir: string, name: string) {
  dockerOrThrow(["cp", `${renderedDir}/.`, `${container}:/tmp/hk-scripts/`]);
  return docker([
    "exec",
    container,
    "sh",
    "-c",
    `mysql --defaults-extra-file=/tmp/hk-root.cnf < /tmp/hk-scripts/${name}`,
  ]);
}

function runArchiveScript(
  container: string,
  renderedDir: string,
  name: string,
  withAuth = true,
) {
  dockerOrThrow(["cp", `${renderedDir}/.`, `${container}:/tmp/hk-scripts/`]);
  const envArgs = withAuth
    ? ["-e", "HOUSEKEEPERS_MYSQL_DEFAULTS=/tmp/hk-root.cnf"]
    : [
        "-e",
        "HOUSEKEEPERS_MYSQL_DEFAULTS=",
        "-e",
        "HOUSEKEEPERS_MYSQL_LOGIN_PATH=",
      ];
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
});
