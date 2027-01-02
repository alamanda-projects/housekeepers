#!/usr/bin/env bash
# housekeeping script: 1-archive
# Decision ID: {{decision_id}}
# Approved by: {{approved_by}} at {{approved_at}}
# Prerequisites:
#   - Decision status is approved and the archive location is chosen by the data owner.
#   - The human executor can read the table and write the archive file.
#   - Credentials come from HOUSEKEEPERS_MYSQL_DEFAULTS (--defaults-extra-file) or
#     HOUSEKEEPERS_MYSQL_LOGIN_PATH (--login-path), never from this script or the
#     command line.
#   - Only the human custodian runs this script; the agent never runs it.
# Table: {{schema}}.{{table}}
# Archive file: {{archive_file}}
set -euo pipefail
umask 077

if [[ -n "${HOUSEKEEPERS_MYSQL_DEFAULTS:-}" ]]; then
  MYSQL_AUTH=(--defaults-extra-file="$HOUSEKEEPERS_MYSQL_DEFAULTS")
elif [[ -n "${HOUSEKEEPERS_MYSQL_LOGIN_PATH:-}" ]]; then
  MYSQL_AUTH=(--login-path="$HOUSEKEEPERS_MYSQL_LOGIN_PATH")
else
  echo "set HOUSEKEEPERS_MYSQL_DEFAULTS or HOUSEKEEPERS_MYSQL_LOGIN_PATH" >&2
  exit 1
fi

schema='{{schema_shell}}'
table='{{table_shell}}'
archive_file='{{archive_file}}'
tmp_file="${archive_file}.tmp.$$"
cleanup() {
  rm -f "$tmp_file"
}
trap cleanup EXIT

if [[ -e "$archive_file" || -L "$archive_file" ]]; then
  echo "archive refused: archive file already exists: $archive_file" >&2
  exit 1
fi

mysqldump "${MYSQL_AUTH[@]}" \
  --no-tablespaces \
  --single-transaction \
  --skip-triggers \
  --set-gtid-purged=OFF \
  -- "$schema" "$table" > "$tmp_file"

if [[ ! -s "$tmp_file" ]]; then
  echo "archive failed: dump is empty" >&2
  exit 1
fi
chmod 600 "$tmp_file"
if ! ln "$tmp_file" "$archive_file" 2>/dev/null; then
  echo "archive refused: archive file already exists: $archive_file" >&2
  exit 1
fi
rm -f "$tmp_file"
echo "archive complete: $archive_file"
