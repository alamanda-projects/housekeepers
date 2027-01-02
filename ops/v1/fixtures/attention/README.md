# Fixture perlu perhatian: data uji bersama M5

Data uji tetap untuk membandingkan aturan aplikasi dan skill terhadap data yang
sama (M5-P4). Tanggal snapshot terakhir dan tanggal tinjauan: **2027-01-01**.
Aturan: `active_days: 7`, `idle_days: 90`, `min_size: 1GB` (1.000.000.000 byte).

Isi:

```text
ops/v1/fixtures/attention/
  repo/housekeeping/                 salinan folder pengguna untuk latihan skill
    policy.yaml
    register.yaml
    inventory/2026-05-06.csv         pengamatan mulai (240 hari sebelum snapshot)
    inventory/2026-08-24.csv         penulisan lama (130 hari sebelum snapshot)
    inventory/2026-12-02.csv         pembanding 30 hari
    inventory/2026-12-22.csv         table baru muncul (10 hari sebelum snapshot)
    inventory/2027-01-01.csv         snapshot terakhir
  expected-candidates.json           daftar kandidat yang dihitung manual
  README.md                          jawaban dan petunjuk (di luar repo/)
```

Data yang sama dipakai dua arah:

- Aplikasi: uji `apps/web/src/lib/needsAttention.fixture.test.ts` membaca CSV di
  `repo/housekeeping/inventory/` lalu menulis snapshot ke SQLite uji.
- Skill: salin `repo/` ke folder kerja sementara dan minta agent memakai skill
  `data-housekeeping` pada inventaris tersebut, atau hitung aturan kandidat di
  `references/evidence.md` dari CSV yang sama.

## Daftar kandidat (dihitung manual)

Urutan menurut byte terlibat menurun, seri menurut schema lalu nama.

| Posisi | Table | Alasan | Byte terlibat | Masih ditulis |
| --- | --- | --- | ---: | --- |
| 1 | `contoh.audit_lama` | tidak terlihat dipakai | 84.000.000.000 | false (ditulis 130 hari lalu) |
| 2 | `contoh.pesanan` | tumbuh cepat (+22 GB/30 hari) | 22.000.000.000 | tidak diketahui (`null`) |
| 3 | `contoh.item` | tumbuh cepat (+11 GB/30 hari) | 11.000.000.000 | tidak diketahui (`null`) |
| 4 | `contoh.gabungan` | tidak terlihat dipakai dan tumbuh cepat | 10.000.000.000 | tidak diketahui (`null`) |
| 5 | `contoh.pelanggan_lama` | tidak terlihat dipakai | 5.000.000.000 | true (ditulis di snapshot) |
| 6 | `alpha.seri` | tidak terlihat dipakai | 3.000.000.000 | tidak diketahui (`null`) |
| 7 | `zeta.seri` | tidak terlihat dipakai | 3.000.000.000 | tidak diketahui (`null`) |
| 8 | `contoh.log_c` | tidak terlihat dipakai | 2.666.666.666 | tidak diketahui (`null`) |
| 9 | `contoh.tanpa_pembanding` | tidak terlihat dipakai | 2.500.000.000 | tidak diketahui (`null`) |
| 10 | `contoh.tanpa_hitung` | tidak terlihat dipakai | 2.000.000.000 | tidak diketahui (`null`) |
| 11 | `contoh.ambang_tumbuh` | tumbuh cepat (+1 GB/30 hari, tepat ambang) | 1.000.000.000 | tidak diketahui (`null`) |
| 12 | `contoh.batas_tepat` | tidak terlihat dipakai (tepat `min_size`) | 1.000.000.000 | tidak diketahui (`null`) |

Catatan:

- `contoh.gabungan` memenuhi dua alasan. Tampil sekali dengan kedua alasan dan
  memakai byte terbesar: ukuran 10 GB menjadi 10.000.000.000, pertumbuhan 9 GB.
- Seri 3 GB antara `alpha.seri` dan `zeta.seri` diurutkan schema lalu nama.
- Seri 1 GB antara `contoh.ambang_tumbuh` dan `contoh.batas_tepat` diurutkan nama.
- `contoh.ambang_tumbuh`: ukuran 30 hari lalu 10 GB, sekarang 11 GB, tumbuh
  1 GB, tepat sama dengan ambang `max(min_size, 10%)` = 1 GB.
- `contoh.audit_lama` ditulis 130 hari lalu (lebih dari `idle_days`), jadi bukan
  "masih ditulis". `contoh.pelanggan_lama` ditulis pada snapshot terakhir, jadi
  masih ditulis. Waktu tulis yang tidak diketahui tidak diklaim salah satu arah.
  Keterangan "masih ditulis" hanya ditampilkan untuk kandidat dengan alasan
  tidak terlihat dipakai (bukan untuk kandidat yang hanya tumbuh cepat).
- Nilai `null`: `contoh.log_c` dan `contoh.tanpa_hitung` tidak punya waktu baca;
  `contoh.tanpa_hitung` juga punya `row_estimate` kosong; `contoh.tanpa_pembanding`
  tidak punya pembanding 30 hari sehingga pertumbuhannya `null`; beberapa table
  tidak punya waktu tulis yang diketahui.

## Bukan kandidat

| Table | Sebab |
| --- | --- |
| `contoh.kecil` | 900.000.000 byte, di bawah `min_size` 1.000.000.000, walaupun tidak terbaca 200 hari. |
| `contoh.di_bawah_ambang` | Tumbuh 999.999.999 byte, di bawah ambang 1.000.000.000. |
| `contoh.import_baru` | Muncul 10 hari lalu; tumbuh 600.000.000 byte (di bawah `min_size`) dan status belum cukup data. |
| `contoh.biasa` | Aktif dan tidak tumbuh cepat. |

Satu table belum bisa dinilai karena pengamatan belum cukup: `contoh.import_baru`
(10 hari < `idle_days`).

## Table besar yang baru diamati 10 hari (M5-N1)

Koneksi pada fixture ini sudah diamati 240 hari, jadi jendela 30 harinya ada.
Untuk menguji M5-N1, pakai data yang sama dengan menggeser awal pengamatan ke
10 hari sebelum snapshot (satu file harian saja): koneksi belum diamati 30 hari,
pertumbuhan `null`, status belum cukup data, dan table besar tidak masuk
kandidat. Uji aplikasi M5-N1 ada di `attention.test.ts`.
