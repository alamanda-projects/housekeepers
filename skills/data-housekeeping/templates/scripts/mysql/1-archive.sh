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

sql_quote() {
  local value="$1"
  value="${value//\\/\\\\}"
  local quote="'"
  value="${value//$quote/$quote$quote}"
  printf "'%s'" "$value"
}

schema_lit="$(sql_quote "$schema")"
table_lit="$(sql_quote "$table")"

if [[ -e "$archive_file" || -L "$archive_file" ]]; then
  echo "archive refused: archive file already exists: $archive_file" >&2
  exit 1
fi

trigger_names="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ${schema_lit} AND EVENT_OBJECT_TABLE = ${table_lit} ORDER BY TRIGGER_NAME")"
if [[ -z "$trigger_names" ]]; then
  grants="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names -e "SHOW GRANTS")"
  if ! printf '%s\n' "$grants" | grep -Eq '(TRIGGER|ALL PRIVILEGES)([^A-Za-z_]|$)'; then
    echo "archive refused: cannot verify triggers; the executor needs TRIGGER privilege on $schema.$table" >&2
    exit 1
  fi
fi

mysqldump "${MYSQL_AUTH[@]}" \
  --no-tablespaces \
  --single-transaction \
  --triggers \
  --set-gtid-purged=OFF \
  -- "$schema" "$table" > "$tmp_file"

if [[ ! -s "$tmp_file" ]]; then
  echo "archive failed: dump is empty" >&2
  exit 1
fi

if [[ -n "$trigger_names" ]]; then
  while IFS= read -r trigger_name; do
    [[ -z "$trigger_name" ]] && continue
    if ! grep -Fq "$trigger_name" "$tmp_file"; then
      echo "archive failed: trigger $trigger_name missing from dump" >&2
      exit 1
    fi
  done <<< "$trigger_names"
fi
chmod 600 "$tmp_file"
if ! ln "$tmp_file" "$archive_file" 2>/dev/null; then
  echo "archive refused: archive file already exists: $archive_file" >&2
  exit 1
fi
rm -f "$tmp_file"
echo "archive complete: $archive_file"
