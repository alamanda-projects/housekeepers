import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseConfigText } from "../config/config";
import { openDatabase } from "../storage/db";
import { runSnapshot } from "./run";

const dirs: string[] = [];
const servers: Server[] = [];

function tempDb() {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-run-"));
  dirs.push(dir);
  const file = join(dir, "housekeepers.db");
  return { file, db: openDatabase(file) };
}

async function serve(body: string): Promise<string> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/metrics`;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        }),
    ),
  );
});

const LIVE_URL =
  "postgresql://housekeepers_ro:housekeepers_ro_dev@127.0.0.1:55416/housekeepers";

function configWith(yaml: string, env: Record<string, string>) {
  return parseConfigText(yaml, env);
}

describe("snapshot semua koneksi", () => {
  it("M1-P5 dua koneksi, satu mati: yang hidup tersimpan dan yang mati tercatat gagal", async () => {
    const { db } = tempDb();
    const config = configWith(
      `connections:
  - name: hidup
    type: postgres
    url: \${HIDUP_URL}
  - name: mati
    type: postgres
    url: \${MATI_URL}
`,
      {
        HIDUP_URL: LIVE_URL,
        MATI_URL:
          "postgresql://housekeepers_ro:password-salah@127.0.0.1:55416/housekeepers",
      },
    );

    const result = await runSnapshot({ config, db, now: () => 1_800_000_000_000 });
    expect(result.connections).toEqual([
      { name: "hidup", ok: true, errorCode: null },
      { name: "mati", ok: false, errorCode: "AUTH_FAILED" },
    ]);

    const snapshots = db
      .prepare("SELECT connection, ok, error_code FROM snapshots ORDER BY connection")
      .all();
    expect(snapshots).toEqual([
      { connection: "hidup", ok: 1, error_code: null },
      { connection: "mati", ok: 0, error_code: "AUTH_FAILED" },
    ]);

    const liveTables = db
      .prepare(
        `SELECT count(*) AS n FROM table_snapshots ts
         JOIN tables t ON t.id = ts.table_id WHERE t.connection = 'hidup'`,
      )
      .get() as { n: number };
    const deadTables = db
      .prepare(
        `SELECT count(*) AS n FROM table_snapshots ts
         JOIN tables t ON t.id = ts.table_id WHERE t.connection = 'mati'`,
      )
      .get() as { n: number };
    expect(liveTables.n).toBeGreaterThan(0);
    expect(deadTables.n).toBe(0);
    db.close();
  });

  it("M1-N4 node_exporter mati: kapasitas null, snapshot table tetap tersimpan", async () => {
    const { db } = tempDb();
    const config = configWith(
      `connections:
  - name: toko
    type: postgres
    url: \${URL}
    node_exporter: http://127.0.0.1:1/metrics
`,
      { URL: LIVE_URL },
    );
    const result = await runSnapshot({ config, db, now: () => 1_800_000_000_000 });
    expect(result.connections).toEqual([{ name: "toko", ok: true, errorCode: null }]);

    const snapshot = db
      .prepare(
        `SELECT ok, capacity_bytes, capacity_source, capacity_avail_bytes, capacity_status
         FROM snapshots`,
      )
      .get();
    expect(snapshot).toEqual({
      ok: 1,
      capacity_bytes: null,
      capacity_source: "node_exporter",
      capacity_avail_bytes: null,
      capacity_status: "UNREACHABLE",
    });
    const tables = db.prepare("SELECT count(*) AS n FROM table_snapshots").get() as {
      n: number;
    };
    expect(tables.n).toBeGreaterThan(0);
    db.close();
  });

  it("M1-N5 node_exporter dua disk tanpa mount: MOUNT_AMBIGUOUS dan daftar mount", async () => {
    const url = await serve(
      [
        'node_filesystem_size_bytes{device="/dev/a",fstype="ext4",mountpoint="/"} 1000',
        'node_filesystem_avail_bytes{device="/dev/a",fstype="ext4",mountpoint="/"} 400',
        'node_filesystem_size_bytes{device="/dev/b",fstype="ext4",mountpoint="/data"} 2000',
        'node_filesystem_avail_bytes{device="/dev/b",fstype="ext4",mountpoint="/data"} 900',
      ].join("\n") + "\n",
    );
    const { db } = tempDb();
    const config = configWith(
      `connections:
  - name: toko
    type: postgres
    url: \${URL}
    node_exporter: ${url}
`,
      { URL: LIVE_URL },
    );
    await runSnapshot({ config, db, now: () => 1_800_000_000_000 });
    const row = db
      .prepare("SELECT capacity_bytes, capacity_status, capacity_mounts FROM snapshots")
      .get() as { capacity_bytes: number | null; capacity_status: string; capacity_mounts: string };
    expect(row.capacity_bytes).toBeNull();
    expect(row.capacity_status).toBe("MOUNT_AMBIGUOUS");
    expect(JSON.parse(row.capacity_mounts)).toEqual(["/", "/data"]);
    db.close();
  });

  it("M1-N2 log, SQLite, dan respons tidak memuat password, user, atau host", async () => {
    const user = "user-rahasia-m1n2";
    const password = "password-rahasia-m1n2";
    const host = "127.0.0.1";
    const spies = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
      vi.spyOn(console, "info").mockImplementation(() => {}),
    ];
    const { file, db } = tempDb();
    try {
      const config = configWith(
        `connections:
  - name: toko
    type: postgres
    url: \${URL}
`,
        { URL: `postgresql://${user}:${password}@${host}:55416/housekeepers` },
      );
      const result = await runSnapshot({ config, db, now: () => 1_800_000_000_000 });
      expect(result.connections).toEqual([
        { name: "toko", ok: false, errorCode: "AUTH_FAILED" },
      ]);

      const rows = db.prepare("SELECT * FROM snapshots").all();
      expect(rows).toEqual([
        expect.objectContaining({ connection: "toko", ok: 0, error_code: "AUTH_FAILED" }),
      ]);
      const serializedRows = JSON.stringify(rows);
      const logs = spies.flatMap((spy) => spy.mock.calls.flat().map((v) => String(v))).join("\n");
      db.pragma("wal_checkpoint(TRUNCATE)");
      db.close();

      const files = [file, `${file}-wal`, `${file}-shm`].filter((f) => existsSync(f));
      const raw = files.map((f) => readFileSync(f).toString("latin1")).join("\n");
      for (const secret of [user, password, host]) {
        expect(serializedRows).not.toContain(secret);
        expect(logs).not.toContain(secret);
        expect(raw).not.toContain(secret);
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});
