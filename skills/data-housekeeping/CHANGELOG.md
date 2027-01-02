# Changelog

All notable changes to the `data-housekeeping` skill are recorded here. The skill version is independent of the application version.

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
