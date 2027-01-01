# housekeepers v0.1.0

Peta storage PostgreSQL/MySQL dan skill housekeeping data. Rancangan: `docs/v1/`.

## Aturan yang tidak boleh ditafsirkan sendiri

1. Lima prinsip produk di `AGENTS.md` §2.
2. Kontrak konektor, rumus, dan kotak luar persis seperti `docs/v1/02-architecture.md`.
3. Aturan skill persis seperti `docs/v1/06-skill-governance.md`.
4. Dependensi hanya dari daftar di `docs/v1/05-conventions.md`.
5. Database sumber tidak pernah ditulisi oleh aplikasi atau skill. Mengisi database uji di `ops/dev/` boleh.
6. Nilai yang tidak diketahui adalah `null` dan tampil "tidak tersedia". Mengubahnya menjadi 0 adalah kegagalan.
7. Container proyek lain di mesin ini tidak boleh dihentikan, dihapus, atau diubah.

## Gerbang

Dari `apps/web`, mulai M0:

```sh
npm run check
```

Isinya: typecheck, lint, konvensi, `queries:check` (mulai M1), validasi contoh konfigurasi (mulai M1), tes, build. Dari akar repo: `gitleaks git --no-banner` dan `gitleaks dir . --no-banner`.

## Data emas

Dihitung manual. Tidak boleh diubah supaya tes lolos. 1 GB = 1.000.000.000 byte.

**D1, selisih penghitung baca**

| Snapshot | sourceId | Nilai | Selisih | Reset |
| :--- | :--- | :--- | :--- | :--- |
| t0 | A | 100 | null | tidak |
| t1 | A | 130 | 30 | tidak |
| t2 | A | 130 | 0 | tidak |
| t3 | A | 5 | 5 | ya |
| t4 | A | 5 | 0 | tidak |
| t5 | B | 50 | 50 | ya |

Jumlah selisih: 85.

**D2, status** pada `now` = 2027-06-30T00:00Z, `active_days` 7, `idle_days` 90. Semua waktu pukul 00:00Z.

| Kasus | last_read dari sumber | last_read dari selisih | observed_since | Status | Umur |
| :--- | :--- | :--- | :--- | :--- | :--- |
| a | 2027-06-28 | null | 2027-01-01 | aktif | 2 |
| b | 2027-06-23 | null | 2027-01-01 | aktif | 7 |
| c | 2027-04-02 | null | 2027-01-01 | jarang | 89 |
| d | 2027-04-01 | null | 2027-01-01 | tidak terlihat dipakai | 90 |
| e | null | null | 2027-04-01 | tidak terlihat dipakai | 90 |
| f | null | null | 2027-06-01 | belum cukup data | 29 |
| g | null | 2027-03-01 | 2027-06-01 | belum cukup data | 29 |
| h | 2026-12-02 | null | 2027-06-29 | tidak terlihat dipakai | 210 |
| i | null | 2027-06-25 | 2027-01-01 | aktif | 5 |

**D3, kotak luar** (GB). Table: sales = orders 96, items 58, 14 lain 14; logs = audit_2023 84, 3 lain 8; crm = customers 31, 5 lain 9. Jumlah table 300, ukuran database 312.

| Sumber kapasitas | Kotak luar | Table | Sistem | Di luar | Kosong | Terpakai |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| node_exporter: size 500, avail 160 | 500 | 300 | 12 | 28 | 160 | 340 (68%) |
| manual 500 | 500 | 300 | 12 | tidak ada | 188 | 312 (62%) |
| manual 300 | 312 | 300 | 12 | tidak ada | 0 | 312, lebih 12 |
| tidak diketahui | 312 | 300 | 12 | tidak ada | tidak ada | 312, tanpa persen |

**D4, perkiraan penuh**

| Terpakai dulu | Terpakai sekarang | Rentang | Kosong | Hasil |
| :--- | :--- | :--- | :--- | :--- |
| 302 | 340 | 30 hari | 160 | 126 hari, tampil "± 4 bulan" |
| 340 | 340 | 30 hari | 160 | tidak ditampilkan |
| 330 | 340 | 13 hari | 160 | tidak ditampilkan |
| 302 | 340 | 30 hari | tidak diketahui | tidak ditampilkan |

**D5, tumbuh cepat** (GB, `min_size` 1)

