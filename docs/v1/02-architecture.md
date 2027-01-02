# 02 Arsitektur

```text
database ──(query metadata, read-only)──▶ konektor ──▶ snapshot ──▶ SQLite ──▶ API ──▶ peta
                                                          ▲
node_exporter (opsional) ─────── kapasitas disk ──────────┘
```

Satu proses Next.js. Penjadwal dimulai dari `instrumentation.ts`, hanya bila `NEXT_RUNTIME === "nodejs"`, dan tidak boleh berjalan ganda saat hot reload. Satu koneksi yang gagal tidak menghentikan koneksi lain.

## 1. Konfigurasi

`housekeepers.yaml`, lokasinya dari env `HOUSEKEEPERS_CONFIG` (bawaan `/config/housekeepers.yaml` di container). SQLite di `HOUSEKEEPERS_DATA` (bawaan `/data`).

| Kunci | Wajib | Bawaan | Keterangan |
| :--- | :--- | :--- | :--- |
| `language` | tidak | `en` | `id` atau `en`; pengguna tetap bisa menggantinya di layar |
| `snapshot_interval` | tidak | `15m` | 5m sampai 24h |
| `allowed_hosts` | tidak | `[]` | Tambahan untuk [05](05-conventions.md) |
| `rules.active_days` | tidak | 7 | |
| `rules.idle_days` | tidak | 90 | Harus lebih besar dari `active_days` |
| `rules.min_size` | tidak | `1GB` | |
| `connections[].name` | ya | | Unik; huruf kecil, angka, `-` |
| `connections[].type` | ya | | `postgres` atau `mysql` |
| `connections[].url` | ya | | Harus berbentuk `${NAMA}` |
| `connections[].capacity` | tidak | | Ukuran, misalnya `500GB` |
| `connections[].threshold` | tidak | | Ukuran; garis peringatan |
| `connections[].node_exporter` | tidak | | URL http(s); diabaikan bila `capacity` diisi |
| `connections[].mount` | tidak | | Mount disk database, bila `node_exporter` melaporkan lebih dari satu |
| `connections[].exclude_schemas` | tidak | `[]` | |

Kunci yang tidak dikenal ditolak. Pesan menyebut kunci dan nomor baris, tidak pernah nilainya.

`.env.example`:

```bash
# Salin menjadi .env, jangan di-commit.
# Pakai user read-only. Karakter khusus di password ditulis dalam bentuk URL (@ menjadi %40).
TOKO_DB_URL=postgresql://housekeepers_ro:ganti-password@10.0.0.4:5432/toko
ERP_DB_URL=mysql://housekeepers_ro:ganti-password@10.0.0.5:3306/erp
```

`housekeepers.example.yaml`:

```yaml
# Salin menjadi housekeepers.yaml. Aman di-commit karena tidak memuat rahasia.
language: id                # id | en
snapshot_interval: 15m

rules:
  active_days: 7            # dibaca dalam 7 hari = aktif
  idle_days: 90             # tidak terbaca 90 hari = tidak terlihat dipakai
  min_size: 1GB             # lebih kecil dari ini tidak masuk "Perlu perhatian"

connections:
  - name: toko-produksi
    type: postgres
    url: ${TOKO_DB_URL}
    capacity: 500GB         # ukuran disk, diisi manual
    threshold: 400GB        # opsional, garis peringatan

  - name: erp
    type: mysql
    url: ${ERP_DB_URL}
    node_exporter: http://10.0.0.5:9100/metrics   # opsional, pengganti capacity
    exclude_schemas: [tmp]  # opsional
```

## 2. Kontrak konektor

`apps/web/src/lib/connectors/types.ts`. Perubahan hanya dengan persetujuan owner.

```ts
export type ConnectorErrorCode =
  | "UNREACHABLE" | "AUTH_FAILED" | "DATABASE_NOT_FOUND" | "PERMISSION_DENIED"
  | "TIMEOUT" | "UNSUPPORTED_VERSION" | "UNKNOWN";

export interface TableReading {
  schema: string;
  name: string;
  /** Identitas fisik dari sumber (oid di PostgreSQL). Berubah = table dibuat ulang. */
  sourceId: string | null;
  kind: "table" | "partitioned" | "materialized_view";
  partitions: number;
  dataBytes: number;
  indexBytes: number;
  rowEstimate: number | null;   // null = tidak diketahui
  readsTotal: number | null;    // kumulatif sejak statistik direset
  writesTotal: number | null;
  lastReadAt: number | null;    // hanya bila sumber mencatatnya
}

export interface SourceReading {
  takenAt: number;
  databaseBytes: number | null;
  statsResetAt: number | null;
  startedAt: number | null;
  readUnit: string;             // "scan" di PostgreSQL
  writeUnit: string;            // "row"
  warnings: ("REPLICA_STATS")[];
  tables: TableReading[];
}

export interface Connector {
  check(signal: AbortSignal): Promise<{ ok: true; version: string } | { ok: false; code: ConnectorErrorCode }>;
  collect(signal: AbortSignal): Promise<SourceReading>;
}
```

