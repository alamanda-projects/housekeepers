import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { QUERIES } from "@/lib/connectors/queries.generated";

const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));
const queriesDir = join(repoRoot, "skills/data-housekeeping/queries");

function stripSqlComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, " ").replace(/'[^']*'/g, "''");
}

describe("query metadata skill", () => {
  it("M2-L2 queries tambahan hanya metadata dan ikut dibangun", () => {
    const expected = ["postgres/inventory.sql", "postgres/references.sql", "postgres/privileges.sql"];
    for (const key of expected) {
      expect(QUERIES[key as keyof typeof QUERIES], key).toBe(
        readFileSync(join(queriesDir, key), "utf8"),
      );
      const code = stripSqlComments(QUERIES[key as keyof typeof QUERIES]);
      expect(code, key).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|VACUUM)\b/i);
    }
    const inventory = QUERIES["postgres/inventory.sql"];
    for (const token of [
      "pg_table_size(c.oid)",
      "pg_indexes_size(c.oid)",
      "pg_partition_root(c.oid)",
      "pg_constraint",
      "pg_depend",
      "pg_rewrite",
      "referenced_by_fk",
      "referenced_by_view",
      "stats_reset",
    ]) {
      expect(inventory).toContain(token);
    }
    const privileges = QUERIES["postgres/privileges.sql"];
    for (const token of [
      "is_superuser",
      "has_database_privilege",
      "has_schema_privilege",
      "has_table_privilege",
      "truncate_tables",
      "rolsuper",
    ]) {
      expect(privileges).toContain(token);
    }
  });

  it("M2-R4 query inventory dan references tidak menghitung FK ke diri sendiri", () => {
    const inventory = QUERIES["postgres/inventory.sql"];
    const references = QUERIES["postgres/references.sql"];
    expect(inventory).toMatch(/con\.conrelid\s*<>\s*(con\.confrelid|r\.oid)/);
    expect(references).toMatch(/con\.conrelid\s*<>\s*con\.confrelid/);
  });

  it("M6-L3 query MySQL hanya metadata dan tidak menulis isi table", () => {
    const expected = [
      "mysql/tables.sql",
      "mysql/tables-sizes.sql",
      "mysql/database.sql",
      "mysql/inventory.sql",
      "mysql/references.sql",
      "mysql/privileges.sql",
      "mysql/replication.sql",
      "mysql/session.sql",
    ];
    for (const key of expected) {
      expect(QUERIES[key as keyof typeof QUERIES], key).toBe(
        readFileSync(join(queriesDir, key), "utf8"),
      );
      const code = stripSqlComments(QUERIES[key as keyof typeof QUERIES]);
      expect(code, key).not.toMatch(
        /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|VACUUM)\b/i,
      );
    }
    const inventory = QUERIES["mysql/inventory.sql"];
    expect(inventory).toContain("'unknown' AS referenced_by_view");
    expect(inventory).toContain("REFERENTIAL_CONSTRAINTS");
    expect(inventory).toContain("REPLACE(");
    const privileges = QUERIES["mysql/privileges.sql"];
    for (const token of [
      "is_superuser",
      "can_create_database",
      "can_create_schema",
      "insert_tables",
      "update_tables",
      "delete_tables",
      "truncate_tables",
      "USER_PRIVILEGES",
      "SCHEMA_PRIVILEGES",
      "TABLE_PRIVILEGES",
    ]) {
      expect(privileges).toContain(token);
    }
  });
});
