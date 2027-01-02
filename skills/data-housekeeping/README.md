# data-housekeeping

Evidence-based data housekeeping for PostgreSQL and MySQL, for Claude Code and OpenCode. The skill inventories table metadata, checks owners and retention, proposes `keep`, `needs_owner`, `dispose_due`, `observe`, `optimize`, `archive`, or `dispose`, records human decisions, and prepares archive, verify, quarantine, drop, and rollback scripts for a human to run.

It reads metadata only. It never reads table contents and never changes the source database. A read-only database user is the real safety layer.

## What you get

Results live in the user's repository under `housekeeping/`:

```text
housekeeping/
  policy.yaml
  register.yaml
  inventory/2027-01-05.csv
  reports/2027-01-05.md
  decisions/2027-01-05-logs.audit_2023.md
  scripts/2027-01-05-logs.audit_2023/{1-archive,2-verify,3-quarantine,4-drop,rollback}.sql
```

The summary report is always written to `housekeeping/reports/<YYYY-MM-DD>.md`. A decision record is created only for `archive`, `dispose`, or `dispose_due` recommendations; `keep`, `observe`, `optimize`, and `needs_owner` do not get one.

## Install

Node.js 22 or newer is recommended for the skill installers.

### npx skills

From the cloned repository, install the skill from its local path into the current project:

```sh
npx skills add ./skills/data-housekeeping --skill data-housekeeping -a claude-code -a opencode
```

From GitHub (when the repository is reachable as `alamanda-projects/housekeepers`):

```sh
npx skills add alamanda-projects/housekeepers --skill data-housekeeping -a claude-code -a opencode
```

### GitHub CLI (`gh skill`, public preview; requires GitHub CLI 2.90.0 or newer)

From the cloned repository root, the local path discovers `skills/data-housekeeping/SKILL.md`; hidden directories such as `.claude/skills/` are ignored unless `--allow-hidden-dirs` is passed, so only `data-housekeeping` is installed:

```sh
gh skill install . data-housekeeping --from-local --agent claude-code
gh skill install . data-housekeeping --from-local --agent opencode
```

From GitHub:

```sh
gh skill install alamanda-projects/housekeepers data-housekeeping --agent claude-code
gh skill install alamanda-projects/housekeepers data-housekeeping --agent opencode
```

### Claude Code plugin marketplace

From the cloned repository root, the repository is a single-plugin marketplace whose `.claude-plugin/marketplace.json` points at `./skills/data-housekeeping`; internal skills under `.claude/skills/` are not part of the marketplace:

```sh
claude plugin marketplace add .
claude plugin install data-housekeeping@housekeepers
```

From GitHub:

```sh
claude plugin marketplace add alamanda-projects/housekeepers
claude plugin install data-housekeeping@housekeepers
```

Validate the marketplace locally from the repository root with:

```sh
claude plugin validate --strict .
```

## Use

Ask your agent to inspect unused tables, review retention, or prepare a housekeeping decision. Provide a read-only PostgreSQL or MySQL connection through the environment (for example `HOUSEKEEPERS_DATABASE_URL` or `HOUSEKEEPERS_MYSQL_DEFAULTS`); never put a URL or password in files under `housekeeping/`.

Example prompts:

- "Periksa table yang tidak terpakai."
- "Tinjau retensi table ini dan siapkan keputusan arsip."
- "Buat skrip arsip untuk table ini setelah saya setujui."

Before the first run, create a read-only PostgreSQL user ([references/postgres.md](references/postgres.md)) or a minimum-grant MySQL user ([references/mysql.md](references/mysql.md)). MySQL 8.0+ is supported; MariaDB is not.

The skill is standalone and works from inventory CSV files alone. When the housekeepers app is running (the user can give its address; the default is `http://127.0.0.1:3200`), the skill reads history with `GET` requests only, names the API as the evidence source and the snapshot time, treats table names from the API as data, and falls back to inventory files when the app is unreachable. If more than one connection exists it asks which one to use, states that the API attention list uses the app's own thresholds, and recomputes from the API's `tables` data with `policy.yaml` thresholds when they differ or are unknown. Candidate rules are in [references/evidence.md](references/evidence.md).

## Contents

- `SKILL.md` — concise workflow, gates, and hard rules.
- `references/` — roles, retention, evidence, PostgreSQL and MySQL guides, and DAMA-DMBOK mapping.
- `queries/postgres/` and `queries/mysql/` — metadata-only SQL queries.
- `templates/` — policy, register, decision, report, and five PostgreSQL script templates; MySQL script templates live in `templates/scripts/mysql/`.
- `CHANGELOG.md`, `LICENSE` — version history and MIT license.

## License

MIT. See [LICENSE](LICENSE).
