# housekeepers

See what fills your database, and decide what to do about it.

> **Status: in design.** Nothing is ready to install yet.

| I want to… | Use |
| :--- | :--- |
| **See** what fills my PostgreSQL or MySQL storage, what grows fast, and which large tables show no reads | The **app**: a map of boxes, one per table, sized by storage. Runs with Docker. |
| **Manage** housekeeping with my coding agent: owners, retention, decisions, and an audit trail in git | The **`data-housekeeping` skill** for Claude Code and OpenCode. No server needed. |

They work separately. Together, the skill can use the app's history as evidence.

Both read metadata only. They never read the contents of your tables, and never change your database.

BigQuery support is planned as a separate release.

Design documents (in Indonesian): [docs/v1](docs/v1/README.md). License: [MIT](LICENSE).
