#!/usr/bin/env bash
# Enforces repo conventions that can be checked mechanically (05-conventions).
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0

# Every API route must go through apiHandler (05-conventions §API).
while IFS= read -r -d '' f; do
  if ! grep -qE '\bapiHandler\b' "$f"; then
    echo "KONVENSI: $f tidak memakai apiHandler (05-conventions §API)" >&2
    fail=1
  fi
done < <(find src/app/api -name "route.ts" -print0 2>/dev/null)

if [ "$fail" -eq 0 ]; then
  echo "✓ Konvensi terpenuhi"
fi
exit "$fail"
