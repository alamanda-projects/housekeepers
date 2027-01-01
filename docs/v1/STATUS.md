# Status

**2027-01-01 · M0, M1, dan M2 selesai dan sudah di `main`. M3 (Peta) sedang dikerjakan di `feat/m3-map`; butir perbaikan M3-R1 sampai M3-R10 selesai dan menunggu QA. Pindah laptop: [LANJUT.md](LANJUT.md).**

## Selesai

- Rancangan v1 di `docs/v1/`, spec M0 sampai M7 di `ops/v1/spec.md`.
- Sembilan skill Osmani diadaptasi (`housekeepers-*`), `agent-tracker` terpasang di `ops/v1` (port 4530).
- M0 Fondasi, M1 Snapshot PostgreSQL, dan M2 Skill `data-housekeeping`: QA dan pemeriksaan lolos; M2 sudah dicoba owner ("sudah sesuai"). Lihat `ops/v1/bukti/M<N>-serah-terima.md`.

## Berikutnya

1. M3: dev, pemeriksaan, QA, lalu owner mencoba peta dengan database sendiri.
2. Push, PR, dan merge M3 atas perintah owner.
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

## Catatan operasional

- Docker memakai Colima; bind mount di luar `$HOME` tampil kosong.
- `npm run check` butuh database uji menyala.
- Agent OpenCode butuh internet; bila terputus, jalankan ulang peran yang sama.
- Port yang dihindari: 3000, 3002, 4518, 4520, 8888.
- Jangan menyentuh repo, container, atau database proyek lain.