Kapasitas disk sengaja di luar kontrak ini, karena tidak semua sumber punya disk (BigQuery).

## 3. PostgreSQL 14+

Sudah dicoba di PostgreSQL 14 dan 16 (2026-12-31). **User tanpa grant apa pun cukup**: metadata terbaca, sedangkan isi table ditolak.

```sql
CREATE ROLE housekeepers_ro LOGIN PASSWORD '...';
-- Tidak perlu GRANT SELECT. CONNECT biasanya sudah dimiliki semua user.
```

`skills/data-housekeeping/queries/postgres/tables.sql`:

```sql
SELECT n.nspname AS schema_name, r.relname AS table_name, r.oid::text AS source_id,
  CASE r.relkind WHEN 'p' THEN 'partitioned' WHEN 'm' THEN 'materialized_view' ELSE 'table' END AS kind,
  count(*) FILTER (WHERE c.relispartition)::int AS partitions,
  sum(pg_table_size(c.oid))::bigint AS data_bytes,
  sum(pg_indexes_size(c.oid))::bigint AS index_bytes,
  CASE WHEN bool_or(c.reltuples < 0) FILTER (WHERE c.relkind <> 'p') THEN NULL
       ELSE sum(c.reltuples) FILTER (WHERE c.relkind <> 'p')::bigint END AS row_estimate,
  sum(coalesce(s.seq_scan,0) + coalesce(s.idx_scan,0))::bigint AS reads_total,
  sum(coalesce(s.n_tup_ins,0) + coalesce(s.n_tup_upd,0) + coalesce(s.n_tup_del,0))::bigint AS writes_total,
  max(greatest((to_jsonb(s)->>'last_seq_scan')::timestamptz, (to_jsonb(s)->>'last_idx_scan')::timestamptz)) AS last_read_at
FROM pg_class c
JOIN pg_class r ON r.oid = CASE WHEN c.relispartition THEN pg_partition_root(c.oid) ELSE c.oid END
JOIN pg_namespace n ON n.oid = r.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE c.relkind IN ('r','m','p') AND n.nspname NOT IN ('pg_catalog','information_schema')
  AND n.nspname !~ '^pg_(toast|temp)'
GROUP BY n.nspname, r.relname, r.oid, r.relkind ORDER BY 1,2;
```

`database.sql`: `pg_database_size(current_database())`, `stats_reset` dari `pg_stat_database`, `pg_postmaster_start_time()`, `pg_is_in_recovery()`, dan versi.

- Sesi: `default_transaction_read_only=on`, `statement_timeout=30000`.
- `last_seq_scan` dan `last_idx_scan` baru ada di PostgreSQL 16. Lewat `to_jsonb`, query yang sama berjalan di versi lama dan mengembalikan null.
- `stats_reset` bisa null; artinya belum pernah direset, atau tidak diketahui.
- `reltuples = -1` berarti belum pernah di-analyze, jadi `null`.
- Partisi digabung ke table induknya. `reltuples` induk tidak ikut dijumlahkan karena sudah memuat total anaknya.
- Bila `pg_is_in_recovery()` benar: peringatan `REPLICA_STATS`, karena statistik replica hanya mencatat pembacaan di replica itu.
- Penghitung baca mencakup semua scan: aplikasi, `pg_dump`, pemeriksaan FK, dan `UPDATE` yang mencari barisnya.

## 4. MySQL 8+

Sudah dicoba di MySQL 8.0.46 dan 8.4.13 (2027-01-02); hasilnya sama. MariaDB tidak didukung.

**User minimum.** Tanpa hak apa pun, MySQL menyembunyikan semua table, jadi berbeda dengan PostgreSQL dibutuhkan satu hak kecil. Isi table tetap ditolak.

```sql
CREATE USER 'housekeepers_ro'@'%' IDENTIFIED BY '...';
GRANT SHOW VIEW ON *.* TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.table_io_waits_summary_by_table TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_instruments TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_consumers TO 'housekeepers_ro'@'%';
GRANT SELECT ON performance_schema.setup_objects TO 'housekeepers_ro'@'%';
GRANT SELECT (CHANNEL_NAME) ON performance_schema.replication_connection_configuration TO 'housekeepers_ro'@'%';
```

Jangan memberi `SELECT ON performance_schema.*` atau `PROCESS`: keduanya membuka teks query pengguna lain.

