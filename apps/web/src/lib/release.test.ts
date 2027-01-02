import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { parseConfigText } from "./config/config";
import en from "./copy/en";
import id from "./copy/id";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

function read(rel: string): string {
  return readFileSync(join(repoRoot, rel), "utf8");
}

function headingAnchors(markdown: string): string[] {
  const anchors: string[] = [];
  const counts = new Map<string, number>();
  for (const match of markdown.matchAll(/^#{1,6}\s+(.*)$/gm)) {
    const base = match[1]
      .trim()
      .toLowerCase()
      .replace(/[`*_~]/g, "")
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, "-");
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    anchors.push(seen === 0 ? base : `${base}-${seen}`);
  }
  return anchors;
}

const pkg = JSON.parse(read("apps/web/package.json")) as { version: string };
const version = pkg.version;
const image = `ghcr.io/alamanda-projects/housekeepers:${version}`;

describe("rilis v0.1.0 (M7-L1, M7-L2, M7-L3, M7-L4)", () => {
  it("M7-L1 versi dan nama image sama di compose, README, dan package.json", () => {
    expect(version).toBe("0.1.0");
    const rootCompose = parse(read("docker-compose.yml")) as {
      services: { web: { image: string } };
    };
    const demoCompose = parse(read("docker-compose.demo.yml")) as {
      services: { web: { image: string } };
    };
    expect(rootCompose.services.web.image).toBe(image);
    expect(demoCompose.services.web.image).toBe(image);

    const readme = read("README.md");
    expect(readme).toContain(image);
    expect(readme).not.toContain("Status: in design");
    expect(readme).toMatch(/no login/i);
    expect(readme).toMatch(/known limitations/i);
    expect(readme).toContain("CREATE ROLE housekeepers_ro");
    expect(readme).toContain("GRANT SHOW VIEW ON *.*");
  });

  it("M7-L2 workflow rilis hanya dipicu tag, memakai izin minimum, dan action dikunci SHA", () => {
    const text = read(".github/workflows/release.yml");
    const workflow = parse(text) as {
      on: Record<string, unknown>;
      permissions: Record<string, string>;
      jobs: Record<
        string,
        {
          permissions?: Record<string, string>;
          needs?: string | string[];
          steps: Array<{
            uses?: string;
            run?: string;
            with?: Record<string, unknown>;
          }>;
        }
      >;
    };

    expect(Object.keys(workflow.on)).toEqual(["push"]);
    expect(Object.keys(workflow.on.push as Record<string, unknown>)).toEqual(["tags"]);
    expect((workflow.on.push as { tags: string[] }).tags).toEqual(["v*"]);
    expect(text).not.toContain("workflow_dispatch");
    expect(Object.values(workflow.permissions ?? {})).not.toContain("write");

    const jobs = Object.entries(workflow.jobs);
    for (const [name, job] of jobs) {
      const perms = Object.values(job.permissions ?? {});
      if (name === "publish") {
        expect(job.permissions?.packages).toBe("write");
      } else {
        expect(perms, name).not.toContain("write");
      }
    }

    const publish = workflow.jobs.publish;
    expect(publish?.needs).toEqual(["gates", "image-check"]);
    expect(publish?.steps.some((step) => step.uses?.startsWith("docker/build-push-action@"))).toBe(
      true,
    );
    const buildStep = publish?.steps.find((step) =>
      step.uses?.startsWith("docker/build-push-action@"),
    );
    expect(buildStep?.with?.platforms).toBe("linux/amd64,linux/arm64");
    expect(buildStep?.with?.push).toBe(true);

    const gates = workflow.jobs.gates;
    expect(gates?.steps.some((step) => step.run?.includes("npm run check"))).toBe(true);
    expect(
      gates?.steps.some(
        (step) =>
          step.run?.includes("package.json") &&
          step.run?.includes("REF_NAME") &&
          step.run?.includes("v$version"),
      ),
    ).toBe(true);
    expect(text).toContain("*-*");
    expect(text).toContain(":latest");

    const uses = [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((match) => match[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) {
      expect(action).toMatch(/^[^@]+@[0-9a-f]{40}$/);
    }

    const secrets = [...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((match) => match[1]);
    expect(new Set(secrets)).toEqual(new Set(["GITHUB_TOKEN"]));

    for (const job of Object.values(workflow.jobs)) {
      for (const step of job.steps) {
        if (step.run) expect(step.run).not.toContain("${{");
      }
    }
  });

  it("M7-L2 CI membangun image dan memeriksa isinya tanpa memublikasikan", () => {
    const text = read(".github/workflows/ci.yml");
    const workflow = parse(text) as {
      jobs: Record<string, { steps: Array<{ uses?: string; run?: string; with?: Record<string, unknown> }> }>;
    };
    const imageJob = workflow.jobs.image;
    expect(imageJob).toBeDefined();
    const commands = (imageJob?.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(commands).toContain("docker build");
    expect(commands).toContain("scripts/check-image.sh");
    expect(text).not.toContain("docker push");
    expect(text).not.toContain("docker login");
    expect(text).not.toContain("push: true");
    const uses = [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((match) => match[1]);
    for (const action of uses) {
      expect(action).toMatch(/^[^@]+@[0-9a-f]{40}$/);
    }

    const checkScript = read("apps/web/scripts/check-image.sh");
    for (const token of [
      ".env",
      ".claude",
      ".opencode",
      "ops",
      "docs",
      "AGENTS.md",
      "CLAUDE.md",
      "SKILL.md",
      "*.db",
      "devDependencies",
    ]) {
      expect(checkScript).toContain(token);
    }
  });

  it("M7-R7 istilah status di batasan README ada di copy/en.ts dan tautan README serta SECURITY valid", () => {
    const readme = read("README.md");
    const start = readme.indexOf("## Known limitations");
    const end = readme.indexOf("## Checks for contributors");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const limitations = readme.slice(start, end);

    const copyStrings = new Set<string>();
    const collect = (value: unknown): void => {
      if (typeof value === "string") copyStrings.add(value);
      else if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === "object") Object.values(value).forEach(collect);
    };
    collect(en);

    for (const term of ["no reads seen", "not enough data yet", "not available"]) {
      expect(limitations, `README limitations mentions ${term}`).toContain(term);
      expect(copyStrings.has(term), `copy/en.ts has ${term}`).toBe(true);
    }

    for (const file of ["README.md", "SECURITY.md"]) {
      const text = read(file);
      const ownAnchors = new Set(headingAnchors(text));
      let checked = 0;
      for (const match of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const target = match[1];
        if (/^(https?:|mailto:)/.test(target)) continue;
        checked += 1;
        const [pathPart, anchor] = target.split("#");
        if (!pathPart) {
          expect(ownAnchors.has(anchor), `${file}: ${target}`).toBe(true);
          continue;
        }
        const fullPath = join(repoRoot, pathPart);
        expect(existsSync(fullPath), `${file}: ${pathPart}`).toBe(true);
        if (anchor) {
          const anchors = new Set(headingAnchors(read(pathPart)));
          expect(anchors.has(anchor), `${file}: ${target}`).toBe(true);
        }
      }
      if (file === "README.md") {
        expect(checked, "README has relative or anchor links").toBeGreaterThan(0);
      }
    }
  });

  it("M7-R6 tahap build aplikasi jalan di BUILDPLATFORM dan CI membangun amd64 serta arm64", () => {
    const dockerfile = read("Dockerfile");
    const fromLines = dockerfile.match(/^FROM .*$/gm) ?? [];
    const builderLine = fromLines.find((line) => /\bAS builder$/.test(line));
    expect(builderLine).toBe("FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS builder");

    const prodStage = dockerfile.split(/\n(?=FROM )/).find((stage) =>
      /\bAS prod-deps\b/.test(stage),
    );
    expect(prodStage).toBeDefined();
    expect(prodStage).not.toContain("BUILDPLATFORM");
    expect(prodStage).toContain("--omit=dev");
    expect(fromLines.filter((line) => line.includes("BUILDPLATFORM"))).toHaveLength(1);

    const ci = parse(read(".github/workflows/ci.yml")) as {
      jobs: {
        image: {
          strategy: { matrix: { platform: string[] } };
          steps: Array<{ uses?: string; run?: string }>;
        };
      };
    };
    const image = ci.jobs.image;
    expect(image.strategy.matrix.platform).toEqual(["linux/amd64", "linux/arm64"]);
    const commands = image.steps.map((step) => step.run ?? "").join("\n");
    expect(commands).toContain("docker build");
    expect(commands).toContain('--platform "$PLATFORM"');
    expect(commands).toContain("scripts/check-image.sh");
  });

  it("M7-R2 layar belum dikonfigurasi menunjuk bagian README yang ada dan cuplikannya valid", () => {
    const readme = read("README.md");
    const headings = [...readme.matchAll(/^#{1,6}\s+(.*)$/gm)].map((match) => match[1].trim());
    for (const copy of [id, en]) {
      expect(copy.setup.body).not.toContain("housekeepers.example");
      expect(copy.setup.footer).not.toContain("Run with Docker");
      const section = /"([^"]+)"/.exec(copy.setup.footer)?.[1];
      expect(section).toBeTruthy();
      expect(headings).toContain(section);
      const env = Object.fromEntries(
        copy.setup.env
          .split(/\r?\n/)
          .filter((line) => line.includes("="))
          .map((line) => {
            const index = line.indexOf("=");
            return [line.slice(0, index), line.slice(index + 1)];
          }),
      );
      const config = parseConfigText(copy.setup.yaml, env);
      expect(config.connections.map((connection) => connection.name)).toEqual(["my-db"]);
      expect(config.connections[0]?.type).toBe("postgres");
    }
  });

  it("M7-R3 workflow rilis memeriksa isi image amd64 dan arm64 sebelum memublikasikan", () => {
    const text = read(".github/workflows/release.yml");
    const workflow = parse(text) as {
      jobs: Record<
        string,
        {
          needs?: string | string[];
          strategy?: { matrix?: { platform?: string[] } };
          permissions?: Record<string, string>;
          steps: Array<{ uses?: string; run?: string; env?: Record<string, string> }>;
        }
      >;
    };
    const check = workflow.jobs["image-check"];
    expect(check).toBeDefined();
    expect(check?.needs).toBe("gates");
    expect(check?.strategy?.matrix?.platform).toEqual(["linux/amd64", "linux/arm64"]);
    expect(Object.values(check?.permissions ?? {})).not.toContain("write");
    const checkRun = (check?.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(checkRun).toContain("docker buildx build");
    expect(checkRun).toContain('--platform "$PLATFORM"');
    expect(checkRun).toContain("scripts/check-image.sh");
    for (const step of check?.steps ?? []) {
      if (step.run) expect(step.run).not.toContain("${{");
    }

    const publish = workflow.jobs.publish;
    expect(publish?.needs).toContain("gates");
    expect(publish?.needs).toContain("image-check");
  });

  it("M7-R4 check-image memeriksa seluruh image dan menolak tautan mati playwright", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toContain(
      "rm -f node_modules/.bin/playwright node_modules/.bin/playwright-core",
    );

    const script = read("apps/web/scripts/check-image.sh");
    expect(script).toContain("node_modules/.bin/playwright");
    expect(script).toContain("node_modules/.bin/playwright-core");
    expect(script).toContain("/usr/local/lib/node_modules/npm");
    expect(script).toMatch(/find \/ /);
    expect(script).toContain("-prune");
    expect(script).not.toContain("check_paths /app");
  });

  it("M7-L3 compose demo punya proyek dan volume sendiri tanpa database", () => {
    const root = parse(read("docker-compose.yml")) as {
      name: string;
      services: Record<string, { image?: string; volumes?: unknown[] }>;
      volumes: Record<string, unknown>;
    };
    const demo = parse(read("docker-compose.demo.yml")) as {
      name: string;
      services: Record<
        string,
        { image?: string; ports?: string[]; command?: string[]; environment?: Record<string, string> }
      >;
      volumes: Record<string, unknown>;
    };
    expect(demo.name).not.toBe(root.name);
    expect(Object.keys(demo.services)).toEqual(["web"]);
    expect(demo.services.web.image).toBe(root.services.web.image);
    expect(Object.keys(demo.volumes)[0]).not.toBe(Object.keys(root.volumes)[0]);
    for (const port of demo.services.web.ports ?? []) {
      expect(port).toMatch(/^127\.0\.0\.1:/);
    }
    expect(demo.services.web.environment?.HOUSEKEEPERS_DISABLE_SCHEDULER).toBe("1");
    expect(demo.services.web.environment?.HOUSEKEEPERS_DEMO).toBe("1");
    expect(demo.services.web.command?.join(" ")).toContain("seed-cli.js");
  });

  it("M7-L4 CHANGELOG aplikasi, CHANGELOG skill, dan SECURITY lengkap", () => {
    const appChangelog = read("CHANGELOG.md");
    expect(appChangelog).toContain("Unreleased");
    expect(appChangelog).toContain("0.1.0");
    expect(appChangelog).not.toMatch(/0\.1\.0\s*[—–-]\s*\d{4}-\d{2}-\d{2}/);

    const skill = read("skills/data-housekeeping/SKILL.md");
    const skillVersion = /metadata:\s*\n\s*version:\s*"([^"]+)"/.exec(skill)?.[1];
    const skillChangelog = read("skills/data-housekeeping/CHANGELOG.md");
    const topSkillVersion = /^##\s+([0-9]+\.[0-9]+\.[0-9]+)/m.exec(skillChangelog)?.[1];
    expect(skillVersion).toBeTruthy();
    expect(topSkillVersion).toBe(skillVersion);

    const security = read("SECURITY.md");
    expect(security).toMatch(/supported versions/i);
    expect(security).toContain("Report a vulnerability");
    expect(security).toMatch(/Security\*\* tab|Security tab/);
    expect(security).not.toMatch(/not enabled on GitHub yet/i);
    expect(security).not.toMatch(/owner enables it/i);
    expect(security).toMatch(/if you do not see that button/i);
    expect(security).toMatch(/without any details/i);
    expect(security).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });
});
