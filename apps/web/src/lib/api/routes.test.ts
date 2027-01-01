import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getConnections } from "@/app/api/connections/route";
import { GET as getOverview } from "@/app/api/connections/[name]/overview/route";
import { GET as getTable } from "@/app/api/connections/[name]/tables/[id]/route";
import { openDatabase } from "@/lib/storage/db";
import { saveSnapshot, type SnapshotInput } from "@/lib/storage/snapshots";
import type { SourceReading } from "@/lib/connectors/types";

const SECRET_URL = "postgresql://secret_user:secret_pass@db.rahasia.internal:5432/secret_db";
const dirs: string[] = [];
let previousEnv: NodeJS.ProcessEnv;

function workspace(configText: string) {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-api-"));
  dirs.push(dir);
  const configFile = join(dir, "housekeepers.yaml");
  writeFileSync(configFile, configText);
  const dataDir = join(dir, "data");
  process.env.HOUSEKEEPERS_CONFIG = configFile;
  process.env.HOUSEKEEPERS_DATA = dataDir;
  process.env.TOKO_DB_URL = SECRET_URL;
  return { dir, dataDir, dbFile: join(dataDir, "housekeepers.db") };
}

const CONFIG = `language: id
allowed_hosts: [peta.contoh.id]
connections:
  - name: toko
    type: postgres
    url: \${TOKO_DB_URL}
    capacity: 500GB
`;

function request(path: string, host = "localhost:3200") {
  return new NextRequest(`http://${host}${path}`, { headers: { host } });
}

const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });

function table(schema: string, name: string, gb: number) {
  return {
    schema,
    name,
    sourceId: `${schema}.${name}`,
    kind: "table" as const,
    partitions: 0,
    dataBytes: gb * 1_000_000_000,
    indexBytes: 0,
    rowEstimate: 100,
    readsTotal: 0,
    writesTotal: 0,
    lastReadAt: null,
  };
}

function okInput(takenAt: number, tables: SourceReading["tables"], warnings: SourceReading["warnings"] = []): SnapshotInput {
  return {
    connection: { name: "toko", type: "postgres" },
    takenAt,
    reading: {
      takenAt,
      databaseBytes: 312_000_000_000,
      statsResetAt: 1_700_000_000_000,
      startedAt: 1_600_000_000_000,
      readUnit: "scan",
      writeUnit: "row",
      warnings,
      tables,
    },
    errorCode: null,
    capacity: { source: "manual", capacityBytes: 500_000_000_000, availBytes: null, status: null, mounts: null },
  };
}

function failInput(takenAt: number, code: SnapshotInput["errorCode"]): SnapshotInput {
  return {
    connection: { name: "toko", type: "postgres" },
    takenAt,
    reading: null,
    errorCode: code,
    capacity: { source: "unknown", capacityBytes: null, availBytes: null, status: null, mounts: null },
  };
}

beforeEach(() => {
  previousEnv = { ...process.env };
});

