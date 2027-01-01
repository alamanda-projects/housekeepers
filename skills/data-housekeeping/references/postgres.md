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
PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=30000" \
  psql "$HOUSEKEEPERS_DATABASE_URL" -v ON_ERROR_STOP=1 --csv \
  -f queries/postgres/inventory.sql > housekeeping/inventory/2027-01-05.csv
```

The session is read-only and each statement is capped at 30 seconds. `PGOPTIONS` applies the same settings as `SET default_transaction_read_only = on` and `SET statement_timeout = 30000` without printing anything into the CSV. Use the same `PGOPTIONS` settings when running `queries/postgres/privileges.sql`.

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
- A foreign key from a table to itself (for example a `parent_id` column) is not an incoming reference from another table, so it is excluded from `referenced_by_fk` and from `references.sql`.

## 3. Scripts for a human to run

The agent writes scripts from `templates/scripts/` into `housekeeping/scripts/<decision-id>/`; a human runs them with a role that has the needed privileges. Never run the scripts from the agent. The archive role needs `SELECT` on the table and on sequences owned by it (table ownership covers both), because the structure archive records each owned sequence's last value.

Placeholders to replace:

- `{{decision_id}}`, `{{approved_by}}`, `{{approved_at}}` — from the approved decision record.
- `{{schema}}`, `{{table}}` — raw names inside psql `\set` string literals; double any single quote.
- `{{schema_ident}}`, `{{table_ident}}` — SQL identifiers with double quotes, for example `"sales"` and `"Orders ARCHIVE"`.
- `{{quarantine_table}}`, `{{quarantine_ident}}` — quarantine name (normally `<table>__quarantine`), raw and quoted.
- `{{quarantine_days}}` — non-negative integer number of days from `policy.yaml` or the decision (default 30); recorded by `3-quarantine.sql` and enforced by `4-drop.sql`.
- `{{archive_file}}` — absolute data file path inside single quotes; use `archive_location` from `policy.yaml`, never a URL or credential. Ask the owner if `archive_location` is null.
- `{{archive_schema_file}}` — absolute structure file path inside single quotes; use the same `archive_location` directory as `{{archive_file}}`, for example `<archive_file>.schema.sql`.

Example run:

```sh
mkdir -p /tmp/housekeeping-archive
psql "$HOUSEKEEPERS_SCRIPT_URL" -v ON_ERROR_STOP=1 -f \
  housekeeping/scripts/2027-01-05-logs.audit_2023/1-archive.sql
```

Script behavior:

1. `1-archive.sql` writes two files inside a read-only transaction: structure DDL to `{{archive_schema_file}}` (columns, types, defaults, identity and generated expressions, not-null, primary key/unique/check constraints, extra indexes, table and column comments, and owned sequences with their current position) and data CSV to `{{archive_file}}` with psql `\copy`. The table itself and owned sequences are written without a schema qualifier so they can be restored into a target schema. External objects outside the table — custom types, functions, unowned sequences, referenced tables, and extensions — are written with their full schema name in the structure expressions and are listed in a comment at the top of the structure file and in the script output; extensions are listed by name and schema. Sequences owned by the table (serial and identity columns) are included: serial sequences are recreated with their options and `OWNED BY`, their default and `nextval` references stay unqualified, and every owned sequence has a `setval` that restores the archived last value. Foreign keys are written to a separate `{{archive_schema_file}}.foreign_keys.sql` file and are not part of the structure file.
2. `2-verify.sql` builds the table from the archive structure file alone in a separate temporary schema, loads the archive CSV, then compares row count and an order-independent checksum with the source table. It fails if they differ. It does not copy the source table structure, does not apply the foreign-key file, and does not put the source schema on `search_path`. External objects are resolved explicitly from the schema names written in the archive, so the table and its owned sequences live in the temporary restore schema while custom types, functions, and extension objects must already exist in their named schemas; a missing external object fails verification. Because verification never creates foreign keys, it only takes `ACCESS SHARE` on the source table and never locks referenced tables.
3. `3-quarantine.sql` renames the table to `<table>__quarantine` and stores quarantine metadata in the table comment (`started_at`, `quarantine_days`, read baseline, `stats_reset`, original comment). Wait `quarantine_days` before dropping.
4. `4-drop.sql` reads the quarantine metadata, refuses before `quarantine_days` has elapsed since `started_at`, locks the quarantined table (and all partitions) with `ACCESS EXCLUSIVE`, then rechecks `stats_reset`, reads, and last scan after the lock so no read can slip in before the drop, and finally runs `DROP TABLE` without `CASCADE`. On PostgreSQL 14 it waits briefly for statistics to flush so recent reads are visible.
5. `rollback.sql` renames the quarantined table back and restores its original comment. It is safe to run before a successful drop.

## 4. Restore after a drop

When the original table has been dropped, restore it only from the archive files into the target schema. The table and its owned sequences are written without schema qualifiers, so set `search_path` to the target schema and `pg_catalog` first. External objects stay schema-qualified in the structure file and must exist in their named schemas (for example the custom type, function, or extension schema); a missing object fails clearly instead of being guessed from another schema.

```sql
-- Target schema must exist. Set search_path to it before running the structure file.
SET search_path TO sales, pg_catalog;
\i '/archive/path/sales.orders.schema.sql'

