# Database uji

```sh
docker compose -f ops/dev/docker-compose.yml up -d --wait
docker compose -f ops/dev/docker-compose.yml down
```

| Service | Alamat | Image |
| :--- | :--- | :--- |
| `postgres14` | `127.0.0.1:55414` | `postgres:14-alpine` |
| `postgres16` | `127.0.0.1:55416` | `postgres:16-alpine` |
| `mysql8` | `127.0.0.1:53306` | `mysql:8.0` |
| `node_exporter` | `127.0.0.1:59100` | `prom/node-exporter:v1.8.2` |

Project name: `housekeepers-dev`. Semua port hanya diikat ke `127.0.0.1`.
Data uji deterministik ada di `postgres/init.sql` dan `mysql/init.sql`, dijalankan
saat volume kosong. Untuk mengulang dari awal, pakai `down -v`.

Fixture berisi tiga schema (`sales`, `logs`, `crm`), table berpartisi
(`sales.events`), table kosong (`logs.empty_table`), materialized view
(`crm.customer_summary`, hanya PostgreSQL), dan nama dengan huruf besar, spasi,
serta `<b>` (`sales."Orders ARCHIVE"`, `crm."Customers Lama"`, `logs."Tabel <b>"`).

Kredensial pengembangan (bukan rahasia produksi): user `housekeepers` dengan
password `housekeepers_dev`. PostgreSQL juga punya `housekeepers_ro` dengan
password `housekeepers_ro_dev` tanpa GRANT. MySQL punya `housekeepers_ro`
dengan password `housekeepers_ro_dev` dan hak minimum: `SHOW VIEW` global,
`SELECT` pada `performance_schema.table_io_waits_summary_by_table`,
`setup_instruments`, `setup_consumers`, `setup_objects`, dan kolom
`CHANNEL_NAME` pada `performance_schema.replication_connection_configuration`.
Isi table tetap ditolak. Bila volume MySQL sudah ada sebelum user ini
ditambahkan, tes membuat user ujinya sendiri bila belum ada.
