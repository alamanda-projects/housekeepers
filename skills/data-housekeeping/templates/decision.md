---
decision_id: <YYYY-MM-DD>-<schema>.<table>
asset: <schema>.<table>
action: proposed        # archive | dispose | keep | optimize | observe | reject
status: proposed        # proposed -> approved -> executed -> verified, or rejected
recommendation: <needs_owner | dispose_due | observe | optimize | keep | archive | dispose>
owner: null
steward: null
approved_by: null       # name of the data owner who approved
approved_at: null       # YYYY-MM-DD, from the human statement
steward_approved_by: null
steward_approved_at: null
same_person_note: null  # record when one person holds both owner and steward roles
archive_location: null
quarantine_days: 30
next_review: null
decision: null          # internal path, optional
---

# Decision: <schema>.<table>

<!-- Create a decision record only for `archive`, `dispose`, or `dispose_due` recommendations. -->

## Recommendation and reason

<The recommendation from the rule table, first matching rule wins, with the reason. If `keep_until` is later than `dispose_by`, leave the register's `recommendation` field unchanged and ask the steward to fix the register.>

## Evidence (with dates)

- Inventory file(s) and date(s):
- Estimated size and recoverable bytes (estimate):
- Reads / writes / last read (with source and date):
- Observed since:
- References (FK, view, known job):
- Retention: `keep_until`, `dispose_by`, basis (or `unknown`):
- Legal hold: yes/no
- Unknown or unverified items:

## Who or what is affected

<Owner, applications, readers/writers, dependencies, and who must be consulted.>

## Approvals

- Data owner statement (name, date, exact scope):
- Data steward statement (name, date) for destruction:
- If the same person holds both roles, state it here:

## Copies to destroy (required for dispose)

<!-- Ask the user; never invent locations. Never write URLs or credentials. -->
copies: []
#  - location: daily backup
#    expires: 2027-02-28        # or unknown
#    removed_at: null
#    confirmed_by: null
# If the user stated there are no copies:
# no_copies_declared_by: <name>
# no_copies_declared_at: <YYYY-MM-DD>

## Scripts

- `housekeeping/scripts/<decision-id>/1-archive.sql`
- `housekeeping/scripts/<decision-id>/2-verify.sql`
- `housekeeping/scripts/<decision-id>/3-quarantine.sql`
- `housekeeping/scripts/<decision-id>/4-drop.sql`
- `housekeeping/scripts/<decision-id>/rollback.sql`

## Execution log

<!-- Filled by the human custodian, then summarised by the agent. -->

- Executed by:
- Executed at:
- Script and result:
- Bytes returned (estimate or measured):
- Restore verification (row count, checksum):
- Quarantine started at:
- Drop result:
- Copies confirmed removed (location, removed_at, confirmed_by):

## Review

- Next review date:
- Notes for next review:
