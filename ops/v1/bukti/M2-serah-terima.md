# M2 · Serah terima

Tanggal: 2027-01-01 · Branch: `feat/m2-data-housekeeping-skill` · Kode yang diuji: `1ab989a`

**Status: selesai.** Jawaban owner atas breaker percobaan (apakah alur dan bahasanya cocok untuk tim data): "sudah sesuai".

## Yang jadi

- Skill `data-housekeeping` untuk PostgreSQL: alur kerja, rujukan, template, query metadata, dan lima skrip untuk dijalankan manusia (arsip, uji pulih, karantina, hapus, rollback).
- Bisa dipasang ke Claude Code dan OpenCode lewat `npx skills`, `gh skill`, atau marketplace plugin Claude Code. Yang diuji QA hanya `npx skills`.
- Repo contoh dan database contoh untuk uji di `ops/v1/fixtures/skill/`.

## Putaran perbaikan

Tiga putaran pertama menutup R1 sampai R10. Jatah putaran lalu habis, dan owner menjawab "boleh" untuk putaran tambahan. Putaran itu menutup R11 sampai R13. Pemeriksaannya menemukan R14 (nama schema pada relasi hilang tanpa ketahuan), yang ditutup di satu putaran berikutnya.

Commit `d09178f` berjudul "round 3", padahal tracker menolak perubahan status itu. Judulnya keliru; tidak ada kode yang berubah.

## Yang diperiksa ulang oleh pemeriksa

- `npm run check`: lolos, 133 tes. Gitleaks: tidak ada temuan.
- Ke-17 bukti QA dibaca. Commit QA hanya mengubah bukti dan tracker.
- Diulang sendiri: M2-P1 (pasang), M2-N4 (legal hold), M2-N10 (salinan tidak disebut) lewat OpenCode; skrip M2-P5 dan M2-N6 di PostgreSQL 14 dan 16.
- Empat table uji diarsipkan, dihapus, lalu dipulihkan hanya dari arsip di PostgreSQL 14 dan 16: data, relasi, nomor urut, dan komentar kembali sama. Mencakup nama berspasi, enum, extension, dan nama yang berawalan sama.

## Batasan

- PostgreSQL 14: bila `3-quarantine.sql` dijalankan segera setelah `2-verify.sql`, pembacaan dari uji pulih bisa terlambat tercatat. `4-drop.sql` lalu menolak dan karantina harus diulang. Tidak ada data yang hilang. Beri jeda beberapa detik di antara keduanya.
- Arsip dan uji pulih tidak mendukung table berpartisi dan materialized view; hapus tidak mendukung materialized view. Skrip berhenti dengan pesan jelas.
- Tipe, fungsi, dan extension di luar table tidak ikut diarsipkan, hanya didaftar. Objek itu harus ada saat memulihkan.
- Inventaris langsung dari database butuh `psql` atau klien lain yang menghasilkan CSV.
- Catatan keputusan `proposed` dibuat otomatis oleh OpenCode, tetapi tidak oleh Claude Code pada uji M2-P3. Rekomendasinya sama.

## Sisa uji

Di container `postgres16` masih ada database `skill_fixture` serta role `fixture_writer` dan `fixture_reader` dari QA sebelumnya. Hanya berisi data uji.
