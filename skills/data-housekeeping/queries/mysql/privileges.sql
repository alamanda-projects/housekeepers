-- Checks whether the connected MySQL user can write or create objects.
WITH me AS (
  SELECT CONCAT(
    '''',
    SUBSTRING_INDEX(CURRENT_USER(), '@', 1),
    '''@''',
    SUBSTRING_INDEX(CURRENT_USER(), '@', -1),
    ''''
  ) AS grantee
),
visible_tables AS (
  SELECT TABLE_SCHEMA, TABLE_NAME
    FROM information_schema.TABLES
   WHERE TABLE_TYPE = 'BASE TABLE'
     AND TABLE_SCHEMA NOT IN ('mysql', 'sys', 'information_schema', 'performance_schema')
),
privileges AS (
  SELECT 'user' AS scope, NULL AS table_schema, NULL AS table_name, up.PRIVILEGE_TYPE AS privilege_type
    FROM information_schema.USER_PRIVILEGES up, me
   WHERE up.GRANTEE = me.grantee
  UNION ALL
  SELECT 'schema', sp.TABLE_SCHEMA, NULL, sp.PRIVILEGE_TYPE
    FROM information_schema.SCHEMA_PRIVILEGES sp, me
   WHERE sp.GRANTEE = me.grantee
  UNION ALL
  SELECT 'table', tp.TABLE_SCHEMA, tp.TABLE_NAME, tp.PRIVILEGE_TYPE
    FROM information_schema.TABLE_PRIVILEGES tp, me
   WHERE tp.GRANTEE = me.grantee
)
SELECT
  CURRENT_USER() AS role_name,
  EXISTS (
    SELECT 1 FROM privileges
     WHERE scope = 'user' AND privilege_type IN ('SUPER', 'ALL PRIVILEGES')
  ) AS is_superuser,
  EXISTS (
    SELECT 1 FROM privileges
     WHERE scope = 'user' AND privilege_type IN ('CREATE', 'ALL PRIVILEGES')
  ) AS can_create_database,
  EXISTS (
    SELECT 1 FROM privileges
     WHERE privilege_type IN ('CREATE', 'ALL PRIVILEGES')
       AND (
         scope = 'user'
         OR (scope = 'schema' AND table_schema IS NOT NULL)
         OR (scope = 'table' AND table_schema IS NOT NULL)
       )
  ) AS can_create_schema,
  (
    SELECT COUNT(*) FROM visible_tables vt
     WHERE EXISTS (
       SELECT 1 FROM privileges p
        WHERE p.privilege_type IN ('SELECT', 'ALL PRIVILEGES')
          AND (p.scope = 'user'
               OR (p.scope = 'schema' AND p.table_schema = vt.TABLE_SCHEMA)
               OR (p.scope = 'table' AND p.table_schema = vt.TABLE_SCHEMA AND p.table_name = vt.TABLE_NAME))
     )
  ) AS select_tables,
  (
    SELECT COUNT(*) FROM visible_tables vt
     WHERE EXISTS (
       SELECT 1 FROM privileges p
        WHERE p.privilege_type IN ('INSERT', 'ALL PRIVILEGES')
          AND (p.scope = 'user'
               OR (p.scope = 'schema' AND p.table_schema = vt.TABLE_SCHEMA)
               OR (p.scope = 'table' AND p.table_schema = vt.TABLE_SCHEMA AND p.table_name = vt.TABLE_NAME))
     )
  ) AS insert_tables,
  (
    SELECT COUNT(*) FROM visible_tables vt
     WHERE EXISTS (
       SELECT 1 FROM privileges p
        WHERE p.privilege_type IN ('UPDATE', 'ALL PRIVILEGES')
          AND (p.scope = 'user'
               OR (p.scope = 'schema' AND p.table_schema = vt.TABLE_SCHEMA)
               OR (p.scope = 'table' AND p.table_schema = vt.TABLE_SCHEMA AND p.table_name = vt.TABLE_NAME))
     )
  ) AS update_tables,
  (
    SELECT COUNT(*) FROM visible_tables vt
     WHERE EXISTS (
       SELECT 1 FROM privileges p
        WHERE p.privilege_type IN ('DELETE', 'ALL PRIVILEGES')
          AND (p.scope = 'user'
               OR (p.scope = 'schema' AND p.table_schema = vt.TABLE_SCHEMA)
               OR (p.scope = 'table' AND p.table_schema = vt.TABLE_SCHEMA AND p.table_name = vt.TABLE_NAME))
     )
  ) AS delete_tables,
  (
    SELECT COUNT(*) FROM visible_tables vt
     WHERE EXISTS (
       SELECT 1 FROM privileges p
        WHERE p.privilege_type IN ('DROP', 'ALL PRIVILEGES')
          AND (p.scope = 'user'
               OR (p.scope = 'schema' AND p.table_schema = vt.TABLE_SCHEMA)
               OR (p.scope = 'table' AND p.table_schema = vt.TABLE_SCHEMA AND p.table_name = vt.TABLE_NAME))
     )
  ) AS truncate_tables,
  (SELECT COUNT(*) FROM visible_tables) AS total_tables;
