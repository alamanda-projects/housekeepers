# PostgreSQL guide

PostgreSQL 14 and newer are supported. The queries in this skill are metadata-only: they read catalogs and statistics, never table rows.

## 1. Create and verify a read-only user

A user with no grants is enough for metadata. PostgreSQL allows connecting by default, and the catalog/statistics views are readable; selecting table contents is denied.

```sql
CREATE ROLE housekeepers_ro LOGIN PASSWORD '<choose a strong password>';
-- No GRANT SELECT is needed or wanted.
```

Run this as a database administrator, not through the agent. If the database has default privileges that grant table access, revoke them for this role.

Before every inventory run, check the connection user with `queries/postgres/privileges.sql`. It returns one row with `role_name`, `is_superuser`, `can_create_database`, `can_create_schema`, and counts of tables where the role has `SELECT`, `INSERT`, `UPDATE`, `DELETE`, or `TRUNCATE` privilege. The user is read-only only when `is_superuser`, `can_create_database`, and `can_create_schema` are false and all write counts (`insert_tables`, `update_tables`, `delete_tables`, `truncate_tables`) are 0. `select_tables` may be greater than 0 for a role that can read rows; archive scripts need a separate human role, but inventory should use a role without table SELECT where possible.

If the user can write, warn the user, ask for a read-only user, and do not proceed to decisions or scripts with a writable connection.

## 2. Run metadata queries

Read the connection URL from the environment; never write it into `housekeeping/`, a report, or output. Run from the skill folder (or use its absolute path):

```sh
psql "$HOUSEKEEPERS_DATABASE_URL" -v ON_ERROR_STOP=1 --csv \
  -f queries/postgres/inventory.sql > housekeeping/inventory/2027-01-05.csv
```

Queries available:

| File | Purpose |
| --- | --- |
| `queries/postgres/tables.sql` | Size, estimates, counters, and last read for every table, partitioned table, and materialized view (exact contract query). |
| `queries/postgres/database.sql` | Database size, stats reset time, server start time, recovery status, and version. |
| `queries/postgres/inventory.sql` | `tables.sql` fields plus incoming FK and view references, shaped for the inventory CSV. |
| `queries/postgres/references.sql` | Detail list of incoming foreign keys and dependent views/matviews. |
| `queries/postgres/privileges.sql` | Checks whether the connected role can write or create objects. |

Use `psql --csv` or any client that returns CSV. Create one file per check named `housekeeping/inventory/<YYYY-MM-DD>.csv`. Compare with earlier files for `observed_since` and read deltas.

Notes:

- PostgreSQL 14 has no `last_seq_scan`/`last_idx_scan`; `last_read_at` is null there. Derive read activity from counter changes between inventory files.
- `stats_reset` can be null: never reset or unknown. A null `row_estimate` means never analyzed or unknown; never write 0.
- Counters include scans from applications, `pg_dump`, FK checks, and `UPDATE` lookups. This may make a table look busier, not quieter.
- On a replica (`pg_is_in_recovery()` true), statistics reflect only reads on that replica. Mention this limit.
- Partitioned tables are reported once under the parent; child sizes are summed. `source_id` is the table OID; a change means the table was recreated.
- `pg_class.relowner` is the database object owner/custodian, not the business data owner. Data owner and steward come from `register.yaml` only.
- Incoming FK/view references are in `referenced_by_fk` and `referenced_by_view`; jobs and external consumers are not visible in metadata, so ask and record them as unknown if not provided.

## 3. Scripts for a human to run

The agent writes scripts from `templates/scripts/` into `housekeeping/scripts/<decision-id>/`; a human runs them with a role that has the needed privileges. Never run the scripts from the agent.

Placeholders to replace:

- `{{decision_id}}`, `{{approved_by}}`, `{{approved_at}}` — from the approved decision record.
- `{{schema}}`, `{{table}}` — raw names inside psql `\set` string literals; double any single quote.
- `{{schema_ident}}`, `{{table_ident}}` — SQL identifiers with double quotes, for example `"sales"` and `"Orders ARCHIVE"`.
- `{{quarantine_table}}`, `{{quarantine_ident}}` — quarantine name (normally `<table>__quarantine`), raw and quoted.
- `{{archive_file}}` — absolute path inside single quotes; use `archive_location` from `policy.yaml`, never a URL or credential. Ask the owner if `archive_location` is null.

Example run:

```sh
mkdir -p /tmp/housekeeping-archive
psql "$HOUSEKEEPERS_SCRIPT_URL" -v ON_ERROR_STOP=1 -f \
  housekeeping/scripts/2027-01-05-logs.audit_2023/1-archive.sql
```

Script behavior:

1. `1-archive.sql` exports the table to CSV with psql `\copy` inside a read-only transaction.
2. `2-verify.sql` loads the CSV into a separate temporary table and compares row count and checksum. It fails if they differ.
3. `3-quarantine.sql` renames the table to `<table>__quarantine` and stores quarantine metadata in the table comment (`started_at`, read baseline, `stats_reset`, original comment). Wait `quarantine_days` before dropping.
4. `4-drop.sql` reads the quarantine metadata, refuses if statistics were reset or if reads increased / a last scan happened after quarantine started, then runs `DROP TABLE` or `DROP MATERIALIZED VIEW` without `CASCADE`. On PostgreSQL 14 it waits briefly for statistics to flush so recent reads are visible.
5. `rollback.sql` renames the quarantined table back and restores its original comment. It is safe to run before a successful drop.

If a script fails, stop and report the exact error to the user; do not edit or bypass the safety check. The scripts were tested with `psql` on PostgreSQL 14 and 16.
