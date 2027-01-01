# Evidence and inventory

## Inventory files

Each check writes one CSV to `housekeeping/inventory/<YYYY-MM-DD>.csv`. File names use the date of the check. Do not overwrite an earlier file; the history across files provides observation time and read activity.

Header and columns:

```text
schema,table,kind,source_id,partitions,data_bytes,index_bytes,row_estimate,reads_total,writes_total,last_read_at,referenced_by_fk,referenced_by_view,stats_reset
```

| Column | Meaning |
| --- | --- |
| `schema`, `table` | Schema and table name exactly as stored in PostgreSQL. |
| `kind` | `table`, `partitioned`, or `materialized_view`. |
| `source_id` | PostgreSQL OID as text; changes when a table is recreated. |
| `partitions` | Number of partitions, 0 for non-partitioned tables. |
| `data_bytes`, `index_bytes` | Size from catalog metadata. Units are bytes; 1 GB = 1,000,000,000 bytes. |
| `row_estimate` | Estimated rows from `reltuples`; empty/`null` when never analyzed, never 0 as a substitute for unknown. |
| `reads_total`, `writes_total` | Cumulative counters since statistics reset; empty/`null` if unavailable. |
| `last_read_at` | Timestamp from the source when available (PostgreSQL 16+), else empty; derive from inventory deltas when possible. |
| `referenced_by_fk` | Semicolon-separated incoming FK references (`schema.table.constraint`), empty if none. |
| `referenced_by_view` | Semicolon-separated views/materialized views depending on the table, empty if none. |
| `stats_reset` | Database statistics reset time from `pg_stat_database`; empty if never reset or unknown. A change between inventory files means counters reset and deltas start again from the current value. |

Use `queries/postgres/inventory.sql` for a fresh snapshot. Keep missing values empty/`null`; never turn unknown into 0. Never write passwords, connection URLs, or table row data into an inventory file.

## Activity and status rules

Use these rules (they match the application's snapshot status rules):

- Compare a table (keyed by connection, schema, name) with the previous successful snapshot.
- No earlier snapshot: read/write delta is `null`.
- A reset occurs when a counter decreases, `source_id` changes, `stats_reset` changes, or (on sources whose counters disappear on restart) the server start time changes. On reset the delta is the current counter value.
- `last_read_at` uses the source timestamp when available; otherwise use the time of the last snapshot whose read delta was greater than zero.
- `observed_since` is the first inventory date containing the table. It moves to the current snapshot when a reset occurs and more than 24 hours passed since the previous snapshot.
- For status, use the newer of `last_read_at` and `observed_since` when there is no source timestamp.
- Age = `now` − reference time. With a `last_read_at` reference: ≤ `active_days` is `aktif`/`active`; between thresholds is `jarang`/`rare`; ≥ `idle_days` is `tidak terlihat dipakai`/`not seen used`. With an `observed_since` reference: below `idle_days` is `belum cukup data`/`not enough data`; at or above `idle_days` is `tidak terlihat dipakai`/`not seen used`.
- Thresholds come from `policy.yaml` (`active_days`, `idle_days`). They are organization policy, not DAMA requirements.

## Evidence to include with every recommendation

Each recommendation must state:

1. **Recoverable bytes (estimate)** — data plus index bytes, clearly labelled as an estimate; state "unknown" when size is unavailable.
2. **Who or what is affected** — owner, readers/writers, applications, FK/view references, or other known dependencies.
3. **Evidence with dates** — inventory file/date, counters, last read, observation period, retention dates, legal hold flag, and sources.
4. **What is unknown** — missing owner, unknown retention basis, unverified backups, jobs not visible in metadata, or missing stats.

Use careful wording: "no reads observed since <date>" or "not seen read within <idle_days> days", not "safe to delete". The word "estimate" must accompany calculated byte savings and dates extrapolated from metadata.

Write the dated summary report to `housekeeping/reports/<YYYY-MM-DD>.md` (always this path). Create a decision record only for recommendations `archive`, `dispose`, or `dispose_due`.
