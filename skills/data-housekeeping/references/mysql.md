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

`session.sql` sets the session read-only, caps each statement at 30 seconds (`max_execution_time=30000`), disables the 24-hour information_schema statistics cache (`information_schema_stats_expiry=0`), and raises `group_concat_max_len` so long foreign-key reference lists are not truncated. `inventory.sql` writes the CSV header and rows itself, quoting names that contain commas, double quotes, or spaces; use `--batch --raw --skip-column-names` so the client does not add its own table formatting. The equivalent login-path form uses `--login-path="$HOUSEKEEPERS_MYSQL_LOGIN_PATH"`.

If `inventory.sql` is rejected because the user lacks a `performance_schema` privilege (for example `SELECT command denied` on `table_io_waits_summary_by_table`, `setup_instruments`, `setup_consumers`, or `setup_objects`), do not broaden the grant to `SELECT ON performance_schema.*` or `PROCESS`. Ask the database administrator for the specific `SELECT` grants listed in section 1. If the grants are not available, collect sizes only with `queries/mysql/tables-sizes.sql` (and foreign keys with `queries/mysql/references.sql` if allowed), leave `reads_total`, `writes_total`, and `last_read_at` empty/`null`, and state in the report that activity is unavailable, never zero.

### TLS with the mysql client

The `mysql` and `mysqldump` clients read TLS settings from the same defaults file or login path used for credentials. Put the TLS options in the defaults file (keep the file readable only by the human executor, mode 600) or pass them as options without any password on the command line:

```ini
[client]
host=10.0.0.5
port=3306
user=housekeepers_ro
password=<from the password manager, never committed>
ssl-mode=VERIFY_IDENTITY
ssl-ca=/path/to/ca.pem
```

`ssl-mode=VERIFY_IDENTITY` checks the server certificate and host name; use `ssl-mode=VERIFY_CA` to verify only the CA, or `ssl-mode=REQUIRED` for a private test server with a self-signed certificate where identity verification is not possible. `ssl-mode=DISABLED` turns TLS off. The server must have TLS enabled (`have_ssl` or `require_secure_transport` as configured by the DBA). For the application connector, the equivalent TLS setting is the URL-encoded `ssl` JSON query parameter in `.env`; the README and `.env.example` show the tested encoded forms.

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

### Privileges needed by the human running the scripts

The executor is a human role, separate from the read-only inventory user. Grant it only these privileges in one schema (shown as `sales`; replace it with the schema that holds the table). MySQL cannot grant `LOCK TABLES` on a single table (error 1144), so it is granted on the schema.

```sql
CREATE USER 'housekeeping_exec'@'%' IDENTIFIED BY '<choose a strong password>';
GRANT SELECT, INSERT, ALTER, CREATE, DROP, REFERENCES, TRIGGER, LOCK TABLES ON `sales`.* TO 'housekeeping_exec'@'%';
GRANT SELECT, INSERT, ALTER, CREATE, DROP, REFERENCES, TRIGGER, LOCK TABLES ON `hk_verify_%`.* TO 'housekeeping_exec'@'%';
GRANT SELECT ON performance_schema.table_io_waits_summary_by_table TO 'housekeeping_exec'@'%';
GRANT SELECT ON performance_schema.setup_instruments TO 'housekeeping_exec'@'%';
GRANT SELECT ON performance_schema.setup_consumers TO 'housekeeping_exec'@'%';
GRANT SELECT ON performance_schema.setup_objects TO 'housekeeping_exec'@'%';
GRANT SELECT ON performance_schema.global_status TO 'housekeeping_exec'@'%';
GRANT LOCK TABLES ON performance_schema.* TO 'housekeeping_exec'@'%';
```

What each script needs from that set:

