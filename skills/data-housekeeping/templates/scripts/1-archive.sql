-- housekeeping script: 1-archive
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - Decision status is approved and the archive location is chosen by the data owner.
--   - The human executor has SELECT on the table and its owned sequences (or owns
--     the table) and can write both archive files.
--   - The archive directory exists on the psql client machine.
--   - Only the human custodian runs this script; the agent never runs it.
--   - Regular tables are supported, including quoted names, identity columns, serial
--     columns, stored generated columns, and sequences owned by the table. Partitioned
--     tables and materialized views stop with a clear error (see references/postgres.md).
--   - Sequences owned by the table are archived with their last value and restored
--     into the target schema; their defaults are not schema-qualified. External
--     objects (custom types, functions, extensions, unowned sequences/tables) are
--     written with full schema names in the structure and listed in the script
--     output. Foreign keys are written to a separate archive file and applied only
--     during a real restore; the restore test never creates them. See
--     references/postgres.md.
-- Table: {{schema}}.{{table}}
-- Archive file: {{archive_file}}
-- Archive structure: {{archive_schema_file}}
-- Archive foreign keys: {{archive_schema_file}}.foreign_keys.sql
\set ON_ERROR_STOP on
\set hk_schema '{{schema}}'
\set hk_table '{{table}}'
\set hk_archive_file '{{archive_file}}'
\set hk_archive_schema_file '{{archive_schema_file}}'
BEGIN READ ONLY;
SELECT set_config('housekeeping.schema', :'hk_schema', true),
       set_config('housekeeping.table', :'hk_table', true),
       set_config('housekeeping.archive_file', :'hk_archive_file', true);
DO $$
DECLARE
  v_schema text := current_setting('housekeeping.schema');
  v_table text := current_setting('housekeeping.table');
  v_kind "char";
BEGIN
  SELECT c.relkind INTO v_kind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = v_schema AND c.relname = v_table
    AND c.relkind IN ('r','p','m');
  IF v_kind IS NULL THEN
    RAISE EXCEPTION 'table %.% not found', v_schema, v_table;
  END IF;
  IF v_kind = 'p' THEN
    RAISE EXCEPTION 'partitioned table %.% is not supported by 1-archive.sql: restoring partition bounds and child tables from the archive is not implemented; see references/postgres.md', v_schema, v_table;
  END IF;
  IF v_kind = 'm' THEN
    RAISE EXCEPTION 'materialized view %.% is not supported by 1-archive.sql: materialized view contents cannot be restored from a CSV archive; see references/postgres.md', v_schema, v_table;
  END IF;
