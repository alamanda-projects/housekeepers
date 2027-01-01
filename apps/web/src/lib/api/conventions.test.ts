import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("../../../scripts/check-conventions.sh", import.meta.url),
);

function runConventions(routes: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "housekeepers-conventions-"));
  try {
    for (const [name, source] of Object.entries(routes)) {
      const dir = join(root, "src/app/api", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "route.ts"), source);
    }
    return spawnSync("bash", [script, root], { encoding: "utf8" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("check-conventions.sh", () => {
  it("M0-R3 menolak apiHandler yang hanya ada di komentar", () => {
    const result = runConventions({
      komentar: `
        // export const GET = apiHandler({ name: "x", handler: () => ({}) });
        export const GET = () => new Response("ok");
      `,
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("route.ts");
    expect(result.stderr).toContain("GET");
  });

  it("M0-R3 menolak route dengan satu method benar dan satu method salah", () => {
    const result = runConventions({
      campur: `
        export const GET = apiHandler({
          name: "ok",
          handler: () => ({ ok: true }),
        });
        export const POST = () => new Response("ok");
      `,
    });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("route.ts");
    expect(result.stderr).toContain("POST");
    expect(result.stderr).not.toContain("GET");
  });

  it("M0-R3 menerima semua method yang benar-benar hasil apiHandler(...)", () => {
    const result = runConventions({
      benar: `
        export const GET = apiHandler({
          name: "ok",
          handler: () => ({ ok: true }),
        });
        export const DELETE = apiHandler({
          name: "hapus",
          handler: () => ({ ok: true }),
        });
      `,
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Konvensi terpenuhi");
  });
});
