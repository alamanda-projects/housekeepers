-- housekeeping script: 1-archive
-- Decision ID: {{decision_id}}
-- Approved by: {{approved_by}} at {{approved_at}}
-- Prerequisites:
--   - Decision status is approved and the archive location is chosen by the data owner.
--   - The human executor has SELECT on the table and can write the archive file.
--   - The archive directory exists on the psql client machine.
--   - Only the human custodian runs this script; the agent never runs it.
-- Table: {{schema}}.{{table}}
-- Archive file: {{archive_file}}
\set ON_ERROR_STOP on
\set hk_schema '{{schema}}'
\set hk_table '{{table}}'
BEGIN READ ONLY;
\copy (SELECT * FROM {{schema_ident}}.{{table_ident}}) TO '{{archive_file}}' WITH (FORMAT csv, HEADER true)
COMMIT;
\echo 'archive complete: {{archive_file}}'
