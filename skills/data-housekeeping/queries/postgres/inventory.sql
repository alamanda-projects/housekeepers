-- Metadata-only inventory for the data-housekeeping skill.
SELECT n.nspname AS "schema",
  r.relname AS "table",
  CASE r.relkind WHEN 'p' THEN 'partitioned' WHEN 'm' THEN 'materialized_view' ELSE 'table' END AS kind,
  r.oid::text AS source_id,
  count(*) FILTER (WHERE c.relispartition)::int AS partitions,
  sum(pg_table_size(c.oid))::bigint AS data_bytes,
  sum(pg_indexes_size(c.oid))::bigint AS index_bytes,
  CASE WHEN bool_or(c.reltuples < 0) FILTER (WHERE c.relkind <> 'p') THEN NULL
       ELSE sum(c.reltuples) FILTER (WHERE c.relkind <> 'p')::bigint END AS row_estimate,
  sum(coalesce(s.seq_scan,0) + coalesce(s.idx_scan,0))::bigint AS reads_total,
  sum(coalesce(s.n_tup_ins,0) + coalesce(s.n_tup_upd,0) + coalesce(s.n_tup_del,0))::bigint AS writes_total,
  max(greatest((to_jsonb(s)->>'last_seq_scan')::timestamptz, (to_jsonb(s)->>'last_idx_scan')::timestamptz)) AS last_read_at,
  fk.referenced_by_fk,
  vw.referenced_by_view,
  db.stats_reset
FROM pg_class c
JOIN pg_class r ON r.oid = CASE WHEN c.relispartition THEN pg_partition_root(c.oid) ELSE c.oid END
JOIN pg_namespace n ON n.oid = r.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
LEFT JOIN pg_stat_database db ON db.datname = current_database()
LEFT JOIN LATERAL (
  SELECT coalesce(string_agg(x.ref, ';'), '') AS referenced_by_fk
  FROM (
    SELECT DISTINCT format('%I.%I.%I', rn.nspname, rc.relname, con.conname) AS ref
    FROM pg_constraint con
    JOIN pg_class rc ON rc.oid = con.conrelid
    JOIN pg_namespace rn ON rn.oid = rc.relnamespace
    WHERE con.contype = 'f' AND con.confrelid = r.oid AND con.conrelid <> con.confrelid
  ) x
) fk ON true
LEFT JOIN LATERAL (
  SELECT coalesce(string_agg(x.ref, ';'), '') AS referenced_by_view
  FROM (
    SELECT DISTINCT format('%I.%I', vn.nspname, vc.relname) AS ref
    FROM pg_depend d
    JOIN pg_rewrite rw ON rw.oid = d.objid AND d.classid = 'pg_rewrite'::regclass
    JOIN pg_class vc ON vc.oid = rw.ev_class
    JOIN pg_namespace vn ON vn.oid = vc.relnamespace
    WHERE vc.relkind IN ('v','m') AND vc.oid <> r.oid
      AND d.refclassid = 'pg_class'::regclass AND d.refobjid = r.oid
  ) x
) vw ON true
WHERE c.relkind IN ('r','m','p') AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname !~ '^pg_(toast|temp)'
GROUP BY n.nspname, r.relname, r.oid, r.relkind, fk.referenced_by_fk, vw.referenced_by_view, db.stats_reset
ORDER BY 1,2;
