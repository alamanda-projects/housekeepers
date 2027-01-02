# Changelog

All notable changes to the `data-housekeeping` skill are recorded here. The skill version is independent of the application version.

## 0.3.0 — 2027-01-02

- Added MySQL 8.0+ support with a minimum-privilege user guide, TLS setup, `references/mysql.md`, and metadata queries in `queries/mysql/` (tables, database, inventory, references, privileges, session settings, and connector helpers).
- `queries/mysql/inventory.sql` writes CSV lines itself, including names with commas, quotes, and spaces, and marks invisible view references as `unknown`.
- Added MySQL script templates in `templates/scripts/mysql/`: `1-archive.sh` and `2-verify.sh` (mysqldump, restore into a separate schema, row count and checksum comparison), plus `3-quarantine.sql`, `4-drop.sql`, and `rollback.sql`.
- Credentials for MySQL scripts come from `--login-path` or `--defaults-extra-file`, never from a command line or script file.
- Activity-unavailable periods (for example MySQL with `performance_schema` off or missing privileges) are not observation time: status stays `belum cukup data` / `not enough data`, and a short gap of up to 24 hours keeps the earlier observation period.
- Kept the skill standalone and left the hard rules unchanged.

## 0.2.0 — 2027-01-02

- Added the needs-attention candidate rule matching the app: no reads seen at or above `min_size`, growing fast over 30 days with the `max(min_size, 10%)` threshold, involved-byte ordering, both-reasons handling, and the "still written" note.
- Added optional history reads from the running app using `GET` endpoints only, with snapshot time and evidence source, table names treated as data, and inventory fallback when the app is unreachable.
- Kept the skill standalone and left the hard rules unchanged.

## 0.1.0 — 2027-01-01

- Initial PostgreSQL release for Claude Code and OpenCode.
- Six-step workflow: inventory, classify, assess, decide, execute, evidence and review.
- Assessment rules, retention bounds (`keep_until`, `dispose_by`), legal hold, and destruction copies.
- Metadata-only PostgreSQL queries: tables, database, inventory, references, privileges.
- Templates for policy, register, decision, report, and five human-run scripts: archive, verify, quarantine, drop, rollback.
- Installation instructions for `npx skills`, `gh skill install`, and the Claude Code plugin marketplace.