- **Cakupan:** semua schema yang terlihat oleh user, selain `mysql`, `sys`, `information_schema`, dan `performance_schema`. Nama database di URL hanya dipakai untuk menyambung dan boleh kosong. Membatasi schema dilakukan lewat `GRANT` atau `exclude_schemas`.
- Bila `information_schema.SCHEMATA` hanya memuat `information_schema` dan `performance_schema`, user tidak punya hak: `PERMISSION_DENIED`, bukan "0 table".
- **Sesi:** `SET SESSION TRANSACTION READ ONLY` (tulis dan DDL ditolak dengan error 1792), `max_execution_time=30000`, `information_schema_stats_expiry=0`.
- **Ukuran:** `DATA_LENGTH + INDEX_LENGTH` dari `information_schema.TABLES`. Dengan cache bawaan (24 jam) ukuran table yang baru diisi tetap 16 KB. Dengan `information_schema_stats_expiry=0` angkanya ikut statistik InnoDB, yang menyusul dalam beberapa detik. Ini perkiraan: ruang yang sudah dipesan tetapi belum terisi (`DATA_FREE`) tidak termasuk, jadi file di disk bisa lebih besar.
- **Ukuran database:** jumlah ukuran semua table di cakupan, sebelum `exclude_schemas`. Log biner, undo, redo, dan schema sistem tidak bisa diukur tanpa hak `PROCESS`; layar menyebutkannya sebagai batasan.
- **Penghitung:** `COUNT_READ` dan `COUNT_WRITE` dari `table_io_waits_summary_by_table`. Satuannya **baris**, bukan scan: membaca 1.000 baris menambah 1.000. `readUnit` dan `writeUnit` = `"row"`.
- Membaca table kosong dan pemeriksaan FK pada table induk **tidak tercatat**. `mysqldump`, `CHECKSUM TABLE`, serta `UPDATE` dan `DELETE` yang mencari barisnya tercatat. Query metadata kita tidak tercatat.
- Table tanpa baris di `table_io_waits_summary_by_table` belum dibuka sejak server menyala, jadi nilainya 0. Itu hanya berlaku bila `performance_schema` menyala, instrumen `wait/io/table/sql/handler` dan consumer `global_instrumentation` aktif, table itu tidak dikecualikan di `setup_objects` (aturan paling spesifik menang), dan `Performance_schema_table_instances_lost` = 0. Selain itu, atau bila salah satu hak di atas tidak ada: aktivitas `null`, ukuran tetap tampil.
- **Restart** mengosongkan penghitung. `startedAt` = `UNIX_TIMESTAMP() - Uptime`, keduanya dari **satu statement yang sama**; bila dipisah, nilainya bisa bergeser 1 detik dan setiap snapshot tampak seperti restart.
- `TRUNCATE TABLE`, `RENAME TABLE`, dan `DROP` mengosongkan penghitung table itu. `ALTER TABLE` tidak, tetapi mengubah `CREATE_TIME`; karena itu `sourceId` = `null` dan `CREATE_TIME` tidak dipakai sebagai identitas.
- `statsResetAt` dan `lastReadAt` = `null`; MySQL tidak mencatatnya. `rowEstimate` = `TABLE_ROWS`, perkiraan. Partisi digabung ke table induknya.
- **Masa tanpa penghitung bukan masa pengamatan.** Selama aktivitas tidak tersedia, statusnya "belum cukup data", berapa pun lamanya, dan masa itu tidak ikut dihitung sesudah penghitung menyala lagi.
- Peringatan `REPLICA_STATS` bila ada channel replikasi atau `@@global.innodb_read_only` = 1.
- Rujukan FK terlihat lewat `REFERENTIAL_CONSTRAINTS`. Rujukan dari view **tidak terlihat** oleh user minimum, jadi skill menulis `unknown`, bukan kosong.
- 2.000 table terbaca dalam 0,04 detik.

## 5. Kapasitas dan kotak luar

Sumber kapasitas: `capacity` manual, atau `node_exporter`, atau tidak diketahui.

`node_exporter`: baca `node_filesystem_size_bytes` dan `node_filesystem_avail_bytes`. Abaikan `tmpfs`, `overlay`, `squashfs`, `ramfs`, `devtmpfs`, dan mount di bawah `/boot`, `/run`, `/snap`, `/var/lib/docker`. Tersisa satu: pakai. Lebih dari satu dan `mount` kosong: jangan menebak; status `MOUNT_AMBIGUOUS` beserta daftar mount-nya. Batas waktu 5 detik, ukuran respons paling banyak 5 MB.

| Area | Manual | node_exporter | Tidak diketahui |
| :--- | :--- | :--- | :--- |
| Table | jumlah semua table | sama | sama |
| Sistem dan lainnya | `db − table` | sama | sama |
| Di luar database ini | tidak ditampilkan | `size − avail − db` | tidak ditampilkan |
| Kosong | `capacity − db` | `avail` | tidak ditampilkan |
| Kotak luar | `capacity` | `size` | `db` |

