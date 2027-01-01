# Retention, legal hold, and decisions

## Two retention bounds

- `keep_until` is the **earliest** date on which the data may be destroyed. Before it, a non-legal-hold table that is not read should be archived if retention is still in force. It may be null.
- `dispose_by` is the **latest** date by which the data must be destroyed. It may be null.
- If both dates are present and `keep_until` is later than `dispose_by`, stop work on that table and ask the data steward to fix the register. Do not choose one date yourself, leave the register's `recommendation` field unchanged until the steward fixes it, and do not create a decision or scripts.
- A `dispose_by` that falls before the next scheduled review must be mentioned in the report.
- If retention is unknown, do not invent a legal basis or a date. Write `unknown` or `null`. A table that is not read with unknown retention is a candidate for `archive`, not `dispose`.

## Legal hold

A table with `legal_hold: true` always gets `keep`. This outranks every other rule, including a passed `dispose_by` and an explicit request to destroy it. State in the answer that a legal hold is the reason. Only a human data steward can lift a legal hold; the agent never changes the flag.

## Decision states

```text
proposed -> approved -> executed -> verified
                  \-> rejected
```

- `proposed`: the agent prepared the decision and recommendation; no scripts yet.
- `approved`: a named human approved it on a recorded date. For `dispose`, both owner and steward approved, and the copies list requirement is satisfied.
- `executed`: a human ran the approved script and recorded the result. For `dispose`, the status stays `executed` until every listed copy has `removed_at` and `confirmed_by`.
- `verified`: the restore test passed for `archive`; for `dispose`, all remaining copies are confirmed removed.
- `rejected`: a human declined the proposal; record why.

Create a decision record only for `archive`, `dispose`, or `dispose_due` recommendations; do not create one for `keep`, `observe`, `optimize`, or `needs_owner`. A decision record lives in `housekeeping/decisions/<YYYY-MM-DD>-<schema>.<table>.md`. The register points to it through `decision`.

## Copies and backups for destruction

`DROP TABLE` does not destroy data in backups, archives, replicas, or exports. Every `dispose` decision must list all copies:

```yaml
copies:
  - location: daily backup          # no URL or credential
    expires: 2027-02-28             # or unknown
    removed_at: null
    confirmed_by: null
```

- The agent asks the user for the locations and never invents them.
- If the user says there are no copies, record that statement with the person's name and the date in the decision.
- An empty list that was never discussed, or a list that was not asked for, cannot make a decision `approved`.
- A past `expires` date is not evidence that a copy is gone. Only `removed_at` and `confirmed_by` confirm removal.
- Update the decision after each confirmation. With two copies, confirming one keeps the status `executed`; after both have `removed_at` and `confirmed_by`, set `verified`.

For `archive`, the archived copy is intentional. `verified` means the restore test matched row count and checksum.

## Review dates

`review_every_days` in `policy.yaml` sets the next review date. Fill `next_review` in `register.yaml` after a recommendation or execution. `observe` recommendations always carry a review date. A passed `dispose_by` is called out in the report even when the table is still being read. The summary report is always written to `housekeeping/reports/<YYYY-MM-DD>.md`.
