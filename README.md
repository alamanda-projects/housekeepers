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

   Replace the connection URL with your database. If the database runs on this same computer, use `host.docker.internal` (Docker Desktop and Colima); `localhost` inside the container is the container itself. To monitor MySQL as well, add a second connection with `type: mysql` and its URL in `.env`; see [Database users](#database-users).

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

Requires Node.js 22 or newer for the installer. From an empty project folder:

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

- **Activity needs more than one snapshot.** Sizes appear after the first snapshot. Reads and writes come from counter differences, so they need at least one later snapshot; growth uses a 30-day window and is `not available` until the connection has that much history. Until there is a read time or enough observation, status shows `not enough data yet`; a table that has been observed for `idle_days` or longer without reads shows `not seen used`.
- **Statistics reset and MySQL restart.** PostgreSQL `stats_reset`, a MySQL server restart (`startedAt`), and MySQL `TRUNCATE`, `RENAME`, or `DROP` for one table reset counters. The app detects the reset and stops comparing across it; the difference for that snapshot is the current counter value. `observed_since` only moves forward to the current snapshot when the reset comes after a gap of more than 24 hours since the previous snapshot, because reads in that gap are lost; otherwise the observation start stays as it was. `ALTER TABLE` does not reset counters, but it changes the creation time, so creation time is not used as table identity.
- **MySQL activity can be unavailable.** Without the `performance_schema` grants and instruments listed above, or after instance data was lost, read and write counts are `not available` while sizes still show. Time without counters is not observation time: status stays `not enough data yet` for as long as counters are unavailable, and that time is not counted after they work again.
- **Replicas.** On a replica, counters only record activity on that replica (or this server for MySQL); reads on the primary are not visible. The app shows a warning (also when MySQL has a replication channel or is read-only).
- **Empty tables and foreign-key checks in MySQL.** Reading an empty table and foreign-key checks on a parent table are not recorded, so such a table can look unread. `mysqldump`, `CHECKSUM TABLE`, and `UPDATE`/`DELETE` lookups are recorded. The app's own metadata queries are not recorded. Foreign keys referenced from views are not visible to the minimum user, so the skill writes `unknown`.
- **MySQL sizes are estimates.** Size comes from `DATA_LENGTH + INDEX_LENGTH`; reserved but unused space (`DATA_FREE`) is excluded, so the file on disk can be larger, and `information_schema_stats_expiry=0` follows InnoDB statistics that can lag a few seconds. Binary logs, undo, redo, and system schemas are not counted without `PROCESS`.
- **Row counts are estimates.** PostgreSQL uses `reltuples`, shown as `not available` when it is negative (the table has never been analyzed). MySQL uses `TABLE_ROWS`.
- **Capacity from `node_exporter`.** Pseudo filesystems (including `tmpfs`, `overlay`, and Docker paths) are ignored. If more than one real mount remains and `mount` is not set in the connection, the app does not guess: it reports an ambiguous mount. A request times out after 5 seconds.
- **MySQL and MariaDB versions.** MySQL 8.0 and newer are supported. MariaDB and MySQL below 8 are not supported.
- **No login.** The app trusts anyone who can reach its port; use an SSH tunnel or an authenticated reverse proxy, as described above.
- **PostgreSQL 14 quarantine timing.** If `3-quarantine.sql` runs immediately after `2-verify.sql`, reads from the restore test can be recorded late; `4-drop.sql` then refuses and the quarantine has to be repeated. No data is lost. Wait a few seconds between the two scripts.
- **More detail.** PostgreSQL read counters count every scan (including `pg_dump`, foreign-key checks, and `UPDATE` lookups). Before PostgreSQL 16 there is no per-table last-read timestamp, so last read is inferred from snapshots whose read count increased. Partitions are merged into their parent table on both databases. The skill scripts also have limits for partitioned tables, materialized views, and external objects; see [skills/data-housekeeping/references/postgres.md](skills/data-housekeeping/references/postgres.md) and [references/mysql.md](skills/data-housekeeping/references/mysql.md).

## Checks for contributors

From `apps/web`:

```sh
npm ci
npm run check
HOUSEKEEPERS_E2E_PORT=3210 npm run e2e
```

`npm run check` needs the test databases from `ops/dev/`: `docker compose -f ops/dev/docker-compose.yml up -d --wait`. Gates and secrets scanning are described in [docs/v1/05-conventions.md](docs/v1/05-conventions.md). Security reports: [SECURITY.md](SECURITY.md).
