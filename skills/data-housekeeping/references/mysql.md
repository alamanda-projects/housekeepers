# MySQL guide

MySQL 8.0 and newer are supported; MariaDB is not. The queries in this skill are metadata-only: they read information_schema and performance_schema, never table rows.

## 1. Create and verify a minimum MySQL user

Unlike PostgreSQL, MySQL hides all tables from a user without privileges, so the user needs a small set of metadata grants. Table contents stay denied.

```sql
CREATE USER 'housekeepers_ro'@'%' IDENTIFIED BY '<choose a strong password>';
GRANT SHOW VIEW ON *.* TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.table_io_waits_summary_by_table TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_instruments TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_consumers TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_objects TO 'housekeepers_ro'@'%';
GRANT SELECT (CHANNEL_NAME) ON performance_schema.replication_connection_configuration TO 'housekeepers_ro'@'%';
```

Run this as a database administrator, not through the agent. Do not grant `SELECT ON performance_schema.*` or `PROCESS`: either exposes other users' query text.

Before every inventory run, check the connection user with `queries/mysql/privileges.sql`. It returns one row with `role_name`, `is_superuser`, `can_create_database`, `can_create_schema`, counts of visible tables where the user has `SELECT`, `INSERT`, `UPDATE`, `DELETE`, or `DROP` privilege (MySQL uses `DROP` for `TRUNCATE`), `other_privileges`, `is_read_only`, and `applicable_roles`. It matches schema grant patterns the way MySQL does (`app\\_%` covers `app_one`, not `appXone`), matches usernames that contain `@`, quotes, or backslashes exactly, and reads column-level grants too. `other_privileges` lists every grant that is not only metadata or table-content reading (for example `ALTER`, `CREATE`, `DROP`, `INDEX`, `TRIGGER`, `EVENT`, `EXECUTE`, `FILE`, `GRANT OPTION`, or admin privileges); composite privileges are comma-separated. MySQL does not expose the direct grants of roles through `information_schema`, so when `applicable_roles` is not empty (including nested and mandatory roles) the result lists `UNRESOLVED_ROLES` and sets `is_read_only` to 0: if the effective privileges cannot be verified, treat the user as not read-only. The query ends with `SHOW GRANTS`, which shows the flattened effective grants of the current session including active roles; read those lines too. The user is read-only only when `is_read_only` is 1 (and `other_privileges` is empty, `is_superuser`, `can_create_database`, and `can_create_schema` are false, and the write counts are 0).

If the user can write, warn the user, ask for a read-only user, and do not proceed to decisions or scripts with a writable connection.

## 2. Run metadata queries

Store connection credentials in a client defaults file or a named login path, never in a command line, repository file, or output. Read the path from the environment and run from the skill folder (or use its absolute path):

```sh
cat queries/mysql/session.sql queries/mysql/inventory.sql | \
  mysql --defaults-extra-file="$HOUSEKEEPERS_MYSQL_DEFAULTS" \
    --batch --raw --skip-column-names > housekeeping/inventory/2027-01-05.csv
```

`session.sql` sets the session read-only, caps each statement at 30 seconds (`max_execution_time=30000`), and disables the 24-hour information_schema statistics cache (`information_schema_stats_expiry=0`). `inventory.sql` writes the CSV header and rows itself, quoting names that contain commas, double quotes, or spaces; use `--batch --raw --skip-column-names` so the client does not add its own table formatting. The equivalent login-path form uses `--login-path="$HOUSEKEEPERS_MYSQL_LOGIN_PATH"`.

Queries available:

| File | Purpose |
| --- | --- |
| `queries/mysql/tables.sql` | Size, estimates, partitions, and row counters for every visible base table (exact connector query). |
| `queries/mysql/tables-sizes.sql` | Size-only fallback used by the connector when performance_schema privileges are missing. |
| `queries/mysql/database.sql` | Database size, server start time, version, performance_schema flag, and visible user schema count. |
| `queries/mysql/replication.sql` | Replication channel count and `innodb_read_only` for the replica warning. |
| `queries/mysql/inventory.sql` | CSV-shaped inventory with incoming foreign key references and `unknown` view references. |
| `queries/mysql/references.sql` | Detail list of incoming foreign keys. |
| `queries/mysql/privileges.sql` | Checks whether the connected user can write or create objects. |
| `queries/mysql/session.sql` | Session settings: read-only, statement timeout, and statistics expiry. |

Notes:

- The schema scope is every base table visible to the user except `mysql`, `sys`, `information_schema`, and `performance_schema`. Limit schemas with `GRANT` or `exclude_schemas` in the app. The database name in the URL is optional.
- If `information_schema.SCHEMATA` shows only `information_schema` and `performance_schema`, the user has no usable grants; report a permission problem, not "0 tables".
- `DATA_LENGTH + INDEX_LENGTH` is an estimate from `information_schema.TABLES`; `DATA_FREE` (reserved but unused space) is not included, so files on disk can be larger. With the default information_schema cache (24 hours) a newly filled table can keep showing 16 KB; `information_schema_stats_expiry=0` avoids that stale value.
- Database size is the sum of all visible table sizes before `exclude_schemas`. Binary logs, undo, redo, and system schemas are not measurable without `PROCESS`; say so as a limitation.
- Counters `COUNT_READ` and `COUNT_WRITE` come from `performance_schema.table_io_waits_summary_by_table` and are in **rows**, not scans: reading 1,000 rows adds 1,000. `readUnit` and `writeUnit` are `row`.
- Reading an empty table and foreign key checks on the parent table are not recorded. `mysqldump`, `CHECKSUM TABLE`, and `UPDATE`/`DELETE` that look up rows are recorded. Our metadata queries are not recorded.
- A table absent from `table_io_waits_summary_by_table` has not been opened since the server started, so its counters are 0. That is only valid when `performance_schema` is on, `wait/io/table/sql/handler` and `global_instrumentation` are enabled, the table is not disabled in `setup_objects` (the most specific rule wins), and `Performance_schema_table_instances_lost` is 0. Otherwise, or when any performance_schema privilege above is missing, activity is `null` and sizes still remain visible.
- A server restart clears the counters. `startedAt` is `UNIX_TIMESTAMP() - Uptime` from one statement; a changed value means counters restarted at 0.
- `TRUNCATE TABLE`, `RENAME TABLE`, and `DROP` clear a table's counters. `ALTER TABLE` does not, but changes `CREATE_TIME`, so `source_id` is `null` and `CREATE_TIME` is not an identity.
- `stats_reset` and `last_read_at` are empty: MySQL does not record them. `row_estimate` is `TABLE_ROWS`, an estimate. Partitions are merged into the parent table.
- While activity is unavailable, status is `belum cukup data` / `not enough data` no matter how long the snapshot history is; that period is not observation time and does not count after counters return. A short gap up to 24 hours keeps the earlier observation period.
- A replica (`replication_connection_configuration` has a channel, or `@@global.innodb_read_only = 1`) reports `REPLICA_STATS`: counters cover only this server.
- Incoming foreign keys are visible through `information_schema.REFERENTIAL_CONSTRAINTS`, excluding self references. View references are invisible to the minimum user, so the inventory writes `unknown`, never an empty claim.
- MySQL has no materialized views. `TRIGGER` or other objects are not part of the inventory.

## 3. Scripts for a human to run

For MySQL, copy the five templates from `templates/scripts/mysql/` into `housekeeping/scripts/<decision-id>/`. The agent writes them; a human runs them. Never run them from the agent. Credentials come from `--login-path` or `--defaults-extra-file` through an environment variable; never put a password in a command line or script file.

Placeholders to replace:

