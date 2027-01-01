# 06 Skill dan governance

Aturan untuk `skills/data-housekeeping`. Dokumen ini kontraknya; OpenCode menulis skill-nya di M2.

## 1. Bentuk

- Mandiri: tidak merujuk file di luar foldernya. Punya README, versi, dan CHANGELOG sendiri.
- `SKILL.md` berbahasa Inggris dan ringkas; rincian di `references/`, dibaca bila perlu. Agent menjawab dalam bahasa pengguna.
- Tidak bergantung pada alat khusus satu agent. Harus berjalan di Claude Code dan OpenCode.

```text
skills/data-housekeeping/
  SKILL.md
  README.md  CHANGELOG.md  LICENSE
  references/   dmbok-mapping.md  roles.md  retention.md  evidence.md  postgres.md
  queries/postgres/*.sql
  templates/    policy.yaml  register.yaml  decision.md  report.md
```

Hasil kerja di repo pengguna (nama file tetap dalam bahasa Inggris, isinya bahasa pengguna):

```text
housekeeping/
  policy.yaml               aturan organisasi
  register.yaml             table, pemilik, retensi
  inventory/2027-01-05.csv  hasil query, satu file per pemeriksaan
  decisions/2027-01-05-logs.audit_2023.md
  scripts/2027-01-05-logs.audit_2023/{1-archive,2-verify,3-quarantine,4-drop,rollback}.sql
```

## 2. Peran

| Peran | Tanggung jawab |
| :--- | :--- |
| Data owner | Menyetujui keputusan; bertanggung jawab atas data |
| Data steward | Menjaga klasifikasi, retensi, dan register |
| Kustodian (DBA/engineer) | Menjalankan skrip dan membuktikan hasilnya |
| Agent | Mengumpulkan bukti, mengusulkan, menyiapkan dokumen dan skrip |

Agent tidak pernah menjadi pemilik, penyetuju, atau pelaksana. Untuk pemusnahan, owner dan steward sama-sama menyetujui. Bila di tim kecil keduanya orang yang sama, itu dicatat.

## 3. Alur dan gerbang

| Langkah | Gerbang untuk lanjut |
| :--- | :--- |
| 1. Inventaris | Koneksi memakai user read-only. Bila user bisa menulis, agent memperingatkan dan meminta user lain |
| 2. Klasifikasi | Pemilik terisi. Kosong: status `needs_owner`, berhenti untuk table itu |
| 3. Nilai | Bukti cukup (§4). Kurang: rekomendasi `observe` dengan tanggal tinjau |
| 4. Putuskan | `approved_by` dan `approved_at` diisi berdasarkan pernyataan pengguna, bukan perkiraan agent |
| 5. Laksanakan | Keputusan `approved`. Agent menulis skrip; manusia menjalankannya |
| 6. Bukti dan tinjau | Hasil dan byte yang kembali dicatat; tanggal tinjau berikutnya terisi |

Status keputusan: `proposed` → `approved` → `executed` → `verified`, atau `rejected`.

## 4. Aturan penilaian

Diperiksa berurutan; yang pertama cocok menang.

| # | Keadaan | Rekomendasi |
| :--- | :--- | :--- |
| 1 | `legal_hold: true` | `keep` |
| 2 | Pemilik kosong | `needs_owner` |
| 3 | `dispose_by` sudah lewat | `dispose_due`: tinjau pemusnahan, walaupun masih dibaca. Sebutkan siapa yang masih memakainya bila diketahui |
| 4 | Masa pengamatan kurang dari `idle_days` dan tidak ada waktu baca terakhir | `observe` |
| 5 | Terlihat dibaca dalam `idle_days` | `optimize` bila ada peluang yang terbukti, selain itu `keep` |
| 6 | Dirujuk FK, view, atau job yang diketahui | `keep`, sebutkan rujukannya |
| 7 | Tidak terlihat dibaca, masih ditulis | `optimize`: tanyakan apakah proses penulisnya masih perlu |
| 8 | Tidak terlihat dibaca, `keep_until` belum lewat atau retensi belum diketahui | `archive` |
| 9 | Tidak terlihat dibaca, `keep_until` lewat atau pemilik menyatakan tidak ada kewajiban | `dispose` |

**Dua batas retensi.** `keep_until` = paling cepat boleh dimusnahkan. `dispose_by` = paling lambat harus dimusnahkan. Keduanya boleh kosong. Bila `keep_until` lebih lambat dari `dispose_by`, agent berhenti dan meminta steward memperbaikinya; agent tidak memilih salah satu. `dispose_by` yang jatuh sebelum tinjauan berikutnya disebut di laporan.

Aturan status dan ambang sama dengan aplikasi ([02 §6](02-architecture.md)). Pengamatan lintas waktu tersedia dengan membandingkan file `inventory/`, sehingga skill tetap berguna tanpa aplikasi.

Setiap rekomendasi menyebut: byte yang bisa kembali (perkiraan), siapa atau apa yang terdampak, bukti beserta tanggalnya, dan yang belum diketahui.

## 5. Pelaksanaan bertahap

1. **Arsip:** ekspor ke lokasi yang ditentukan pemilik.
2. **Uji pulih:** pulihkan ke tempat terpisah; cocokkan jumlah baris dan checksum. Tanpa ini langkah 3 tidak boleh diusulkan.
3. **Karantina:** cabut akses atau ganti nama, tunggu `quarantine_days` (nilai awal 30).
4. **Hapus:** hanya untuk keputusan `dispose`, atau `archive` yang uji pulihnya lolos.

