# Status

**2027-01-02 · M0 sampai M6 di `main`; M7 (rilis v0.1.0) selesai dan menunggu merge. Pindah laptop: [LANJUT.md](LANJUT.md).**

## Selesai

- Rancangan v1 di `docs/v1/`, spec M0 sampai M7 di `ops/v1/spec.md`.
- Sembilan skill Osmani diadaptasi (`housekeepers-*`), tracker M0 sampai M3 di `ops/v1` (arsip).
- M0 Fondasi, M1 Snapshot PostgreSQL, M2 Skill `data-housekeeping`, dan M3 Peta: QA dan pemeriksaan lolos; M2 sudah dicoba owner ("sudah sesuai"). Lihat `ops/v1/bukti/M<N>-serah-terima.md`.
- M4 Riwayat dan status: QA 11 dari 11 dan pemeriksaan lolos. Ringkasan serah terima ada di [PR #7](https://github.com/alamanda-projects/housekeepers/pull/7).
- M5 Perlu perhatian: QA 8 dari 8 dan pemeriksaan lolos. Ringkasan serah terima ada di [PR #9](https://github.com/alamanda-projects/housekeepers/pull/9).
- M6 MySQL: QA 7 dari 7 dan pemeriksaan lolos di MySQL 8.0 dan 8.4. Ringkasan serah terima ada di [PR #11](https://github.com/alamanda-projects/housekeepers/pull/11).
- M7 Rilis v0.1.0: QA 6 dari 6, pemeriksaan lolos, dan sudah dicoba owner. Ringkasan serah terima ada di PR tiket [#12](https://github.com/alamanda-projects/housekeepers/issues/12).

## Berikutnya

1. Merge M7, lalu rilis v0.1.0 dengan tag `v0.1.0`; keduanya atas perintah owner. Sebelum rilis, owner menyalakan pelaporan kerentanan privat di pengaturan GitHub.
2. Bila spec berubah: ubah `ops/v1/spec.md`, salin ke spec tiket, lalu `sinkron` di tracker tiket. Mengubah kalimat skenario mengosongkan hasil ujinya.

## Wajib dibereskan di milestone nanti

- `06-skill-governance.md` menulis skrip arsip dan uji pulih sebagai `.sql`; untuk MySQL keduanya `.sh`. Perlu keputusan owner untuk mengubah 06.
- Dua tes PostgreSQL memakai database yang sama dan sesekali bentrok: tiket [#13](https://github.com/alamanda-projects/housekeepers/issues/13).
- `check-conventions.sh` meloloskan `export * from` bila di file yang sama ada method yang benar.
- PostgreSQL 14: skrip karantina tepat sesudah uji pulih membuat skrip hapus menolak; lihat batasan di serah terima M2.

## Belum pasti

- Tema dan warna belum diputuskan; sementara abu-abu.

## Catatan operasional

- Docker memakai Colima; bind mount di luar `$HOME` tampil kosong.
- `npm run check` butuh database uji menyala.
- Agent OpenCode butuh internet; bila terputus, jalankan ulang peran yang sama.
- Port yang dihindari: 3000, 3002, 4518, 4520, 8888.
- Jangan menyentuh repo, container, atau database proyek lain.
