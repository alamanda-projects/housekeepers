import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readNodeExporter } from "./nodeExporter";

const repoRoot = fileURLToPath(new URL("../../../../../", import.meta.url));
const composeFile = join(repoRoot, "ops/dev/docker-compose.yml");

describe("node_exporter sungguhan", () => {
  it("M1-P4 ukuran sama dengan df -B1 untuk mount yang sama", async () => {
    const result = await readNodeExporter("http://127.0.0.1:59100/metrics", {
      mount: "/",
      timeoutMs: 5_000,
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) return;

    const container = execFileSync(
      "docker",
      ["compose", "-f", composeFile, "ps", "-q", "node_exporter"],
      { encoding: "utf8" },
    ).trim();
    expect(container).not.toBe("");

    const df = execFileSync("docker", ["exec", container, "df", "-B1", "/host"], {
      encoding: "utf8",
    });
    const row = df.trim().split("\n").at(-1)?.trim().split(/\s+/) ?? [];
    expect(row.length).toBeGreaterThanOrEqual(6);
    const size = Number(row[1]);
    expect(Number.isFinite(size)).toBe(true);

    expect(result.sizeBytes).toBe(size);
    expect(result.availBytes).toBeGreaterThan(0);
    expect(result.availBytes).toBeLessThanOrEqual(result.sizeBytes);
  });
});
