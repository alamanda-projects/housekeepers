# Status

**2027-01-02 · M0 sampai M5 selesai dan di `main`. Berikutnya M6 (MySQL). Pindah laptop: [LANJUT.md](LANJUT.md).**

## Selesai

- Rancangan v1 di `docs/v1/`, spec M0 sampai M7 di `ops/v1/spec.md`.
- Sembilan skill Osmani diadaptasi (`housekeepers-*`), tracker M0 sampai M3 di `ops/v1` (arsip).
- M0 Fondasi, M1 Snapshot PostgreSQL, M2 Skill `data-housekeeping`, dan M3 Peta: QA dan pemeriksaan lolos; M2 sudah dicoba owner ("sudah sesuai"). Lihat `ops/v1/bukti/M<N>-serah-terima.md`.
- M4 Riwayat dan status: QA 11 dari 11 dan pemeriksaan lolos. Ringkasan serah terima ada di [PR #7](https://github.com/alamanda-projects/housekeepers/pull/7).
- M5 Perlu perhatian: QA 8 dari 8 dan pemeriksaan lolos. Ringkasan serah terima ada di [PR #9](https://github.com/alamanda-projects/housekeepers/pull/9).

## Berikutnya

1. M6 (MySQL), atas perintah owner; satu tiket, statusnya di tracker tiket itu. Langkah pertamanya membuktikan perilaku MySQL sebelum kode dibuat.
2. Merge M6 dan mulai M7 atas perintah owner.
3. Bila spec berubah: ubah `ops/v1/spec.md`, salin ke spec tiket, lalu `sinkron` di tracker tiket. Mengubah kalimat skenario mengosongkan hasil ujinya.

## Wajib dibereskan di milestone nanti

- M6: pesan untuk koneksi MySQL; sekarang "sebab yang tidak dikenal".
- Sebelum M6: uji MySQL 8.4 (database uji memakai 8.0), dan perilaku MySQL di `02-architecture.md` §4.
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
