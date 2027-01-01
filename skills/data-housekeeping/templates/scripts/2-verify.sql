-- housekeeping script: 2-verify
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - 1-archive.sql succeeded and the archive file exists.
--   - The human executor has SELECT on the table.
--   - Restores into a separate temporary table and compares row count and checksum.
--   - No CASCADE; the source table is not modified.
-- Table: {{schema}}.{{table}}
-- Archive file: {{archive_file}}
\set ON_ERROR_STOP on
\set hk_schema '{{schema}}'
\set hk_table '{{table}}'
BEGIN;
SELECT set_config('housekeeping.schema', :'hk_schema', true);
SELECT set_config('housekeeping.table', :'hk_table', true);
CREATE TEMP TABLE housekeeping_verify_restore AS
  SELECT * FROM :"hk_schema".:"hk_table" WITH NO DATA;
\copy housekeeping_verify_restore FROM '{{archive_file}}' WITH (FORMAT csv, HEADER true)
DO $$
DECLARE
  v_schema text := current_setting('housekeeping.schema');
  v_table text := current_setting('housekeeping.table');
  v_source_rows bigint;
  v_restore_rows bigint;
  v_source_hash text;
  v_restore_hash text;
BEGIN
  EXECUTE format(
    'SELECT count(*), md5(coalesce(string_agg(md5(t::text), %L ORDER BY md5(t::text)), %L)) FROM %I.%I t',
    '', '', v_schema, v_table
  ) INTO v_source_rows, v_source_hash;
  EXECUTE format(
    'SELECT count(*), md5(coalesce(string_agg(md5(t::text), %L ORDER BY md5(t::text)), %L)) FROM pg_temp.housekeeping_verify_restore t',
    '', ''
  ) INTO v_restore_rows, v_restore_hash;
  IF v_source_rows <> v_restore_rows THEN
    RAISE EXCEPTION 'restore verification failed: source rows %, restored rows %', v_source_rows, v_restore_rows;
  END IF;
  IF v_source_hash IS DISTINCT FROM v_restore_hash THEN
    RAISE EXCEPTION 'restore verification failed: row checksum mismatch';
  END IF;
  RAISE NOTICE 'restore verification passed: % rows, checksum %', v_source_rows, v_source_hash;
END $$;
COMMIT;
\echo 'verify complete'