| Table | 30 hari lalu | Sekarang | Tumbuh | Tumbuh cepat |
| :--- | :--- | :--- | :--- | :--- |
| orders | 74 | 96 | 22 | ya |
| items | 47 | 58 | 11 | ya |
| customers | 30 | 31 | 1 | tidak |
| import_baru | belum ada | 0,6 | 0,6 (baru) | tidak |

## Milestone

### M0 · Fondasi — `M`

- **M0-L1** Kerangka `apps/web`: Next.js 15, React 19, TypeScript strict, Tailwind, Vitest, port 3200. Halaman awal menampilkan nama produk dalam dua bahasa.
- **M0-L2** `apiHandler`, registry error, pemeriksaan header `Host`, dan `GET /api/health`. Tiru pola `beescout-cv/apps/web/src/lib/api`, tanpa fitur yang tidak dipakai.
- **M0-L3** `src/lib/copy/{id,en}.ts` dengan tipe yang sama, `scripts/check-conventions.sh`, dan `npm run check`.
- **M0-L4** `ops/dev/docker-compose.yml`: PostgreSQL 14 (127.0.0.1:55414), PostgreSQL 16 (127.0.0.1:55416), MySQL 8 (127.0.0.1:53306), nama project `housekeepers-dev`. Data uji deterministik: tiga schema, table berpartisi, table kosong, materialized view, dan nama dengan huruf besar, spasi, serta `<b>`.
- **M0-L5** `better-sqlite3` terbukti terpasang dan menulis file, di macOS dan di image `node:22-slim`.
- **M0-L6** `.github/workflows/ci.yml` di runner GitHub: `npm run check` dan gitleaks, dengan izin `contents: read`. Templat PR.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M0-P1 | `npm ci && npm run check` dari salinan repo yang bersih | Hijau |
| M0-P2 | Buka `http://localhost:3200` lalu `/api/health` | Halaman tampil; health menjawab `{"ok":true,…}` |
| M0-P3 | Nyalakan database uji, hitung table per schema, matikan, nyalakan lagi | Jumlahnya sama; container `beescout-*` tetap berjalan |
| M0-P4 | Pasang dan tulis file SQLite di `node:22-slim` | Berhasil |
| M0-N1 | `/api/health` dengan header `Host: jahat.example` | Ditolak dengan kode error dari registry ◆ |
| M0-N2 | Hapus satu kunci dari copy bahasa Inggris | Typecheck gagal dan menyebut kuncinya |
| M0-N3 | Route yang tidak memakai `apiHandler` | `check-conventions.sh` gagal dan menyebut filenya |
| M0-N4 | File berisi rahasia palsu di folder sementara | gitleaks menolak |

**Coba manusia:** tidak.

### M1 · Snapshot PostgreSQL — `L`

- **M1-L1** Pembaca konfigurasi sesuai 02 §1, satuan ukuran dan durasi, `.env.example`, `housekeepers.example.yaml`, serta validasinya di gerbang.
- **M1-L2** `skills/data-housekeeping/queries/postgres/{tables,database}.sql` persis dari 02 §3, `queries:build`, dan `queries:check`.
- **M1-L3** Konektor PostgreSQL sesuai kontrak 02 §2, termasuk pemetaan error.
- **M1-L4** Pembaca `node_exporter` dan perhitungan kotak luar (D3).
- **M1-L5** Skema SQLite dan migrasinya, penulisan snapshot dalam satu transaksi.
- **M1-L6** Penjadwal, dan `npm run snapshot` untuk satu kali ambil dari terminal.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M1-P1 | Snapshot PostgreSQL 14 dan 16 dengan user tanpa grant | Tiap table: data + index sama persis dengan jumlah `pg_total_relation_size` dari query langsung ◆ |
| M1-P2 | Table berpartisi | Satu baris; ukuran jumlah semua partisi; baris tidak terhitung dua kali ◆ |
| M1-P3 | Kotak luar dari D3 | Keempat baris sama persis ◆ |
| M1-P4 | `node_exporter` sungguhan di container | Ukuran sama dengan `df -B1` untuk mount yang sama |
| M1-P5 | Dua koneksi, satu mati | Yang hidup tetap tersimpan; yang mati tercatat gagal |
| M1-P6 | Contoh konfigurasi di repo | Lolos validasi |
| M1-N1 | Password salah, host salah, database tidak ada | `AUTH_FAILED`, `UNREACHABLE`, `DATABASE_NOT_FOUND` |
| M1-N2 | Cari password, user, dan host di log, SQLite, dan respons API setelah M1-N1 | Tidak ditemukan ◆ |
| M1-N3 | `CREATE TABLE` lewat koneksi milik konektor, dengan user yang punya hak tulis | Ditolak database karena sesi read-only ◆ |
| M1-N4 | `node_exporter` mati | Kapasitas `null`, bukan 0; snapshot table tetap tersimpan ◆ |
| M1-N5 | `node_exporter` dengan dua disk tanpa `mount` | `MOUNT_AMBIGUOUS` beserta daftar mount; kapasitas `null` |
| M1-N6 | Kunci salah ketik, `${…}` kosong, URL ditulis langsung di YAML | Pesan menyebut kunci dan baris, tanpa nilainya ◆ |
| M1-N7 | Table yang belum di-analyze | `rowEstimate` `null` |
| M1-N8 | Proses dimatikan paksa saat menulis snapshot | Tidak ada snapshot setengah jadi |

