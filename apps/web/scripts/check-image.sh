#!/usr/bin/env bash
# Fails when a built image carries files or packages that must not ship (M7-L2).
set -euo pipefail
IMAGE="${1:?usage: check-image.sh <image>}"

docker run --rm --entrypoint sh "$IMAGE" -ec '
set -eu

fail=0

# The whole image is inspected, not only /app. Node and npm built-ins are
# skipped because npm ships its own docs directory.
forbidden_files=$(find / \
  \( -path /proc -o -path /sys -o -path /dev -o -path /run \
     -o -path /usr/local/lib/node_modules/npm \
     -o -path /usr/local/lib/node_modules/corepack \
     -o -path /usr/local/include/node \) -prune -o \
  \( -name ".env" -o -name ".env.*" -o -name ".claude" -o -name ".opencode" \
     -o -name "ops" -o -name "docs" -o -name "AGENTS.md" -o -name "CLAUDE.md" \
     -o -name "SKILL.md" -o -name "*.db" -o -name "*.db-wal" -o -name "*.db-shm" \
     -o -name "*.sqlite" -o -name "*.sqlite3" \) \
  -print 2>/dev/null || true)
if [ -n "$forbidden_files" ]; then
  echo "$forbidden_files" | sed "s/^/FORBIDDEN path: /"
  fail=1
fi

# Dead links left behind by removing optional packages, and the playwright
# .bin links in particular, must not ship.
dead_links=$(find / \
  \( -path /proc -o -path /sys -o -path /dev -o -path /run \
     -o -path /usr/local/lib/node_modules/npm \
     -o -path /usr/local/lib/node_modules/corepack \
     -o -path /usr/local/include/node \) -prune -o \
  \( -path "*/node_modules/.bin/playwright" \
     -o -path "*/node_modules/.bin/playwright-core" \
     -o \( -path "*/node_modules/.bin/*" -xtype l \) \) \
  -print 2>/dev/null || true)
if [ -n "$dead_links" ]; then
  echo "$dead_links" | sed "s/^/FORBIDDEN link: /"
  fail=1
fi

node_modules_roots=$(find / \
  \( -path /proc -o -path /sys -o -path /dev -o -path /run \
     -o -path /usr/local/lib/node_modules/npm \
     -o -path /usr/local/lib/node_modules/corepack \
     -o -path /usr/local/include/node \
     -o -path /usr/local/lib/node_modules \) -prune -o \
  -type d -name node_modules -print 2>/dev/null || true)

if ! node - "$node_modules_roots" <<"NODE"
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
const stack = (process.argv[2] ?? "")
  .split(/\r?\n/)
  .filter(Boolean)
  .map((root) => path.join(root));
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
