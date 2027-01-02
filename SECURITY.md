# Security policy

## Supported versions

| Version | Supported |
| :--- | :--- |
| Latest 0.1.x release | Yes |
| Older releases | No |

Before 1.0, only the latest released version receives security fixes.

## Report a vulnerability

Do not report security problems in a public issue, discussion, or pull request.

Use **Report a vulnerability** in the **Security** tab of the GitHub repository. That opens a private report visible only to the repository owner and you.

If you do not see that button, open a public issue that only asks the maintainer to contact you privately, without any details about the problem: no description of the vulnerability, affected versions, reproduction steps, or logs. The maintainer will arrange a private channel.

Do not include real database credentials, connection URLs, or table contents in a report; use redacted examples.

## What counts as a security issue here

housekeepers reads database metadata only, never table contents, and never writes to the source database. Security issues for this product include:

- Connection URLs, passwords, tokens, or other secrets appearing in SQLite, logs, API responses, error messages, or image history.
- Reading table contents or writing to a source database, including SQL injection through metadata queries or configuration.
- Bypassing the `Host` header check (DNS rebinding) or otherwise making the app accept requests it documents as rejected.
- Reading or writing files outside the app's configured data directory, arbitrary command execution, or code execution through configuration, API inputs, or table names.
- The image containing secrets, `.env*` files, agent instructions, source-operation files, dev dependencies, or SQLite databases, or running as root.
- The `data-housekeeping` skill writing a password or connection URL into `housekeeping/`, or running DDL or DML against a source database instead of preparing scripts for a human.

The app has no login by design; the documented default binds `127.0.0.1` only. Exposing it publicly against that advice is an operational risk, not a vulnerability in the default setup. A way to bypass the documented host/port protections is still a security issue.

## Out of scope

- Feature requests and general bugs without a security impact.
- Reports that require an attacker to already control the host, the Docker daemon, or the database administrator account.
