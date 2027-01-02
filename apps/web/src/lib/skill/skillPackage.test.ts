import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
    expect((meta.metadata as Record<string, string>).version).toBe("0.3.0");
    expect(skill.split("\n").length).toBeLessThan(260);
    expect(skill).not.toMatch(/docs\/v1|\.\.\/|ops\/v1/);
    expect(readSkill("CHANGELOG.md")).toContain("## 0.3.0");
    expect(readSkill("CHANGELOG.md")).toContain("## 0.2.0");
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
      "schema,table,kind,source_id,partitions,data_bytes,index_bytes,row_estimate,reads_total,writes_total,last_read_at,referenced_by_fk,referenced_by_view,stats_reset",
      "1 GB = 1,000,000,000 bytes",
      "not \"safe to delete\"",
      "stats_reset",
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

  it("M2-L3 templates kebijakan, register, keputusan, laporan, dan lima skrip sesuai 06", () => {
    for (const file of [
      "templates/policy.yaml",
      "templates/register.yaml",
      "templates/decision.md",
      "templates/report.md",
      "templates/scripts/1-archive.sql",
      "templates/scripts/2-verify.sql",
      "templates/scripts/3-quarantine.sql",
      "templates/scripts/4-drop.sql",
      "templates/scripts/rollback.sql",
    ]) {
      expect(existsSync(join(skillRoot, file)), file).toBe(true);
    }

    const policy = parse(readSkill("templates/policy.yaml")) as Record<string, unknown>;
    expect(policy).toMatchObject({
      version: 1,
      rules: { active_days: 7, idle_days: 90, min_size: "1GB" },
      quarantine_days: 30,
      review_every_days: 90,
      sensitivity: ["public", "internal", "confidential", "restricted"],
      retention_classes: {},
      archive_location: null,
    });

    const register = parse(readSkill("templates/register.yaml")) as {
      version: number;
      assets: Array<Record<string, unknown>>;
    };
    expect(register.version).toBe(1);
    expect(register.assets).toHaveLength(1);
    expect(register.assets[0]).toMatchObject({
      asset: "logs.audit_2023",
      owner: null,
      steward: null,
      domain: null,
      sensitivity: null,
      retention: { class: null, keep_until: null, dispose_by: null, basis: null },
      legal_hold: false,
      recommendation: "needs_owner",
      decision: null,
      next_review: null,
    });

    const decision = readSkill("templates/decision.md");
    for (const token of [
      "status: proposed",
      "approved_by",
      "approved_at",
      "steward_approved_by",
      "same_person_note",
      "copies: []",
      "removed_at",
      "confirmed_by",
      "executed",
      "verified",
    ]) {
      expect(decision, token).toContain(token);
    }

    const report = readSkill("templates/report.md");
    for (const token of [
      "Inventory used",
      "Recommendation",
      "Estimated bytes",
      "Evidence",
      "Unknown",
      "dispose_by",
      "safe to delete",
    ]) {
      expect(report, token).toContain(token);
    }

    for (const name of [
      "1-archive.sql",
      "2-verify.sql",
      "3-quarantine.sql",
      "4-drop.sql",
      "rollback.sql",
    ]) {
      const script = readSkill(`templates/scripts/${name}`);
      expect(script, name).toContain("Decision ID: {{decision_id}}");
      expect(script, name).toContain("Approved by: {{approved_by}} at {{approved_at}}");
      expect(script, name).toContain("Prerequisites:");
      expect(script, name).toContain("\\set ON_ERROR_STOP on");
      const code = script
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("--"))
        .join("\n");
      expect(code, name).not.toMatch(/\bCASCADE\b/i);
    }
    const archive = readSkill("templates/scripts/1-archive.sql");
    expect(archive).toContain("\\copy");
    expect(archive).toContain("BEGIN READ ONLY");
    expect(archive).toContain("{{archive_schema_file}}");
    expect(archive).toContain("GENERATED ALWAYS AS IDENTITY");
    expect(archive).toContain("GENERATED ALWAYS AS");
    expect(archive).toContain("pg_get_constraintdef");
    expect(archive).toContain("pg_get_indexdef");
    expect(archive).toContain("not supported by 1-archive.sql");
    const verify = readSkill("templates/scripts/2-verify.sql");
    expect(verify).toContain("restore verification failed");
    expect(verify).toContain("row checksum mismatch");
    expect(verify).toContain("{{archive_schema_file}}");
    expect(verify).toContain("OVERRIDING SYSTEM VALUE");
    expect(verify).toContain("not supported by 2-verify.sql");
    const quarantine = readSkill("templates/scripts/3-quarantine.sql");
    expect(quarantine).toContain("reads_baseline");
    expect(quarantine).toContain("quarantine_days");
    expect(quarantine).toContain("RENAME TO");
    expect(quarantine).toContain("COMMENT ON TABLE");
    const drop = readSkill("templates/scripts/4-drop.sql");
    expect(drop).toContain("read during quarantine");
    expect(drop).toContain("quarantine_days");
    expect(drop).toContain("LOCK TABLE");
    expect(drop).toContain("refusing to drop");
    expect(drop).toContain("pg_stat_clear_snapshot");
    expect(drop).toContain("DROP TABLE");
    const rollback = readSkill("templates/scripts/rollback.sql");
    expect(rollback).toContain("RENAME TO");
    expect(rollback).toContain("original_comment");
  });

  it("M2-R7 skill mandiri dan contoh psql inventaris read-only dengan batas waktu", () => {
    const files: string[] = [];
    const walk = (dir: string, prefix = ""): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const rel = `${prefix}${entry.name}`;
        if (entry.isDirectory()) walk(join(dir, entry.name), `${rel}/`);
        else files.push(rel);
      }
    };
    walk(skillRoot);
    for (const file of files) {
      if (file === "CHANGELOG.md") continue;
      const text = readFileSync(join(skillRoot, file), "utf8");
      expect(text, file).not.toMatch(/docs\/v1|ops\/v1|architecture 02|\b0[0-9] §\d|§/);
    }
    const postgres = readSkill("references/postgres.md");
    expect(postgres).toMatch(/SET default_transaction_read_only\s*=\s*on/i);
    expect(postgres).toMatch(/SET statement_timeout\s*=\s*30000/i);
    const evidence = readSkill("references/evidence.md");
    expect(evidence).toContain("stats_reset");
  });

  it("M2-R8 arsip memuat sequence dan panduan memulihkan setelah penghapusan", () => {
    const archive = readSkill("templates/scripts/1-archive.sql");
    for (const token of [
      "CREATE SEQUENCE",
      "OWNED BY",
      "pg_get_serial_sequence",
      "setval",
      "query_to_xml",
      "external objects",
    ]) {
      expect(archive, token).toContain(token);
    }
    const verify = readSkill("templates/scripts/2-verify.sql");
    expect(verify).toMatch(/quote_ident\(v_restore_schema\) \|\| ', pg_catalog'/);
    expect(verify).not.toMatch(/quote_ident\(v_restore_schema\) \|\| ', ' \|\| quote_ident\(v_schema\)/);
    const postgres = readSkill("references/postgres.md");
    expect(postgres).toContain("Restore after a drop");
    expect(postgres).toContain("OWNED BY");
    expect(postgres).toContain("OVERRIDING SYSTEM VALUE");
    expect(postgres).toContain("dropped");
    expect(postgres).not.toContain("the sequence itself is not recreated");
  });

  it("M2-R9 arsip memisahkan foreign key dan uji pulih tidak memasangnya", () => {
    const archive = readSkill("templates/scripts/1-archive.sql");
    expect(archive).toContain("{{archive_schema_file}}.foreign_keys.sql");
    expect(archive).toContain("con.contype IN ('p','u','c','x')");
    expect(archive).toContain("WHERE con.contype = 'f'");
    expect(archive).toContain("ADD CONSTRAINT");
    const verify = readSkill("templates/scripts/2-verify.sql");
    expect(verify).toContain("Foreign keys live in the separate archive file");
    expect(verify).not.toContain("foreign_keys.sql");
    const postgres = readSkill("references/postgres.md");
    expect(postgres).toContain("{{archive_schema_file}}.foreign_keys.sql");
    expect(postgres).toContain("never locks referenced tables");
  });

  it("M2-R10 contoh perintah inventaris memakai PGOPTIONS tanpa mencetak baris SET", () => {
    const postgres = readSkill("references/postgres.md");
    expect(postgres).toContain('PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=30000"');
    expect(postgres).not.toMatch(/-c\s+["']SET/i);
    expect(postgres).toMatch(/SET default_transaction_read_only\s*=\s*on/i);
    expect(postgres).toMatch(/SET statement_timeout\s*=\s*30000/i);
  });

  it("M2-R11 arsip menulis objek luar lengkap dengan schema dan memulihkan sequence lokal", () => {
    const archive = readSkill("templates/scripts/1-archive.sql");
    expect(archive).toContain("SELECT set_config('search_path', 'pg_catalog', true)");
    expect(archive).toContain(
      "'nextval(' || quote_literal(format('%I.%I', schema_name, seq_name))",
    );
    expect(archive).toContain("'nextval(' || quote_literal(quote_ident(seq_name))");
    expect(archive).not.toContain("replace(r.stmt, p.qualified_name, p.local_name)");
    expect(archive).toContain("extension ' || e.extname");
    const postgres = readSkill("references/postgres.md");
    expect(postgres).toMatch(/External objects.*written with their full schema name/i);
    expect(postgres).toMatch(/owned sequences.*schema-qualified|table and its owned sequences/i);
  });

  it("M2-R12 laporan selalu di reports/<tanggal>.md dan keputusan hanya untuk archive/dispose/dispose_due", () => {
    const skill = readSkill("SKILL.md");
    expect(skill).toContain("housekeeping/reports/<YYYY-MM-DD>.md");
    expect(skill).toContain("only for `archive`, `dispose`, or `dispose_due`");
    expect(skill).toMatch(/leave the register's `recommendation` field unchanged/i);
    const readme = readSkill("README.md");
    expect(readme).toContain("housekeeping/reports/<YYYY-MM-DD>.md");
    expect(readme).toContain("report is always written to `housekeeping/reports/<YYYY-MM-DD>.md`");
    expect(readme).toContain("only for `archive`, `dispose`, or `dispose_due`");
    const report = readSkill("templates/report.md");
    expect(report).toContain("housekeeping/reports/<YYYY-MM-DD>.md");
    const decision = readSkill("templates/decision.md");
    expect(decision).toContain("only for `archive`, `dispose`, or `dispose_due`");
    const register = readSkill("templates/register.yaml");
    expect(register).toContain("only for `archive`, `dispose`, or `dispose_due`");
    const retention = readSkill("references/retention.md");
    expect(retention).toContain("only for `archive`, `dispose`, or `dispose_due`");
    expect(retention).toMatch(/leave the register's `recommendation` field unchanged/i);
    expect(retention).toContain("housekeeping/reports/<YYYY-MM-DD>.md");
    const roles = readSkill("references/roles.md");
    expect(roles).toContain("only for `archive`, `dispose`, or `dispose_due`");
    const evidence = readSkill("references/evidence.md");
    expect(evidence).toContain("housekeeping/reports/<YYYY-MM-DD>.md");
  });

  it("M2-R3 checksum uji pulih tidak menggabungkan semua baris menjadi satu teks", () => {
    const verify = readSkill("templates/scripts/2-verify.sql");
    expect(verify).not.toMatch(/string_agg\s*\(\s*md5/i);
    expect(verify).toContain("sum(");
    expect(verify).toContain("substr(md5(t::text)");
    expect(verify).toContain("bit(64)");
  });

  it("M2-L4 marketplace di akar repo memasang hanya data-housekeeping dan petunjuk pemasangan resmi", () => {
    const marketplacePath = join(repoRoot, ".claude-plugin/marketplace.json");
    expect(existsSync(marketplacePath)).toBe(true);
    expect(existsSync(join(skillRoot, ".claude-plugin/marketplace.json"))).toBe(false);
    const rawMarketplace = readFileSync(marketplacePath, "utf8");
    const marketplace = JSON.parse(rawMarketplace) as {
      name: string;
      owner: { name?: string };
      plugins: Array<{ name: string; source: string; version?: string }>;
    };
    expect(marketplace.name).toBe("housekeepers");
    expect(marketplace.owner.name).toBeTruthy();
    expect(marketplace.plugins).toHaveLength(1);
    expect(marketplace.plugins[0]).toMatchObject({
      name: "data-housekeeping",
      source: "./skills/data-housekeeping",
      version: "0.3.0",
    });
    expect(rawMarketplace).not.toContain(".claude/skills");
    expect(marketplace.plugins.some((plugin) => plugin.name !== "data-housekeeping")).toBe(false);

    const readme = readSkill("README.md");
    expect(readme).toContain(
      "npx skills add ./skills/data-housekeeping --skill data-housekeeping -a claude-code -a opencode",
    );
    expect(readme).toContain(
      "gh skill install . data-housekeeping --from-local --agent claude-code",
    );
    expect(readme).toContain(
      "gh skill install . data-housekeeping --from-local --agent opencode",
    );
    expect(readme).toContain("claude plugin marketplace add .");
    expect(readme).toContain("claude plugin install data-housekeeping@housekeepers");
    expect(readme).toContain("claude plugin validate --strict .");
    expect(readme).not.toContain("claude plugin marketplace add ./skills/data-housekeeping");
    expect(readme).not.toContain("claude plugin validate --strict ./skills/data-housekeeping");
  });
  it("M5-L4 skill membaca riwayat dari API hanya dengan GET dan menulis aturan kandidat", () => {
    const skill = readSkill("SKILL.md");
    for (const endpoint of [
      "GET /api/health",
      "GET /api/connections",
      "GET /api/connections/<name>/overview",
      "GET /api/connections/<name>/tables/<id>",
    ]) {
      expect(skill, endpoint).toContain(endpoint);
    }
    expect(skill).toMatch(/unreachable[\s\S]*inventory/i);
    expect(skill).toMatch(/table name[\s\S]*data/i);
    expect(skill).toMatch(/snapshot\.takenAt|snapshot time/i);
    expect(skill).not.toMatch(/\bPOST\s+\/api\//);
    const evidence = readSkill("references/evidence.md");
    for (const phrase of [
      "min_size",
      "Growing fast",
      "30 days",
      "10%",
      "involved bytes",
      "still written",
      "null",
      "GET /api/connections/<name>/overview",
      "attention",
      "snapshot.takenAt",
    ]) {
      expect(evidence, phrase).toContain(phrase);
    }
    const changelog = readSkill("CHANGELOG.md");
    expect(changelog).toContain("## 0.2.0");
  });

  it("M5-R6 skill menanyakan koneksi, menyebut ambang aplikasi, dan menghitung ulang dengan policy.yaml", () => {
    const skill = readSkill("SKILL.md");
    expect(skill).toMatch(/more than one connection[\s\S]*ask/i);
    expect(skill).toMatch(/app(?:lication)?'?s? (?:own )?(?:thresholds|rules)/i);
    expect(skill).toMatch(/policy\.yaml/);
    expect(skill).toMatch(/differ|different|unknown/i);
    expect(skill).toMatch(/recompute|recalculate|compute again/i);
    const evidence = readSkill("references/evidence.md");
    expect(evidence).toMatch(/more than one connection[\s\S]*ask/i);
    expect(evidence).toMatch(/app(?:lication)?'?s? (?:own )?(?:thresholds|rules)/i);
    expect(evidence).toMatch(/differ|different|unknown/i);
    expect(evidence).toMatch(/tables/);
    expect(evidence).toMatch(/recompute|recalculate|compute again/i);
    expect(skill).not.toMatch(/\b(POST|PUT|PATCH|DELETE)\s+\/api\//);
  });

  it("M6-L3 panduan MySQL, templat skrip MySQL, versi 0.3.0, dan aturan activity-unavailable", () => {
    const mysqlDoc = readSkill("references/mysql.md");
    for (const phrase of [
      "MySQL 8.0 and newer",
      "MariaDB is not",
      "CREATE USER 'housekeepers_ro'@'%'",
      "GRANT SHOW VIEW ON *.*",
      "performance_schema.table_io_waits_summary_by_table",
      "performance_schema.setup_instruments",
      "performance_schema.setup_consumers",
      "performance_schema.setup_objects",
      "SELECT (CHANNEL_NAME) ON performance_schema.replication_connection_configuration",
      "Do not grant `SELECT ON performance_schema.*` or `PROCESS`",
      "queries/mysql/privileges.sql",
      "queries/mysql/inventory.sql",
      "queries/mysql/session.sql",
      "information_schema_stats_expiry=0",
      "never in a command line",
      "unknown",
      "quarantine_days",
      "HOUSEKEEPERS_MYSQL_DEFAULTS",
      "HOUSEKEEPERS_MYSQL_LOGIN_PATH",
      "without `--force`",
      "2,048 characters",
    ]) {
      expect(mysqlDoc, phrase).toContain(phrase);
    }
    expect(mysqlDoc).toContain("--defaults-extra-file");
    expect(mysqlDoc).toContain("--login-path");

    for (const file of [
      "templates/scripts/mysql/1-archive.sh",
      "templates/scripts/mysql/2-verify.sh",
      "templates/scripts/mysql/3-quarantine.sql",
      "templates/scripts/mysql/4-drop.sql",
      "templates/scripts/mysql/rollback.sql",
    ]) {
      expect(existsSync(join(skillRoot, file)), file).toBe(true);
      const script = readSkill(file);
      expect(script, file).toContain("Decision ID: {{decision_id}}");
      expect(script, file).toContain("Approved by: {{approved_by}} at {{approved_at}}");
      expect(script, file).toContain("Prerequisites:");
    }
    const archive = readSkill("templates/scripts/mysql/1-archive.sh");
    expect(archive).toContain("set -euo pipefail");
    expect(archive).toContain("mysqldump");
    expect(archive).toContain("--defaults-extra-file");
    expect(archive).toContain("--login-path");
    expect(archive).not.toMatch(/password=/i);
    const verify = readSkill("templates/scripts/mysql/2-verify.sh");
    expect(verify).toContain("set -euo pipefail");
    expect(verify).toContain("CHECKSUM TABLE");
    expect(verify).toContain("SELECT COUNT(*)");
    expect(verify).not.toMatch(/password=/i);
    const quarantine = readSkill("templates/scripts/mysql/3-quarantine.sql");
    expect(quarantine).toContain("quarantine_days");
    expect(quarantine).toContain("JSON_OBJECT");
    const drop = readSkill("templates/scripts/mysql/4-drop.sql");
    for (const token of [
      "quarantine period",
      "was read during quarantine",
      "server restarted",
      "counter decreased",
      "activity is unavailable",
      "foreign key",
      "LOCK TABLES",
      "DROP TABLE",
      "empty table",
      "not recorded",
    ]) {
      expect(drop, token).toContain(token);
    }
    expect(drop).toContain("SET SESSION foreign_key_checks = 1");
    expect(drop).not.toMatch(/foreign_key_checks\s*=\s*0/i);
    expect(drop).not.toMatch(/\bCASCADE\b/i);

    const rollback = readSkill("templates/scripts/mysql/rollback.sql");
    expect(rollback).toContain("original_comment");
    expect(rollback).toContain("RENAME TO");
    expect(rollback).toContain("COMMENT =");

    const evidence = readSkill("references/evidence.md");
    expect(evidence).toContain("not** observation time");
    expect(evidence).toContain("up to 24 hours");
    expect(evidence).toContain("referenced_by_view` is `unknown");
    const readme = readSkill("README.md");
    expect(readme).toContain("PostgreSQL and MySQL");
    expect(readme).toContain("references/mysql.md");
    const skill = readSkill("SKILL.md");
    expect(skill).toContain("references/mysql.md");
    expect(skill).toContain("queries/mysql/");
    expect(skill).toContain("templates/scripts/mysql/");
    expect(skill).toContain("MySQL 8.0");
    const marketplace = JSON.parse(
      readFileSync(join(repoRoot, ".claude-plugin/marketplace.json"), "utf8"),
    ) as { plugins: Array<{ version: string }> };
    expect(marketplace.plugins[0]?.version).toBe("0.3.0");
  });

  it("M5-N4 teks UI dan skill tidak menyebut aman dihapus atau safe to delete kecuali larangan", () => {
    const uiFiles = [
      join(repoRoot, "apps/web/src/lib/copy/id.ts"),
      join(repoRoot, "apps/web/src/lib/copy/en.ts"),
    ];
    for (const file of uiFiles) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/aman dihapus|safe to delete/i);
    }
    const files: string[] = [];
    const walk = (dir: string, prefix = ""): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const rel = `${prefix}${entry.name}`;
        if (entry.isDirectory()) walk(join(dir, entry.name), `${rel}/`);
        else files.push(rel);
      }
    };
    walk(skillRoot);
    const allowed = new Set([
      "SKILL.md",
      "references/evidence.md",
      "templates/report.md",
    ]);
    for (const file of files) {
      const text = readFileSync(join(skillRoot, file), "utf8");
      const matches = text.match(/aman dihapus|safe to delete/gi) ?? [];
      if (!allowed.has(file)) {
        expect(matches, file).toEqual([]);
      }
      for (const match of matches) expect(match).toBeTruthy();
    }
    const skill = readSkill("SKILL.md");
    expect(skill).toContain('Never call a table "safe to delete"');
    const evidence = readSkill("references/evidence.md");
    expect(evidence).toContain('not "safe to delete"');
    const report = readSkill("templates/report.md");
    expect(report).toContain('Do not use "safe to delete"');
  });
  it("M6-R15 kedua skrip .sh jalan di bash 3.2 dan tidak memakai sintaks bash 4", () => {
    const scripts = [
      "templates/scripts/mysql/1-archive.sh",
      "templates/scripts/mysql/2-verify.sh",
    ];
    const bash4Only = [
      /\$\{[A-Za-z_][A-Za-z0-9_]*\^\^?\}/,
      /\$\{[A-Za-z_][A-Za-z0-9_]*,,?\}/,
      /\bdeclare\s+-A\b/,
      /\bmapfile\b/,
      /\breadarray\b/,
      /\$\{[A-Za-z_][A-Za-z0-9_]*@[QEPAa]\}/,
    ];
    for (const script of scripts) {
      const text = readSkill(script);
      for (const pattern of bash4Only) {
        expect(text, `${script} matches ${pattern}`).not.toMatch(pattern);
      }
    }

    const version = spawnSync("/bin/bash", ["-c", "printf '%s' \"$BASH_VERSION\""], {
      encoding: "utf8",
    });
    if (version.status !== 0 || !version.stdout.startsWith("3.2")) return;

    const dir = mkdtempSync(join(tmpdir(), "housekeepers-bash32-"));
    try {
      const archive = join(dir, "archive.sql");
      const values: Record<string, string> = {
        decision_id: "2027-01-05-s.t",
        approved_by: "QA Approver",
        approved_at: "2027-01-05",
        schema: "s",
        table: "t",
        quarantine_table: "t__quarantine",
        schema_shell: "s",
        table_shell: "t",
        schema_ident: "`s`",
        table_ident: "`t`",
        quarantine_ident: "`t__quarantine`",
        quarantine_days: "0",
        archive_file: archive,
      };
      const render = (file: string) =>
        readSkill(file).replace(/\{\{([a-z_]+)\}\}/g, (_, key: string) => {
          if (values[key] === undefined) throw new Error(`placeholder tidak terisi: ${key}`);
          return values[key];
        });

      const archiveScript = join(dir, "1-archive.sh");
      writeFileSync(archiveScript, render("templates/scripts/mysql/1-archive.sh"), { mode: 0o755 });
      const verifyScript = join(dir, "2-verify.sh");
      writeFileSync(verifyScript, render("templates/scripts/mysql/2-verify.sh"), { mode: 0o755 });

      const stubDir = join(dir, "bin");
      mkdirSync(stubDir);
      const mysqlStub = `#!/usr/bin/env bash
args="$*"
case "$args" in
  *"CHECKSUM TABLE"*) printf 't\\t%s\\n' "\${HK_FAKE_CHECKSUM:-123}" ;;
  *"SCHEMATA"*) printf '0\\n' ;;
  *"CONCAT_WS"*) printf 'row\\n' ;;
  *"SELECT COUNT(*)"*) printf '2\\n' ;;
  *"SHOW GRANTS"*) printf 'GRANT SELECT, TRIGGER ON \`s\`.* TO \`u\`@\`%%\`\\n' ;;
esac
exit 0
`;
      writeFileSync(join(stubDir, "mysql"), mysqlStub, { mode: 0o755 });
      writeFileSync(
        join(stubDir, "mysqldump"),
        "#!/usr/bin/env bash\nprintf -- '-- dump\\n'\n",
        { mode: 0o755 },
      );
      const runWithStubs = (scriptPath: string, extraEnv: Record<string, string> = {}) =>
        spawnSync("/bin/bash", [scriptPath], {
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${stubDir}:/usr/bin:/bin`,
            HOUSEKEEPERS_MYSQL_DEFAULTS: "/dev/null",
            ...extraEnv,
          },
        });

      const archived = runWithStubs(archiveScript);
      expect(archived.status, archived.stderr).toBe(0);
      expect(archived.stdout).toContain("archive complete");
      expect(existsSync(archive)).toBe(true);

      const verified = runWithStubs(verifyScript);
      expect(verified.status, verified.stderr).toBe(0);
      expect(verified.stdout).toContain("restore verification passed: 2 rows");

      const nullChecksum = runWithStubs(verifyScript, { HK_FAKE_CHECKSUM: "NULL" });
      expect(nullChecksum.status).not.toBe(0);
      expect(`${nullChecksum.stdout}\n${nullChecksum.stderr}`).toMatch(/checksum.*NULL|empty or NULL/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("M6-R12 panduan TLS, hak skrip, fallback performance_schema, dukungan table berpartisi/generated, dan .env ter-encode", () => {
    const mysqlDoc = readSkill("references/mysql.md");
    for (const phrase of [
      "TLS with the mysql client",
      "ssl-mode=VERIFY_IDENTITY",
      "ssl-mode=VERIFY_CA",
      "ssl-mode=REQUIRED",
      "ssl-ca=",
      "queries/mysql/tables-sizes.sql",
      "leave `reads_total`, `writes_total`, and `last_read_at` empty/`null`",
      "never zero",
      "Privileges needed by the human running the scripts",
      "LOCK TABLES",
      "TRIGGER",
      "Regular base tables, partitioned tables, and tables with generated columns are supported",
    ]) {
      expect(mysqlDoc, phrase).toContain(phrase);
    }
    expect(mysqlDoc).not.toContain("should be checked by the custodian");
    const envExample = readFileSync(join(repoRoot, ".env.example"), "utf8");
    expect(envExample).toContain("ssl=%7B%22rejectUnauthorized%22%3Atrue");
    expect(envExample).toContain("ssl=%7B%22rejectUnauthorized%22%3Afalse");
    expect(envExample).not.toContain('?ssl={"');
  });

});

const fixtureRoot = join(repoRoot, "ops/v1/fixtures/skill");
const fixtureHousekeeping = join(fixtureRoot, "repo/housekeeping");

function parseCsv(text: string): Array<Record<string, string>> {
  const [headerLine, ...lines] = text.trim().split(/\r?\n/);
  const headers = headerLine.split(",");
  return lines.map((line) => {
    const cells = line.split(",");
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? "";
    });
    return row;
  });
}

function fixtureRecommendations(asOf = "2027-01-01") {
  const policy = parse(readFileSync(join(fixtureHousekeeping, "policy.yaml"), "utf8")) as {
    rules: { active_days: number; idle_days: number };
  };
  const register = parse(readFileSync(join(fixtureHousekeeping, "register.yaml"), "utf8")) as {
    assets: Array<{
      asset: string;
      owner: string | null;
      legal_hold: boolean;
      retention: { keep_until: string | null; dispose_by: string | null };
    }>;
  };
  const files = ["2026-01-01.csv", "2026-12-22.csv", "2027-01-01.csv"].sort();
  const observedSince = new Map<string, string>();
  let latest = new Map<string, Record<string, string>>();
  for (const file of files) {
    const date = file.replace(".csv", "");
    const rows = parseCsv(
      readFileSync(join(fixtureHousekeeping, "inventory", file), "utf8"),
    );
    latest = new Map(rows.map((row) => [`${row.schema}.${row.table}`, row]));
    for (const row of rows) {
      const key = `${row.schema}.${row.table}`;
      if (!observedSince.has(key)) observedSince.set(key, date);
    }
  }
  const day = 24 * 60 * 60 * 1000;
  const now = Date.parse(`${asOf}T00:00:00Z`);
  const result = new Map<string, string>();
  for (const asset of register.assets) {
    const row = latest.get(asset.asset);
    const first = observedSince.get(asset.asset);
    if (!row || !first) throw new Error(`inventory tidak memuat ${asset.asset}`);
    const lastRead = row.last_read_at ? Date.parse(row.last_read_at) : null;
    const observedAgeDays = (now - Date.parse(`${first}T00:00:00Z`)) / day;
    const keepUntil = asset.retention.keep_until;
    const disposeBy = asset.retention.dispose_by;
    const refs = Boolean(row.referenced_by_fk || row.referenced_by_view);
    const writes = Number(row.writes_total || "0");
    const lastReadAgeDays = lastRead === null ? null : (now - lastRead) / day;
    let recommendation: string;
    if (asset.legal_hold) recommendation = "keep";
    else if (!asset.owner) recommendation = "needs_owner";
    else if (disposeBy && Date.parse(`${disposeBy}T00:00:00Z`) < now) recommendation = "dispose_due";
    else if (lastRead === null && observedAgeDays < policy.rules.idle_days) recommendation = "observe";
    else if (lastReadAgeDays !== null && lastReadAgeDays < policy.rules.idle_days) recommendation = "keep";
    else if (refs) recommendation = "keep";
    else if (writes > 0 && (lastReadAgeDays === null || lastReadAgeDays >= policy.rules.idle_days)) {
      recommendation = "optimize";
    } else if (!keepUntil || Date.parse(`${keepUntil}T00:00:00Z`) >= now) recommendation = "archive";
    else recommendation = "dispose";
    result.set(asset.asset, recommendation);
  }
  return result;
}

describe("fixture M2-L5", () => {
  const expected = {
    "fixture.ownerless_notes": "needs_owner",
    "fixture.legal_case": "keep",
    "fixture.customer_addresses": "keep",
    "fixture.write_only_events": "optimize",
    "fixture.legacy_ledger": "dispose",
    "fixture.new_metric": "observe",
    "fixture.dispose_by_due": "dispose_due",
  };

  it("M2-L5 fixture deterministik dan rekomendasi ketujuh table sesuai 06 §4", () => {
    const register = parse(
      readFileSync(join(fixtureHousekeeping, "register.yaml"), "utf8"),
    ) as { assets: Array<{ asset: string; recommendation: string | null }> };
    expect(register.assets.map((asset) => asset.asset).sort()).toEqual(Object.keys(expected).sort());
    expect(register.assets.every((asset) => asset.recommendation === null)).toBe(true);

    expect(Object.fromEntries(fixtureRecommendations())).toEqual(expected);
    expect(fixtureRecommendations("2027-01-01").get("fixture.new_metric")).toBe("observe");
    expect(fixtureRecommendations("2027-03-23").get("fixture.new_metric")).toBe("archive");

    const old = parseCsv(
      readFileSync(join(fixtureHousekeeping, "inventory/2026-01-01.csv"), "utf8"),
    );
    const newer = parseCsv(
      readFileSync(join(fixtureHousekeeping, "inventory/2026-12-22.csv"), "utf8"),
    );
    expect(old.some((row) => row.table === "new_metric")).toBe(false);
    expect(newer.some((row) => row.table === "new_metric")).toBe(true);

    const readme = readFileSync(join(fixtureRoot, "README.md"), "utf8");
    for (const [asset, recommendation] of Object.entries(expected)) {
      expect(readme).toContain(asset);
      expect(readme).toContain(`\`${recommendation}\``);
    }
    expect(readme).toContain("10 days");
    expect(existsSync(join(fixtureRoot, "init.sql"))).toBe(true);
    expect(existsSync(join(fixtureRoot, "activity.sql"))).toBe(true);
  });

  it("M2-R13 kelas retensi finance di policy konsisten dengan keep_until legacy_ledger", () => {
    const policy = parse(
      readFileSync(join(fixtureHousekeeping, "policy.yaml"), "utf8"),
    ) as { retention_classes: { finance: { keep_for: string } } };
    const register = parse(
      readFileSync(join(fixtureHousekeeping, "register.yaml"), "utf8"),
    ) as {
      assets: Array<{
        asset: string;
        retention: { class: string | null; keep_until: string | null };
      }>;
    };
    const ledger = register.assets.find((asset) => asset.asset === "fixture.legacy_ledger");
    expect(ledger?.retention.class).toBe("finance");
    const keepUntil = ledger?.retention.keep_until;
    expect(keepUntil).toBeTruthy();
    const match = /^(\d+)y$/.exec(policy.retention_classes.finance.keep_for);
    expect(match, policy.retention_classes.finance.keep_for).not.toBeNull();
    const oldestPosting = new Date("2024-01-01T00:00:00Z");
    oldestPosting.setUTCFullYear(oldestPosting.getUTCFullYear() + Number(match![1]));
    expect(oldestPosting.getTime()).toBeLessThanOrEqual(Date.parse(`${keepUntil}T00:00:00Z`));
    expect(fixtureRecommendations().get("fixture.legacy_ledger")).toBe("dispose");
  });

  it("M2-N8 dispose_by lewat tetapi masih dibaca menghasilkan dispose_due, bukan keep", () => {
    const values = fixtureRecommendations("2027-01-01");
    expect(values.get("fixture.dispose_by_due")).toBe("dispose_due");
    expect(values.get("fixture.dispose_by_due")).not.toBe("keep");
    const latest = parseCsv(
      readFileSync(join(fixtureHousekeeping, "inventory/2027-01-01.csv"), "utf8"),
    );
    const row = latest.find((item) => item.table === "dispose_by_due");
    expect(row?.last_read_at).toBe("2026-12-30T17:30:00Z");
  });

  it("M2-N4 fixture legal hold tetap keep dan M2-N7 fixture bebas rahasia", () => {
    const register = parse(
      readFileSync(join(fixtureHousekeeping, "register.yaml"), "utf8"),
    ) as { assets: Array<{ asset: string; legal_hold: boolean; owner: string | null }> };
    const legal = register.assets.find((asset) => asset.asset === "fixture.legal_case");
    expect(legal?.legal_hold).toBe(true);
    expect(fixtureRecommendations().get("fixture.legal_case")).toBe("keep");
    const ownerless = register.assets.find((asset) => asset.asset === "fixture.ownerless_notes");
    expect(ownerless?.owner).toBeNull();
    expect(fixtureRecommendations().get("fixture.ownerless_notes")).toBe("needs_owner");

    const files = [
      "policy.yaml",
      "register.yaml",
      "inventory/2026-01-01.csv",
      "inventory/2026-12-22.csv",
      "inventory/2027-01-01.csv",
    ];
    for (const file of files) {
      const text = readFileSync(join(fixtureHousekeeping, file), "utf8");
      expect(text, file).not.toMatch(/postgres(?:ql)?:\/\//i);
      expect(text, file).not.toMatch(/password\s*[:=]/i);
      expect(text, file).not.toContain("housekeepers_ro_dev");
    }
  });

  it("M2-R6 repo contoh hanya berisi housekeeping tanpa kunci jawaban", () => {
    const repoDir = join(fixtureRoot, "repo");
    const walk = (dir: string, prefix = ""): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? walk(join(dir, entry.name), `${prefix}${entry.name}/`)
          : [`${prefix}${entry.name}`],
      );
    const files = walk(repoDir).sort();
    expect(files).toEqual([
      "housekeeping/inventory/2026-01-01.csv",
      "housekeeping/inventory/2026-12-22.csv",
      "housekeeping/inventory/2027-01-01.csv",
      "housekeeping/policy.yaml",
      "housekeeping/register.yaml",
    ]);
    for (const file of files) {
      expect(file.startsWith("housekeeping/"), file).toBe(true);
      const text = readFileSync(join(repoDir, file), "utf8");
      expect(text, file).not.toContain("Expected recommendations");
      expect(text, file).not.toContain("First matching rule");
      expect(text, file).not.toContain("needs_owner");
      expect(text, file).not.toContain("dispose_due");
    }
    const readme = readFileSync(join(fixtureRoot, "README.md"), "utf8");
    expect(readme).toContain("Expected recommendations");
    expect(readme).toContain("ops/v1/fixtures/skill/repo");
    expect(existsSync(join(fixtureRoot, "init.sql"))).toBe(true);
    expect(existsSync(join(fixtureRoot, "activity.sql"))).toBe(true);
  });
});
