#!/usr/bin/env bash
# Fails when a built image carries files or packages that must not ship (M7-L2).
set -euo pipefail
IMAGE="${1:?usage: check-image.sh <image>}"

docker run --rm --entrypoint sh "$IMAGE" -ec '
set -eu

fail=0

check_paths() {
  root="$1"
  for path in .env .env.local .env.production .claude .opencode ops docs AGENTS.md CLAUDE.md SKILL.md; do
    if [ -e "$root/$path" ]; then
      echo "FORBIDDEN file or directory: $root/$path"
      fail=1
    fi
  done
}

check_paths /
check_paths /app

forbidden_files=$(find /app \( \
  -name ".env" -o -name ".env.*" -o -name ".claude" -o -name ".opencode" \
  -o -name "ops" -o -name "docs" -o -name "AGENTS.md" -o -name "CLAUDE.md" \
  -o -name "SKILL.md" -o -name "*.db" -o -name "*.db-wal" -o -name "*.db-shm" \
  -o -name "*.sqlite" -o -name "*.sqlite3" \
\) -print 2>/dev/null || true)
if [ -n "$forbidden_files" ]; then
  echo "$forbidden_files" | sed "s/^/FORBIDDEN path: /"
  fail=1
fi

if ! node - <<"NODE"
const fs = require("node:fs");
const path = require("node:path");

const pkg = JSON.parse(fs.readFileSync("/app/package.json", "utf8"));
// postcss is a direct dependency of next; @types/node is a peer of mysql2.
// Both also appear in devDependencies for local tooling, but npm keeps them
// as production packages. Every other devDependency must be absent.
const productionPeers = new Set(["postcss", "@types/node"]);
const forbidden = new Set([
  ...Object.keys(pkg.devDependencies ?? {}).filter((name) => !productionPeers.has(name)),
  "@playwright/test",
  "playwright",
  "playwright-core",
]);
let failed = false;
const stack = ["/app/node_modules"];
const visited = new Set();

while (stack.length > 0) {
  const nm = stack.pop();
  if (visited.has(nm)) continue;
  visited.add(nm);
  let entries;
  try {
    entries = fs.readdirSync(nm, { withFileTypes: true });
  } catch {
    continue;
  }
  const visit = (name, full) => {
    if (forbidden.has(name)) {
      console.log(`FORBIDDEN dev dependency: ${name}`);
      failed = true;
    }
    const nested = path.join(full, "node_modules");
    if (fs.existsSync(nested)) stack.push(nested);
  };
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (entry.name === ".bin" || entry.name === ".cache") continue;
    const full = path.join(nm, entry.name);
    if (entry.name.startsWith("@")) {
      let scoped = [];
      try {
        scoped = fs.readdirSync(full, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const sub of scoped) {
        if (!sub.isDirectory() && !sub.isSymbolicLink()) continue;
        visit(`${entry.name}/${sub.name}`, path.join(full, sub.name));
      }
    } else {
      visit(entry.name, full);
    }
  }
}
process.exit(failed ? 1 : 0);
NODE
then
  fail=1
fi

if [ "$fail" -ne 0 ]; then
  echo "Image content check failed: $0"
  exit 1
fi
echo "Image content check passed"
' 

echo "✓ image contents clean: $IMAGE"
