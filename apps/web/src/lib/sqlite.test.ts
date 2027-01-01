import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

describe("better-sqlite3", () => {
  it("M0-L5 writes a SQLite database file", () => {
    const dir = mkdtempSync(join(tmpdir(), "housekeepers-m0-l5-"));
    const file = join(dir, "data.db");

    try {
      const db = new Database(file);
      db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)");
      db.prepare("INSERT INTO notes (body) VALUES (?)").run("halo");
      const row = db.prepare("SELECT body FROM notes WHERE id = 1").get();
      db.close();

      expect(row).toEqual({ body: "halo" });
      expect(statSync(file).size).toBeGreaterThan(0);

      const reopened = new Database(file, { readonly: true });
      const persisted = reopened.prepare("SELECT body FROM notes").get();
      reopened.close();
      expect(persisted).toEqual({ body: "halo" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
