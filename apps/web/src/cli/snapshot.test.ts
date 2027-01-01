import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../lib/storage/db";

const webRoot = fileURLToPath(new URL("../../", import.meta.url));
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("npm run snapshot", () => {
  it("M1-L6 mengambil satu snapshot dari terminal tanpa membocorkan rahasia", () => {
    const dir = mkdtempSync(join(tmpdir(), "housekeepers-cli-"));
    dirs.push(dir);
    const dataDir = join(dir, "data");
    mkdirSync(dataDir, { recursive: true });
    const configFile = join(dir, "housekeepers.yaml");
    writeFileSync(
      configFile,
      `connections:
  - name: toko
    type: postgres
    url: \${PG_URL}
`,
    );
    const password = "housekeepers_ro_dev";
    const result = spawnSync("npm", ["run", "snapshot", "--silent"], {
      cwd: webRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        HOUSEKEEPERS_CONFIG: configFile,
        HOUSEKEEPERS_DATA: dataDir,
        PG_URL: `postgresql://housekeepers_ro:${password}@127.0.0.1:55416/housekeepers`,
      },
      timeout: 20_000,
    });

    expect(result.status, result.stderr).toBe(0);
    const output = JSON.parse(result.stdout) as {
      ok: boolean;
      connections: Array<{ name: string; ok: boolean }>;
    };
    expect(output.ok).toBe(true);
    expect(output.connections).toEqual([{ name: "toko", ok: true, errorCode: null }]);
    expect(result.stdout).not.toContain(password);
    expect(result.stdout).not.toContain("postgresql://");
    expect(result.stdout).not.toContain("127.0.0.1");

    const dbFile = join(dataDir, "housekeepers.db");
    expect(existsSync(dbFile)).toBe(true);
    const db = openDatabase(dbFile);
    expect(db.prepare("SELECT connection, ok FROM snapshots").all()).toEqual([
      { connection: "toko", ok: 1 },
    ]);
    db.close();
  });

  it("M1-R4 koneksi gagal dilaporkan ok false dan exit 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "housekeepers-cli-"));
    dirs.push(dir);
    const dataDir = join(dir, "data");
    mkdirSync(dataDir, { recursive: true });
    const configFile = join(dir, "housekeepers.yaml");
    writeFileSync(
      configFile,
      `connections:
  - name: toko
    type: postgres
    url: \${PG_URL}
`,
    );
    const result = spawnSync("npm", ["run", "snapshot", "--silent"], {
      cwd: webRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        HOUSEKEEPERS_CONFIG: configFile,
        HOUSEKEEPERS_DATA: dataDir,
        PG_URL: "postgresql://housekeepers_ro:rahasia@127.0.0.1:55499/housekeepers",
      },
      timeout: 20_000,
    });

    expect(result.status, result.stderr).toBe(1);
    const output = JSON.parse(result.stdout) as {
      ok: boolean;
      connections: Array<{ name: string; ok: boolean; errorCode: string | null }>;
    };
    expect(output.ok).toBe(false);
    expect(output.connections).toEqual([
      { name: "toko", ok: false, errorCode: "UNREACHABLE" },
    ]);
  });
});
