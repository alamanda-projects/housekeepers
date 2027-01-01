-- housekeeping script: 4-drop
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - Decision status is approved (dispose), or archive with a passed restore test.
--   - 3-quarantine.sql ran at least quarantine_days ago.
--   - No reads may happen during quarantine; this script stops if reads increased.
--   - The human executor has DROP privilege on the quarantined table.
--   - Never uses CASCADE.
-- Quarantined table: {{schema}}.{{quarantine_table}}
\set ON_ERROR_STOP on
\set hk_schema '{{schema}}'
\set hk_quarantine_table '{{quarantine_table}}'
BEGIN;
SELECT set_config('housekeeping.schema', :'hk_schema', true),
       set_config('housekeeping.quarantine_table', :'hk_quarantine_table', true);
DO $$
DECLARE
  v_schema text := current_setting('housekeeping.schema');
  v_qtable text := current_setting('housekeeping.quarantine_table');
  v_oid oid;
  v_kind "char";
  v_comment text;
  v_meta jsonb;
  v_baseline bigint;
  v_current bigint;
  v_started timestamptz;
  v_recorded_reset timestamptz;
  v_current_reset timestamptz;
  v_last_read timestamptz;
BEGIN
  SELECT c.oid, c.relkind, obj_description(c.oid, 'pg_class')
    INTO v_oid, v_kind, v_comment
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = v_schema AND c.relname = v_qtable
    AND c.relkind IN ('r','p','m');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'quarantine table %.% not found', v_schema, v_qtable;
  END IF;
  IF v_comment IS NULL OR left(v_comment, 1) <> '{' THEN
    RAISE EXCEPTION 'quarantine metadata missing on %.%; run 3-quarantine.sql first', v_schema, v_qtable;
  END IF;
  BEGIN
    v_meta := v_comment::jsonb;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'quarantine metadata is not valid JSON on %.%', v_schema, v_qtable;
  END;
  IF NOT (v_meta ? 'reads_baseline') OR NOT (v_meta ? 'started_at') THEN
    RAISE EXCEPTION 'quarantine metadata incomplete on %.%', v_schema, v_qtable;
  END IF;
  v_baseline := (v_meta->>'reads_baseline')::bigint;
  v_started := (v_meta->>'started_at')::timestamptz;
  v_recorded_reset := nullif(v_meta->>'stats_reset', '')::timestamptz;
  PERFORM pg_sleep(1);
  PERFORM pg_stat_clear_snapshot();
  SELECT stats_reset INTO v_current_reset
  FROM pg_stat_database WHERE datname = current_database();
  IF v_recorded_reset IS DISTINCT FROM v_current_reset THEN
    RAISE EXCEPTION 'statistics were reset during quarantine; cannot verify reads, refusing to drop %.%', v_schema, v_qtable;
  END IF;
  SELECT coalesce(sum(coalesce(s.seq_scan,0) + coalesce(s.idx_scan,0)), 0)
    INTO v_current
  FROM (
    SELECT relid FROM pg_partition_tree(v_oid)
    UNION SELECT v_oid
  ) t
  LEFT JOIN pg_stat_user_tables s ON s.relid = t.relid;
  IF v_current > v_baseline THEN
    RAISE EXCEPTION 'table %.% was read during quarantine (% scans vs baseline %); refusing to drop', v_schema, v_qtable, v_current, v_baseline;
  END IF;
  SELECT max(greatest((to_jsonb(s)->>'last_seq_scan')::timestamptz, (to_jsonb(s)->>'last_idx_scan')::timestamptz))
    INTO v_last_read
  FROM (
    SELECT relid FROM pg_partition_tree(v_oid)
    UNION SELECT v_oid
  ) t
  JOIN pg_stat_user_tables s ON s.relid = t.relid;
  IF v_last_read IS NOT NULL AND v_last_read >= v_started THEN
    RAISE EXCEPTION 'table %.% has a scan at % after quarantine started at %; refusing to drop', v_schema, v_qtable, v_last_read, v_started;
  END IF;
  IF v_kind = 'm' THEN
    EXECUTE format('DROP MATERIALIZED VIEW %I.%I', v_schema, v_qtable);
  ELSE
    EXECUTE format('DROP TABLE %I.%I', v_schema, v_qtable);
  END IF;
  RAISE NOTICE 'dropped %.% (decision %)', v_schema, v_qtable, coalesce(v_meta->>'decision_id', 'unknown');
END $$;
COMMIT;
\echo 'drop complete'
