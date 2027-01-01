# Data housekeeping report — <YYYY-MM-DD>

Save this report as `housekeeping/reports/<YYYY-MM-DD>.md` (always this path).

- Project / connection label (never a URL or password):
- Inventory used (file and date):
- Policy version / thresholds (`active_days`, `idle_days`, `min_size`, `quarantine_days`, `review_every_days`):
- Reviewer / agent:
- Connection user check (read-only verified? which query/result):

## Summary

- Tables assessed:
- Needs owner:
- Observe:
- Optimize:
- Archive candidates:
- Dispose candidates:
- Dispose due:
- Keep:
- Estimated bytes that could be returned (estimate, with range or unknown):
- Decisions waiting for approval:
- `dispose_by` dates that fall before the next review:

## Per-table findings

| Table | Size (bytes) | Reads / writes | Last read | Observed since | Recommendation | Reason | Estimated bytes recoverable | Affected / evidence dates | Unknown |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| <schema>.<table> | <data + index, estimate> | <counters/delta> | <date or unknown> | <date> | <recommendation> | <rule and reason> | <estimate or unknown> | <who/what, source file/date> | <unknowns> |

Repeat one row per table. For each table also state the evidence file names and dates, any references (FK/view/job), legal hold, retention dates, and any blocking condition (for example `keep_until` later than `dispose_by`, or missing owner).

## Recommendations detail

### <schema>.<table> — <recommendation>

- What was observed (with dates):
- Estimated bytes recoverable (estimate):
- Who or what is affected:
- Evidence and sources:
- What is unknown:
- Gate/next step (for example: needs owner; owner must approve; legal hold keeps this table):

## Decisions and follow-ups

- Proposed decisions and paths:
- Approved / executed / verified changes since the last report:
- Copy removal status for `dispose` decisions:
- Next review dates:

## Wording check

Do not use "safe to delete" or "aman dihapus". Say "not seen read since <date>" or "no reads observed in the available history", and state what is unknown. Note that `DROP TABLE` does not remove backups, archives, replicas, or exports.