END $$;
-- Only pg_catalog is visible while reading metadata expressions so that every
-- type, function, operator, or owned sequence outside pg_catalog is written
-- schema-qualified. Owned sequences are localized back to the target schema
-- below; other external objects stay explicitly qualified.
SELECT set_config('search_path', 'pg_catalog', true);
WITH rel AS (
  SELECT c.oid, n.nspname, c.relname
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_setting('housekeeping.schema')
    AND c.relname = current_setting('housekeeping.table')
    AND c.relkind = 'r'
),
owned AS (
  SELECT s.oid AS seq_oid
  FROM rel
  JOIN pg_depend d ON d.refobjid = rel.oid
                  AND d.refclassid = 'pg_class'::regclass
                  AND d.classid = 'pg_class'::regclass
                  AND d.deptype IN ('a','i')
                  AND d.refobjsubid > 0
  JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S'
  JOIN pg_namespace sn ON sn.oid = s.relnamespace AND sn.nspname = rel.nspname
),
dep_objs AS (
  SELECT 'pg_attrdef'::regclass AS classid, d.oid AS objid
  FROM pg_attrdef d
  JOIN rel ON d.adrelid = rel.oid
  UNION ALL
  SELECT 'pg_constraint'::regclass, con.oid
  FROM pg_constraint con
  JOIN rel ON con.conrelid = rel.oid
  WHERE con.contype <> 'f'
  UNION ALL
  SELECT 'pg_class'::regclass, i.indexrelid
  FROM pg_index i
  JOIN rel ON i.indrelid = rel.oid
),
referenced_objs AS (
  SELECT 'pg_type'::regclass AS classid, bt.oid AS objid
  FROM rel
  JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attnum > 0 AND NOT a.attisdropped
  JOIN pg_type t ON t.oid = a.atttypid
  JOIN pg_type bt ON bt.oid = CASE WHEN t.typelem <> 0 THEN t.typelem ELSE t.oid END
  JOIN pg_namespace bn ON bn.oid = bt.typnamespace
  WHERE bn.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
    AND t.oid <> rel.oid
  UNION
  SELECT dg.refclassid, dg.refobjid
  FROM rel
  JOIN dep_objs dep ON true
  JOIN pg_depend dg ON dg.classid = dep.classid AND dg.objid = dep.objid
  WHERE dg.refclassid IN ('pg_proc'::regclass, 'pg_type'::regclass, 'pg_class'::regclass)
    AND NOT (dg.refclassid = 'pg_class'::regclass AND dg.refobjid = rel.oid)
    AND NOT EXISTS (
      SELECT 1 FROM owned o
      WHERE dg.refclassid = 'pg_class'::regclass AND o.seq_oid = dg.refobjid
    )
),
filtered_objs AS (
  SELECT r.classid, r.objid
  FROM referenced_objs r
  LEFT JOIN pg_proc p ON r.classid = 'pg_proc'::regclass AND p.oid = r.objid
  LEFT JOIN pg_namespace pn ON pn.oid = p.pronamespace
  LEFT JOIN pg_type ty ON r.classid = 'pg_type'::regclass AND ty.oid = r.objid
  LEFT JOIN pg_namespace tn ON tn.oid = ty.typnamespace
  LEFT JOIN pg_class rc ON r.classid = 'pg_class'::regclass AND rc.oid = r.objid
  LEFT JOIN pg_namespace rn ON rn.oid = rc.relnamespace
  LEFT JOIN rel ON true
  WHERE (
      (r.classid = 'pg_proc'::regclass
       AND pn.nspname NOT IN ('pg_catalog','information_schema'))
      OR (r.classid = 'pg_type'::regclass
          AND tn.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
          AND ty.oid <> rel.oid)
      OR (r.classid = 'pg_class'::regclass
          AND rn.nspname NOT IN ('pg_catalog','information_schema','pg_toast')
          AND rc.relkind IN ('S','r','p','v','m','f'))
    )
),
object_labels AS (
  SELECT CASE r.classid
           WHEN 'pg_proc'::regclass
             THEN 'function ' || format('%I.%I', pn.nspname, p.proname)
                  || '(' || pg_get_function_identity_arguments(p.oid) || ')'
           WHEN 'pg_type'::regclass
             THEN 'type ' || format('%I.%I', tn.nspname, ty.typname)
           WHEN 'pg_class'::regclass
             THEN CASE rc.relkind WHEN 'S' THEN 'sequence ' ELSE 'table ' END
                  || format('%I.%I', rn.nspname, rc.relname)
         END AS obj
  FROM filtered_objs r
  LEFT JOIN pg_proc p ON r.classid = 'pg_proc'::regclass AND p.oid = r.objid
  LEFT JOIN pg_namespace pn ON pn.oid = p.pronamespace
  LEFT JOIN pg_type ty ON r.classid = 'pg_type'::regclass AND ty.oid = r.objid
  LEFT JOIN pg_namespace tn ON tn.oid = ty.typnamespace
  LEFT JOIN pg_class rc ON r.classid = 'pg_class'::regclass AND rc.oid = r.objid
  LEFT JOIN pg_namespace rn ON rn.oid = rc.relnamespace
  UNION
  SELECT 'table ' || format('%I.%I', rn.nspname, rc.relname) AS obj
  FROM rel
  JOIN pg_constraint con ON con.conrelid = rel.oid AND con.contype = 'f'
  JOIN pg_class rc ON rc.oid = con.confrelid
  JOIN pg_namespace rn ON rn.oid = rc.relnamespace
  WHERE con.confrelid <> rel.oid
  UNION
  SELECT DISTINCT 'extension ' || e.extname || ' (schema ' || en.nspname || ')' AS obj
  FROM filtered_objs r
  JOIN pg_depend dg ON dg.classid = r.classid AND dg.objid = r.objid
                   AND dg.deptype = 'e'
                   AND dg.refclassid = 'pg_extension'::regclass
  JOIN pg_extension e ON e.oid = dg.refobjid
  JOIN pg_namespace en ON en.oid = e.extnamespace
)
SELECT coalesce(string_agg(obj, ', ' ORDER BY obj), '') AS hk_external_objects
FROM object_labels
WHERE obj IS NOT NULL
\gset
SELECT set_config('housekeeping.external_objects', :'hk_external_objects', true) AS hk_set
\gset
\a
\t on
\o '{{archive_schema_file}}'
WITH RECURSIVE rel AS (
  SELECT c.oid, n.nspname, c.relname
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_setting('housekeeping.schema')
    AND c.relname = current_setting('housekeeping.table')
    AND c.relkind = 'r'
),
owned AS (
  SELECT s.oid AS seq_oid,
         s.relname AS seq_name,
         rel.nspname AS schema_name,
         rel.relname AS table_name,
         d.deptype,
         d.refobjsubid AS attnum,
         a.attname AS col_name,
         format_type(sq.seqtypid, NULL) AS seq_type,
         sq.seqstart, sq.seqincrement, sq.seqmin, sq.seqmax, sq.seqcache, sq.seqcycle,
         (xpath('/row/last_value/text()',
           query_to_xml(format('SELECT last_value, is_called FROM %I.%I', rel.nspname, s.relname), false, true, '')))[1]::text::bigint AS last_value,
         (xpath('/row/is_called/text()',
           query_to_xml(format('SELECT last_value, is_called FROM %I.%I', rel.nspname, s.relname), false, true, '')))[1]::text::boolean AS is_called
  FROM rel
  JOIN pg_depend d ON d.refobjid = rel.oid
                  AND d.refclassid = 'pg_class'::regclass
                  AND d.classid = 'pg_class'::regclass
                  AND d.deptype IN ('a','i')
                  AND d.refobjsubid > 0
  JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S'
  JOIN pg_namespace sn ON sn.oid = s.relnamespace AND sn.nspname = rel.nspname
  JOIN pg_sequence sq ON sq.seqrelid = s.oid
  JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attnum = d.refobjsubid
),
owned_pairs AS (
  SELECT row_number() OVER (ORDER BY seq_name) AS rn,
         'nextval(' || quote_literal(format('%I.%I', schema_name, seq_name))
           || '::regclass)' AS qualified_nextval,
         'nextval(' || quote_literal(quote_ident(seq_name))
           || '::regclass)' AS local_nextval
  FROM owned
),
owned_seq_create AS (
  SELECT 'CREATE SEQUENCE ' || quote_ident(seq_name)
    || ' AS ' || seq_type
    || ' INCREMENT BY ' || seqincrement
    || ' MINVALUE ' || seqmin
    || ' MAXVALUE ' || seqmax
    || ' START WITH ' || seqstart
    || ' CACHE ' || seqcache
    || CASE WHEN seqcycle THEN ' CYCLE;' ELSE ' NO CYCLE;' END AS stmt,
    seq_name AS sub
  FROM owned
  WHERE deptype <> 'i'
),
owned_seq_owner AS (
  SELECT 'ALTER SEQUENCE ' || quote_ident(seq_name)
    || ' OWNED BY ' || quote_ident(table_name) || '.' || quote_ident(col_name)
    || ';' AS stmt,
    seq_name AS sub
  FROM owned
  WHERE deptype <> 'i'
),
seq_values AS (
  SELECT 'SELECT setval(pg_get_serial_sequence('
    || quote_literal(quote_ident(table_name)) || ', '
    || quote_literal(col_name) || '), '
    || last_value || ', '
    || CASE WHEN is_called THEN 'true' ELSE 'false' END || ');' AS stmt,
    seq_name AS sub
  FROM owned
),
cols_raw AS (
  SELECT a.attnum,
    quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod)
    || CASE a.attidentity WHEN 'a' THEN ' GENERATED ALWAYS AS IDENTITY'
                          WHEN 'd' THEN ' GENERATED BY DEFAULT AS IDENTITY'
                          ELSE '' END
    || CASE WHEN a.attgenerated = 's'
            THEN ' GENERATED ALWAYS AS (' || pg_get_expr(d.adbin, d.adrelid) || ') STORED'
            ELSE '' END
    || CASE WHEN a.attnotnull AND a.attidentity = '' THEN ' NOT NULL' ELSE '' END AS base,
    CASE WHEN a.attidentity = '' AND a.attgenerated = '' AND d.adbin IS NOT NULL
         THEN pg_get_expr(d.adbin, d.adrelid) END AS default_expr
  FROM pg_attribute a
  JOIN rel ON a.attrelid = rel.oid
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE a.attnum > 0 AND NOT a.attisdropped
),
cols_fixed AS (
  SELECT attnum, base, default_expr, 0 AS rn
  FROM cols_raw
  UNION ALL
  SELECT c.attnum, c.base,
         replace(c.default_expr, p.qualified_nextval, p.local_nextval),
         c.rn + 1
  FROM cols_fixed c
  JOIN owned_pairs p ON p.rn = c.rn + 1
),
cols AS (
  SELECT attnum,
    base || CASE WHEN default_expr IS NOT NULL
                 THEN ' DEFAULT ' || default_expr ELSE '' END AS def
  FROM cols_fixed
  WHERE rn = (SELECT count(*) FROM owned_pairs)
),
tablecons AS (
  SELECT quote_ident(con.conname) || ' ' || pg_get_constraintdef(con.oid) AS def
  FROM pg_constraint con
  JOIN rel ON con.conrelid = rel.oid
  WHERE con.contype IN ('p','u','c','x')
),
table_stmt AS (
  SELECT 'CREATE TABLE ' || quote_ident(rel.relname) || ' (' || E'\n'
    || coalesce((SELECT string_agg('  ' || def, ',' || E'\n' ORDER BY attnum) FROM cols), '')
    || coalesce((SELECT ',' || E'\n' || string_agg('  CONSTRAINT ' || def, ',' || E'\n' ORDER BY def) FROM tablecons), '')
    || E'\n);' AS stmt
  FROM rel
),
idx_raw AS (
  SELECT pg_get_indexdef(i.indexrelid) AS def,
         (CASE WHEN i.indisunique THEN 'CREATE UNIQUE INDEX ' ELSE 'CREATE INDEX ' END)
           || quote_ident(ic.relname) || ' ON '
           || format('%I.%I', rel.nspname, rel.relname) || ' ' AS qualified_prefix,
         (CASE WHEN i.indisunique THEN 'CREATE UNIQUE INDEX ' ELSE 'CREATE INDEX ' END)
           || quote_ident(ic.relname) || ' ON '
           || quote_ident(rel.relname) || ' ' AS local_prefix,
         i.indexrelid::text AS sub
  FROM pg_index i
  JOIN rel ON i.indrelid = rel.oid
  JOIN pg_class ic ON ic.oid = i.indexrelid
  WHERE NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = i.indexrelid)
),
idx AS (
  SELECT CASE WHEN substr(def, 1, length(qualified_prefix)) = qualified_prefix
              THEN local_prefix || substr(def, length(qualified_prefix) + 1)
              ELSE def END || ';' AS stmt,
         sub
  FROM idx_raw
),
comments AS (
  SELECT 'COMMENT ON TABLE ' || quote_ident(rel.relname) || ' IS '
         || quote_literal(obj_description(rel.oid, 'pg_class')) || ';' AS stmt,
         '0' AS sub
  FROM rel
  WHERE obj_description(rel.oid, 'pg_class') IS NOT NULL
  UNION ALL
  SELECT 'COMMENT ON COLUMN ' || quote_ident(rel.relname) || '.' || quote_ident(a.attname) || ' IS '
         || quote_literal(col_description(rel.oid, a.attnum)) || ';' AS stmt,
         a.attnum::text AS sub
  FROM rel
  JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE col_description(rel.oid, a.attnum) IS NOT NULL
),
external_comment AS (
  SELECT '-- External objects required (schema-qualified, not included in this archive): '
         || current_setting('housekeeping.external_objects') AS stmt,
         '0' AS sub
  WHERE coalesce(current_setting('housekeeping.external_objects', true), '') <> ''
),
raw_lines AS (
  SELECT stmt, 0 AS ord, sub FROM external_comment
  UNION ALL
  SELECT stmt, 1 AS ord, sub FROM owned_seq_create
  UNION ALL
  SELECT stmt, 2 AS ord, '0' AS sub FROM table_stmt
  UNION ALL
  SELECT stmt, 3 AS ord, sub FROM owned_seq_owner
  UNION ALL
  SELECT stmt, 4 AS ord, sub FROM idx
  UNION ALL
  SELECT stmt, 5 AS ord, sub FROM comments
  UNION ALL
  SELECT stmt, 6 AS ord, sub FROM seq_values
)
SELECT string_agg(stmt, E'\n' ORDER BY ord, sub)
FROM raw_lines;
\o
\o '{{archive_schema_file}}.foreign_keys.sql'
WITH rel AS (
  SELECT c.oid, n.nspname, c.relname
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_setting('housekeeping.schema')
    AND c.relname = current_setting('housekeeping.table')
    AND c.relkind = 'r'
),
fk_lines AS (
  SELECT '-- housekeeping foreign keys; apply only during a real restore after loading data, when the referenced tables exist' AS stmt,
         0 AS ord,
         '' AS sub
  UNION ALL
  SELECT 'ALTER TABLE ' || quote_ident(rel.relname)
    || ' ADD CONSTRAINT ' || quote_ident(con.conname) || ' '
    || CASE WHEN con.confrelid = rel.oid
            THEN replace(
                   pg_get_constraintdef(con.oid),
                   'REFERENCES ' || format('%I.%I', rel.nspname, rel.relname),
                   'REFERENCES ' || quote_ident(rel.relname)
                 )
            ELSE pg_get_constraintdef(con.oid)
       END || ';' AS stmt,
    1 AS ord,
    con.conname AS sub
  FROM pg_constraint con
  JOIN rel ON con.conrelid = rel.oid
  WHERE con.contype = 'f'
)
SELECT string_agg(stmt, E'\n' ORDER BY ord, sub) FROM fk_lines;
\o
\t off
\a
\copy (SELECT * FROM {{schema_ident}}.{{table_ident}}) TO '{{archive_file}}' WITH (FORMAT csv, HEADER true)
DO $$
DECLARE
  v_list text := current_setting('housekeeping.external_objects', true);
BEGIN
  IF v_list IS NOT NULL AND v_list <> '' THEN
    RAISE NOTICE 'external objects required by %.% (not included in archive): %',
      current_setting('housekeeping.schema'),
      current_setting('housekeeping.table'),
      v_list;
  END IF;
END $$;
COMMIT;
\echo 'archive complete: {{archive_file}}'
