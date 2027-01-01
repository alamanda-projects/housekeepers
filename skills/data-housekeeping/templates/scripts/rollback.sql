-- housekeeping script: rollback
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - 3-quarantine.sql ran and the quarantined table still exists.
--   - The original table name is free.
--   - If the table was already dropped, restore from the archive instead.
--   - Restores the original table name and original comment. No CASCADE.
-- Table: {{schema}}.{{table}}
-- Quarantine name: {{schema}}.{{quarantine_table}}
\set ON_ERROR_STOP on
\set hk_schema '{{schema}}'
\set hk_table '{{table}}'
\set hk_quarantine_table '{{quarantine_table}}'
BEGIN;
SELECT set_config('housekeeping.schema', :'hk_schema', true),
       set_config('housekeeping.table', :'hk_table', true),
       set_config('housekeeping.quarantine_table', :'hk_quarantine_table', true);
DO $$
DECLARE
  v_schema text := current_setting('housekeeping.schema');
  v_table text := current_setting('housekeeping.table');
  v_qtable text := current_setting('housekeeping.quarantine_table');
  v_orig_oid oid;
  v_q_oid oid;
  v_kind "char";
  v_comment text;
  v_meta jsonb;
  v_original_comment text;
BEGIN
  SELECT c.oid INTO v_orig_oid
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = v_schema AND c.relname = v_table
    AND c.relkind IN ('r','p','m');
  SELECT c.oid, c.relkind, obj_description(c.oid, 'pg_class')
    INTO v_q_oid, v_kind, v_comment
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = v_schema AND c.relname = v_qtable
    AND c.relkind IN ('r','p','m');
  IF v_q_oid IS NULL THEN
    IF v_orig_oid IS NOT NULL THEN
      RAISE NOTICE 'table %.% already has the original name; nothing to roll back', v_schema, v_table;
      RETURN;
    END IF;
    RAISE EXCEPTION 'neither %.% nor quarantine table %.% exists', v_schema, v_table, v_schema, v_qtable;
  END IF;
  IF v_orig_oid IS NOT NULL THEN
    RAISE EXCEPTION 'both %.% and quarantine table %.% exist; refusing to guess', v_schema, v_table, v_schema, v_qtable;
  END IF;
  v_original_comment := NULL;
  IF v_comment IS NOT NULL THEN
    BEGIN
      v_meta := v_comment::jsonb;
      v_original_comment := nullif(v_meta->>'original_comment', '');
    EXCEPTION WHEN others THEN
      v_original_comment := v_comment;
    END;
  END IF;
  IF v_kind = 'm' THEN
    EXECUTE format('ALTER MATERIALIZED VIEW %I.%I RENAME TO %I', v_schema, v_qtable, v_table);
    IF v_original_comment IS NULL THEN
      EXECUTE format('COMMENT ON MATERIALIZED VIEW %I.%I IS NULL', v_schema, v_table);
    ELSE
      EXECUTE format('COMMENT ON MATERIALIZED VIEW %I.%I IS %L', v_schema, v_table, v_original_comment);
    END IF;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I RENAME TO %I', v_schema, v_qtable, v_table);
    IF v_original_comment IS NULL THEN
      EXECUTE format('COMMENT ON TABLE %I.%I IS NULL', v_schema, v_table);
    ELSE
      EXECUTE format('COMMENT ON TABLE %I.%I IS %L', v_schema, v_table, v_original_comment);
    END IF;
  END IF;
  RAISE NOTICE 'rolled back quarantine: %.% restored', v_schema, v_table;
END $$;
COMMIT;
\echo 'rollback complete'
