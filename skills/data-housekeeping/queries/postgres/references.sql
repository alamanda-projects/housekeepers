-- Metadata only: foreign keys and views that reference user tables.
SELECT n.nspname AS schema_name,
  c.relname AS table_name,
  'foreign_key'::text AS reference_kind,
  format('%I.%I.%I', rn.nspname, rc.relname, con.conname) AS referenced_by,
  pg_get_constraintdef(con.oid) AS detail
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.confrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_class rc ON rc.oid = con.conrelid
JOIN pg_namespace rn ON rn.oid = rc.relnamespace
WHERE con.contype = 'f'
  AND con.conrelid <> con.confrelid
  AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname !~ '^pg_(toast|temp)'
UNION ALL
SELECT n.nspname AS schema_name,
  c.relname AS table_name,
  'view'::text AS reference_kind,
  format('%I.%I', vn.nspname, vc.relname) AS referenced_by,
  vc.relkind::text AS detail
FROM pg_depend d
JOIN pg_rewrite rw ON rw.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
JOIN pg_class vc ON vc.oid = rw.ev_class
JOIN pg_namespace vn ON vn.oid = vc.relnamespace
JOIN pg_class c ON c.oid = d.refobjid AND d.refclassid = 'pg_class'::regclass
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE vc.relkind IN ('v','m')
  AND vc.oid <> c.oid
  AND c.relkind IN ('r','p','m')
  AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname !~ '^pg_(toast|temp)'
ORDER BY 1,2,3,4;
