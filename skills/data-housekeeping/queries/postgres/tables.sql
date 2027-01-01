SELECT n.nspname AS schema_name, r.relname AS table_name, r.oid::text AS source_id,
  CASE r.relkind WHEN 'p' THEN 'partitioned' WHEN 'm' THEN 'materialized_view' ELSE 'table' END AS kind,
  count(*) FILTER (WHERE c.relispartition)::int AS partitions,
  sum(pg_table_size(c.oid))::bigint AS data_bytes,
  sum(pg_indexes_size(c.oid))::bigint AS index_bytes,
  CASE WHEN bool_or(c.reltuples < 0) FILTER (WHERE c.relkind <> 'p') THEN NULL
       ELSE sum(c.reltuples) FILTER (WHERE c.relkind <> 'p')::bigint END AS row_estimate,
  sum(coalesce(s.seq_scan,0) + coalesce(s.idx_scan,0))::bigint AS reads_total,
  sum(coalesce(s.n_tup_ins,0) + coalesce(s.n_tup_upd,0) + coalesce(s.n_tup_del,0))::bigint AS writes_total,
  max(greatest((to_jsonb(s)->>'last_seq_scan')::timestamptz, (to_jsonb(s)->>'last_idx_scan')::timestamptz)) AS last_read_at
FROM pg_class c
JOIN pg_class r ON r.oid = CASE WHEN c.relispartition THEN pg_partition_root(c.oid) ELSE c.oid END
JOIN pg_namespace n ON n.oid = r.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE c.relkind IN ('r','m','p') AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname !~ '^pg_(toast|temp)'
GROUP BY n.nspname, r.relname, r.oid, r.relkind ORDER BY 1,2;
