-- Metadata-only inventory for the data-housekeeping skill.
-- Output is CSV lines: run with `mysql --batch --skip-column-names --raw`.
WITH base AS (
  SELECT
    t.TABLE_SCHEMA AS schema_name,
    t.TABLE_NAME AS table_name,
    CASE WHEN COALESCE(p.partitions, 0) > 0 THEN 'partitioned' ELSE 'table' END AS kind,
    NULL AS source_id,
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
    CAST(NULL AS CHAR) AS last_read_at,
    (
      SELECT GROUP_CONCAT(DISTINCT CONCAT(rc.CONSTRAINT_SCHEMA, '.', rc.TABLE_NAME, '.', rc.CONSTRAINT_NAME)
                          ORDER BY rc.CONSTRAINT_SCHEMA, rc.TABLE_NAME, rc.CONSTRAINT_NAME
                          SEPARATOR ';')
        FROM information_schema.REFERENTIAL_CONSTRAINTS rc
       WHERE rc.UNIQUE_CONSTRAINT_SCHEMA = t.TABLE_SCHEMA
         AND rc.REFERENCED_TABLE_NAME = t.TABLE_NAME
         AND NOT (rc.CONSTRAINT_SCHEMA = t.TABLE_SCHEMA AND rc.TABLE_NAME = t.TABLE_NAME)
    ) AS referenced_by_fk,
    'unknown' AS referenced_by_view,
    CAST(NULL AS CHAR) AS stats_reset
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
),
quoted AS (
  SELECT
    schema_name,
    table_name,
    CASE
      WHEN LOCATE(',', schema_name) > 0 OR LOCATE('"', schema_name) > 0
        OR LOCATE(' ', schema_name) > 0 OR LOCATE('\n', schema_name) > 0
        OR LOCATE('\r', schema_name) > 0
      THEN CONCAT('"', REPLACE(schema_name, '"', '""'), '"')
      ELSE schema_name
    END AS csv_schema,
    CASE
      WHEN LOCATE(',', table_name) > 0 OR LOCATE('"', table_name) > 0
        OR LOCATE(' ', table_name) > 0 OR LOCATE('\n', table_name) > 0
        OR LOCATE('\r', table_name) > 0
      THEN CONCAT('"', REPLACE(table_name, '"', '""'), '"')
      ELSE table_name
    END AS csv_table,
    kind,
    source_id,
    partitions,
    data_bytes,
    index_bytes,
    row_estimate,
    reads_total,
    writes_total,
    last_read_at,
    CASE
      WHEN referenced_by_fk IS NULL THEN ''
      WHEN LOCATE(',', referenced_by_fk) > 0 OR LOCATE('"', referenced_by_fk) > 0
        OR LOCATE(' ', referenced_by_fk) > 0 OR LOCATE('\n', referenced_by_fk) > 0
        OR LOCATE('\r', referenced_by_fk) > 0
      THEN CONCAT('"', REPLACE(referenced_by_fk, '"', '""'), '"')
      ELSE referenced_by_fk
    END AS csv_fk,
    referenced_by_view,
    stats_reset
  FROM base
)
SELECT line FROM (
  SELECT
    0 AS ord,
    '' AS schema_sort,
    '' AS table_sort,
    'schema,table,kind,source_id,partitions,data_bytes,index_bytes,row_estimate,reads_total,writes_total,last_read_at,referenced_by_fk,referenced_by_view,stats_reset' AS line
  UNION ALL
  SELECT
    1 AS ord,
    schema_name AS schema_sort,
    table_name AS table_sort,
    CONCAT_WS(
      ',',
      csv_schema,
      csv_table,
      kind,
      COALESCE(CAST(source_id AS CHAR), ''),
      partitions,
      COALESCE(CAST(data_bytes AS CHAR), ''),
      COALESCE(CAST(index_bytes AS CHAR), ''),
      COALESCE(CAST(row_estimate AS CHAR), ''),
      COALESCE(CAST(reads_total AS CHAR), ''),
      COALESCE(CAST(writes_total AS CHAR), ''),
      COALESCE(CAST(last_read_at AS CHAR), ''),
      csv_fk,
      COALESCE(CAST(referenced_by_view AS CHAR), ''),
      COALESCE(CAST(stats_reset AS CHAR), '')
    ) AS line
  FROM quoted
) csv_rows
ORDER BY ord, schema_sort, table_sort;