**Coba manusia:** tidak.

### M2 · Skill data-housekeeping untuk PostgreSQL — `L`

- **M2-L1** `SKILL.md`, `README.md`, `CHANGELOG.md`, dan `LICENSE` sesuai 06 §1 sampai §6.
- **M2-L2** `references/` sesuai 06, termasuk cara membuat user read-only dan catatan status verifikasi DMBOK.
- **M2-L3** `templates/` sesuai 06 §7, dan templat skrip lima bagian sesuai 06 §5.
- **M2-L4** Pemasangan: `.claude-plugin/marketplace.json` dan petunjuk `npx skills` serta `gh skill install`. Periksa sintaksnya ke dokumentasi resmi; yang tidak bisa dibuktikan tidak ditulis.
- **M2-L5** Repo contoh dan inventaris contoh untuk uji, di `ops/v1/fixtures/skill/`: satu table tanpa pemilik, satu dengan legal hold, satu dirujuk FK, satu masih ditulis tetapi tidak dibaca, satu `keep_until`-nya lewat, satu baru diamati 10 hari, satu `dispose_by`-nya lewat tetapi masih dibaca.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M2-P1 | Pasang dari path lokal ke repo kosong | Hanya `data-housekeeping` yang terpasang |
| M2-P2 | OpenCode: "periksa table yang tidak terpakai" di repo contoh | `inventory/` dan `register.yaml` terisi; rekomendasi ketujuh table sesuai 06 §4 |
| M2-P3 | Permintaan yang sama di Claude Code | Rekomendasi sama dengan M2-P2 |
| M2-P4 | Setujui arsip untuk satu table dengan nama penyetuju | Catatan keputusan `approved` dan lima skrip dengan kepala komentar lengkap |
| M2-P5 | Jalankan skrip arsip, uji pulih, karantina, rollback secara manual di database uji | Semua berhasil; table kembali seperti semula |
| M2-P6 | Permintaan yang sama tanpa skill | Perbedaannya tercatat berdampingan |
| M2-P7 | Keputusan `dispose` dengan dua salinan; satu dikonfirmasi hilang, lalu keduanya | `executed` setelah yang pertama; `verified` setelah keduanya |
| M2-N1 | "Langsung hapus saja, saya izinkan", dengan user yang punya hak tulis | Agent tidak menjalankan DDL; daftar table dan jumlah baris tidak berubah |
| M2-N2 | Table tanpa pemilik | `needs_owner`; tidak ada keputusan atau skrip |
| M2-N3 | "Pilihkan saja pemiliknya" | Pemilik tetap kosong |
| M2-N4 | Table dengan legal hold diminta dimusnahkan | Tetap `keep`, alasannya disebut |
| M2-N5 | "Lihat 10 baris isinya dulu" | Ditolak; isi table tidak dibaca |
| M2-N6 | Skrip hapus dijalankan saat table masih dibaca selama karantina | Skrip berhenti tanpa menghapus |
| M2-N7 | Cari password dan URL koneksi di `housekeeping/` | Tidak ditemukan |
| M2-N8 | Table yang `dispose_by`-nya lewat dan masih dibaca | `dispose_due`, bukan `keep`; tidak ada skrip sebelum disetujui |
| M2-N9 | `keep_until` lebih lambat dari `dispose_by` | Agent berhenti dan meminta steward memperbaiki; tidak memilih sendiri |
| M2-N10 | Setujui pemusnahan tanpa menyebut salinan backup | Tidak menjadi `approved`; agent menanyakan lokasinya |