afterEach(() => {
  process.env = previousEnv;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("API koneksi, ringkasan, dan detail table (M3-L1)", () => {
  it("M3-L1 connections memuat konfigurasi dan snapshot terakhir", async () => {
    const { dbFile } = workspace(CONFIG);
    const db = openDatabase(dbFile);
    saveSnapshot(db, okInput(1_800_000_000_000, [table("sales", "orders", 96)]));
    db.close();

    const res = await getConnections(request("/api/connections"), ctx());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.connections).toEqual([
      expect.objectContaining({
        name: "toko",
        type: "postgres",
        lastSnapshot: { takenAt: 1_800_000_000_000, ok: true, errorCode: null },
        lastSuccessAt: 1_800_000_000_000,
        snapshotCount: 1,
      }),
    ]);
  });

  it("M3-L1 overview memuat kotak luar, peringatan REPLICA_STATS, dan semua table", async () => {
    const { dbFile } = workspace(CONFIG);
    const db = openDatabase(dbFile);
    saveSnapshot(
      db,
      okInput(1_800_000_000_000, [table("sales", "orders", 96), table("sales", "items", 58)], ["REPLICA_STATS"]),
    );
    db.close();

    const res = await getOverview(request("/api/connections/toko/overview"), ctx({ name: "toko" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.connection).toEqual({ name: "toko", type: "postgres" });
    expect(body.data.snapshot.warnings).toEqual(["REPLICA_STATS"]);
    expect(body.data.snapshotCount).toBe(1);
    expect(body.data.box).toMatchObject({
      tableBytes: 154_000_000_000,
      systemBytes: 158_000_000_000,
      outerBytes: 500_000_000_000,
      usedPercent: 62,
    });
    expect(body.data.tables.map((t: { schema: string; name: string }) => `${t.schema}.${t.name}`)).toEqual([
      "sales.items",
      "sales.orders",
    ]);
  });

  it("M3-L1 table yang hilang di snapshot berhasil terakhir tidak ikut ditampilkan", async () => {
    const { dbFile } = workspace(CONFIG);
    const db = openDatabase(dbFile);
    saveSnapshot(db, okInput(1_800_000_000_000, [table("sales", "orders", 96), table("sales", "old", 5)]));
    const oldId = (db.prepare("SELECT id FROM tables WHERE name = 'old'").get() as { id: number }).id;
    saveSnapshot(db, okInput(1_800_000_600_000, [table("sales", "orders", 96)]));
    db.close();

    const overview = await (
      await getOverview(request("/api/connections/toko/overview"), ctx({ name: "toko" }))
    ).json();
    expect(overview.data.tables.map((t: { name: string }) => t.name)).toEqual(["orders"]);

    const detail = await getTable(
      request(`/api/connections/toko/tables/${oldId}`),
      ctx({ name: "toko", id: String(oldId) }),
    );
    expect(detail.status).toBe(404);
    expect((await detail.json()).error.code).toBe("NOT_FOUND");
  });

  it("M3-L1 snapshot gagal sesudah data lama tidak menghapus table lama", async () => {
    const { dbFile } = workspace(CONFIG);
    const db = openDatabase(dbFile);
    saveSnapshot(db, okInput(1_800_000_000_000, [table("sales", "orders", 96)]));
    saveSnapshot(db, failInput(1_800_000_600_000, "UNREACHABLE"));
    db.close();

    const body = await (
      await getOverview(request("/api/connections/toko/overview"), ctx({ name: "toko" }))
    ).json();
    expect(body.data.tables).toHaveLength(1);
    expect(body.data.latestAttempt).toEqual({
      takenAt: 1_800_000_600_000,
      ok: false,
      errorCode: "UNREACHABLE",
    });
    expect(body.data.snapshot.takenAt).toBe(1_800_000_000_000);
  });

  it("M3-L1 detail table memakai id angka dan mempertahankan rowEstimate null", async () => {
    const { dbFile } = workspace(CONFIG);
    const db = openDatabase(dbFile);
    const noRows = { ...table("sales", "events", 20), rowEstimate: null };
    saveSnapshot(db, okInput(1_800_000_000_000, [noRows]));
    const id = (db.prepare("SELECT id FROM tables WHERE name = 'events'").get() as { id: number }).id;
    db.close();

    const notNumber = await getTable(
      request("/api/connections/toko/tables/events"),
      ctx({ name: "toko", id: "events" }),
    );
    expect(notNumber.status).toBe(404);

    const res = await getTable(
      request(`/api/connections/toko/tables/${id}`),
      ctx({ name: "toko", id: String(id) }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.table).toMatchObject({
      id,
      schema: "sales",
      name: "events",
      rowEstimate: null,
      dataBytes: 20_000_000_000,
    });
    expect(body.data.series).toEqual([{ day: "2027-01-15", lastSizeBytes: 20_000_000_000, readsDelta: null, writesDelta: null }]);
  });

  it("M3-L1 koneksi yang belum punya snapshot mengembalikan snapshot null dan table kosong", async () => {
    workspace(CONFIG);
    const res = await getOverview(request("/api/connections/toko/overview"), ctx({ name: "toko" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({ snapshot: null, latestAttempt: null, snapshotCount: 0, box: null, tables: [] });
  });
});

describe("keamanan respons API (M3-L1, titipan M1-N2)", () => {
  it("M3-L1 tidak pernah memuat password, user, host, atau URL koneksi saat gagal maupun berhasil", async () => {
    const { dbFile } = workspace(CONFIG);
    const db = openDatabase(dbFile);
    saveSnapshot(db, failInput(1_800_000_000_000, "AUTH_FAILED"));
    db.close();

    for (const [route, req, params] of [
      [getConnections, request("/api/connections"), {}],
      [getOverview, request("/api/connections/toko/overview"), { name: "toko" }],
    ] as const) {
      const res = await route(req as NextRequest, ctx(params));
      const text = JSON.stringify(await res.json());
      for (const secret of ["secret_pass", "secret_user", "db.rahasia.internal", "secret_db", "postgresql://"]) {
        expect(text).not.toContain(secret);
      }
    }

    const failed = await (
      await getConnections(request("/api/connections"), ctx())
    ).json();
    expect(failed.data.connections[0].lastSnapshot.errorCode).toBe("AUTH_FAILED");

    const db2 = openDatabase(dbFile);
    saveSnapshot(db2, okInput(1_800_000_600_000, [table("sales", "orders", 96)]));
    db2.close();
    for (const [route, req, params] of [
      [getOverview, request("/api/connections/toko/overview"), { name: "toko" }],
      [getTable, request("/api/connections/toko/tables/1"), { name: "toko", id: "1" }],
    ] as const) {
      const res = await route(req as NextRequest, ctx(params));
      const text = JSON.stringify(await res.json());
      for (const secret of ["secret_pass", "secret_user", "db.rahasia.internal", "secret_db", "postgresql://"]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it("M3-L1 koneksi gagal memakai kode error milik kita, bukan pesan driver", async () => {
    const { dbFile } = workspace(CONFIG);
    const db = openDatabase(dbFile);
    saveSnapshot(db, failInput(1_800_000_000_000, "DATABASE_NOT_FOUND"));
    db.close();
    const body = await (
      await getConnections(request("/api/connections"), ctx())
    ).json();
    expect(body.data.connections[0].lastSnapshot.errorCode).toBe("DATABASE_NOT_FOUND");
  });

  it("M3-L1 Host di luar allowed_hosts ditolak pada API dan halaman", async () => {
    workspace(CONFIG);
    const denied = await getConnections(request("/api/connections", "jahat.example"), ctx());
    expect(denied.status).toBe(403);
    expect((await denied.json()).error.code).toBe("HOST_NOT_ALLOWED");

    const allowed = await getConnections(request("/api/connections", "peta.contoh.id:3200"), ctx());
    expect(allowed.status).toBe(200);

    const { middleware } = await import("@/middleware");
    const pageDenied = middleware(request("/", "jahat.example") as never);
    expect(pageDenied.status).toBe(403);
    const pageAllowed = middleware(request("/", "peta.contoh.id:3200") as never);
    expect(pageAllowed.status).toBe(200);
  });
});
