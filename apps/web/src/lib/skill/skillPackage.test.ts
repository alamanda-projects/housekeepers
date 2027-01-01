import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

export const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));
export const skillRoot = join(repoRoot, "skills/data-housekeeping");

function readSkill(path: string): string {
  return readFileSync(join(skillRoot, path), "utf8");
}

function frontmatter(markdown: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(markdown);
  if (!match) throw new Error("frontmatter tidak ditemukan");
  return parse(match[1]) as Record<string, unknown>;
}

describe("paket skill data-housekeeping", () => {
  it("M2-L1 SKILL.md berbahasa Inggris, ringkas, dan mandiri", () => {
    for (const file of ["SKILL.md", "README.md", "CHANGELOG.md", "LICENSE"]) {
      expect(existsSync(join(skillRoot, file)), file).toBe(true);
    }
    const skill = readSkill("SKILL.md");
    const meta = frontmatter(skill);
    expect(meta.name).toBe("data-housekeeping");
    expect(typeof meta.description).toBe("string");
    expect((meta.description as string).length).toBeLessThanOrEqual(1024);
    expect(meta.license).toBe("MIT");
    expect((meta.metadata as Record<string, string>).version).toBe("0.1.0");
    expect(skill.split("\n").length).toBeLessThan(260);
    expect(skill).not.toMatch(/docs\/v1|\.\.\/|ops\/v1/);
    expect(readSkill("CHANGELOG.md")).toContain("## 0.1.0");
    expect(readSkill("LICENSE")).toContain("MIT License");
  });

  it("M2-L1 SKILL.md memuat aturan keras dan gerbang utama", () => {
    const skill = readSkill("SKILL.md");
    for (const phrase of [
      "INSERT",
      "UPDATE",
      "DELETE",
      "TRUNCATE",
      "DROP",
      "ALTER",
      "CREATE",
      "GRANT",
      "VACUUM",
      "10 sample rows",
      "safe to delete",
      "Never invent",
      "read-only user",
      "needs_owner",
      "dispose_due",
      "keep_until",
      "dispose_by",
      "quarantine_days",
      "rollback.sql",
      "CASCADE",
    ]) {
      expect(skill, phrase).toContain(phrase);
    }
    expect(readSkill("README.md")).toContain("npx skills add");
    expect(readSkill("README.md")).toContain("gh skill install");
    expect(readSkill("README.md")).toContain("claude plugin marketplace add");
  });

  it("M2-L2 references lengkap termasuk user read-only dan status verifikasi DMBOK", () => {
    for (const file of [
      "references/roles.md",
      "references/retention.md",
      "references/evidence.md",
      "references/postgres.md",
      "references/dmbok-mapping.md",
    ]) {
      expect(existsSync(join(skillRoot, file)), file).toBe(true);
    }
    const roles = readSkill("references/roles.md");
    expect(roles).toContain("Data owner");
    expect(roles).toContain("Data steward");
    expect(roles).toContain("Custodian");
    expect(roles).toContain("Agent");
    expect(roles).toContain("both the data owner and the data steward");

    const retention = readSkill("references/retention.md");
    expect(retention).toContain("earliest");
    expect(retention).toContain("latest");
    expect(retention).toContain("keep_until");
    expect(retention).toContain("dispose_by");
    expect(retention).toContain("removed_at");
    expect(retention).toContain("confirmed_by");
    expect(retention).toContain("legal_hold");
    expect(retention).toContain("data steward to fix");

    const evidence = readSkill("references/evidence.md");
    for (const column of [
      "schema,table,kind,source_id,partitions,data_bytes,index_bytes,row_estimate,reads_total,writes_total,last_read_at,referenced_by_fk,referenced_by_view",
      "1 GB = 1,000,000,000 bytes",
      "not \"safe to delete\"",
    ]) {
      expect(evidence).toContain(column);
    }

    const postgres = readSkill("references/postgres.md");
    expect(postgres).toContain("CREATE ROLE housekeepers_ro LOGIN PASSWORD");
    expect(postgres).toContain("No GRANT SELECT");
    expect(postgres).toContain("queries/postgres/privileges.sql");
    expect(postgres).toContain("queries/postgres/inventory.sql");
    expect(postgres).toContain("PostgreSQL 14 and newer");
    expect(postgres).toContain("never write it into");
    expect(postgres).toContain("psql");

    const dmbok = readSkill("references/dmbok-mapping.md");
    expect(dmbok).toContain("DAMA-DMBOK2");
    expect(dmbok).toContain("2026-12-31");
    expect(dmbok).toContain("What is not from DMBOK");
    for (const item of [
      "active_days: 7",
      "idle_days: 90",
      "quarantine_days: 30",
      "two-person approval",
    ]) {
      expect(dmbok).toContain(item);
    }
    for (const page of ["30–31", "79", "169", "191", "184", "186", "188", "311", "307", "242", "32"]) {
      expect(dmbok).toContain(page);
    }
    expect(dmbok).toContain("does not claim compliance or certification");
  });
});