Hasil negatif menjadi 0. Bila `db` melebihi kapasitas, kotak luar = `db` dan peringatan kelebihan ditampilkan. "Terpakai" = kotak luar − kosong.

## 6. Riwayat dan status

### Selisih penghitung

Untuk tiap table (kunci: koneksi, schema, nama), bandingkan dengan snapshot berhasil sebelumnya:

- Belum ada sebelumnya: selisih `null`.
- **Reset** bila nilai turun, `sourceId` berubah, `statsResetAt` berubah menjadi nilai lain, atau `startedAt` berubah pada sumber yang penghitungnya hilang saat restart (MySQL). Selisih = nilai sekarang.
- Selain itu: sekarang − sebelumnya.

Kunci memakai nama, bukan `sourceId`, karena banyak pipeline membuat ulang table setiap hari dengan nama yang sama.

### Waktu acuan

- `last_read_at`: waktu dari sumber bila ada; bila tidak, waktu snapshot terakhir yang selisih bacanya > 0.
- `observed_since`: waktu snapshot pertama yang memuat table itu. Maju ke waktu snapshot sekarang bila terjadi reset **dan** jarak dari snapshot sebelumnya lebih dari 24 jam, karena pembacaan di sela itu hilang.

### Status

1. `last_read_at` dari sumber: acuan = `last_read_at`.
2. Selain itu: acuan = yang lebih baru antara `last_read_at` dan `observed_since`.
3. Umur = `now` − acuan.

| Acuan | Umur ≤ `active_days` | di antaranya | Umur ≥ `idle_days` |
| :--- | :--- | :--- | :--- |
| `last_read_at` | aktif | jarang | tidak terlihat dipakai |
| `observed_since` | belum cukup data | belum cukup data | tidak terlihat dipakai |

Penghitung bernilai 0 sejak reset lama **tidak** dipakai untuk memendekkan pengamatan: table itu bisa saja baru dibuat kemarin, dan PostgreSQL tidak mencatat waktu pembuatan table. Faktanya cukup ditampilkan di "Sumber angka".

### Pertumbuhan dan perkiraan penuh

- Pertumbuhan 30 hari = ukuran sekarang − ukuran harian terdekat dengan 30 hari lalu. Table yang muncul di tengah periode dihitung dari 0 dan ditandai "baru". Bila koneksi belum diamati 30 hari: `null`.
- **Tumbuh cepat** bila pertumbuhan ≥ yang lebih besar antara `min_size` dan 10% ukuran 30 hari lalu.
- **Perkiraan penuh** = kosong ÷ rata-rata pertumbuhan pemakaian per hari, dari riwayat 14 sampai 30 hari. Tidak ditampilkan bila riwayat < 14 hari, kapasitas tidak diketahui, pertumbuhan ≤ 0, atau hasilnya > 5 tahun.

### Perlu perhatian

Gabungan "tidak terlihat dipakai" dengan ukuran ≥ `min_size`, dan "tumbuh cepat". Diurutkan menurut byte: ukuran untuk yang pertama, pertumbuhan untuk yang kedua. Table yang tidak terbaca tetapi masih ditulis diberi keterangan "masih ditulis".

## 7. SQLite

| Table | Isi |
| :--- | :--- |
| `connections` | nama, tipe |
| `snapshots` | koneksi, waktu, berhasil/kode error, ukuran database, kapasitas dan sumbernya, avail, waktu reset, waktu mulai |
| `tables` | koneksi, schema, nama, jenis, `source_id`, `first_seen_at`, `observed_since`, `last_seen_at`, `last_read_at` dan sumbernya, `last_write_at` |
| `table_snapshots` | snapshot, table, byte data dan index, baris, penghitung, selisih, reset |
| `table_daily` | table, hari (UTC), ukuran terakhir, jumlah selisih baca dan tulis |
| `connection_daily` | koneksi, hari, ukuran database, terpakai, kapasitas |

Rinci disimpan 7 hari, harian 400 hari. Satu snapshot ditulis dalam satu transaksi: utuh atau tidak sama sekali. Snapshot gagal dicatat, tidak dianggap "semua table hilang". Mode WAL. Rahasia dan URL koneksi tidak pernah disimpan.

## 8. API

| Route | Isi |
| :--- | :--- |
| `GET /api/health` | Status proses |
| `GET /api/connections` | Daftar koneksi, waktu snapshot, kode error |
| `GET /api/connections/[name]/overview` | Ringkasan, area, semua table |
| `GET /api/connections/[name]/tables/[id]` | Detail dan deret 30 hari |
