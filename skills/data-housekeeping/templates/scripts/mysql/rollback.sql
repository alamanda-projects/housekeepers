-- housekeeping script: rollback
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - 3-quarantine.sql ran and the quarantined table still exists.
--   - The original table name is free.
--   - If the table was already dropped, restore from the archive instead.
--   - Restores the original table name and the original table comment intact.
--   - Runs in the mysql client without --force.
-- Table: {{schema}}.{{table}}
-- Quarantine name: {{schema}}.{{quarantine_table}}
SET @hk_schema = '{{schema}}';
SET @hk_table = '{{table}}';
SET @hk_qtable = '{{quarantine_table}}';
SET @hk_schema_ident = CONCAT('`', REPLACE(@hk_schema, '`', '``'), '`');
SET @hk_table_ident = CONCAT('`', REPLACE(@hk_table, '`', '``'), '`');
SET @hk_qtable_ident = CONCAT('`', REPLACE(@hk_qtable, '`', '``'), '`');

SELECT COUNT(*) INTO @hk_orig_exists
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = @hk_schema AND TABLE_NAME = @hk_table;
SELECT COUNT(*) INTO @hk_q_exists
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = @hk_schema AND TABLE_NAME = @hk_qtable;

SET @hk_sql = IF(
  (@hk_q_exists = 1 AND @hk_orig_exists = 1),
  'SELECT `rollback refused: both original and quarantine tables exist`',
  IF(
    (@hk_q_exists = 0 AND @hk_orig_exists = 0),
    'SELECT `rollback refused: neither original nor quarantine table exists`',
    'DO 0'
  )
);
PREPARE hk_guard FROM @hk_sql;
EXECUTE hk_guard;
DEALLOCATE PREPARE hk_guard;

SET @hk_do = (@hk_q_exists = 1 AND @hk_orig_exists = 0);
SET @hk_comment = IF(@hk_do = 1, (
  SELECT TABLE_COMMENT FROM information_schema.TABLES
   WHERE TABLE_SCHEMA = @hk_schema AND TABLE_NAME = @hk_qtable
), '');

SET @hk_parse_ok = @hk_do = 1
  AND JSON_VALID(@hk_comment)
  AND JSON_CONTAINS_PATH(@hk_comment, 'one', '$.original_comment');
SET @hk_orig_comment = IF(
  @hk_parse_ok = 1,
  JSON_UNQUOTE(JSON_EXTRACT(@hk_comment, '$.original_comment')),
  COALESCE(@hk_comment, '')
);

SET @hk_alter = IF(
  @hk_do = 1,
  CONCAT(
    'ALTER TABLE ', @hk_schema_ident, '.', @hk_qtable_ident,
    ' RENAME TO ', @hk_schema_ident, '.', @hk_table_ident,
    ', COMMENT = ', QUOTE(@hk_orig_comment)
  ),
  'DO 0'
);
PREPARE hk_alter_stmt FROM @hk_alter;
EXECUTE hk_alter_stmt;
DEALLOCATE PREPARE hk_alter_stmt;

SELECT IF(@hk_do = 1,
  'rollback complete',
  'rollback skipped: table already has the original name') AS result,
  '{{schema}}.{{table}}' AS original_table;