- `{{decision_id}}`, `{{approved_by}}`, `{{approved_at}}` — from the approved decision record.
- `{{schema}}`, `{{table}}`, `{{quarantine_table}}` — names escaped for a MySQL string literal inside single quotes: double every single quote (`'` becomes `''`) and every backslash (`\` becomes `\\`). Use them only inside `'...'` in the `.sql` files. Do not use these rules for shell quoting.
- `{{schema_shell}}`, `{{table_shell}}` — names escaped for a shell single-quoted string: replace every `'` with `'\''`; leave spaces, `$`, backticks, and backslashes as they are inside single quotes. Use them only inside `'...'` in the `.sh` files.
- `{{schema_ident}}`, `{{table_ident}}`, `{{quarantine_ident}}` — backtick-quoted SQL identifiers with every backtick doubled, for example `` `sales` `` and `` `Orders ARCHIVE` ``. These are for direct identifier positions in `.sql`; the templates build identifiers from variables when they must appear inside dynamic SQL text.
- `{{quarantine_table}}` — quarantine name (normally `<table>__quarantine`), escaped with the SQL string literal rule above.
- `{{quarantine_days}}` — non-negative integer days from `policy.yaml` or the decision (default 30); recorded by `3-quarantine.sql` and enforced by `4-drop.sql`.
- `{{archive_file}}` — absolute archive file path escaped for a shell single-quoted string (same rule as `{{schema_shell}}`); use `archive_location` from `policy.yaml`, never a URL or credential. Ask the owner if `archive_location` is null.

Set `HOUSEKEEPERS_MYSQL_DEFAULTS` to a defaults file path or `HOUSEKEEPERS_MYSQL_LOGIN_PATH` to a login path before running any of the scripts. Example:

```sh
export HOUSEKEEPERS_MYSQL_DEFAULTS=/path/to/housekeeping-client.cnf
bash housekeeping/scripts/2027-01-05-logs.audit_2023/1-archive.sh
bash housekeeping/scripts/2027-01-05-logs.audit_2023/2-verify.sh
mysql --defaults-extra-file="$HOUSEKEEPERS_MYSQL_DEFAULTS" < \
  housekeeping/scripts/2027-01-05-logs.audit_2023/3-quarantine.sql
```

Script behavior:

1. `1-archive.sh` exports the table structure, data, and triggers with `mysqldump --no-tablespaces --single-transaction --triggers` to `{{archive_file}}`. It refuses an existing archive file, creates the archive readable only by its owner (mode 600), refuses an empty dump, and exits non-zero on any failure. If the executor cannot see triggers (no `TRIGGER` privilege and no `ALL PRIVILEGES`), the script stops with a clear error instead of silently leaving triggers out; the archive role needs `SELECT`, `TRIGGER` (for triggers), and access to the archive directory.
2. `2-verify.sh` creates a temporary separate schema, restores the archive there, and compares the row count, `CHECKSUM TABLE` checksum, and table structure (columns, indexes, constraints, and triggers) with the source table. It fails on any mismatch, drops only the temporary schema it created itself, and stops with a non-zero exit code on any failure, including a failure in the middle of a pipeline.
3. `3-quarantine.sql` renames the table to `<table>__quarantine` and stores quarantine metadata in the table comment in one `ALTER TABLE`: decision ID, approver, start time, `quarantine_days`, server start time, and the original comment. It refuses before renaming when activity cannot be measured (same conditions as `4-drop.sql`: `performance_schema` on, table I/O instrument and `global_instrumentation` consumer enabled, `Performance_schema_table_instances_lost` = 0, table not excluded in `setup_objects`). Renaming clears the counters, so the read/write baselines are read afterwards and written into the comment. Wait `quarantine_days` before dropping. Turning counters off temporarily in the middle of a quarantine cannot be detected later: the counters look unchanged when they come back.
4. `4-drop.sql` reads the metadata and refuses when `quarantine_days` has not passed, the table was read, the server restarted, a counter decreased, activity is unavailable, or another table still references it through a foreign key. It turns `foreign_key_checks` on for its own session (`SET SESSION foreign_key_checks = 1`), locks the table (`LOCK TABLES ... WRITE`) together with the `performance_schema.setup_*` tables it reads, rechecks counters, server start time, and activity after the lock, and drops without disabling foreign key checks. For an empty table it says that reads on empty tables are not recorded, so reads during quarantine cannot be detected.
5. `rollback.sql` renames the quarantined table back and restores the original table comment intact. It is safe to run before a successful drop.

Run the `.sql` scripts in the `mysql` client without `--force`, so the first error stops with a non-zero exit code.

## 4. Restore after a drop

When the original table has been dropped, restore it only from the archive file into the target schema:

```sh
mysql --defaults-extra-file="$HOUSEKEEPERS_MYSQL_DEFAULTS" target_schema < \
  /archive/path/sales.orders.sql
```

The archive is a `mysqldump` file containing structure and data. Check the restored table with the same row count and `CHECKSUM TABLE` values recorded in the decision. If the table had foreign keys to other tables, make sure the referenced tables exist before loading; the dump contains the table definition and foreign key constraints.

## 5. Script support and limitations

- Regular base tables are supported, including quoted names with spaces or uppercase letters. Views, partitioned tables, and tables with generated columns should be checked by the custodian before archiving; restore them in a test schema first.
- A table that has outgoing foreign keys is supported by quarantine, drop, and rollback. The drop script refuses when another table still references the quarantined table.
- Table comments are limited to 2,048 characters. If the original comment plus quarantine metadata does not fit, `3-quarantine.sql` refuses without renaming.
- Credentials are never read from a script file or a command line argument. If neither `HOUSEKEEPERS_MYSQL_DEFAULTS` nor `HOUSEKEEPERS_MYSQL_LOGIN_PATH` is set, the archive and verify scripts exit non-zero.
- These limits are deliberate stops, not silent failures: read the error and use a different method or ask for a decision.
