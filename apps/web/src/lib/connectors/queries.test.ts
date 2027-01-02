import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { QUERIES } from "./queries.generated";

const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));
const queriesDir = join(repoRoot, "skills/data-housekeeping/queries");

describe("query SQL", () => {
  it("M1-L2 tables.sql persis dari 02 §3", () => {
    const source = readFileSync(join(queriesDir, "postgres/tables.sql"), "utf8");
    expect(QUERIES["postgres/tables.sql"]).toBe(source);
    expect(source).toContain("pg_table_size(c.oid)");
    expect(source).toContain("pg_indexes_size(c.oid)");
    expect(source).toContain("pg_partition_root(c.oid)");
    expect(source).toContain("last_seq_scan");
    expect(source).toContain("last_idx_scan");
    expect(source).toContain("reltuples < 0");
    expect(source.trimEnd().endsWith("ORDER BY 1,2;")).toBe(true);
  });

  it("M1-L2 database.sql membaca ukuran, reset, mulai, recovery, dan versi", () => {
    const source = readFileSync(join(queriesDir, "postgres/database.sql"), "utf8");
    expect(QUERIES["postgres/database.sql"]).toBe(source);
    for (const expression of [
      "pg_database_size(current_database())",
      "stats_reset",
      "pg_stat_database",
      "pg_postmaster_start_time()",
      "pg_is_in_recovery()",
      "server_version",
    ]) {
      expect(source).toContain(expression);
    }
  });

  it("M1-L2 queries:check gagal bila modul generated berbeda", () => {
    const result = spawnSync(
      process.execPath,
      [join(repoRoot, "apps/web/scripts/queries.mjs"), "check"],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("queries");
  });

  it("M6-L2 query MySQL hanya metadata, termasuk pengaturan sesi, dan dibangun ke modul", () => {
    const keys = [
      "mysql/session.sql",
      "mysql/database.sql",
      "mysql/tables.sql",
      "mysql/inventory.sql",
      "mysql/references.sql",
      "mysql/privileges.sql",
    ] as const;
    for (const key of keys) {
      expect(QUERIES[key], key).toBe(readFileSync(join(queriesDir, key), "utf8"));
    }
    for (const key of keys) {
      const code = QUERIES[key]
        .replace(/--[^\n]*/g, " ")
        .replace(/'[^']*'/g, "''");
      expect(code, key).not.toMatch(
        /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|VACUUM)\b/i,
      );
    }
    const session = QUERIES["mysql/session.sql"];
    expect(session).toContain("SET SESSION TRANSACTION READ ONLY");
    expect(session).toContain("max_execution_time = 30000");
    expect(session).toContain("information_schema_stats_expiry = 0");
    expect(session).toContain("group_concat_max_len");

    const tables = QUERIES["mysql/tables.sql"];
    for (const token of [
      "information_schema.TABLES",
      "information_schema.PARTITIONS",
      "performance_schema.table_io_waits_summary_by_table",
      "performance_schema.setup_instruments",
      "performance_schema.setup_consumers",
      "performance_schema.setup_objects",
      "Performance_schema_table_instances_lost",
      "COUNT_READ",
      "COUNT_WRITE",
    ]) {
      expect(tables, token).toContain(token);
    }

    const database = QUERIES["mysql/database.sql"];
    for (const token of ["database_bytes", "version", "UNIX_TIMESTAMP()", "Uptime"]) {
      expect(database, token).toContain(token);
    }

    const inventory = QUERIES["mysql/inventory.sql"];
    for (const token of [
      "REFERENTIAL_CONSTRAINTS",
      "'unknown' AS referenced_by_view",
      "REPLACE(",
      "schema,table,kind",
    ]) {
      expect(inventory, token).toContain(token);
    }
  });
});
