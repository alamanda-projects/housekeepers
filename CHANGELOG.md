# Changelog

All notable changes to the housekeepers app are recorded here. The `data-housekeeping` skill has its own changelog at [skills/data-housekeeping/CHANGELOG.md](skills/data-housekeeping/CHANGELOG.md).

## Unreleased (0.1.0)

### Added

- Storage map of tables sized by bytes, with schema zoom, a sortable list, table details, and a 30-day read chart.
- Metadata snapshots for PostgreSQL 14+ and MySQL 8.0+, using read-only sessions and metadata queries only.
- History and status: active, rarely read, no reads seen, not enough data yet, growth over 30 days, and a full-capacity estimate.
- Needs-attention list for tables with no reads at or above the minimum size and tables growing fast.
- Capacity from manual `capacity`, `threshold`, or `node_exporter`; database size from catalog metadata.
- Indonesian and English interface, with all UI text in both languages.
- SQLite history stored in a Docker volume, with detail retention and daily summaries.
- Single container image for `linux/amd64` and `linux/arm64`, running as a non-root user, with an image-content check that rejects dev tooling, agent files, configuration files, and SQLite files.
- Demo compose file with 240 days of sample data relative to start time, without a database.
- Compose setup with three files (`docker-compose.yml`, `housekeepers.yaml`, `.env`), plus a build file for contributors.
- Clear two-language setup screen when the configuration file is missing.
