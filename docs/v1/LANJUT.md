# Melanjutkan di laptop lain

Milestone yang sudah di-merge lengkap di `main`. Status tiket yang masih berjalan hanya ada di laptop yang mengerjakannya, jadi selesaikan dulu di sana sebelum berpindah.

## Siapkan

Butuh: Git, Node 22 atau lebih baru, Docker (Colima atau Docker Desktop), `gitleaks`, OpenCode, dan Claude Code.

```sh
git clone https://github.com/alamanda-projects/housekeepers.git
cd housekeepers
opencode auth login        # pilih penyedia yang menyediakan opencode-go
cd apps/web && npm ci && cd ../..
docker compose -f ops/dev/docker-compose.yml up -d --wait
```

Di macOS, simpan repo di bawah `$HOME`; Colima tidak membaca folder di luar itu.

## Pastikan siap

```sh
cd apps/web && npm run check         # semua gerbang hijau
```

## Lanjutkan

1. Pasang skill tracker, sekali per laptop: `git clone https://github.com/alamanda-projects/agent-tracker ~/.claude/skills/agent-tracker`
2. Buka Claude Code di folder repo dan tulis: **"Baca docs/v1/STATUS.md, lalu kerjakan milestone berikutnya dengan skill agent-tracker, satu tiket, pengaturan lokal, port 4540."**

Claude Code menulis rancangan dan memeriksa; OpenCode mengerjakan kode, tes, dan QA (`AGENTS.md` §4). Branch milestone baru dibuat dari `main`.

## Yang tidak ikut git

| Yang tertinggal | Yang dilakukan |
| :--- | :--- |
| `referensi/` (buku berhak cipta) | Salin sendiri ke folder yang sama. Pemetaannya sudah ditulis di `06-skill-governance.md`, jadi hanya perlu untuk memeriksa ulang |
| Login OpenCode, Claude Code, dan GitHub | Login ulang; jangan menyalin file kredensial |
| Riwayat percakapan dan memori Claude Code | Tidak diperlukan. Keputusan yang mengikat ada di `AGENTS.md` dan `docs/v1/` |
| Data uji | Dibuat ulang otomatis oleh `ops/dev/` |
