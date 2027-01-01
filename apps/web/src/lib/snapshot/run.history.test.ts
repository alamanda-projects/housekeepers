import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterEach, describe, expect, it } from "vitest";
import { getConnectionOverview } from "../app-data";
import { parseConfigText } from "../config/config";
import { createPostgresConnector } from "../connectors/postgres";
import { openDatabase } from "../storage/db";
import { runSnapshot } from "./run";

const dirs: string[] = [];

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-m4-integration-"));
  dirs.push(dir);
  return openDatabase(join(dir, "housekeepers.db"));
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function adminUrl(port: number) {
  return `postgresql://housekeepers:housekeepers_dev@127.0.0.1:${port}/housekeepers`;
}

function roUrl(port: number) {
  return `postgresql://housekeepers_ro:housekeepers_ro_dev@127.0.0.1:${port}/housekeepers`;
}

function configFor(url: string) {
  return parseConfigText(
    `connections:
  - name: toko
    type: postgres
    url: \${PG_URL}
    capacity: 500GB
`,
    { PG_URL: url },
  );
}

async function waitForReadStat(
  admin: ReturnType<typeof postgres>,
  schema: string,
  name: string,
  requireLastSeq = true,
): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const rows = await admin.unsafe(
      `SELECT coalesce(s.seq_scan, 0) + coalesce(s.idx_scan, 0) AS reads,
              (to_jsonb(s)->>'last_seq_scan') AS last_seq
       FROM pg_stat_user_tables s
       WHERE s.schemaname = $1 AND s.relname = $2`,
      [schema, name],
    );
    const row = rows[0] as { reads?: unknown; last_seq?: unknown } | undefined;
    const lastSeqOk =
      !requireLastSeq ||
      (row?.last_seq !== null && row?.last_seq !== undefined);
    if (Number(row?.reads ?? 0) > 0 && lastSeqOk) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("statistik baca belum tercatat");
}

describe("riwayat dengan PostgreSQL sungguhan (M4-P4, M4-P5)", () => {
  it("M4-P4 PostgreSQL 14: snapshot, baca table 3 kali, snapshot menghasilkan selisih baca 3 dan status aktif", async () => {
    const port = 55414;
    const admin = postgres(adminUrl(port), { max: 1 });
    const schema = `hk_m4_p4_${process.pid}`;
    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.unsafe(`CREATE SCHEMA "${schema}"`);
    const db = tempDb();
    try {
      await admin.unsafe(`CREATE TABLE "${schema}".buku (id int PRIMARY KEY, isi text)`);
      await admin.unsafe(
        `INSERT INTO "${schema}".buku SELECT g, 'baris ' || g FROM generate_series(1, 5) g`,
      );
      const config = configFor(roUrl(port));
      let clock = Date.now();
      await runSnapshot({ config, db, now: () => clock });

      for (let i = 0; i < 3; i += 1) {
        const reader = postgres(adminUrl(port), { max: 1 });
        await reader.unsafe(`SELECT * FROM "${schema}".buku`);
        await reader.end({ timeout: 1 });
      }
      // PostgreSQL 14 flushes session statistics shortly after the session ends.
      await new Promise((resolve) => setTimeout(resolve, 1000));

      clock += 60_000;
      await runSnapshot({ config, db, now: () => clock });

      const row = db
        .prepare(
          `SELECT ts.reads_delta AS readsDelta, ts.reset AS reset, t.last_read_at AS lastReadAt,
                  t.last_read_source AS lastReadSource
           FROM table_snapshots ts
           JOIN snapshots s ON s.id = ts.snapshot_id
           JOIN tables t ON t.id = ts.table_id
           WHERE t.connection = 'toko' AND t.schema = ? AND t.name = 'buku'
           ORDER BY s.id DESC LIMIT 1`,
        )
        .get(schema) as {
        readsDelta: number;
        reset: number;
        lastReadAt: number;
        lastReadSource: string;
      };
      expect(row.readsDelta).toBe(3);
      expect(row.reset).toBe(0);
      expect(row.lastReadSource).toBe("delta");
      expect(row.lastReadAt).toBe(clock);

      const overview = getConnectionOverview(db, config, "toko", clock + 60_000);
      const table = overview?.tables.find(
        (item) => item.schema === schema && item.name === "buku",
      );
      expect(table?.status.kind).toBe("active");
    } finally {
      db.close();
      await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end({ timeout: 1 });
    }
  });

  it("M4-P5 PostgreSQL 16: waktu baca sama dengan last_seq_scan atau last_idx_scan", async () => {
    const port = 55416;
    const admin = postgres(adminUrl(port), { max: 1 });
    const schema = `hk_m4_p5_${process.pid}`;
    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.unsafe(`CREATE SCHEMA "${schema}"`);
    try {
      await admin.unsafe(`CREATE TABLE "${schema}".catatan (id int PRIMARY KEY, isi text)`);
      await admin.unsafe(
        `INSERT INTO "${schema}".catatan SELECT g, 'isi ' || g FROM generate_series(1, 5) g`,
      );
      await admin.unsafe(`SELECT * FROM "${schema}".catatan`);
      await waitForReadStat(admin, schema, "catatan");

      const expectedRows = await admin.unsafe(
        `SELECT max(greatest((to_jsonb(s)->>'last_seq_scan')::timestamptz,
                            (to_jsonb(s)->>'last_idx_scan')::timestamptz)) AS last_read
         FROM pg_stat_user_tables s
         WHERE s.schemaname = $1 AND s.relname = $2`,
        [schema, "catatan"],
      );
      const expected = expectedRows[0]?.last_read as Date | string | null;
      const expectedMs =
        expected instanceof Date ? expected.getTime() : Date.parse(String(expected));
      expect(Number.isFinite(expectedMs)).toBe(true);

      const connector = createPostgresConnector(roUrl(port));
      const reading = await connector.collect(AbortSignal.timeout(15_000));
      const table = reading.tables.find(
        (item) => item.schema === schema && item.name === "catatan",
      );
      expect(table?.lastReadAt).toBe(expectedMs);
    } finally {
      await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end({ timeout: 1 });
    }
  });
});