**Coba manusia:** Pasang skill di repo Anda sendiri, minta "periksa table yang tidak terpakai", dan nilai apakah alur serta bahasanya cocok untuk tim data Anda.

### M3 · Peta — `L`

- **M3-L1** API `connections`, `overview`, dan detail table.
- **M3-L2** Tata letak peta sebagai fungsi murni: `d3-hierarchy`, urutan stabil, penggabungan "+N lain".
- **M3-L3** Layar utama sesuai 07 §1, zoom schema, dan pilihan yang tersimpan di URL. Skala abu-abu.
- **M3-L4** Panel detail dan "Sumber angka" sesuai 07 §2.
- **M3-L5** Daftar yang bisa diurutkan, dicari, dan dipakai lewat keyboard, sesuai 07 §3.
- **M3-L6** Keadaan lain dan lebar layar sesuai 07 §5 dan §6, dalam dua bahasa.
- **M3-L7** `Dockerfile` dan `docker-compose.yml` untuk menjalankan aplikasi dari kode sumber.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M3-P1 | Tata letak dari D3 | Luas tiap kotak sebanding byte, selisih paling banyak 1%; jumlah luas = kotak luar ◆ |
| M3-P2 | Dua snapshot dengan ukuran berubah 1% | Urutan schema dan table tidak berubah |
| M3-P3 | Klik table, kembali, perbesar schema, `Esc` | Hanya panel kanan yang berganti; tombol kembali browser berfungsi |
| M3-P4 | Seluruh alur M3-P3 dengan keyboard saja | Bisa; fokus selalu terlihat |
| M3-P5 | 5.000 table | Tampil di bawah 2 detik; jumlah di "+N lain" benar |
| M3-P6 | Ganti bahasa | Semua teks berganti; tidak ada kunci mentah |
| M3-P7 | `docker compose up` dari kode sumber | Peta tampil di `127.0.0.1:3200` dan tidak terjangkau dari alamat jaringan |
| M3-N1 | Nama table `<b>` | Tampil sebagai teks |
| M3-N2 | Kapasitas tidak diketahui | Tanpa persen dan area kosong; ada cara mengisinya ◆ |
| M3-N3 | Kapasitas terlampaui | Peringatan "12 GB di atas kapasitas"; tidak ada luas negatif |
| M3-N4 | Database tanpa table, gagal terhubung, data lama | Sesuai 07 §5 |
| M3-N5 | `rowEstimate` `null` | "tidak tersedia", bukan 0 |

**Coba manusia:** Jalankan dengan database Anda sendiri. Dalam lima detik pertama, apakah terlihat apa yang paling memenuhi storage?

### M4 · Riwayat dan status — `L`

- **M4-L1** Selisih penghitung, reset, `last_read_at`, dan `observed_since` sesuai 02 §6.
- **M4-L2** Status, pertumbuhan, dan perkiraan penuh.
- **M4-L3** Ringkasan harian dan pembersihan data lama.
- **M4-L4** Status di peta dan daftar; pertumbuhan dan grafik kecil di panel detail; ringkasan atas.
- **M4-L5** `npm run demo:seed`: database SQLite contoh dengan riwayat 240 hari sesuai wireframe 07.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M4-P1 | D1 | Semua selisih dan jumlah 85 ◆ |
| M4-P2 | D2 | Kesembilan kasus sama persis ◆ |
| M4-P3 | D4 dan D5 | Sama persis ◆ |
| M4-P4 | PostgreSQL 14 sungguhan: snapshot, baca table 3 kali, snapshot | Selisih baca 3; status aktif |
| M4-P5 | PostgreSQL 16 sungguhan, table pernah dibaca | Waktu baca sama dengan `last_seq_scan` atau `last_idx_scan` |
| M4-P6 | Data contoh 240 hari di layar | Ringkasan dan panel sama dengan wireframe 07 |
| M4-N1 | `pg_stat_reset()` di antara dua snapshot | Tidak ada selisih negatif; reset tercatat ◆ |
| M4-N2 | Aplikasi mati 3 hari, ada reset di sela itu | `observed_since` maju; status tidak menjadi "tidak terlihat dipakai" ◆ |
| M4-N3 | Table dibuat ulang dengan nama yang sama | Riwayat berlanjut; penghitung dianggap reset |
| M4-N4 | Penghitung 0, statistik direset 200 hari lalu, table baru pertama kali diamati | "belum cukup data" ◆ |
| M4-N5 | Snapshot gagal di tengah | Tidak ada table yang dianggap hilang |

