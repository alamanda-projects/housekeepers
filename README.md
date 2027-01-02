# housekeepers

See what fills your PostgreSQL or MySQL storage, and decide what to do about it.

| I want to… | Start here |
| :--- | :--- |
| **See** what fills my database, what grows fast, and which large tables show no reads | [The app](#1-the-app-a-map-of-what-fills-your-database). One container image; a map of boxes, one per table, sized by storage. |
| **Manage** housekeeping with my coding agent: owners, retention, decisions, and an audit trail in git | [The `data-housekeeping` skill](#2-the-data-housekeeping-skill). Works in Claude Code and OpenCode. No server needed. |

They work separately. Together, the skill can use the app's history as evidence.

Both read metadata only. They never read the contents of your tables and never change your database.

BigQuery support is planned as a separate release. Design documents (in Indonesian): [docs/v1](docs/v1/README.md). License: [MIT](LICENSE).

## 1. The app: a map of what fills your database

The app stores its own history in SQLite inside a Docker volume and reads your database metadata on a schedule. The container image is `ghcr.io/alamanda-projects/housekeepers:0.1.0`.

### Before the first release

No image has been published yet. Build the same tag locally from a checkout of this repository; `docker-compose.yml` uses that tag, so Compose will not pull anything:

```sh
docker build -t ghcr.io/alamanda-projects/housekeepers:0.1.0 .
```

After the first release is published, this step is not needed: `docker compose up` pulls the image.

### Run from an empty folder

1. Create an empty folder with three files: `docker-compose.yml` (same as [docker-compose.yml](docker-compose.yml)), `housekeepers.yaml` (start from [housekeepers.example.yaml](housekeepers.example.yaml)), and `.env` (start from [.env.example](.env.example)):

   ```yaml
   # docker-compose.yml
   name: housekeepers

   services:
     web:
       image: ghcr.io/alamanda-projects/housekeepers:0.1.0
       ports:
         - "127.0.0.1:${HOUSEKEEPERS_PORT:-3200}:3200"
       env_file:
         - path: .env
           required: false
       environment:
         HOUSEKEEPERS_CONFIG: /config/housekeepers.yaml
         HOUSEKEEPERS_DATA: /data
       volumes:
         - type: bind
           source: .
           target: /config
           read_only: true
           bind:
             create_host_path: false
         - type: volume
           source: housekeepers-data
           target: /data
       init: true
       restart: unless-stopped

   volumes:
     housekeepers-data:
   ```

   ```yaml
   # housekeepers.yaml
   language: en
   snapshot_interval: 15m

   connections:
     - name: toko
       type: postgres
       url: ${TOKO_DB_URL}
       capacity: 500GB
   ```

   ```sh
   # .env
   HOUSEKEEPERS_PORT=3200
   TOKO_DB_URL=postgresql://housekeepers_ro:choose-a-password@host.docker.internal:5432/toko
   ```

   The linked example files show more options and a second connection for MySQL; the blocks above are enough to start. Replace the connection URL with your database. If the database runs on this same computer, use `host.docker.internal` (Docker Desktop and Colima); `localhost` inside the container is the container itself. To monitor MySQL as well, add a second connection with `type: mysql` and its URL in `.env`; see [Database users](#database-users).

2. Start the app and open <http://127.0.0.1:3200>:

   ```sh
   docker compose up -d
   ```

   The first snapshot runs immediately. Stop the app with `docker compose down`; the SQLite history stays in the `housekeepers-data` volume. `docker compose down -v` also removes that history.

   To build from source instead of using the image (for contributors), run `docker compose -f docker-compose.yml -f compose.build.yaml up --build` from a repository checkout. The container runs as the non-root `node` user.

### Demo with sample data

The demo uses the same image and needs no database, no Node on the host, and no outbound connection. It creates 240 days of sample history relative to the time it starts, in its own `housekeepers-demo` project and `housekeepers-demo-data` volume, so it never overwrites your real history. The screen marks it as sample data.

Create an empty folder with [docker-compose.demo.yml](docker-compose.demo.yml) as `docker-compose.demo.yml`:

```sh
docker compose -f docker-compose.demo.yml up -d
```

Open <http://127.0.0.1:3200>. If port 3200 is used by another app, set `HOUSEKEEPERS_DEMO_PORT=3210` before starting. Stop with `docker compose -f docker-compose.demo.yml down`; add `-v` to remove the demo volume.

### Opening the port

The app has **no login**. Anyone who can open its port sees table names, sizes, and activity. By default it binds only `127.0.0.1:3200` on the host and is not reachable from other machines. `HOUSEKEEPERS_PORT` in `.env` changes the host port, still on `127.0.0.1` only.

Do not expose it directly to a network. Use an SSH tunnel, for example `ssh -L 3200:127.0.0.1:3200 your-server`, or put it behind a reverse proxy that authenticates users. If the proxy uses another host name, add it to `allowed_hosts` in `housekeepers.yaml`; the app rejects unknown `Host` headers to prevent DNS rebinding. `allowed_hosts` does not add authentication.

## 2. The `data-housekeeping` skill

The skill runs inside your coding agent and writes results under `housekeeping/` in your project. It works in Claude Code and OpenCode and is independent of the app.

You need:

- Node.js 22 or newer, for the installer.
- The command-line client of your database on the same computer, because the agent runs the metadata queries with it: `psql` for PostgreSQL, `mysql` for MySQL. On macOS: `brew install libpq` or `brew install mysql-client`; Homebrew prints how to add them to your `PATH`. Check with `psql --version` or `mysql --version`.

From an empty project folder:

```sh
mkdir housekeeping-project
cd housekeeping-project
git init
npx skills add alamanda-projects/housekeepers --skill data-housekeeping -a claude-code -a opencode
```

Other install methods (GitHub CLI `gh skill install`, and the Claude Code plugin marketplace) are in [skills/data-housekeeping/README.md](skills/data-housekeeping/README.md).

Create a read-only database user first (see [Database users](#database-users)), then give the connection through the environment, for example `HOUSEKEEPERS_DATABASE_URL`, and never in a file under `housekeeping/`. Ask your agent:

- "Periksa table yang tidak terpakai."
- "Review retention for these tables and prepare an archive decision."
- "Write the archive script for this table after I approve it."

The skill reads metadata only. The hard rules, the workflow, and the five human-run scripts are in [skills/data-housekeeping/SKILL.md](skills/data-housekeeping/SKILL.md). Skill changes and version history: [skills/data-housekeeping/CHANGELOG.md](skills/data-housekeeping/CHANGELOG.md).

## Database users

Use a separate read-only user for the app and the skill.

### PostgreSQL 14 or newer

A user with no table grants is enough; table contents stay denied. Run as a database administrator:

```sql
CREATE ROLE housekeepers_ro LOGIN PASSWORD '<choose a strong password>';
GRANT CONNECT ON DATABASE toko TO housekeepers_ro;
```

No `GRANT SELECT` is needed or wanted. If default privileges grant table access, revoke them for this role. More detail: [skills/data-housekeeping/references/postgres.md](skills/data-housekeeping/references/postgres.md).

### MySQL 8.0 or newer

MySQL hides tables from a user without privileges, so grant only metadata access. MariaDB and MySQL below 8 are not supported. Run as a database administrator:

```sql
CREATE USER 'housekeepers_ro'@'%' IDENTIFIED BY '<choose a strong password>';
GRANT SHOW VIEW ON *.* TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.table_io_waits_summary_by_table TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_instruments TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_consumers TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_objects TO 'housekeepers_ro'@'%';
GRANT SELECT (CHANNEL_NAME) ON performance_schema.replication_connection_configuration TO 'housekeepers_ro'@'%';
```

Do not grant `SELECT ON performance_schema.*` or `PROCESS`: either can expose other users' query text. The database name in the URL is optional; the connector reads every visible schema except `mysql`, `sys`, `information_schema`, and `performance_schema`. TLS for MySQL and the full grant reference are in [skills/data-housekeeping/references/mysql.md](skills/data-housekeeping/references/mysql.md) and [.env.example](.env.example).

## Known limitations

- **Activity needs time.** Sizes appear after the first snapshot. Reads and writes need at least one later snapshot, and growth needs 30 days of history. Until then a table shows `not enough data yet`. `no reads seen` means the app saw no reads while it was watching, not that the table is safe to delete.
- **Statistics resets and MySQL restarts.** Both set the counters back to zero. The app detects this and never shows a negative number. If more than 24 hours passed since the previous snapshot, reads in between may be lost, so the observation period starts again.
- **MySQL activity can be unavailable.** Without the [grants listed above](#mysql-80-or-newer), or with `performance_schema` off, reads and writes show `not available` while sizes still appear. That time does not count as observation.
- **Replicas.** Counters only cover the server you connect to. Reads on the primary or on other replicas are not visible. The app shows a warning.
- **Reads that MySQL does not record.** Reading an empty table and foreign-key checks on a parent table leave no trace, so such a table can look unread. Backups with `mysqldump` do count as reads.
- **Reads that PostgreSQL does record.** Every scan counts, including `pg_dump`, foreign-key checks, and row lookups by `UPDATE`. Before PostgreSQL 16 there is no last-read time per table, so the app infers it from its own snapshots.
- **MySQL sizes are estimates.** Files on disk can be larger, because reserved space that is not filled yet is left out. Logs and system schemas are not counted.
- **Row counts are estimates** on both databases, and `not available` for a PostgreSQL table that was never analyzed.
- **Capacity from `node_exporter`.** If the server has more than one real disk and `mount` is not set for the connection, the app does not guess and asks you to set it.
- **Versions.** PostgreSQL 14 or newer and MySQL 8.0 or newer. MariaDB is not supported.
- **No login.** See [Opening the port](#opening-the-port).
- **Skill scripts on PostgreSQL 14.** If `3-quarantine.sql` runs right after `2-verify.sql`, reads from the restore test can be recorded late. `4-drop.sql` then refuses and the quarantine has to be repeated. No data is lost; wait a few seconds between the two scripts.

The skill's scripts have their own limits for partitioned tables, views, and external objects: see the guides for [PostgreSQL](skills/data-housekeeping/references/postgres.md) and [MySQL](skills/data-housekeeping/references/mysql.md).

## Checks for contributors

From `apps/web`:

```sh
npm ci
npm run check
HOUSEKEEPERS_E2E_PORT=3210 npm run e2e
```

`npm run check` needs the test databases from `ops/dev/`: `docker compose -f ops/dev/docker-compose.yml up -d --wait`. Gates and secrets scanning are described in [docs/v1/05-conventions.md](docs/v1/05-conventions.md). Security reports: [SECURITY.md](SECURITY.md).
