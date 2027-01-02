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
schema_lit="$(sql_quote "$schema")"
table_lit="$(sql_quote "$table")"

structure_rows() {
  local schema_value="$1"
  local table_value="$2"
  local part="$3"
  local sql
  case "$part" in
    columns)
      sql="SELECT CONCAT_WS('|', COLUMN_NAME, ORDINAL_POSITION, COALESCE(COLUMN_DEFAULT, '<NULL>'), IS_NULLABLE, DATA_TYPE, COLUMN_TYPE, COALESCE(CHARACTER_SET_NAME, '<NULL>'), COALESCE(COLLATION_NAME, '<NULL>'), COALESCE(CAST(NUMERIC_PRECISION AS CHAR), '<NULL>'), COALESCE(CAST(NUMERIC_SCALE AS CHAR), '<NULL>'), COALESCE(CAST(DATETIME_PRECISION AS CHAR), '<NULL>'), COLUMN_KEY, EXTRA, COALESCE(GENERATION_EXPRESSION, '<NULL>'), COALESCE(COLUMN_COMMENT, '<NULL>')) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ${schema_value} AND TABLE_NAME = ${table_value} ORDER BY ORDINAL_POSITION"
      ;;
    indexes)
      sql="SELECT CONCAT_WS('|', INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COALESCE(COLUMN_NAME, '<NULL>'), COALESCE(CAST(SUB_PART AS CHAR), '<NULL>'), COALESCE(COLLATION, '<NULL>'), NULLABLE, INDEX_TYPE, COALESCE(EXPRESSION, '<NULL>'), COALESCE(IS_VISIBLE, '<NULL>')) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ${schema_value} AND TABLE_NAME = ${table_value} ORDER BY INDEX_NAME, SEQ_IN_INDEX"
      ;;
    constraints)
      sql="SELECT CONCAT_WS('|', 'constraint', CONSTRAINT_NAME, CONSTRAINT_TYPE) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ${schema_value} AND TABLE_NAME = ${table_value} UNION ALL SELECT CONCAT_WS('|', 'key', CONSTRAINT_NAME, ORDINAL_POSITION, COLUMN_NAME, COALESCE(REFERENCED_TABLE_NAME, '<NULL>'), COALESCE(REFERENCED_COLUMN_NAME, '<NULL>')) FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ${schema_value} AND TABLE_NAME = ${table_value} UNION ALL SELECT CONCAT_WS('|', 'fk', CONSTRAINT_NAME, UNIQUE_CONSTRAINT_NAME, MATCH_OPTION, UPDATE_RULE, DELETE_RULE, REFERENCED_TABLE_NAME) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ${schema_value} AND TABLE_NAME = ${table_value} ORDER BY 1"
      ;;
    triggers)
      sql="SELECT CONCAT_WS('|', TRIGGER_NAME, EVENT_MANIPULATION, EVENT_OBJECT_TABLE, ACTION_ORDER, COALESCE(ACTION_CONDITION, '<NULL>'), ACTION_STATEMENT, ACTION_ORIENTATION, ACTION_TIMING, SQL_MODE) FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ${schema_value} AND EVENT_OBJECT_TABLE = ${table_value} ORDER BY TRIGGER_NAME"
      ;;
  esac
  mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names -e "$sql"
}

check_checksum() {
  local label="$1"
  local value="$2"
  local trimmed="${value//[[:space:]]/}"
  if [[ -z "$trimmed" || "${trimmed^^}" == "NULL" ]]; then
    echo "restore verification failed: $label checksum is empty or NULL" >&2
    exit 1
  fi
}

if [[ ! -s "$archive_file" ]]; then
  echo "restore verification failed: archive file missing or empty" >&2
  exit 1
fi

verify_db="hk_verify_$$"
verify_db_lit="$(sql_quote "$verify_db")"
created=0
cleanup() {
  local status=$?
  if [[ "$created" == 1 ]]; then
    mysql "${MYSQL_AUTH[@]}" -e "DROP DATABASE IF EXISTS \`$verify_db\`" >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT

existing="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ${verify_db_lit}")"
if [[ "$existing" != "0" ]]; then
  echo "restore verification failed: temporary schema $verify_db already exists" >&2
  exit 1
fi
mysql "${MYSQL_AUTH[@]}" -e "CREATE DATABASE \`$verify_db\`"
created=1
mysql "${MYSQL_AUTH[@]}" "$verify_db" < "$archive_file"

source_rows="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "SELECT COUNT(*) FROM ${schema_ident}.${table_ident}")"
verify_rows="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "SELECT COUNT(*) FROM \`$verify_db\`.${table_ident}")"
source_checksum="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "CHECKSUM TABLE ${schema_ident}.${table_ident}" | cut -f2)"
verify_checksum="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "CHECKSUM TABLE \`$verify_db\`.${table_ident}" | cut -f2)"
check_checksum source "$source_checksum"
check_checksum restored "$verify_checksum"

if [[ "$source_rows" != "$verify_rows" ]]; then
  echo "restore verification failed: row count mismatch (source $source_rows, restored $verify_rows)" >&2
  exit 1
fi
if [[ "$source_checksum" != "$verify_checksum" ]]; then
  echo "restore verification failed: table checksum mismatch (source $source_checksum, restored $verify_checksum)" >&2
  exit 1
fi

for part in columns indexes constraints triggers; do
  source_structure="$(structure_rows "$schema_lit" "$table_lit" "$part")"
  verify_structure="$(structure_rows "$verify_db_lit" "$table_lit" "$part")"
  if [[ "$source_structure" != "$verify_structure" ]]; then
    echo "restore verification failed: structure mismatch in $part" >&2
    exit 1
  fi
done

echo "restore verification passed: $source_rows rows"
