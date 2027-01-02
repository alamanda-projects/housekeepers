-- Checks whether the connected MySQL user can write or create objects.
-- Read-only means: every visible privilege only reads metadata or table
-- contents (USAGE, SELECT, SHOW VIEW, SHOW DATABASES) and nothing is
-- grantable. Roles are listed; when their privileges cannot be inspected,
-- the result is conservatively not read-only.
-- Run with `mysql --batch --raw`; the SHOW GRANTS rows at the end list the
-- effective grants of the current session, including active roles.
SET SESSION group_concat_max_len = 1048576;
WITH me AS (
  SELECT
    LEFT(
      CURRENT_USER(),
      CHAR_LENGTH(CURRENT_USER())
        - CHAR_LENGTH(SUBSTRING_INDEX(CURRENT_USER(), '@', -1)) - 1
    ) AS user_name,
    SUBSTRING_INDEX(CURRENT_USER(), '@', -1) AS host_name
),
me_grantee AS (
  SELECT CONCAT('''', user_name, '''@''', host_name, '''') AS grantee
    FROM me
),
visible_tables AS (
  SELECT TABLE_SCHEMA, TABLE_NAME
    FROM information_schema.TABLES
   WHERE TABLE_TYPE = 'BASE TABLE'
     AND TABLE_SCHEMA NOT IN ('mysql', 'sys', 'information_schema', 'performance_schema')
),
grant_rows AS (
  SELECT
    'user' AS scope,
    CAST(NULL AS CHAR) AS grant_schema,
    CAST(NULL AS CHAR) AS grant_table,
    up.PRIVILEGE_TYPE AS privilege_type,
    up.IS_GRANTABLE AS is_grantable
    FROM information_schema.USER_PRIVILEGES up
    JOIN me_grantee m ON up.GRANTEE = m.grantee
  UNION ALL
  SELECT
    'schema',
    sp.TABLE_SCHEMA,
    CAST(NULL AS CHAR),
    sp.PRIVILEGE_TYPE,
    sp.IS_GRANTABLE
    FROM information_schema.SCHEMA_PRIVILEGES sp
    JOIN me_grantee m ON sp.GRANTEE = m.grantee
  UNION ALL
  SELECT
    'table',
    tp.TABLE_SCHEMA,
    tp.TABLE_NAME,
    tp.PRIVILEGE_TYPE,
    tp.IS_GRANTABLE
    FROM information_schema.TABLE_PRIVILEGES tp
    JOIN me_grantee m ON tp.GRANTEE = m.grantee
  UNION ALL
  SELECT
    'column',
    cp.TABLE_SCHEMA,
    cp.TABLE_NAME,
    cp.PRIVILEGE_TYPE,
    cp.IS_GRANTABLE
    FROM information_schema.COLUMN_PRIVILEGES cp
    JOIN me_grantee m ON cp.GRANTEE = m.grantee
),
applicable_roles AS (
  SELECT DISTINCT CONCAT('`', ROLE_NAME, '`@`', ROLE_HOST, '`') AS role_label
    FROM information_schema.APPLICABLE_ROLES
),
role_uncertain AS (
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM applicable_roles) THEN 1
    WHEN TRIM(COALESCE(@@global.mandatory_roles, '')) <> '' THEN 1
    ELSE 0
  END AS flag
),
table_privileges AS (
  SELECT
    vt.TABLE_SCHEMA,
    vt.TABLE_NAME,
    (
      SELECT COUNT(*)
        FROM grant_rows p
       WHERE p.privilege_type IN ('SELECT', 'ALL PRIVILEGES')
         AND (
           p.scope = 'user'
           OR (
             p.scope = 'schema'
             AND CONVERT(vt.TABLE_SCHEMA USING utf8mb4) COLLATE utf8mb4_bin
                 LIKE p.grant_schema
           )
           OR (
             p.scope IN ('table', 'column')
             AND p.grant_schema = vt.TABLE_SCHEMA
             AND p.grant_table = vt.TABLE_NAME
           )
         )
    ) AS has_select,
    (
      SELECT COUNT(*)
        FROM grant_rows p
       WHERE p.privilege_type IN ('INSERT', 'ALL PRIVILEGES')
         AND (
           p.scope = 'user'
           OR (
             p.scope = 'schema'
             AND CONVERT(vt.TABLE_SCHEMA USING utf8mb4) COLLATE utf8mb4_bin
                 LIKE p.grant_schema
           )
           OR (
             p.scope IN ('table', 'column')
             AND p.grant_schema = vt.TABLE_SCHEMA
             AND p.grant_table = vt.TABLE_NAME
           )
         )
    ) AS has_insert,
    (
      SELECT COUNT(*)
        FROM grant_rows p
       WHERE p.privilege_type IN ('UPDATE', 'ALL PRIVILEGES')
         AND (
           p.scope = 'user'
           OR (
             p.scope = 'schema'
             AND CONVERT(vt.TABLE_SCHEMA USING utf8mb4) COLLATE utf8mb4_bin
                 LIKE p.grant_schema
           )
           OR (
             p.scope IN ('table', 'column')
             AND p.grant_schema = vt.TABLE_SCHEMA
             AND p.grant_table = vt.TABLE_NAME
           )
         )
    ) AS has_update,
    (
      SELECT COUNT(*)
        FROM grant_rows p
       WHERE p.privilege_type IN ('DELETE', 'ALL PRIVILEGES')
         AND (
           p.scope = 'user'
           OR (
             p.scope = 'schema'
             AND CONVERT(vt.TABLE_SCHEMA USING utf8mb4) COLLATE utf8mb4_bin
                 LIKE p.grant_schema
           )
           OR (
             p.scope IN ('table', 'column')
             AND p.grant_schema = vt.TABLE_SCHEMA
             AND p.grant_table = vt.TABLE_NAME
           )
         )
    ) AS has_delete,
    (
      SELECT COUNT(*)
        FROM grant_rows p
       WHERE p.privilege_type IN ('DROP', 'ALL PRIVILEGES')
         AND (
           p.scope = 'user'
           OR (
             p.scope = 'schema'
             AND CONVERT(vt.TABLE_SCHEMA USING utf8mb4) COLLATE utf8mb4_bin
                 LIKE p.grant_schema
           )
           OR (
             p.scope IN ('table', 'column')
             AND p.grant_schema = vt.TABLE_SCHEMA
             AND p.grant_table = vt.TABLE_NAME
           )
         )
    ) AS has_drop
  FROM visible_tables vt
),
summary AS (
  SELECT
    CURRENT_USER() AS role_name,
    EXISTS (
      SELECT 1 FROM grant_rows
       WHERE scope = 'user' AND privilege_type IN ('SUPER', 'SYSTEM_USER', 'ALL PRIVILEGES')
    ) AS is_superuser,
    EXISTS (
      SELECT 1 FROM grant_rows
       WHERE scope = 'user' AND privilege_type IN ('CREATE', 'ALL PRIVILEGES')
    ) AS can_create_database,
    EXISTS (
      SELECT 1 FROM grant_rows
       WHERE privilege_type IN ('CREATE', 'ALL PRIVILEGES')
         AND (
           scope = 'user'
           OR (scope = 'schema' AND grant_schema IS NOT NULL)
           OR (scope IN ('table', 'column') AND grant_schema IS NOT NULL)
         )
    ) AS can_create_schema,
    (SELECT COALESCE(SUM(has_select > 0), 0) FROM table_privileges) AS select_tables,
    (SELECT COALESCE(SUM(has_insert > 0), 0) FROM table_privileges) AS insert_tables,
    (SELECT COALESCE(SUM(has_update > 0), 0) FROM table_privileges) AS update_tables,
    (SELECT COALESCE(SUM(has_delete > 0), 0) FROM table_privileges) AS delete_tables,
    (SELECT COALESCE(SUM(has_drop > 0), 0) FROM table_privileges) AS truncate_tables,
    (SELECT COUNT(*) FROM visible_tables) AS total_tables,
    COALESCE((
      SELECT GROUP_CONCAT(DISTINCT x.privilege ORDER BY x.privilege SEPARATOR ',')
        FROM (
          SELECT privilege_type AS privilege
            FROM grant_rows
           WHERE privilege_type NOT IN ('USAGE', 'SELECT', 'SHOW VIEW', 'SHOW DATABASES')
          UNION ALL
          SELECT 'GRANT OPTION' AS privilege
            FROM grant_rows
           WHERE is_grantable = 'YES'
          UNION ALL
          SELECT 'UNRESOLVED_ROLES' AS privilege
            FROM role_uncertain
           WHERE flag = 1
        ) x
    ), '') AS other_privileges,
    (SELECT role_uncertain.flag FROM role_uncertain) AS roles_unresolved,
    COALESCE((
      SELECT GROUP_CONCAT(role_label ORDER BY role_label SEPARATOR ',')
        FROM applicable_roles
    ), '') AS applicable_roles
  FROM role_uncertain
)
SELECT
  role_name,
  is_superuser,
  can_create_database,
  can_create_schema,
  select_tables,
  insert_tables,
  update_tables,
  delete_tables,
  truncate_tables,
  total_tables,
  other_privileges,
  CASE
    WHEN roles_unresolved = 1 THEN 0
    WHEN other_privileges <> '' THEN 0
    WHEN insert_tables > 0 OR update_tables > 0 OR delete_tables > 0
         OR truncate_tables > 0 THEN 0
    ELSE 1
  END AS is_read_only,
  applicable_roles
FROM summary;

SHOW GRANTS;