-- Generated columns cannot appear in COPY, so stage the CSV first and insert
-- only the columns that are not stored generated columns. Add OVERRIDING SYSTEM
-- VALUE after the column list when the table has an identity column.
CREATE TEMP TABLE housekeeping_restore AS
  SELECT * FROM orders WITH NO DATA;
\copy housekeeping_restore FROM '/archive/path/sales.orders.csv' WITH (FORMAT csv, HEADER true)
INSERT INTO orders (id, customer_id, amount, created_at)
  SELECT id, customer_id, amount, created_at FROM pg_temp.housekeeping_restore;
DROP TABLE pg_temp.housekeeping_restore;

-- Foreign keys are applied last, only after the data is loaded and only when
-- the referenced tables exist.
\i '/archive/path/sales.orders.schema.sql.foreign_keys.sql'
```

The column list in the `INSERT` contains every column except stored generated columns. With an identity column the statement is `INSERT INTO orders (id, ...) OVERRIDING SYSTEM VALUE SELECT ...`. The owned sequences were recreated and set to their archived values by the structure file, so new rows continue after the last archived value and the restored table does not borrow a sequence from the original schema. Foreign keys are kept out of the structure file and out of `2-verify.sql`: apply them only during a real restore after loading data, when the referenced tables exist, so verification never locks those tables. If the archive output or structure comment lists external objects (custom types, functions, extensions, or sequences not owned by the table), make sure those objects exist in the schema names recorded in the archive. In the same database that is usually already true; for a restore to another database or server, install the extension or recreate the type/function in the same named schema first. The restore test (`2-verify.sql`) resolves those schema-qualified names explicitly, while the table and its owned sequences are rebuilt in the temporary restore schema.

## 5. Script support and limitations

- Table names with spaces, uppercase letters, and other special characters are supported everywhere; `{{schema_ident}}`, `{{table_ident}}`, and `{{quarantine_ident}}` must be properly double-quoted.
- Identity columns (`GENERATED ALWAYS/BY DEFAULT AS IDENTITY`) and stored generated columns are supported by archive and verify. Identity columns keep their values and sequence position; custom identity sequence options (`START`, `INCREMENT`, etc.) are not preserved, and generated column values are recomputed by PostgreSQL on restore. `1-archive.sql` and `2-verify.sql` stop with a clear error for partitioned tables and materialized views, because rebuilding partition bounds or materialized view contents from a file is not implemented.
- `3-quarantine.sql`, `4-drop.sql`, and `rollback.sql` support ordinary and partitioned tables. `4-drop.sql` stops with a clear error for materialized views because PostgreSQL cannot lock a materialized view for the post-lock read check; quarantine and rollback of a materialized view still work, but do not offer a drop script for it.
- Serial columns and other sequences owned by the table are archived and recreated with their last value in the restore schema, so a restore after the table is dropped preserves the numbering without borrowing the original schema's sequence. Sequences not owned by the table, custom types, custom functions, and extension objects are external objects: their full schema-qualified names appear in the structure file and they are listed in the archive output and structure comment, but they are not recreated from the archive. The restore test resolves those explicit names and fails if an external object is missing; the table itself is never written with a schema qualifier.
- Foreign keys are archived separately in `{{archive_schema_file}}.foreign_keys.sql`. `1-archive.sql` leaves them out of the structure file, and `2-verify.sql` never applies them, so verifying a child table does not create foreign keys or lock referenced tables. Apply the file by hand during a real restore, after loading data.
- These limits are deliberate stops, not silent failures: read the error and use a different method or ask for a decision.
