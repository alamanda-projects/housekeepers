-- Metadata only: incoming foreign keys. View references are not visible to the
-- minimum MySQL user; the skill writes them as unknown.
SELECT
  t.TABLE_SCHEMA AS schema_name,
  t.TABLE_NAME AS table_name,
  'foreign_key' AS reference_kind,
  CONCAT(rc.CONSTRAINT_SCHEMA, '.', rc.TABLE_NAME, '.', rc.CONSTRAINT_NAME) AS referenced_by,
  CONCAT('REFERENCES ', rc.REFERENCED_TABLE_NAME) AS detail
FROM information_schema.TABLES t
JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
  ON rc.UNIQUE_CONSTRAINT_SCHEMA = t.TABLE_SCHEMA
 AND rc.REFERENCED_TABLE_NAME = t.TABLE_NAME
WHERE t.TABLE_TYPE = 'BASE TABLE'
  AND t.TABLE_SCHEMA NOT IN ('mysql', 'sys', 'information_schema', 'performance_schema')
  AND NOT (rc.CONSTRAINT_SCHEMA = t.TABLE_SCHEMA AND rc.TABLE_NAME = t.TABLE_NAME)
ORDER BY 1, 2, 4;
