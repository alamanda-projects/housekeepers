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

has_applicable_trigger_grant() {
  local schema_value="$1"
  local table_value="$2"
  local partial_revokes="unreadable"
  local partial_revokes_value
  if partial_revokes_value="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names -e "SELECT @@global.partial_revokes" 2>/dev/null)"; then
    partial_revokes="$(printf '%s' "$partial_revokes_value" | tr -d '[:space:]')"
  fi
  mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names -e "SHOW GRANTS" | \
    awk -v target_schema="$schema_value" -v target_table="$table_value" -v partial_revokes="$partial_revokes" '
      function re_escape(ch) {
        if (index("\\^$.[]()|*+?{}", ch) > 0) return "\\" ch
        return ch
      }
      function schema_pattern_match(pattern, name,    i, len, ch, regex) {
        regex = "^"
        i = 1
        len = length(pattern)
        while (i <= len) {
          ch = substr(pattern, i, 1)
          if (ch == "\\") {
            i++
            if (i <= len) {
              regex = regex re_escape(substr(pattern, i, 1))
              i++
            } else {
              regex = regex "\\\\"
            }
          } else if (ch == "%") {
            regex = regex ".*"
            i++
          } else if (ch == "_") {
            regex = regex "."
            i++
          } else {
            regex = regex re_escape(ch)
            i++
          }
        }
        return (name ~ (regex "$"))
      }
      function parse_object(obj, parts,    i, len, ch, token, count) {
        count = 0
        token = ""
        i = 1
        len = length(obj)
        while (i <= len) {
          ch = substr(obj, i, 1)
          if (ch == "`") {
            i++
            while (i <= len) {
              ch = substr(obj, i, 1)
              if (ch == "`") {
                if (substr(obj, i + 1, 1) == "`") {
                  token = token "`"
                  i += 2
                } else {
                  i++
                  break
                }
              } else {
                token = token ch
                i++
              }
            }
          } else if (ch == ".") {
            parts[++count] = token
            token = ""
            i++
          } else {
            token = token ch
            i++
          }
        }
        parts[++count] = token
        return count
      }
      function has_trigger_priv(privs,    n, i, part, token, upper) {
        n = split(privs, part, ",")
        for (i = 1; i <= n; i++) {
          token = part[i]
          gsub(/^[ \t]+|[ \t]+$/, "", token)
          upper = toupper(token)
          if (upper == "TRIGGER" || upper == "ALL PRIVILEGES" || upper == "ALL") return 1
        }
        return 0
      }
      BEGIN {
        has_revoke = 0
        global_trigger = 0
        exact_schema_trigger = 0
        exact_table_trigger = 0
        pattern_trigger = 0
        schema_matches = 0
      }
      {
        line = $0
        if (substr(line, 1, 7) == "REVOKE ") {
          has_revoke = 1
          next
        }
        if (substr(line, 1, 6) != "GRANT ") next
        on_pos = index(line, " ON ")
        if (on_pos == 0) next
        privs = substr(line, 7, on_pos - 7)
        rest = substr(line, on_pos + 4)
        to_pos = index(rest, " TO ")
        if (to_pos == 0) next
        obj = substr(rest, 1, to_pos - 1)
        count = parse_object(obj, parts)
        if (count < 2) next
        grant_schema = parts[1]
        grant_object = parts[2]
        trigger = has_trigger_priv(privs)
        if (grant_schema == "*" && grant_object == "*") {
          if (trigger) global_trigger = 1
          next
        }
        if (grant_object == "*") {
          if (grant_schema == target_schema) {
            schema_matches++
            if (trigger) exact_schema_trigger = 1
          } else if (schema_pattern_match(grant_schema, target_schema)) {
            schema_matches++
            if (trigger) pattern_trigger = 1
          }
          next
        }
        if (grant_schema == target_schema && grant_object == target_table && trigger) {
          exact_table_trigger = 1
        }
      }
      END {
        if (exact_table_trigger || exact_schema_trigger) exit 0
        if (pattern_trigger && schema_matches == 1 && partial_revokes == "0") exit 0
        if (global_trigger && !has_revoke) exit 0
        exit 1
      }
    '
}

trigger_names="$(mysql "${MYSQL_AUTH[@]}" --batch --raw --skip-column-names \
  -e "SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ${schema_lit} AND EVENT_OBJECT_TABLE = ${table_lit} ORDER BY TRIGGER_NAME")"
if [[ -z "$trigger_names" ]]; then
  if ! has_applicable_trigger_grant "$schema" "$table"; then
    echo "archive refused: cannot verify triggers; the executor needs TRIGGER privilege on $schema.$table (an exact schema or table grant when @@global.partial_revokes is not 0 or cannot be read)" >&2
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
