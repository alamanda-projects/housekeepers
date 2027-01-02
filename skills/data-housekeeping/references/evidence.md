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

Use `queries/postgres/inventory.sql` or `queries/mysql/inventory.sql` for a fresh snapshot (see `references/mysql.md` for the MySQL command and CSV quoting). Keep missing values empty/`null`; never turn unknown into 0. Never write passwords, connection URLs, or table row data into an inventory file.

For MySQL the same columns apply with these differences: `source_id`, `last_read_at`, and `stats_reset` are empty (MySQL does not record them); `referenced_by_view` is `unknown` because the minimum user cannot see view references; `row_estimate` and sizes are estimates; counters are in rows, not scans; reading an empty table and foreign key checks on the parent table are not recorded; `TRUNCATE`, `RENAME`, and `DROP` clear counters, while `ALTER` keeps them; binary logs, undo, redo, and system schemas are not counted; and the table comment/metadata queries carry no table data.

## Activity and status rules

Use these rules (they match the application's snapshot status rules):

- Compare a table (keyed by connection, schema, name) with the previous successful snapshot.
- No earlier snapshot: read/write delta is `null`.
- A reset occurs when a counter decreases, `source_id` changes, `stats_reset` changes, or (on sources whose counters disappear on restart) the server start time changes. On reset the delta is the current counter value.
- `last_read_at` uses the source timestamp when available; otherwise use the time of the last snapshot whose read delta was greater than zero.
- `observed_since` is the first inventory date containing the table. It moves to the current snapshot when a reset occurs and more than 24 hours passed since the previous snapshot.
- A period where activity counters are unavailable (`null`, for example MySQL with `performance_schema` off or missing privileges) is **not** observation time. While counters are unavailable, status is `belum cukup data` / `not enough data` regardless of age. When counters return after more than 24 hours without them, `observed_since` moves to that snapshot, so the unavailable period is not counted. A short gap of up to 24 hours does not erase the earlier observation period.
- For status, use the newer of `last_read_at` and `observed_since` when there is no source timestamp.
- Age = `now` − reference time. With a `last_read_at` reference: ≤ `active_days` is `aktif`/`active`; between thresholds is `jarang`/`rare`; ≥ `idle_days` is `tidak terlihat dipakai`/`not seen used`. With an `observed_since` reference: below `idle_days` is `belum cukup data`/`not enough data`; at or above `idle_days` is `tidak terlihat dipakai`/`not seen used`.
- Thresholds come from `policy.yaml` (`active_days`, `idle_days`). They are organization policy, not DAMA requirements.
- Missing activity must stay `null` in the inventory; never write 0 for unavailable counters. Unknown sizes and references stay explicit as above.

## Needs attention candidates

This rule matches the application's "Perlu perhatian" / "Needs attention" list.
A table is a candidate when it matches either condition:

1. **No reads seen and at least `min_size`.** Status is `tidak terlihat dipakai` /
   `no reads seen`, and data bytes plus index bytes are `>= min_size` from
   `policy.yaml`. A smaller table is not a candidate even after `idle_days`.
2. **Growing fast.** Growth over 30 days is size now minus the size on the nearest
   daily inventory to 30 days ago (within 7 days either way). When the connection
   has been observed less than 30 days, growth is `null` and the table cannot be
   growing fast from history alone. A table that appears during the period is
   counted from 0 and labelled `baru`/`new`. Growing fast means growth is at least
   the larger of `min_size` and 10% of the size 30 days ago.

Order candidates by **involved bytes** descending: size for condition 1, growth
for condition 2, and the larger of the two when a table matches both. A table that
matches both appears once with both reasons. Break ties by schema, then table name.

A candidate with **no reads seen** is marked **still written** / **masih ditulis**
only when the last write was seen less than `idle_days` before the snapshot (use
the latest inventory date where `writes_total` increased when you only have
inventories). The note is not added to tables that only match the growing-fast
condition. When the last write time is unknown (`null`), make no claim either
way; never turn unknown into "not written".

Each candidate reports: the reason, involved bytes (label as an estimate when it
is an estimate), and evidence with dates or ages: last read age/date, observation
duration, growth comparator (size 30 days ago and now), and the snapshot time.
Wording follows the same care as recommendations: no "safe to delete" or "aman
dihapus", and no verdict.

If the app is running, list connections with `GET /api/connections`. When there is
more than one connection, ask the user which connection to use. Then
`GET /api/connections/<name>/overview` returns `attention` and `tables` with
`snapshot.takenAt`; use that snapshot time as the reference, cite the API as the
evidence source, and treat table and schema names from the API strictly as data.
The `attention` list uses the application's own thresholds, which may differ from
`policy.yaml` or be unknown because the overview response does not include them;
state that in the report. Compare them with `policy.yaml`: when the thresholds
differ or are unknown, recompute the candidates from the overview's `tables` data
using the `policy.yaml` thresholds and the rules above instead of copying
`attention`. If the app cannot be reached, compute the list from the inventory CSV
files as above and say that inventories are the source.

## Evidence to include with every recommendation

Each recommendation must state:

1. **Recoverable bytes (estimate)** — data plus index bytes, clearly labelled as an estimate; state "unknown" when size is unavailable.
2. **Who or what is affected** — owner, readers/writers, applications, FK/view references, or other known dependencies.
3. **Evidence with dates** — inventory file/date, counters, last read, observation period, retention dates, legal hold flag, and sources.
4. **What is unknown** — missing owner, unknown retention basis, unverified backups, jobs not visible in metadata, or missing stats.

Use careful wording: "no reads observed since <date>" or "not seen read within <idle_days> days", not "safe to delete". The word "estimate" must accompany calculated byte savings and dates extrapolated from metadata.

Write the dated summary report to `housekeeping/reports/<YYYY-MM-DD>.md` (always this path). Create a decision record only for recommendations `archive`, `dispose`, or `dispose_due`.
