-- housekeeping script: 2-verify
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - 1-archive.sql succeeded and both archive files exist (structure and data).
--   - The human executor has SELECT on the table and can create a temporary schema.
--   - Rebuilds the table from the archive structure alone in a separate temporary
--     schema, loads the archive data, and compares row count and checksum. The
--     original schema is not on search_path; external objects are resolved by the
--     full schema names recorded in the archive while the table and its owned
--     sequences are recreated in the temporary restore schema.
--   - Foreign keys live in the separate archive file and are not applied here, so
--     verification never locks referenced tables beyond AccessShare.
--   - Regular tables only; partitioned tables and materialized views stop with a
--     clear error (see references/postgres.md).
--   - No CASCADE; the source table is not modified.
-- Table: {{schema}}.{{table}}
-- Archive file: {{archive_file}}
-- Archive structure: {{archive_schema_file}}
\set ON_ERROR_STOP on
\set hk_schema '{{schema}}'
\set hk_table '{{table}}'
\set hk_archive_file '{{archive_file}}'
\set hk_archive_schema_file '{{archive_schema_file}}'
BEGIN;
SELECT set_config('housekeeping.schema', :'hk_schema', true),
       set_config('housekeeping.table', :'hk_table', true),
       set_config('housekeeping.archive_file', :'hk_archive_file', true);
DO $$
DECLARE
  v_schema text := current_setting('housekeeping.schema');
  v_table text := current_setting('housekeeping.table');
  v_kind "char";
BEGIN
  SELECT c.relkind INTO v_kind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = v_schema AND c.relname = v_table
    AND c.relkind IN ('r','p','m');
  IF v_kind IS NULL THEN
    RAISE EXCEPTION 'table %.% not found', v_schema, v_table;
  END IF;
  IF v_kind = 'p' THEN
    RAISE EXCEPTION 'partitioned table %.% is not supported by 2-verify.sql: restore builds a single regular table from the archive; see references/postgres.md', v_schema, v_table;
  END IF;
  IF v_kind = 'm' THEN
    RAISE EXCEPTION 'materialized view %.% is not supported by 2-verify.sql: materialized view contents cannot be restored from a CSV archive; see references/postgres.md', v_schema, v_table;
  END IF;
END $$;
DO $$
DECLARE
  v_schema text := current_setting('housekeeping.schema');
  v_restore_schema text := 'housekeeping_verify_' || pg_backend_pid();
BEGIN
  EXECUTE format('CREATE SCHEMA %I', v_restore_schema);
  PERFORM set_config('housekeeping.restore_schema', v_restore_schema, true);
  -- The original schema is deliberately not on search_path: the restore test
  -- must rebuild from the archive alone and never silently resolve types,
  -- functions, sequences, or tables from the source schema.
  PERFORM set_config('search_path',
    quote_ident(v_restore_schema) || ', pg_catalog', true);
END $$;
\i '{{archive_schema_file}}'
CREATE TEMP TABLE housekeeping_verify_restore AS
  SELECT * FROM {{table_ident}} WITH NO DATA;
\copy housekeeping_verify_restore FROM '{{archive_file}}' WITH (FORMAT csv, HEADER true)
DO $$
DECLARE
  v_schema text := current_setting('housekeeping.schema');
  v_restore_schema text := current_setting('housekeeping.restore_schema');
  v_table text := current_setting('housekeeping.table');
  v_cols text;
  v_has_identity boolean;
  v_source_rows bigint;
  v_restore_rows bigint;
  v_source_hash text;
  v_restore_hash text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum),
         coalesce(bool_or(attidentity <> ''), false)
    INTO v_cols, v_has_identity
  FROM pg_attribute
  WHERE attrelid = format('%I.%I', v_restore_schema, v_table)::regclass
    AND attnum > 0 AND NOT attisdropped AND attgenerated = '';
  IF v_cols IS NULL THEN
    RAISE EXCEPTION 'restore verification failed: restored table has no insertable columns';
  END IF;
  EXECUTE format(
    'INSERT INTO %I.%I (%s)%s SELECT %s FROM pg_temp.housekeeping_verify_restore',
    v_restore_schema, v_table, v_cols,
    CASE WHEN v_has_identity THEN ' OVERRIDING SYSTEM VALUE' ELSE '' END,
    v_cols
  );
  EXECUTE format(
    'SELECT count(*), coalesce(sum((''x'' || substr(md5(t::text), 1, 16))::bit(64)::bigint::numeric), 0)::text || '':'' || coalesce(sum((''x'' || substr(md5(t::text), 17, 16))::bit(64)::bigint::numeric), 0)::text FROM %I.%I t',
    v_schema, v_table
  ) INTO v_source_rows, v_source_hash;
  EXECUTE format(
    'SELECT count(*), coalesce(sum((''x'' || substr(md5(t::text), 1, 16))::bit(64)::bigint::numeric), 0)::text || '':'' || coalesce(sum((''x'' || substr(md5(t::text), 17, 16))::bit(64)::bigint::numeric), 0)::text FROM %I.%I t',
    v_restore_schema, v_table
  ) INTO v_restore_rows, v_restore_hash;
  IF v_source_rows <> v_restore_rows THEN
    RAISE EXCEPTION 'restore verification failed: source rows %, restored rows %', v_source_rows, v_restore_rows;
  END IF;
  IF v_source_hash IS DISTINCT FROM v_restore_hash THEN
    RAISE EXCEPTION 'restore verification failed: row checksum mismatch';
  END IF;
  RAISE NOTICE 'restore verification passed: % rows, checksum %', v_source_rows, v_source_hash;
  EXECUTE format('DROP TABLE %I.%I', v_restore_schema, v_table);
  EXECUTE format('DROP SCHEMA %I', v_restore_schema);
END $$;
COMMIT;
\echo 'verify complete'
