#!/usr/bin/env bash
# Enforces repo conventions that can be checked mechanically (05-conventions).
set -uo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/.."
TARGET_ROOT="${1:-$PWD}"
fail=0

# Every HTTP method exported from route.ts must be the result of apiHandler(...).
# Comments and string literals are ignored so mentions there cannot satisfy the check.
if ! node - "$TARGET_ROOT" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]);
const root = path.resolve(process.argv[2]);
const apiDir = path.join(root, "src", "app", "api");
const methodList = [...METHODS].join("|");

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile() && entry.name === "route.ts") files.push(full);
  }
  return files;
}

function stripCommentsAndStrings(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (c === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < src.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += " ";
      i++;
      while (i < src.length) {
        if (src[i] === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          out += " ";
          i++;
          break;
        }
        out += src[i] === "\n" ? "\n" : " ";
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function findAssignment(code, from) {
  let depth = 0;
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{" || c === "<") {
      depth++;
      continue;
    }
    if (c === ")" || c === "]" || c === "}" || c === ">") {
      if (depth > 0) depth--;
      continue;
    }
    if (c === ";" && depth === 0) return -1;
    if (c === "=" && depth === 0) {
      if (code[i + 1] === ">") {
        i++;
        continue;
      }
      return i;
    }
  }
  return -1;
}

function startsWithApiHandlerCall(code, eqIndex) {
  let i = eqIndex + 1;
  while (i < code.length) {
    while (i < code.length && /\s/.test(code[i])) i++;
    if (code[i] === "(") {
      i++;
      continue;
    }
    break;
  }
  return /^apiHandler\s*\(/.test(code.slice(i));
}

let failed = false;

for (const file of walk(apiDir)) {
  const rel = path.relative(root, file).split(path.sep).join("/");
  const code = stripCommentsAndStrings(fs.readFileSync(file, "utf8"));
  const exported = [];
  const valid = new Set();

  const declRe = new RegExp(
    `\\bexport\\s+(?:(async\\s+)?(function|class)|(const|let|var))\\s+([A-Za-z_$][\\w$]*)`,
    "g",
  );
  let match;
  while ((match = declRe.exec(code))) {
    const name = match[4];
    if (!METHODS.has(name)) continue;
    if (!exported.includes(name)) exported.push(name);
    if (match[1] === undefined && match[2] === undefined && match[3]) {
      const eq = findAssignment(code, match.index + match[0].length);
      if (eq !== -1 && startsWithApiHandlerCall(code, eq)) valid.add(name);
    }
  }

  const namedRe = /\bexport\s*\{([^}]*)\}/g;
  while ((match = namedRe.exec(code))) {
    for (const rawPart of match[1].split(",")) {
      const part = rawPart.replace(/\btype\b/g, "").trim();
      if (!part) continue;
      const pieces = part.split(/\s+as\s+/);
      const name = (pieces[1] ?? pieces[0]).trim();
      if (METHODS.has(name) && !exported.includes(name)) exported.push(name);
    }
  }

  if (exported.length === 0) {
    console.error(
      `KONVENSI: ${rel} tidak punya export method HTTP yang memakai apiHandler (05-conventions \u00a7API)`,
    );
    failed = true;
    continue;
  }

  for (const name of exported) {
    if (!valid.has(name)) {
      console.error(
        `KONVENSI: ${rel} ${name} tidak memakai apiHandler (05-conventions \u00a7API)`,
      );
      failed = true;
    }
  }
}

if (failed) process.exit(1);
NODE
then
  fail=1
fi

if [ "$fail" -eq 0 ]; then
  echo "✓ Konvensi terpenuhi"
fi
exit "$fail"
