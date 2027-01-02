SELECT
  (SELECT COALESCE(SUM(DATA_LENGTH + INDEX_LENGTH), 0)
     FROM information_schema.TABLES
    WHERE TABLE_TYPE = 'BASE TABLE'
      AND TABLE_SCHEMA NOT IN ('mysql', 'sys', 'information_schema', 'performance_schema')
  ) AS database_bytes,
  NULL AS stats_reset,
  CASE
    WHEN (SELECT COUNT(*)
            FROM performance_schema.global_status
           WHERE VARIABLE_NAME = 'Uptime') > 0
    THEN UNIX_TIMESTAMP() - CAST(
           (SELECT VARIABLE_VALUE
              FROM performance_schema.global_status
             WHERE VARIABLE_NAME = 'Uptime') AS UNSIGNED)
    ELSE NULL
  END AS started_at,
  VERSION() AS version,
  @@performance_schema AS performance_schema,
  (SELECT COUNT(*)
     FROM information_schema.SCHEMATA
    WHERE SCHEMA_NAME NOT IN ('mysql', 'sys', 'information_schema', 'performance_schema')
  ) AS user_schemas;
