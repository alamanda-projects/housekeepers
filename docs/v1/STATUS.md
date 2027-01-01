# Status

**2027-01-01 · M0, M1, dan M2 selesai dan sudah di `main`. M3 (Peta) lolos QA dan pemeriksaan di `feat/m3-map` (PR #4, draf); menunggu owner mencoba. Pindah laptop: [LANJUT.md](LANJUT.md).**

## Selesai

- Rancangan v1 di `docs/v1/`, spec M0 sampai M7 di `ops/v1/spec.md`.
- Sembilan skill Osmani diadaptasi (`housekeepers-*`), `agent-tracker` terpasang di `ops/v1` (port 4530).
- M0 Fondasi, M1 Snapshot PostgreSQL, dan M2 Skill `data-housekeeping`: QA dan pemeriksaan lolos; M2 sudah dicoba owner ("sudah sesuai"). Lihat `ops/v1/bukti/M<N>-serah-terima.md`.

## Berikutnya

1. M3: owner mencoba peta dan menjawab breaker; lalu lengkapi `ops/v1/bukti/M3-serah-terima.md` dan tandai `selesai`.
2. Merge PR #4 atas perintah owner.
3. Bila spec berubah: `node ops/v1/tracker.mjs sinkron`. Mengubah kalimat skenario mengosongkan hasil ujinya.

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
