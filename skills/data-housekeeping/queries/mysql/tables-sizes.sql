-- Size-only fallback when performance_schema access is missing.
SELECT
  t.TABLE_SCHEMA AS schema_name,
  t.TABLE_NAME AS table_name,
  NULL AS source_id,
  CASE WHEN COALESCE(p.partitions, 0) > 0 THEN 'partitioned' ELSE 'table' END AS kind,
  COALESCE(p.partitions, 0) AS partitions,
  t.DATA_LENGTH AS data_bytes,
  t.INDEX_LENGTH AS index_bytes,
  t.TABLE_ROWS AS row_estimate,
  NULL AS reads_total,
  NULL AS writes_total,
  NULL AS last_read_at
FROM information_schema.TABLES t
LEFT JOIN (
  SELECT TABLE_SCHEMA, TABLE_NAME, COUNT(*) AS partitions
    FROM information_schema.PARTITIONS
   WHERE PARTITION_NAME IS NOT NULL
   GROUP BY TABLE_SCHEMA, TABLE_NAME
) p ON p.TABLE_SCHEMA = t.TABLE_SCHEMA AND p.TABLE_NAME = t.TABLE_NAME
WHERE t.TABLE_TYPE = 'BASE TABLE'
  AND t.TABLE_SCHEMA NOT IN ('mysql', 'sys', 'information_schema', 'performance_schema')
ORDER BY 1, 2;
