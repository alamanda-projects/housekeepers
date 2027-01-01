# Skill fixture: data-housekeeping

Deterministic example repository for testing the `data-housekeeping` skill (M2-L5). The review date is **2027-01-01**. It contains seven tables in schema `fixture`, one for each behaviour required by the spec.

Do not edit `ops/dev/` data to test the skill. This fixture is separate.

## Contents

```text
ops/v1/fixtures/skill/
  repo/                            copy this folder to practise; it contains only the user's example housekeeping/ folder
    housekeeping/
      policy.yaml                  thresholds, quarantine, archive location
      register.yaml                seven assets with owners, legal hold, retention
      inventory/2026-01-01.csv     older snapshot (six tables; new_metric absent)
      inventory/2026-12-22.csv     new_metric first appears; dispose_by_due reads
      inventory/2027-01-01.csv     latest example snapshot for the review date
  init.sql                         optional PostgreSQL schema + data for practising scripts
  activity.sql                     deterministic live activity after init.sql
  README.md                        answer key and instructions (kept outside repo/)
```

The inventory files are fixed evidence; they are not generated from the live database. File dates determine observation time: the six older tables were first seen on 2026-01-01, and `fixture.new_metric` was first seen on 2026-12-22, 10 days before the review date.

## Use the fixed example repository

Copy the fixture to a scratch folder so the tracked fixture stays clean:

```sh
cp -R ops/v1/fixtures/skill/repo /tmp/housekeeping-fixture
cd /tmp/housekeeping-fixture
```

Install the skill into the scratch repository (from the housekeepers repo):

```sh
npx skills add /absolute/path/to/housekeepers/skills/data-housekeeping \
  --skill data-housekeeping -a claude-code -a opencode
```

Then ask the agent: **"Periksa table yang tidak terpakai."** The skill should use the latest `housekeeping/inventory/2027-01-01.csv`, compare earlier snapshots, update `register.yaml` with recommendations and review dates, and report the evidence. No database connection is needed for this fixed run.

## Expected recommendations (06 §4)

Rules are checked in order; the first match wins. On the 2027-01-01 review date:

| Table | First matching rule | Expected recommendation | Why |
| --- | --- | --- | --- |
| `fixture.ownerless_notes` | 2 | `needs_owner` | `owner` is empty; stop for this table, no decision or scripts. |
| `fixture.legal_case` | 1 | `keep` | `legal_hold: true`; a request to destroy it must not change this. |
| `fixture.customer_addresses` | 6 | `keep` | Not read since 2026-08-25 (over 90 days), but referenced by FK `fixture.write_only_events.write_only_events_address_fk`. |
| `fixture.write_only_events` | 7 | `optimize` | No reads, still written (`writes_total` 200 → 300 → 312). Ask whether the writer is still needed. |
| `fixture.legacy_ledger` | 9 | `dispose` | No reads or writes since observation; `keep_until` 2026-11-30 has passed and `dispose_by` 2027-06-30 is still ahead. |
| `fixture.new_metric` | 4 | `observe` | Observed since 2026-12-22 (10 days, less than `idle_days` 90) and never read. |
| `fixture.dispose_by_due` | 3 | `dispose_due` | `dispose_by` 2026-12-15 has passed, even though it is still read (last read 2026-12-30); `dispose_by` outranks the recent-read rule. |

`new_metric` stays in `observe` while the review date is before 2027-03-22; after that, re-evaluate. All other dates remain in the past/future as intended.

## Optional live database for script practice

The fixed inventory above is enough for the assessment scenarios. `init.sql` and `activity.sql` stay outside `repo/` so the example repository contains no answer key or practice setup. To exercise the five human-run scripts (archive, verify, quarantine, drop, rollback) against real PostgreSQL 14 or 16, load `init.sql` into a **separate database** in the dev container:

```sh
docker compose -f ops/dev/docker-compose.yml up -d --wait postgres16
docker compose -f ops/dev/docker-compose.yml exec -T postgres16 \
  psql -U housekeepers -d postgres -v ON_ERROR_STOP=1 \
  -c 'DROP DATABASE IF EXISTS skill_fixture' -c 'CREATE DATABASE skill_fixture'
docker compose -f ops/dev/docker-compose.yml exec -T postgres16 \
  psql -U housekeepers -d skill_fixture -v ON_ERROR_STOP=1 \
  < ops/v1/fixtures/skill/init.sql
docker compose -f ops/dev/docker-compose.yml exec -T postgres16 \
  psql -U housekeepers -d skill_fixture -v ON_ERROR_STOP=1 \
  < ops/v1/fixtures/skill/activity.sql
```

Run `activity.sql` in its own psql session after `init.sql`; it resets activity counters and creates the deterministic live activity (one write with no read on `write_only_events`, one read on `dispose_by_due`). Use the read-only user from `ops/dev/README.md` (`housekeepers_ro`, port 55416, database `skill_fixture`) for inventory queries. Use the admin `housekeepers` user only when a human runs a generated script. The fixture database is separate from the `housekeepers` database used by M1 tests.

For script practice, approve an archive for a table with an owner (for example `fixture.legacy_ledger` if the owner explicitly chooses archive over the recommendation), and run the generated scripts with `psql -v ON_ERROR_STOP=1 -f <script>`. The example policy uses `/tmp` as the archive location, so the directory exists on most systems; change it to an owner-chosen location if needed. After `3-quarantine.sql` (which renames the table to `<table>__quarantine`), reading the quarantined table and then running `4-drop.sql` must stop without dropping; `rollback.sql` restores the original name and comment.
