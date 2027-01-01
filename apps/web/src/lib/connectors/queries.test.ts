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
});
