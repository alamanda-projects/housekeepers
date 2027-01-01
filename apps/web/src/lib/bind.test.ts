import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("alamat dengar server", () => {
  it("M0-R1 dev dan start hanya mendengarkan di 127.0.0.1", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { scripts: Record<string, string> };

    for (const name of ["dev", "start"]) {
      const script = pkg.scripts[name];
      expect(script, `scripts.${name}`).toMatch(
        /(?:^|\s)(?:-H|--hostname)(?:\s+|=)127\.0\.0\.1(?:\s|$)/,
      );
      expect(script, `scripts.${name}`).not.toContain("0.0.0.0");
    }
  });
});
