# M0: serah terima

Diperiksa Claude Code, 2026-12-31. Kode yang diperiksa: `fb5713e`.

## Yang jadi

- Kerangka aplikasi `apps/web`: halaman awal dua bahasa dan `/api/health`.
- Database uji PostgreSQL 14, PostgreSQL 16, dan MySQL 8.0 di `ops/dev/`.
- Gerbang lokal dan CI, pemindaian rahasia, templat PR.

## Putaran

QA putaran pertama lolos 8/8. Pemeriksaan menemukan empat hal (M0-R1 sampai M0-R4), semuanya diperbaiki dev. QA putaran kedua, dari awal di sesi baru: 8/8 lolos.

## Yang diulang pemeriksa

| Uji | Hasil |
| :--- | :--- |
| `npm run check` | exit 0 |
| `npm audit` | 0 kerentanan |
| `gitleaks git` | tidak ada kebocoran |
| R1: `dev` dan `start` | Hanya mendengarkan di `127.0.0.1:3200`; dari alamat jaringan curl exit 7 |
| N1 ◆ `Host: jahat.example` | 403 `HOST_NOT_ALLOWED` di `dev` dan `start`; tes gagal saat pemeriksaan host dirusak |
| N3 | Ditolak: hanya komentar, `export async function`, `export { GET } from` |
| N4 | Token palsu ditolak, exit 1 |
| R2 | Dibaca di kode dan tesnya; tidak dicoba terpisah |

P3 dan P4 tidak diulang pemeriksa; mengandalkan bukti QA.

## Batasan yang diketahui

- `check-conventions.sh` masih meloloskan `export * from` bila di file yang sama ada method yang benar.
- Host hanya diperiksa di API, belum di halaman. Wajib beres di M3, sebelum halaman menampilkan data.
- MySQL diuji di 8.0; 8.4 belum. Wajib sebelum M6.
- CI belum pernah berjalan di GitHub karena belum ada push.
