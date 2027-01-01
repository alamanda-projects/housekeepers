# 03 Backlog

Isi v0.1.0 ada di [ops/v1/spec.md](../../ops/v1/spec.md). Dokumen ini berisi yang ditunda.

## v0.2.0: BigQuery (rilis terpisah)

Tidak dikerjakan sebelum v0.1.0 rilis. Dua bagian: storage dulu, lalu jobs, cache, dan biaya. Skill mendapat `queries/bigquery/` pada rilis yang sama.

- **Peta (keputusan owner):** kotak luar = 100% ukuran BigQuery, tanpa kapasitas atau area kosong. `threshold` adalah nilai uang per bulan (storage + jobs) dalam `currency: IDR|USD` dengan `exchange_rate` dari pengguna.
- Sumber: `INFORMATION_SCHEMA.TABLE_STORAGE` dan `JOBS`, per region, interval awal 6 jam karena tiap query ditagih minimal 10 MB. Kredensial lewat `GOOGLE_APPLICATION_CREDENTIALS`.
- **Storage:** byte aktif dan jangka panjang × tarif. **Jobs on-demand:** `total_bytes_billed` × tarif per TiB, dikurangi jatah gratis per bulan. **Jobs dengan reservation:** `total_slot_ms` × tarif slot-jam, dilabeli perkiraan bobot karena kapasitas menganggur dan komitmen tidak terlihat.
- Tarif bawaan dari halaman harga resmi (on-demand $6,25/TiB), disimpan beserta tanggal rujukan dan bisa ditimpa di konfigurasi. Tarif khusus Jakarta belum ditemukan; dicek saat dikerjakan. Kurs diisi pengguna, tidak diambil otomatis.
- Semua angka berlabel "perkiraan", bukan pengganti tagihan. Biaya query milik housekeepers sendiri ikut ditampilkan.
- **Tab Jobs:** jumlah jalan, byte ditagih/slot, perkiraan biaya, pemilik; dikelompokkan dengan `query_info.query_hashes.normalized_literals`.
- Baris `SCRIPT` dikecualikan supaya tidak terhitung dua kali. Job gagal dan cache = Rp 0; job dibatalkan tetap bisa ditagih.
- **Cache:** job cache tidak mengisi `referenced_tables` maupun hash query, jadi tidak bisa dikaitkan ke table. Tetapi cache hanya bertahan sekitar 24 jam, dan pembacaan asli yang mengisinya tetap tercatat. Status table karena itu tetap sah untuk ambang harian ke atas; yang kurang hanya jumlah baca.
- **Pantauan cache:** persentase job dari cache dan jumlahnya per pengguna/hari. Query berulang tanpa cache menjadi saran, dengan kemungkinan sebab: table berubah, fungsi waktu, teks query berbeda, atau hasil ditulis ke table tujuan.
- Riwayat job hanya 180 hari; snapshot sendiri memperpanjangnya.
- Biaya job per table ditulis "job yang melibatkan table ini", tidak dibagi dan tidak dijumlahkan antar-table.
- Saran yang menulis ulang table harus memperingatkan bahwa hitungan 90 hari tarif jangka panjang terulang.
- Teks query tidak diambil atau disimpan. Email pengguna disamarkan secara default dan bisa ditampilkan lewat konfigurasi.
- Izin: `bigquery.metadataViewer`, `bigquery.user`, `bigquery.resourceViewer`. `TABLE_STORAGE` perlu diaktifkan dengan `enable_info_schema_storage`; bila belum, tampilkan panduannya.

Rujukan (dibaca 2026-12-31): [harga](https://cloud.google.com/bigquery/pricing), [JOBS](https://docs.cloud.google.com/bigquery/docs/information-schema-jobs), [TABLE_STORAGE](https://docs.cloud.google.com/bigquery/docs/information-schema-table-storage), [cache](https://docs.cloud.google.com/bigquery/docs/cached-results).

Contoh konfigurasi:

```yaml
  - name: warehouse
    type: bigquery
    project: perusahaan-dwh
    region: asia-southeast2
    threshold: 15000000     # per bulan, storage + jobs
    currency: IDR           # atau USD
    exchange_rate: 16000    # rupiah per dolar, diisi sendiri
```

## Setelah itu (belum dijadwalkan)

- Kapasitas otomatis lewat ekstensi `system_stats`, folder di disk yang sama, atau API RDS dan Cloud SQL.
- Aplikasi menampilkan register dan keputusan dari skill.
- Alert, login dan multi-user.
- Snowflake, Redshift, dan MariaDB.
