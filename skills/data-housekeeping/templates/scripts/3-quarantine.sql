-- housekeeping script: 3-quarantine
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - Decision status is approved.
--   - 1-archive.sql and 2-verify.sql succeeded.
--   - The table still exists under its original name and the quarantine name is free.
--   - quarantine_days is the policy/decision value (default 30) and is recorded
--     in the quarantine metadata; 4-drop.sql refuses until it has elapsed.
--   - Renames the table and records quarantine metadata in its comment. No CASCADE.
-- Table: {{schema}}.{{table}}
-- Quarantine name: {{schema}}.{{quarantine_table}}
-- Quarantine days: {{quarantine_days}}
\set ON_ERROR_STOP on
\set hk_schema '{{schema}}'
\set hk_table '{{table}}'
\set hk_quarantine_table '{{quarantine_table}}'
\set hk_decision_id '{{decision_id}}'
\set hk_quarantine_days '{{quarantine_days}}'
BEGIN;
SELECT set_config('housekeeping.schema', :'hk_schema', true),
       set_config('housekeeping.table', :'hk_table', true),
       set_config('housekeeping.quarantine_table', :'hk_quarantine_table', true),
       set_config('housekeeping.decision_id', :'hk_decision_id', true),
       set_config('housekeeping.quarantine_days', :'hk_quarantine_days', true);
DO $$
DECLARE
  v_schema text := current_setting('housekeeping.schema');
  v_table text := current_setting('housekeeping.table');
  v_qtable text := current_setting('housekeeping.quarantine_table');
  v_decision text := current_setting('housekeeping.decision_id');
  v_quarantine_days_text text := current_setting('housekeeping.quarantine_days');
  v_quarantine_days int;
  v_oid oid;
  v_kind "char";
  v_original_comment text;
  v_reads bigint;
  v_stats_reset timestamptz;
  v_meta jsonb;
BEGIN
  IF v_quarantine_days_text !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'quarantine_days must be a non-negative integer, got %', v_quarantine_days_text;
  END IF;
  v_quarantine_days := v_quarantine_days_text::int;
  SELECT c.oid, c.relkind, obj_description(c.oid, 'pg_class')
    INTO v_oid, v_kind, v_original_comment
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = v_schema AND c.relname = v_table
    AND c.relkind IN ('r','p','m');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'table %.% not found', v_schema, v_table;
  END IF;
  IF to_regclass(format('%I.%I', v_schema, v_qtable)) IS NOT NULL THEN
    RAISE EXCEPTION 'quarantine table %.% already exists', v_schema, v_qtable;
  END IF;
  SELECT coalesce(sum(coalesce(s.seq_scan,0) + coalesce(s.idx_scan,0)), 0)
    INTO v_reads
  FROM (
    SELECT relid FROM pg_partition_tree(v_oid)
    UNION SELECT v_oid
  ) t
  LEFT JOIN pg_stat_user_tables s ON s.relid = t.relid;
  v_reads := coalesce(v_reads, 0);
  SELECT stats_reset INTO v_stats_reset
  FROM pg_stat_database WHERE datname = current_database();
  v_meta := jsonb_build_object(
    'decision_id', v_decision,
    'started_at', now(),
    'quarantine_days', v_quarantine_days,
    'reads_baseline', v_reads,
    'stats_reset', v_stats_reset,
    'original_comment', v_original_comment
  );
  IF v_kind = 'm' THEN
    EXECUTE format('ALTER MATERIALIZED VIEW %I.%I RENAME TO %I', v_schema, v_table, v_qtable);
    EXECUTE format('COMMENT ON MATERIALIZED VIEW %I.%I IS %L', v_schema, v_qtable, v_meta::text);
  ELSE
    EXECUTE format('ALTER TABLE %I.%I RENAME TO %I', v_schema, v_table, v_qtable);
    EXECUTE format('COMMENT ON TABLE %I.%I IS %L', v_schema, v_qtable, v_meta::text);
  END IF;
  RAISE NOTICE 'quarantined %.% as %.% at %', v_schema, v_table, v_schema, v_qtable, now();
END $$;
COMMIT;
\echo 'quarantine complete'