- `1-archive.sh`: `SELECT` on the table and `TRIGGER` that applies to the archived table (to see and dump triggers; a grant on another schema is not enough), plus write access to the archive directory. When `@@global.partial_revokes` is not 0 or cannot be read, grant `TRIGGER` on the exact schema or table, not through a database name pattern: MySQL matches patterns literally in that mode, so the script refuses pattern grants.
- `2-verify.sh`: `SELECT` on the source table, and `SELECT`, `INSERT`, `ALTER`, `CREATE`, `DROP`, `REFERENCES`, `TRIGGER`, and `LOCK TABLES` on the temporary `hk_verify_%` schema (the dump restores structure, data, indexes, foreign keys, and triggers, and uses `LOCK TABLES` and `ALTER TABLE ... DISABLE KEYS`). If the archived table has triggers, the dump contains their `DEFINER`; restoring them also needs the version-specific dynamic privilege for setting a definer and `SYSTEM_USER` on `*.*` (see below) and must satisfy the server's binary-logging rule for triggers. Without them, `2-verify.sh` stops instead of skipping triggers.
- `3-quarantine.sql`: `SELECT`, `ALTER`, `DROP` on the original table name and `CREATE`, `INSERT` on the quarantine name (`ALTER TABLE ... RENAME TO` needs all four), plus `SELECT` on the metadata views and on `performance_schema.table_io_waits_summary_by_table`, `performance_schema.setup_instruments`, `performance_schema.setup_consumers`, `performance_schema.setup_objects`, and `performance_schema.global_status`. Grant them on the schema as shown.
- `4-drop.sql`: `SELECT`, `DROP`, and `LOCK TABLES` on the table's schema, plus `SELECT` on the `performance_schema` tables above and `LOCK TABLES` on `performance_schema` (MySQL requires schema-level grants for `LOCK TABLES`). Keep `foreign_key_checks` enabled; the script sets it to 1 for its own session.
- `rollback.sql`: `SELECT`, `ALTER`, `DROP`, `CREATE`, and `INSERT` on the table's schema (the rename runs in the opposite direction and restores the original comment).

When the archived table has triggers, also grant the dynamic privilege that matches the server version so `2-verify.sh` can restore their `DEFINER`:

```sql
-- MySQL 8.0
GRANT SET_USER_ID, SYSTEM_USER ON *.* TO 'housekeeping_exec'@'%';
-- MySQL 8.4 (SET_USER_ID was removed in 8.4)
GRANT SET_ANY_DEFINER, SYSTEM_USER ON *.* TO 'housekeeping_exec'@'%';
```

MySQL 8.4 rejects `SET_USER_ID` when you try to grant it.

Never grant `SELECT ON performance_schema.*`, `PROCESS`, or `UPDATE`/`DELETE` on the table; ask for a separate account if another task needs them. The agent does not run these scripts.

Set `HOUSEKEEPERS_MYSQL_DEFAULTS` to a defaults file path or `HOUSEKEEPERS_MYSQL_LOGIN_PATH` to a login path before running any of the scripts. Example:

```sh
export HOUSEKEEPERS_MYSQL_DEFAULTS=/path/to/housekeeping-client.cnf
bash housekeeping/scripts/2027-01-05-logs.audit_2023/1-archive.sh
bash housekeeping/scripts/2027-01-05-logs.audit_2023/2-verify.sh
mysql --defaults-extra-file="$HOUSEKEEPERS_MYSQL_DEFAULTS" < \
  housekeeping/scripts/2027-01-05-logs.audit_2023/3-quarantine.sql
```

Script behavior:

1. `1-archive.sh` exports the table structure, data, and triggers with `mysqldump --no-tablespaces --single-transaction --triggers` to `{{archive_file}}`. It refuses an existing archive file, creates the archive readable only by its owner (mode 600), refuses an empty dump, and exits non-zero on any failure. It checks that the executor's `TRIGGER` privilege applies to the archived table (a grant on another schema is refused); if it cannot verify that, the script stops with a clear error instead of silently leaving triggers out. It also reads `@@global.partial_revokes` and, when that value is not 0 or cannot be read, refuses `TRIGGER` grants given through a database name pattern (such as `app%`), accepting grants on an exact schema or table. The archive role needs `SELECT`, applicable `TRIGGER`, and access to the archive directory.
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

- Regular base tables, partitioned tables, and tables with generated columns are supported by all five scripts (tested on MySQL 8.0 and 8.4); tables with triggers are archived and verified too. Quoted names with spaces, quotes, backticks, backslashes, dollar signs, and uppercase letters are supported. Views are not supported: the scripts treat only base tables and refuse a non-base table.
- A table that has outgoing foreign keys is supported by quarantine, drop, and rollback. The drop script refuses when another table still references the quarantined table.
- Table comments are limited to 2,048 characters. If the original comment plus quarantine metadata does not fit, `3-quarantine.sql` refuses without renaming.
- Credentials are never read from a script file or a command line argument. If neither `HOUSEKEEPERS_MYSQL_DEFAULTS` nor `HOUSEKEEPERS_MYSQL_LOGIN_PATH` is set, the archive and verify scripts exit non-zero.
- These limits are deliberate stops, not silent failures: read the error and use a different method or ask for a decision.
