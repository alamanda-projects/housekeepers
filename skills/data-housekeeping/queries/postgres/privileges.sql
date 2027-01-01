WITH rels AS (
  SELECT c.oid
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p','m')
    AND n.nspname NOT IN ('pg_catalog','information_schema')
    AND n.nspname !~ '^pg_(toast|temp)'
)
SELECT current_user AS role_name,
  coalesce((SELECT rolsuper FROM pg_roles WHERE rolname = current_user), false) AS is_superuser,
  has_database_privilege(current_database(), 'CREATE') AS can_create_database,
  EXISTS (
    SELECT 1
    FROM pg_namespace n
    WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND n.nspname !~ '^pg_(toast|temp)'
      AND has_schema_privilege(n.oid, 'CREATE')
      AND EXISTS (
        SELECT 1 FROM pg_class t
        WHERE t.relnamespace = n.oid AND t.relkind IN ('r','p','m')
      )
  ) AS can_create_schema,
  count(*) FILTER (WHERE has_table_privilege(rels.oid, 'SELECT'))::int AS select_tables,
  count(*) FILTER (WHERE has_table_privilege(rels.oid, 'INSERT'))::int AS insert_tables,
  count(*) FILTER (WHERE has_table_privilege(rels.oid, 'UPDATE'))::int AS update_tables,
  count(*) FILTER (WHERE has_table_privilege(rels.oid, 'DELETE'))::int AS delete_tables,
  count(*) FILTER (WHERE has_table_privilege(rels.oid, 'TRUNCATE'))::int AS truncate_tables,
  count(*)::int AS total_tables
FROM rels;
