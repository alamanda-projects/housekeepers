# Status

**2026-12-31 · M0 selesai. M1 dikerjakan OpenCode.**

## Selesai

- Rancangan v1 di `docs/v1/`, spec M0 sampai M7 di `ops/v1/spec.md`.
- Sembilan skill Osmani diadaptasi (`housekeepers-*`), `agent-tracker` terpasang di `ops/v1` (port 4530).
- M0 Fondasi: QA 8/8 dan pemeriksaan lolos, lihat `ops/v1/bukti/M0-serah-terima.md`.
- SQL PostgreSQL dan hak akses minimum dicoba di versi 14 dan 16.

## Berikutnya

1. Dev M1, QA M1 di sesi baru, lalu pemeriksaan Claude Code.
2. Bila spec berubah: `node ops/v1/tracker.mjs sinkron`. Layar pantau: `node ops/v1/pantau.mjs`, http://127.0.0.1:4530.

## Belum pasti

- Host baru diperiksa di API; halaman wajib ikut diperiksa di M3.
- `check-conventions.sh` meloloskan `export * from` bila di file yang sama ada method yang benar.
- Database uji memakai MySQL 8.0; uji 8.4 sebelum M6.
- Perilaku MySQL di `docs/v1/02-architecture.md` §4 belum dicoba (langkah pertama M6).
- Tema dan warna belum diputuskan; sementara abu-abu.
- Belum ada yang di-push. CI baru bisa dibuktikan setelah push pertama.

## Catatan operasional

- Docker memakai Colima; bind mount di luar `$HOME` tampil kosong.
- Port terpakai di mesin owner: 3000, 3002, 8888 (BeeScout), 4518, 4520 (tracker lain).