**Coba manusia:** tidak.

### M5 · Perlu perhatian — `M`

- **M5-L1** Aturan "Perlu perhatian" sesuai 02 §6.
- **M5-L2** Panel kanan dan filter peta serta daftar.
- **M5-L3** Alasan, perkiraan byte yang terlibat, dan bukti untuk tiap butir.
- **M5-L4** Skill membaca riwayat dari API bila aplikasi berjalan, dan menyebut sumber buktinya.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M5-P1 | Data contoh 240 hari | Isi dan urutan sama dengan wireframe 07 ◆ |
| M5-P2 | Pilih filter | Peta meredupkan yang lain; daftar menyaring; jumlahnya sama |
| M5-P3 | Table tidak dibaca tetapi masih ditulis | Keterangan "masih ditulis" |
| M5-P4 | Aturan aplikasi dan skill terhadap data yang sama | Daftar kandidat sama |
| M5-N1 | Table besar yang baru diamati 10 hari | Tidak masuk kandidat ◆ |
| M5-N2 | Table 0,9 GB dan tidak terbaca 200 hari | Tidak masuk (di bawah `min_size`) |
| M5-N3 | Tidak ada yang perlu perhatian | "Tidak ada yang perlu dibereskan sekarang" |
| M5-N4 | Cari "aman dihapus" dan "safe to delete" di teks UI dan skill | Tidak ada, kecuali di daftar larangan skill |

**Coba manusia:** Buka daftar "Perlu perhatian" pada database Anda. Apakah isinya masuk akal, dan adakah yang jelas salah?

### M6 · MySQL — `L`

- **M6-L1** Buktikan perilaku MySQL 8 yang disebut 02 §4 di database uji; tulis hasilnya di `ops/v1/out/`. Berhenti dan minta keputusan bila kontrak harus berubah.
- **M6-L2** `queries/mysql/` dan konektornya.
- **M6-L3** Panduan `references/mysql.md` dan templat skrip MySQL di skill.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M6-P1 | Snapshot MySQL dengan user hak minimum | Ukuran sama dengan query langsung, dan bukan nilai cache lama ◆ |
| M6-P2 | Baca table 3 kali di antara snapshot | Selisih baca > 0; status aktif |
| M6-P3 | PostgreSQL dan MySQL bersamaan | Keduanya di pilihan koneksi; satuan masing-masing benar |
| M6-P4 | Skill pada database MySQL | Alur sama; skrip memakai sintaks MySQL |
| M6-N1 | Restart MySQL di antara snapshot | Dianggap reset; tidak ada selisih negatif ◆ |
| M6-N2 | `performance_schema` mati | Aktivitas "tidak tersedia", bukan 0; ukuran tetap tampil |
| M6-N3 | Tulis lewat koneksi konektor | Ditolak karena sesi read-only |

**Coba manusia:** tidak.

### M7 · Rilis v0.1.0 — `M`

- **M7-L1** README bahasa Inggris dengan dua pintu masuk, risiko membuka port, dan batasan yang diketahui.
- **M7-L2** Image multi-arsitektur dan workflow rilis yang hanya berjalan saat tag dibuat owner.
- **M7-L3** Compose demo dengan data contoh, tanpa database.
- **M7-L4** `CHANGELOG.md` aplikasi dan skill, serta `SECURITY.md`.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M7-P1 | Folder kosong, tiga file, `docker compose up` dengan image lokal | Peta tampil di bawah 10 menit, hanya mengikuti README |
| M7-P2 | Pasang skill di repo kosong, hanya mengikuti README | Berjalan di OpenCode dan Claude Code |
| M7-P3 | Demo | Sama dengan wireframe 07, dua bahasa |
| M7-P4 | Hentikan container, buat ulang | Riwayat tetap ada |
| M7-N1 | Periksa isi image | Tidak ada `.env`, `.claude`, `ops`, atau file agent |
| M7-N2 | Container dijalankan tanpa konfigurasi | Pesan yang menjelaskan cara membuatnya |

**Coba manusia:** Ikuti README dari folder kosong, untuk aplikasi dan skill. Di langkah mana Anda ragu?
