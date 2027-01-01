# 04 Rencana eksekusi

## Milestone

Rincian, langkah, dan skenario ada di [ops/v1/spec.md](../../ops/v1/spec.md).

| | Hasil | Owner mencoba |
| :--- | :--- | :--- |
| M0 | Kerangka aplikasi, database uji, CI | Tidak |
| M1 | Snapshot PostgreSQL | Tidak |
| M2 | Skill untuk PostgreSQL | Ya |
| M3 | Peta, detail, daftar | Ya |
| M4 | Riwayat dan status | Tidak |
| M5 | Perlu perhatian | Ya |
| M6 | MySQL | Tidak |
| M7 | Rilis v0.1.0 | Ya |

## Siklus satu milestone

`belum` → `dikerjakan` → `qa` → `diperiksa` → `selesai`

Mulai M4, `T` di bawah adalah folder tracker tiketnya: `.claude/tracker/housekeepers-<tiket>` (lihat `AGENTS.md` §5).

1. Buat tiket dari spec milestone, lalu `agent-tracker mulai <tiket>`. Branch selalu dari `main` terbaru.
2. Dev: `node T/jalan.mjs dev MN "Kerjakan MN sesuai T/spec.md di branch saat ini. Berhenti setelah status qa."`
3. QA, sesi baru: `agent-tracker antre`.
4. Gagal: kembali ke dev dengan butir `MN-R*`. Paling banyak 3 putaran, setelah itu breaker.
5. Claude Code membaca diff, mengulang gerbang dan minimal tiga skenario, termasuk satu ◆.
6. Bila "Coba manusia" terisi: breaker, tunggu jawaban owner.
7. Tulis `T/bukti/MN-serah-terima.md`, tandai `selesai`, perbarui STATUS. Ringkasannya masuk ke PR.

Model dev dan QA: `opencode-go/deepseek-v4.1-flash`, pilihan owner. Karena dev dan QA memakai model yang sama, pemeriksaan oleh Claude Code dan kontrol negatif tidak boleh dilewati.

## Breaker

Hanya untuk: milestone yang perlu dicoba manusia, tiga putaran gagal, spec atau kontrak harus berubah, dependensi baru, publikasi, atau pilihan yang mengubah hasil bagi pengguna dan belum ditentukan. Paling banyak tiga langkah dan satu pertanyaan.

## Risiko

| Risiko | Penanganan |
| :--- | :--- |
| Table dianggap menganggur padahal dipakai | Rumus status konservatif ([02 §6](02-architecture.md)); kalimat tidak memvonis |
| Backup atau `pg_dump` terhitung sebagai baca | Dijelaskan di "Sumber angka"; akibatnya table tampak lebih aktif, bukan sebaliknya |
| `better-sqlite3` gagal dipasang di suatu platform | Dibuktikan di M0 pada macOS dan image Docker |
| Skill diabaikan agent | Hak akses database read-only adalah pengaman utama ([06](06-skill-governance.md)) |
| Klaim selesai palsu dari agent | QA terpisah, bukti mentah, kontrol negatif, pemeriksa model lain |
