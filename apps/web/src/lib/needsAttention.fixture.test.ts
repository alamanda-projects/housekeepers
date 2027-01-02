import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { getConnectionOverview } from "./app-data";
import { parseConfigText } from "./config/config";
import { openDatabase } from "./storage/db";
import { saveSnapshot, type SnapshotInput } from "./storage/snapshots";
import type { TableReading } from "./connectors/types";

const GB = 1_000_000_000;
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const fixtureRoot = join(repoRoot, "ops/v1/fixtures/attention");
const housekeepingRoot = join(fixtureRoot, "repo/housekeeping");
const inventoryDir = join(housekeepingRoot, "inventory");
const dirs: string[] = [];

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

function nullableNumber(raw: string): number | null {
  return raw === "" ? null : Number(raw);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("fixture perlu perhatian bersama (M5-P4)", () => {
  it("M5-P4 aplikasi menghasilkan daftar kandidat yang sama dengan hitungan manual", () => {
    const expected = JSON.parse(
      readFileSync(join(fixtureRoot, "expected-candidates.json"), "utf8"),
    ) as {
      snapshot: string;
      rules: { min_size_bytes: number };
      candidates: Array<{
        asset: string;
        reasons: string[];
        involved_bytes: number;
        still_written: boolean | null;
      }>;
      unassessed_count: number;
    };

    const policy = parseYaml(readFileSync(join(housekeepingRoot, "policy.yaml"), "utf8")) as {
      rules: { active_days: number; idle_days: number; min_size: string };
    };
    const config = parseConfigText(
      `rules:
  active_days: ${policy.rules.active_days}
  idle_days: ${policy.rules.idle_days}
  min_size: ${policy.rules.min_size}
connections:
  - name: fixture
    type: postgres
    url: \${FIXTURE_DB_URL}
    capacity: 500GB
`,
      { FIXTURE_DB_URL: "postgresql://ro:pass@127.0.0.1:1/fixture" },
    );
    expect(config.rules.minSizeBytes).toBe(expected.rules.min_size_bytes);

    const dir = mkdtempSync(join(tmpdir(), "housekeepers-attention-fixture-"));
    dirs.push(dir);
    const db: Database.Database = openDatabase(join(dir, "housekeepers.db"));

    const files = readdirSync(inventoryDir)
      .filter((name) => name.endsWith(".csv"))
      .sort();
    for (const file of files) {
      const date = file.replace(".csv", "");
      const takenAt = Date.parse(`${date}T00:00:00.000Z`);
      const rows = parseCsv(readFileSync(join(inventoryDir, file), "utf8"));
      const tables: TableReading[] = rows.map((row) => ({
        schema: row.schema,
        name: row.table,
        sourceId: row.source_id,
        kind: row.kind as TableReading["kind"],
        partitions: Number(row.partitions),
        dataBytes: Number(row.data_bytes),
        indexBytes: Number(row.index_bytes),
        rowEstimate: nullableNumber(row.row_estimate),
        readsTotal: nullableNumber(row.reads_total),
        writesTotal: nullableNumber(row.writes_total),
        lastReadAt: row.last_read_at === "" ? null : Date.parse(row.last_read_at),
      }));
      const tableBytes = tables.reduce((sum, table) => sum + table.dataBytes + table.indexBytes, 0);
      const input: SnapshotInput = {
        connection: { name: "fixture", type: "postgres" },
        takenAt,
        reading: {
          takenAt,
          databaseBytes: tableBytes + 12 * GB,
          statsResetAt: Date.parse("2025-12-31T00:00:00Z"),
          startedAt: null,
          readUnit: "scan",
          writeUnit: "row",
          warnings: [],
          tables,
        },
        errorCode: null,
        capacity: {
          source: "manual",
          capacityBytes: 500 * GB,
          availBytes: null,
          status: null,
          mounts: null,
        },
      };
      saveSnapshot(db, input);
    }

    const overview = getConnectionOverview(db, config, "fixture")!;
    expect(overview.snapshot?.takenAt).toBe(Date.parse(expected.snapshot));
    const actual = overview.attention.items.map((item) => ({
      asset: `${item.schema}.${item.name}`,
      reasons: item.reasons,
      involved_bytes: item.involvedBytes,
      still_written: item.stillWritten,
    }));
    expect(actual).toEqual(expected.candidates);
    expect(overview.attention.unassessedCount).toBe(expected.unassessed_count);

    const ids = new Set(overview.attention.items.map((item) => `${item.schema}.${item.name}`));
    expect(ids.has("contoh.kecil")).toBe(false);
    expect(ids.has("contoh.di_bawah_ambang")).toBe(false);
    expect(ids.has("contoh.import_baru")).toBe(false);
    expect(ids.has("contoh.biasa")).toBe(false);
    db.close();
  });
});