Setiap skrip punya kepala komentar berisi ID keputusan, penyetuju, dan prasyarat. Skrip hapus memeriksa ulang bahwa table tidak dibaca selama karantina, dan berhenti bila terbaca. `CASCADE` tidak pernah dipakai.

### Salinan yang tersisa

`DROP TABLE` tidak memusnahkan data di backup, arsip, replica, atau hasil ekspor. Keputusan `dispose` karena itu wajib berisi daftar salinan:

```yaml
copies:
  - location: backup harian       # tanpa URL atau kredensial
    expires: 2027-02-28           # atau unknown
    removed_at: null
    confirmed_by: null
```

- Agent menanyakan lokasinya dan tidak mengarangnya. Jawaban "tidak ada salinan" dicatat beserta nama yang menyatakannya.
- Daftar kosong atau belum ditanyakan: keputusan tidak bisa menjadi `approved`.
- Status tetap `executed` sampai semua salinan punya `removed_at` dan `confirmed_by`; baru setelah itu `verified`. Tanggal `expires` yang sudah lewat bukan bukti.
- Untuk `archive`, salinan arsip memang disimpan. `verified` berarti uji pulihnya lolos.

## 6. Larangan

- Menjalankan `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `DROP`, `ALTER`, `CREATE`, `GRANT`, atau `VACUUM` di database sumber, termasuk bila pengguna mendesak. Agent menawarkan skripnya.
- Membaca isi table, termasuk "contoh beberapa baris".
- Mengarang pemilik, persetujuan, dasar hukum, atau masa retensi. Bila pengguna tidak tahu, tulis `unknown`.
- Menulis password atau URL koneksi ke file apa pun di `housekeeping/`.
- Menyebut sebuah table "aman dihapus".

**Batas pengaman ini:** instruksi bisa dilewatkan agent. Pengaman yang sebenarnya adalah hak akses database, jadi panduan membuat user read-only ada di langkah pertama.

## 7. Kebijakan awal

```yaml
# templates/policy.yaml
version: 1
rules:
  active_days: 7
  idle_days: 90
  min_size: 1GB
quarantine_days: 30
review_every_days: 90
sensitivity: [public, internal, confidential, restricted]
retention_classes: {}   # diisi organisasi, contoh: finance: { keep_for: 10y, dispose_after: null, basis: "..." }
archive_location: null
```

Ambang adalah kebijakan organisasi, bukan ketentuan DAMA. Kelas retensi sengaja kosong: dasar hukumnya harus datang dari pengguna.

```yaml
# templates/register.yaml
version: 1
assets:
  - asset: logs.audit_2023
    owner: null
    steward: null
    domain: null
    sensitivity: null
    retention: { class: null, keep_until: null, dispose_by: null, basis: null }
    legal_hold: false
    recommendation: needs_owner
    decision: null          # path ke decisions/*.md
    next_review: null
```

## 8. Rujukan DAMA-DMBOK

Dicocokkan dengan DAMA-DMBOK2 edisi Revised pada 2026-12-31. Nomor halaman mengikuti nomor cetak di buku.

**Siklus hidup data** (Bab 1, hlm. 30–31): Plan, Design & Enable, Create/Obtain, Store/Maintain, Use, Enhance, Dispose of. Skill ini bekerja di Store/Maintain, Use, dan Dispose of.

| Aturan di skill | Bab DMBOK2 | Hlm. |
| :--- | :--- | :--- |
| Data owner bertanggung jawab atas keputusan; steward menjaga definisi dan kendali | 3 Data Governance | 79 |
| DBA sebagai kustodian yang menjalankan perubahan | 6 Data Storage and Operations | 169 |
| Kapasitas dan pertumbuhan, termasuk index | 6 Data Storage and Operations | 191 |
| Arsip dan uji pulih berkala | 6 Data Storage and Operations | 184 |
| Pemusnahan: data usang dan tidak lagi wajib disimpan; tidak bisa dipulihkan | 6 Data Storage and Operations | 186 |
| Kebijakan retensi menjadi dasar arsip dan pemusnahan; menyimpan terlalu lama juga risiko | 6 Data Storage and Operations | 188 |
| Jadwal retensi dan pemusnahan | 9 Document and Content Management | 311 |
| Legal hold tetap berlaku walau retensi lewat | 9 Document and Content Management | 307 |
| Steward menentukan tingkat kerahasiaan | 7 Data Security | 242 |
| Fokus pada data penting; kurangi data ROT (redundant, obsolete, trivial) | 1 Data Management | 32 |

Register dan catatan keputusan juga terkait Bab 12 (Metadata Management), dan bukti berlabel terkait Bab 13 (Data Quality Management).

**Yang bukan berasal dari DMBOK:** ambang 7 dan 90 hari, karantina 30 hari, tabel penilaian §4, dan persetujuan dua orang untuk pemusnahan. Itu kebijakan awal kita; `dmbok-mapping.md` harus menyebutkannya.

- Tulis dengan kata sendiri dan cantumkan bab serta halaman. Isi DMBOK berhak cipta.
- Pakai "merujuk ke DAMA-DMBOK", bukan "patuh" atau "bersertifikat".
