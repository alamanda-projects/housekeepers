-- housekeeping script: 4-drop
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - Decision status is approved (dispose), or archive with a passed restore test.
--   - 3-quarantine.sql ran at least quarantine_days ago.
--   - Refuses when the quarantine period has not passed, the table was read, the
--     server restarted, counters decreased, activity is unavailable, or another
--     table still references it through a foreign key.
--   - The final read check runs after the table is locked.
--   - Foreign key checks stay enabled.
--   - Runs in the mysql client without --force.
-- Quarantined table: {{schema}}.{{quarantine_table}}
SET SESSION foreign_key_checks = 1;
SET @hk_schema = '{{schema}}';
SET @hk_qtable = '{{quarantine_table}}';

SELECT COUNT(*) INTO @hk_exists
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = @hk_schema AND TABLE_NAME = @hk_qtable
   AND TABLE_TYPE = 'BASE TABLE';
SET @hk_sql = IF(@hk_exists = 1, 'DO 0',
  'SELECT `drop refused: quarantine table not found`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SELECT TABLE_COMMENT INTO @hk_comment
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = @hk_schema AND TABLE_NAME = @hk_qtable;
SET @hk_sql = IF(
  JSON_VALID(@hk_comment)
  AND JSON_CONTAINS_PATH(@hk_comment, 'all',
      '$.reads_baseline', '$.writes_baseline', '$.started_at', '$.quarantine_days',
      '$.server_started_at', '$.original_comment'),
  'DO 0',
  'SELECT `drop refused: quarantine metadata is missing or invalid`'
);
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SET @hk_reads_baseline = CAST(JSON_UNQUOTE(JSON_EXTRACT(@hk_comment, '$.reads_baseline')) AS UNSIGNED);
SET @hk_writes_baseline = CAST(JSON_UNQUOTE(JSON_EXTRACT(@hk_comment, '$.writes_baseline')) AS UNSIGNED);
SET @hk_started = CAST(JSON_UNQUOTE(JSON_EXTRACT(@hk_comment, '$.started_at')) AS UNSIGNED);
SET @hk_days = CAST(JSON_UNQUOTE(JSON_EXTRACT(@hk_comment, '$.quarantine_days')) AS SIGNED);
SET @hk_server_started = CAST(JSON_UNQUOTE(JSON_EXTRACT(@hk_comment, '$.server_started_at')) AS UNSIGNED);

SET @hk_sql = IF(
  @hk_days >= 0 AND UNIX_TIMESTAMP() >= @hk_started + @hk_days * 86400,
  'DO 0',
  'SELECT `drop refused: quarantine period not finished; refusing to drop`'
);
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SELECT COUNT(*) INTO @hk_fk
  FROM information_schema.REFERENTIAL_CONSTRAINTS
 WHERE UNIQUE_CONSTRAINT_SCHEMA = @hk_schema
   AND REFERENCED_TABLE_NAME = @hk_qtable
   AND NOT (CONSTRAINT_SCHEMA = @hk_schema AND TABLE_NAME = @hk_qtable);
SET @hk_sql = IF(@hk_fk = 0, 'DO 0',
  'SELECT `drop refused: table is still referenced by a foreign key; refusing to drop`');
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
     AND (so.OBJECT_NAME = @hk_qtable OR so.OBJECT_NAME = '%')
   ORDER BY (so.OBJECT_SCHEMA = @hk_schema) DESC,
            (so.OBJECT_NAME = @hk_qtable) DESC
   LIMIT 1
);
SET @hk_activity_ok = IF(
  @hk_ps = 1 AND @hk_instrument > 0 AND @hk_consumer > 0 AND @hk_lost = 0
    AND COALESCE(@hk_rule, 'YES') = 'YES',
  1, 0
);
SET @hk_sql = IF(@hk_activity_ok = 1, 'DO 0',
  'SELECT `drop refused: activity is unavailable; refusing to drop`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SELECT UNIX_TIMESTAMP() - CAST((
  SELECT VARIABLE_VALUE FROM performance_schema.global_status
   WHERE VARIABLE_NAME = 'Uptime'
) AS UNSIGNED) INTO @hk_current_server_started;
SET @hk_sql = IF(@hk_current_server_started = @hk_server_started, 'DO 0',
  'SELECT `drop refused: server restarted since quarantine; refusing to drop`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

LOCK TABLES {{schema_ident}}.{{quarantine_ident}} WRITE,
  performance_schema.setup_instruments READ,
  performance_schema.setup_consumers READ,
  performance_schema.setup_objects READ;

SELECT COALESCE(MAX(COUNT_READ), 0), COALESCE(MAX(COUNT_WRITE), 0)
  INTO @hk_current_reads, @hk_current_writes
  FROM performance_schema.table_io_waits_summary_by_table
 WHERE OBJECT_TYPE = 'TABLE'
   AND OBJECT_SCHEMA = @hk_schema
   AND OBJECT_NAME = @hk_qtable;

SELECT UNIX_TIMESTAMP() - CAST((
  SELECT VARIABLE_VALUE FROM performance_schema.global_status
   WHERE VARIABLE_NAME = 'Uptime'
) AS UNSIGNED) INTO @hk_current_server_started;

SET @hk_sql = IF(@hk_current_server_started = @hk_server_started, 'DO 0',
  'SELECT `drop refused: server restarted since quarantine; refusing to drop`');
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
  SELECT performance_schema.setup_objects.ENABLED
    FROM performance_schema.setup_objects
   WHERE performance_schema.setup_objects.OBJECT_TYPE = 'TABLE'
     AND (performance_schema.setup_objects.OBJECT_SCHEMA = @hk_schema
          OR performance_schema.setup_objects.OBJECT_SCHEMA = '%')
     AND (performance_schema.setup_objects.OBJECT_NAME = @hk_qtable
          OR performance_schema.setup_objects.OBJECT_NAME = '%')
   ORDER BY (performance_schema.setup_objects.OBJECT_SCHEMA = @hk_schema) DESC,
            (performance_schema.setup_objects.OBJECT_NAME = @hk_qtable) DESC
   LIMIT 1
);
SET @hk_activity_ok = IF(
  @hk_ps = 1 AND @hk_instrument > 0 AND @hk_consumer > 0 AND @hk_lost = 0
    AND COALESCE(@hk_rule, 'YES') = 'YES',
  1, 0
);
SET @hk_sql = IF(@hk_activity_ok = 1, 'DO 0',
  'SELECT `drop refused: activity is unavailable; refusing to drop`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SET @hk_sql = IF(
  @hk_current_reads >= @hk_reads_baseline AND @hk_current_writes >= @hk_writes_baseline,
  'DO 0',
  'SELECT `drop refused: counter decreased; refusing to drop`'
);
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SET @hk_sql = IF(@hk_current_reads <= @hk_reads_baseline, 'DO 0',
  'SELECT `drop refused: table was read during quarantine; refusing to drop`');
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SELECT COUNT(*) INTO @hk_rows FROM {{schema_ident}}.{{quarantine_ident}};

DROP TABLE {{schema_ident}}.{{quarantine_ident}};
UNLOCK TABLES;

SELECT IF(@hk_rows = 0,
  'drop complete: table was empty; reads on empty tables are not recorded, so reads during quarantine could not be detected',
  'drop complete') AS result;
