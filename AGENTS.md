# housekeepers

Instruksi proyek untuk semua AI coding assistant (Claude Code, OpenCode, dan lainnya). File ini satu-satunya sumber aturan tingkat proyek.

## 1. Apa yang dibangun

Dua produk OSS (MIT) dalam satu repo, bisa dipakai terpisah:

1. **Aplikasi** (`apps/web`): peta kotak yang menunjukkan apa yang memenuhi storage PostgreSQL/MySQL dan table mana yang tidak terlihat dipakai.
2. **Skill `data-housekeeping`** (`skills/data-housekeeping`): alur housekeeping data dengan governance yang merujuk ke DAMA-DMBOK, untuk pengguna Claude Code dan OpenCode.

Sumber kebenaran rancangan: [docs/v1/README.md](docs/v1/README.md). Milestone dan uji: [ops/v1/spec.md](ops/v1/spec.md).

## 2. Prinsip produk (mengikat)

1. **Metadata saja.** Tidak pernah membaca isi table atau teks query, tidak pernah menulis ke database sumber.
2. **Jujur soal angka.** Estimasi diberi label. Yang tidak diketahui ditulis "tidak tersedia", tidak pernah menjadi 0.
3. **Tidak memvonis.** "Tidak terlihat dibaca sejak …", bukan "aman dihapus".
4. **Efisien tanpa mengorbankan fungsi.** Urutan saran: efisienkan, arsipkan, musnahkan. Tiap saran menyebut perkiraan hemat, siapa yang terdampak, dan buktinya.
5. **Mudah dicoba.** Satu container, SQLite, tanpa layanan tambahan.

## 3. Struktur

```text
apps/web/                    aplikasi Next.js
skills/data-housekeeping/    skill yang dibagikan ke pengguna; mandiri
docs/v1/                     rancangan
ops/v1/                      spec semua milestone; tracker dan bukti QA M0 sampai M3 (arsip)
ops/dev/                     database uji
.claude/skills/              skill internal untuk mengembangkan repo ini
```

`skills/` dan `.claude/skills/` berbeda tujuan. Jangan memindahkan isi antar keduanya.

`referensi/` berisi bahan berhak cipta milik owner dan di-ignore git. Jangan meng-commit, menyalin, atau mengutip panjang isinya; tulis dengan kata sendiri. Hanya Claude Code yang membacanya.

## 4. Peran

| Peran | Siapa | Tugas |
| :--- | :--- | :--- |
| Brainstorming, spec, pemeriksa | Claude Code | Menulis rancangan; membaca diff dan mengulang sebagian uji. Tidak menulis kode aplikasi |
| Dev | OpenCode `housekeepers-<tiket>-dev` | Semua kode dan tes, satu milestone |
| QA | OpenCode `housekeepers-<tiket>-qa`, sesi baru | Menjalankan skenario dan menulis bukti; tidak memperbaiki |
| Owner | @haninp | Memantau tracker, menjawab breaker |

Temuan pemeriksa dikembalikan ke dev lewat perintah `perbaikan` di tracker tiket itu (§5).

## 5. Alur kerja

- Mulai sesi: baca [docs/v1/STATUS.md](docs/v1/STATUS.md). Akhir sesi: perbarui dan commit.
- **Mulai M4, satu milestone = satu tiket GitHub**, dijalankan dengan skill `agent-tracker`. Statusnya hanya ada di tracker tiket itu, `.claude/tracker/housekeepers-<tiket>/` di folder kerja tiketnya, dan hanya diubah lewat `tracker.mjs` di sana.
- Tracker tiket, bukti QA, dan `.claude/agent-tracker.json` tersimpan di laptop saja; jangan di-commit. Kerjakan satu tiket sampai selesai di satu laptop. Ringkasan serah terimanya ditulis di PR.
- Spec tiket adalah salinan bagian milestone itu dari `ops/v1/spec.md`. Bila berbeda, `ops/v1/spec.md` yang menang.
- Tracker `ops/v1` adalah arsip M0 sampai M3. Jangan mengubahnya; status M4 dan seterusnya di sana tidak berlaku.
- Satu milestone = satu branch `<type>/<tiket>-m<N>-<slug>` = satu PR squash. Commit memakai gaya conventional commits.
- **Push, PR, merge, tag, dan publikasi image hanya atas perintah owner.**
- Spec, kontrak konektor, dan data emas hanya berubah dengan persetujuan owner. Bila terasa harus berubah: berhenti dan lapor.
- Bila aturan bertentangan: file ini, lalu blok konteks di skill `housekeepers-*`, lalu teks asli skill.

| Tahap | Skill |
| :--- | :--- |
| Spec | `housekeepers-spec-driven-development` |
| Rencana | `housekeepers-planning-and-task-breakdown` |
| Bangun | `housekeepers-test-driven-development`, `housekeepers-debugging-and-error-recovery` |
| Uji | `agent-tracker` (dipasang per laptop, tidak disimpan di repo ini) |
| Periksa | `housekeepers-code-review-and-quality`, `housekeepers-security-and-hardening`, `housekeepers-doubt-driven-development` |
| Rilis | `housekeepers-shipping-and-launch`, `housekeepers-deprecation-and-migration` |

## 6. Aturan teknis

Lengkapnya di [docs/v1/05-conventions.md](docs/v1/05-conventions.md). Yang paling sering dilanggar:

- SQL ke database sumber hanya dari `skills/data-housekeeping/queries/`.
- Rahasia hanya dari env; tidak boleh masuk SQLite, log, respons API, atau pesan error.
- Teks UI selalu ada dalam bahasa Indonesia dan Inggris.
- Jangan menambah dependensi di luar daftar di konvensi.

## 7. Perintah

Dari `apps/web`, mulai tersedia di M0:

```sh
npm run dev     # http://localhost:3200
npm run check   # semua gerbang
```

Database uji: `docker compose -f ops/dev/docker-compose.yml up -d`. Jangan menyentuh repo, container, atau database proyek lain.
