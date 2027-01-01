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

## Try with demo data (no database needed)

The demo writes a SQLite history of 240 days to `apps/web/demo/` and never touches any source database. It refuses to overwrite a SQLite file that was not produced by `demo:seed`.

From `apps/web`:

```sh
npm ci
npm run demo:seed
HOUSEKEEPERS_CONFIG=demo/housekeepers.yaml \
HOUSEKEEPERS_DATA=demo \
DEMO_DB_URL=postgresql://demo:demo@127.0.0.1:1/demo \
HOUSEKEEPERS_DISABLE_SCHEDULER=1 \
npm run dev
```

Open <http://127.0.0.1:3200/?connection=toko-produksi>. Run `npm run demo:seed` again to reset the demo database. The connection URL in the demo config is a placeholder: the scheduler is disabled for this view, so no database is contacted.

## Run with Docker

The app runs from source with Docker Compose and stores its SQLite history in a named volume. Only `127.0.0.1:3200` is published on the host, so it is not reachable from other machines.

1. Copy the example configuration and environment file (never commit `.env`):

   ```sh
   cp housekeepers.example.yaml housekeepers.yaml
   cp .env.example .env
   ```

   Remove the connections you do not need; MySQL is not supported yet. Edit `housekeepers.yaml` and set the connection URLs in `.env`. If the database runs on this same computer, use `host.docker.internal` as the host instead of `localhost` (Docker Desktop and Colima), because `localhost` inside the container is the container itself. The config is mounted read-only at `/config/housekeepers.yaml` and `/data` uses the `housekeepers-data` volume. The Compose project is named `housekeepers`, separate from the test databases in `ops/dev` (`housekeepers-dev`).

2. Start it (with Colima or Docker Desktop):

   ```sh
   docker compose up --build
   ```

3. Open <http://127.0.0.1:3200>. Stop it with Ctrl+C or:

   ```sh
   docker compose down
   ```

   `docker compose down -v` also removes the saved SQLite data.

`better-sqlite3` and the generated query files are built into the image; the container runs as the non-root `node` user. To fill in capacity, set `capacity: 500GB` (or `node_exporter`) in `housekeepers.yaml`.
