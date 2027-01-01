import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, SCHEMA_VERSION } from "./db";

const dirs: string[] = [];

function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), "housekeepers-db-"));
  dirs.push(dir);
  return join(dir, "housekeepers.db");
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("skema SQLite", () => {
  it("M1-L5 membuat semua table dalam mode WAL dan menjalankan migrasi", () => {
    const file = tempFile();
    const db = openDatabase(file);
    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).toEqual(
      expect.arrayContaining([
        "connection_daily",
        "connections",
        "snapshots",
        "table_daily",
        "table_snapshots",
        "tables",
      ]),
    );
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    db.close();
  });

  it("M1-L5 migrasi aman dijalankan ulang saat database dibuka lagi", () => {
    const file = tempFile();
    const first = openDatabase(file);
    first
      .prepare("INSERT INTO connections (name, type) VALUES (?, ?)")
      .run("toko", "postgres");
    first.close();

    const second = openDatabase(file);
    expect(second.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(second.prepare("SELECT name FROM connections").all()).toEqual([
      { name: "toko" },
    ]);
    second.close();
  });
});
