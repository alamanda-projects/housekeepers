-- housekeeping script: 4-drop
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - Decision status is approved (dispose), or archive with a passed restore test.
--   - 3-quarantine.sql ran at least quarantine_days ago (the value recorded by
--     3-quarantine.sql from the policy/decision).
--   - No reads may happen during quarantine; this script locks the table, then
--     rechecks reads after locking and stops if reads increased or a scan occurred.
--   - The human executor has DROP privilege on the quarantined table.
--   - Materialized views are not supported because they cannot be locked for this
--     final check; the script stops with an explicit message.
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
  v_quarantine_days int;
  v_ready_at timestamptz;
  v_recorded_reset timestamptz;
  v_current_reset timestamptz;
  v_last_read timestamptz;
  v_rel text;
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
  IF NOT (v_meta ? 'reads_baseline') OR NOT (v_meta ? 'started_at') OR NOT (v_meta ? 'quarantine_days') THEN
    RAISE EXCEPTION 'quarantine metadata incomplete on %.% (run 3-quarantine.sql with the current template)', v_schema, v_qtable;
  END IF;
  v_baseline := (v_meta->>'reads_baseline')::bigint;
  v_started := (v_meta->>'started_at')::timestamptz;
  v_quarantine_days := (v_meta->>'quarantine_days')::int;
  IF v_quarantine_days < 0 THEN
    RAISE EXCEPTION 'quarantine_days must be non-negative on %.%', v_schema, v_qtable;
  END IF;
  v_ready_at := v_started + make_interval(days => v_quarantine_days);
  IF now() < v_ready_at THEN
    RAISE EXCEPTION 'quarantine period not finished for %.%: started %, quarantine_days %, wait until %',
      v_schema, v_qtable, v_started, v_quarantine_days, v_ready_at;
  END IF;
  IF v_kind = 'm' THEN
    RAISE EXCEPTION 'materialized view %.% is not supported by 4-drop.sql: it cannot be locked for the post-lock read check; see references/postgres.md', v_schema, v_qtable;
  END IF;
  -- Lock the table and all its partitions before the final read check so that
  -- no read can happen between the check and the DROP in this transaction.
  FOR v_rel IN
    SELECT format('%I.%I', n.nspname, c.relname)
    FROM (
      SELECT relid FROM pg_partition_tree(v_oid)
      UNION
      SELECT v_oid
    ) t
    JOIN pg_class c ON c.oid = t.relid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    ORDER BY (t.relid = v_oid) DESC, t.relid
  LOOP
    EXECUTE 'LOCK TABLE ' || v_rel || ' IN ACCESS EXCLUSIVE MODE';
  END LOOP;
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
  EXECUTE format('DROP TABLE %I.%I', v_schema, v_qtable);
  RAISE NOTICE 'dropped %.% (decision %)', v_schema, v_qtable, coalesce(v_meta->>'decision_id', 'unknown');
END $$;
COMMIT;
\echo 'drop complete'
