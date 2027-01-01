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
});
