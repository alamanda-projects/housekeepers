-- housekeeping script: 3-quarantine
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - Decision status is approved (archive or dispose) and the archive/verify steps passed.
--   - Table is a regular base table and the quarantine name is free.
--   - The human executor has ALTER and SELECT on the table and metadata access.
--   - Original comment plus quarantine metadata must fit in 2048 characters.
--   - Runs in the mysql client without --force.
-- Table: {{schema}}.{{table}}
-- Quarantine table: {{schema}}.{{quarantine_table}}
SET @hk_schema = '{{schema}}';
SET @hk_table = '{{table}}';
SET @hk_qtable = '{{quarantine_table}}';
SET @hk_decision = '{{decision_id}}';
SET @hk_approved_by = '{{approved_by}}';
SET @hk_approved_at = '{{approved_at}}';
SET @hk_days = {{quarantine_days}};
SET @hk_schema_ident = CONCAT('`', REPLACE(@hk_schema, '`', '``'), '`');
SET @hk_table_ident = CONCAT('`', REPLACE(@hk_table, '`', '``'), '`');
SET @hk_qtable_ident = CONCAT('`', REPLACE(@hk_qtable, '`', '``'), '`');

SELECT COUNT(*) INTO @hk_exists
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = @hk_schema AND TABLE_NAME = @hk_table
   AND TABLE_TYPE = 'BASE TABLE';
SET @hk_sql = IF(@hk_exists = 1, 'DO 0',
  'SELECT `quarantine refused: table not found`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SELECT COUNT(*) INTO @hk_qexists
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = @hk_schema AND TABLE_NAME = @hk_qtable;
SET @hk_sql = IF(@hk_qexists = 0, 'DO 0',
  'SELECT `quarantine refused: quarantine table already exists`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SET @hk_sql = IF(@hk_days >= 0, 'DO 0',
  'SELECT `quarantine refused: quarantine_days must be non-negative`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SET @hk_ps = @@performance_schema;
SET @hk_instrument = (
  SELECT COUNT(*) FROM performance_schema.setup_instruments
   WHERE NAME = 'wait/io/table/sql/handler' AND ENABLED = 'YES'
);
SET @hk_consumer = (
  SELECT COUNT(*) FROM performance_schema.setup_consumers
   WHERE NAME = 'global_instrumentation' AND ENABLED = 'YES'
);
SET @hk_lost = COALESCE((
  SELECT CAST(VARIABLE_VALUE AS UNSIGNED)
    FROM performance_schema.global_status
   WHERE VARIABLE_NAME = 'Performance_schema_table_instances_lost'
), 1);
SET @hk_rule = (
  SELECT so.ENABLED
    FROM performance_schema.setup_objects so
   WHERE so.OBJECT_TYPE = 'TABLE'
     AND (so.OBJECT_SCHEMA = @hk_schema OR so.OBJECT_SCHEMA = '%')
     AND (so.OBJECT_NAME = @hk_table OR so.OBJECT_NAME = '%')
   ORDER BY (so.OBJECT_SCHEMA = @hk_schema) DESC,
            (so.OBJECT_NAME = @hk_table) DESC
   LIMIT 1
);
SET @hk_activity_ok = IF(
  @hk_ps = 1 AND @hk_instrument > 0 AND @hk_consumer > 0 AND @hk_lost = 0
    AND COALESCE(@hk_rule, 'YES') = 'YES',
  1, 0
);
SET @hk_sql = IF(@hk_activity_ok = 1, 'DO 0',
  'SELECT `quarantine refused: activity is unavailable; refusing to quarantine`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SELECT COALESCE(TABLE_COMMENT, '') INTO @hk_original
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = @hk_schema AND TABLE_NAME = @hk_table;

SELECT UNIX_TIMESTAMP(),
       UNIX_TIMESTAMP() - CAST((
         SELECT VARIABLE_VALUE
           FROM performance_schema.global_status
          WHERE VARIABLE_NAME = 'Uptime'
       ) AS UNSIGNED)
  INTO @hk_started, @hk_server_started;

SET @hk_meta = JSON_OBJECT(
  'decision_id', @hk_decision,
  'approved_by', @hk_approved_by,
  'approved_at', @hk_approved_at,
  'started_at', @hk_started,
  'quarantine_days', @hk_days,
  'server_started_at', @hk_server_started,
  'reads_baseline', 0,
  'writes_baseline', 0,
  'original_comment', @hk_original
);

SET @hk_sql = IF(CHAR_LENGTH(CAST(@hk_meta AS CHAR)) <= 2048, 'DO 0',
  'SELECT `quarantine refused: metadata does not fit in 2048 characters`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SET @hk_alter = CONCAT(
  'ALTER TABLE ', @hk_schema_ident, '.', @hk_table_ident,
  ' RENAME TO ', @hk_schema_ident, '.', @hk_qtable_ident,
  ', COMMENT = ', QUOTE(CAST(@hk_meta AS CHAR))
);
PREPARE hk_alter_stmt FROM @hk_alter;
EXECUTE hk_alter_stmt;
DEALLOCATE PREPARE hk_alter_stmt;

-- The rename clears the table counters, so the baseline is read afterwards.
SELECT COALESCE(MAX(COUNT_READ), 0), COALESCE(MAX(COUNT_WRITE), 0)
  INTO @hk_reads, @hk_writes
  FROM performance_schema.table_io_waits_summary_by_table
 WHERE OBJECT_TYPE = 'TABLE'
   AND OBJECT_SCHEMA = @hk_schema
   AND OBJECT_NAME = @hk_qtable;

SET @hk_meta = JSON_OBJECT(
  'decision_id', @hk_decision,
  'approved_by', @hk_approved_by,
  'approved_at', @hk_approved_at,
  'started_at', @hk_started,
  'quarantine_days', @hk_days,
  'server_started_at', @hk_server_started,
  'reads_baseline', @hk_reads,
  'writes_baseline', @hk_writes,
  'original_comment', @hk_original
);

SET @hk_sql = IF(CHAR_LENGTH(CAST(@hk_meta AS CHAR)) <= 2048, 'DO 0',
  'SELECT `quarantine refused: metadata does not fit in 2048 characters`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SET @hk_comment_sql = CONCAT(
  'ALTER TABLE ', @hk_schema_ident, '.', @hk_qtable_ident, ' COMMENT = ',
  QUOTE(CAST(@hk_meta AS CHAR))
);
PREPARE hk_comment_stmt FROM @hk_comment_sql;
EXECUTE hk_comment_stmt;
DEALLOCATE PREPARE hk_comment_stmt;

SELECT 'quarantine complete' AS result,
       '{{schema}}.{{quarantine_table}}' AS quarantined_table,
       @hk_days AS quarantine_days;
