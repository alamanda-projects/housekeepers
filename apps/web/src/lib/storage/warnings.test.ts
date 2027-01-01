import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SourceReading } from "../connectors/types";
import { openDatabase } from "./db";
import { saveSnapshot, type SnapshotInput } from "./snapshots";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("peringatan snapshot", () => {
  it("M3-L1 menyimpan REPLICA_STATS di SQLite dan membacanya kembali", () => {
    const dir = mkdtempSync(join(tmpdir(), "housekeepers-warn-"));
    dirs.push(dir);
    const db = openDatabase(join(dir, "housekeepers.db"));
    const reading: SourceReading = {
      takenAt: 1000,
      databaseBytes: 1000,
      statsResetAt: null,
      startedAt: null,
      readUnit: "scan",
      writeUnit: "row",
      warnings: ["REPLICA_STATS"],
      tables: [],
    };
    const input: SnapshotInput = {
      connection: { name: "toko", type: "postgres" },
      takenAt: 1000,
      reading,
      errorCode: null,
      capacity: { source: "unknown", capacityBytes: null, availBytes: null, status: null, mounts: null },
    };
    saveSnapshot(db, input);
    const row = db.prepare("SELECT warnings FROM snapshots").get() as { warnings: string | null };
    expect(JSON.parse(row.warnings ?? "[]")).toEqual(["REPLICA_STATS"]);
    db.close();
  });
});
