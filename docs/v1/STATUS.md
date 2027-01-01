# Status

**2027-01-01 · M0 dan M1 selesai. M2 lolos QA dan pemeriksaan, menunggu percobaan owner. Pindah laptop: [LANJUT.md](LANJUT.md).**

## Selesai

- Rancangan v1 di `docs/v1/`, spec M0 sampai M7 di `ops/v1/spec.md`.
- Sembilan skill Osmani diadaptasi (`housekeepers-*`), `agent-tracker` terpasang di `ops/v1` (port 4530).
- M0 Fondasi dan M1 Snapshot PostgreSQL: QA dan pemeriksaan lolos. Lihat `ops/v1/bukti/M0-serah-terima.md` dan `M1-serah-terima.md`.

## Berikutnya

1. Owner mencoba skill dan menjawab breaker M2. Bila cocok: lengkapi `ops/v1/bukti/M2-serah-terima.md`, lalu `set M2 selesai`. Bila ada keluhan: `set M2 dikerjakan` dan catat lewat `perbaikan`.
2. PR dan merge M0, M1, lalu M2 ke `main`, atas perintah owner. CI baru berjalan saat ada PR.
3. Bila spec berubah: `node ops/v1/tracker.mjs sinkron`. Mengubah kalimat skenario mengosongkan hasil ujinya.

## Wajib dibereskan di milestone nanti

- M3: pemeriksaan Host untuk halaman, bukan hanya API; `allowed_hosts` dipakai `apiHandler`.
- M3: uji bahwa password, user, dan host tidak muncul di respons API koneksi (sisa M1-N2).
- M3: tampilan persen saat kapasitas terlampaui; penyimpanan peringatan `REPLICA_STATS`.
- Sebelum M6: uji MySQL 8.4 (database uji memakai 8.0), dan perilaku MySQL di `02-architecture.md` §4.
- `check-conventions.sh` meloloskan `export * from` bila di file yang sama ada method yang benar.
- PostgreSQL 14: skrip karantina tepat sesudah uji pulih membuat skrip hapus menolak; lihat batasan di serah terima M2.

## Belum pasti

- Tema dan warna belum diputuskan; sementara abu-abu.
- CI belum pernah berjalan di GitHub.

## Catatan operasional

- Docker memakai Colima; bind mount di luar `$HOME` tampil kosong.
- `npm run check` butuh database uji menyala.
- Agent OpenCode butuh internet; bila terputus, jalankan ulang peran yang sama.
- Port yang dihindari: 3000, 3002, 4518, 4520, 8888.
- Jangan menyentuh repo, container, atau database proyek lain.
