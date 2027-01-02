-- Metadata-only table snapshot for the MySQL connector.
SELECT
  t.TABLE_SCHEMA AS schema_name,
  t.TABLE_NAME AS table_name,
  NULL AS source_id,
  CASE WHEN COALESCE(p.partitions, 0) > 0 THEN 'partitioned' ELSE 'table' END AS kind,
  COALESCE(p.partitions, 0) AS partitions,
  t.DATA_LENGTH AS data_bytes,
  t.INDEX_LENGTH AS index_bytes,
  t.TABLE_ROWS AS row_estimate,
  CASE
    WHEN g.activity_ok = 1
     AND COALESCE((
           SELECT so.ENABLED
             FROM performance_schema.setup_objects so
            WHERE so.OBJECT_TYPE = 'TABLE'
              AND (so.OBJECT_SCHEMA = t.TABLE_SCHEMA OR so.OBJECT_SCHEMA = '%')
              AND (so.OBJECT_NAME = t.TABLE_NAME OR so.OBJECT_NAME = '%')
            ORDER BY (so.OBJECT_SCHEMA = t.TABLE_SCHEMA) DESC,
                     (so.OBJECT_NAME = t.TABLE_NAME) DESC
            LIMIT 1
         ), 'YES') = 'YES'
    THEN COALESCE(io.COUNT_READ, 0)
    ELSE NULL
  END AS reads_total,
  CASE
    WHEN g.activity_ok = 1
     AND COALESCE((
           SELECT so.ENABLED
             FROM performance_schema.setup_objects so
            WHERE so.OBJECT_TYPE = 'TABLE'
              AND (so.OBJECT_SCHEMA = t.TABLE_SCHEMA OR so.OBJECT_SCHEMA = '%')
              AND (so.OBJECT_NAME = t.TABLE_NAME OR so.OBJECT_NAME = '%')
            ORDER BY (so.OBJECT_SCHEMA = t.TABLE_SCHEMA) DESC,
                     (so.OBJECT_NAME = t.TABLE_NAME) DESC
            LIMIT 1
         ), 'YES') = 'YES'
    THEN COALESCE(io.COUNT_WRITE, 0)
    ELSE NULL
  END AS writes_total,
  NULL AS last_read_at
FROM information_schema.TABLES t
LEFT JOIN (
  SELECT TABLE_SCHEMA, TABLE_NAME, COUNT(*) AS partitions
    FROM information_schema.PARTITIONS
   WHERE PARTITION_NAME IS NOT NULL
   GROUP BY TABLE_SCHEMA, TABLE_NAME
) p ON p.TABLE_SCHEMA = t.TABLE_SCHEMA AND p.TABLE_NAME = t.TABLE_NAME
LEFT JOIN performance_schema.table_io_waits_summary_by_table io
  ON io.OBJECT_TYPE = 'TABLE'
 AND io.OBJECT_SCHEMA = t.TABLE_SCHEMA
 AND io.OBJECT_NAME = t.TABLE_NAME
CROSS JOIN (
  SELECT CASE
    WHEN @@performance_schema = 1
     AND EXISTS (
       SELECT 1 FROM performance_schema.setup_instruments
        WHERE NAME = 'wait/io/table/sql/handler' AND ENABLED = 'YES'
     )
     AND EXISTS (
       SELECT 1 FROM performance_schema.setup_consumers
        WHERE NAME = 'global_instrumentation' AND ENABLED = 'YES'
     )
     AND COALESCE((
       SELECT CAST(VARIABLE_VALUE AS UNSIGNED)
         FROM performance_schema.global_status
        WHERE VARIABLE_NAME = 'Performance_schema_table_instances_lost'
     ), 1) = 0
    THEN 1 ELSE 0 END AS activity_ok
) g
WHERE t.TABLE_TYPE = 'BASE TABLE'
  AND t.TABLE_SCHEMA NOT IN ('mysql', 'sys', 'information_schema', 'performance_schema')
ORDER BY 1, 2;
