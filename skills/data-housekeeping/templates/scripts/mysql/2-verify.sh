#!/usr/bin/env bash
# housekeeping script: 2-verify
# Decision ID: {{decision_id}}
# Approved by: {{approved_by}} at {{approved_at}}
# Prerequisites:
#   - 1-archive.sh completed and {{archive_file}} exists.
#   - Credentials come from HOUSEKEEPERS_MYSQL_DEFAULTS (--defaults-extra-file) or
#     HOUSEKEEPERS_MYSQL_LOGIN_PATH (--login-path), never from this script or the
#     command line.
#   - The human executor may create and drop a temporary verification schema.
# Table: {{schema}}.{{table}}
# Archive file: {{archive_file}}
set -euo pipefail

if [[ -n "${HOUSEKEEPERS_MYSQL_DEFAULTS:-}" ]]; then
  MYSQL_AUTH=(--defaults-extra-file="$HOUSEKEEPERS_MYSQL_DEFAULTS")
elif [[ -n "${HOUSEKEEPERS_MYSQL_LOGIN_PATH:-}" ]]; then
  MYSQL_AUTH=(--login-path="$HOUSEKEEPERS_MYSQL_LOGIN_PATH")
else
  echo "set HOUSEKEEPERS_MYSQL_DEFAULTS or HOUSEKEEPERS_MYSQL_LOGIN_PATH" >&2
  exit 1
fi

archive_file='{{archive_file}}'
schema='{{schema_shell}}'
table='{{table_shell}}'

sql_quote() {
  local value="$1"
  value="${value//\\/\\\\}"
  local quote="'"
  value="${value//$quote/$quote$quote}"
  printf "'%s'" "$value"
}

sql_ident() {
  local value="$1"
  local backtick='`'
  printf '`%s`' "${value//$backtick/$backtick$backtick}"
}

schema_ident="$(sql_ident "$schema")"
table_ident="$(sql_ident "$table")"

trigger_rows() {
  local schema_lit="$1"
  local table_lit="$2"
  mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
    -e "SELECT TRIGGER_NAME, EVENT_MANIPULATION, EVENT_OBJECT_TABLE, ACTION_ORDER, ACTION_STATEMENT, ACTION_ORIENTATION, ACTION_TIMING, SQL_MODE FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ${schema_lit} AND EVENT_OBJECT_TABLE = ${table_lit} ORDER BY TRIGGER_NAME"
}

if [[ ! -s "$archive_file" ]]; then
  echo "restore verification failed: archive file missing or empty" >&2
  exit 1
fi

verify_db="hk_verify_$$"
cleanup() {
  local status=$?
  mysql "${MYSQL_AUTH[@]}" -e "DROP DATABASE IF EXISTS \`$verify_db\`" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

mysql "${MYSQL_AUTH[@]}" -e "CREATE DATABASE \`$verify_db\`"
mysql "${MYSQL_AUTH[@]}" "$verify_db" < "$archive_file"

source_rows="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "SELECT COUNT(*) FROM ${schema_ident}.${table_ident}")"
verify_rows="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "SELECT COUNT(*) FROM \`$verify_db\`.${table_ident}")"
source_checksum="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "CHECKSUM TABLE ${schema_ident}.${table_ident}" | cut -f2)"
verify_checksum="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "CHECKSUM TABLE \`$verify_db\`.${table_ident}" | cut -f2)"

if [[ "$source_rows" != "$verify_rows" ]]; then
  echo "restore verification failed: row count mismatch (source $source_rows, restored $verify_rows)" >&2
  exit 1
fi
if [[ "$source_checksum" != "$verify_checksum" ]]; then
  echo "restore verification failed: table checksum mismatch (source $source_checksum, restored $verify_checksum)" >&2
  exit 1
fi

source_triggers="$(trigger_rows "$(sql_quote "$schema")" "$(sql_quote "$table")")"
verify_triggers="$(trigger_rows "$(sql_quote "$verify_db")" "$(sql_quote "$table")")"
if [[ "$source_triggers" != "$verify_triggers" ]]; then
  echo "restore verification failed: trigger mismatch" >&2
  exit 1
fi

echo "restore verification passed: $source_rows rows"
