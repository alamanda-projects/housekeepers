---
name: agent-tracker
description: Menjalankan pengembangan bertahap dengan agent developer dan QA (OpenCode) sambil menampilkan pekerjaannya langsung di layar pantau lokal berisi feed langsung, kemajuan development, ringkasan, mindmap, kanban, dan tombol berhenti. Gunakan saat owner minta "buatkan tracker", "dashboard progres agent", "layar pantau", "jalankan dev dan QA per milestone", "breaker", atau saat memecah epic menjadi milestone dengan uji positif dan negatif. Bukan untuk satu bug kecil atau satu PR.
---

# Agent Tracker

Agent bekerja terus. Owner hanya memantau, dan hanya ditanya lewat **breaker**.

| Peran | Siapa | Tugas |
| :--- | :--- | :--- |
| Dev | OpenCode `<slug>-dev` | Kode dan tes satu milestone |
| QA | OpenCode `<slug>-qa`, sesi baru | Menjalankan skenario, menulis bukti; tidak memperbaiki |
| Pemeriksa | Kamu, yang membaca skill ini | Membaca diff dan bukti, menjalankan ulang gerbang, memasang breaker |
| Owner | Manusia | Memantau; menjawab breaker |

Aturan repo (`CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`) menang atas skill ini, terutama soal branch, PR, merge, dan push. Skill ini tidak memberi izin merge atau push.

## Memasang

Butuh Node 20+, git, dan `opencode` v2. Bila repo sudah punya tracker, tanya owner dulu mana yang dipakai; jangan membuat dua sumber status untuk pekerjaan yang sama.

```sh
node <folder skill>/pasang.mjs --slug impor-yaml --judul "Impor YAML" --ringkas "Satu kalimat tujuan."
```

Opsi: `--folder` (bawaan `ops/<slug>`), `--port` (bawaan 4520; pakai port lain bila sudah terpakai), `--model`. Di bawah, `T` = `node <folder>/tracker.mjs`.

1. Tulis milestone di `<folder>/spec.md`. Tiap milestone: hasil kecil yang bisa dilihat, langkah `MN-Lx`, uji positif `MN-Px`, uji negatif `MN-Nx`. Tandai ◆ di kolom Harapan untuk perhitungan atau penolakan penting (wajib kontrol negatif).
2. Isi `**Coba manusia:**` di tiap milestone. Tulis `tidak` hanya bila manusia tidak bisa menilai apa pun.
3. Minta owner menyetujui spec, lalu `T sinkron`. Setelah itu spec hanya berubah dengan persetujuan owner.
4. Jalankan `node <folder>/pantau.mjs` di latar dan beri owner alamatnya. Dibuka sebagai file biasa, halaman tidak punya tombol berhenti.

## Satu milestone

1. Buat branch menurut aturan repo.
2. Jalankan di latar, dari akar repo. Kode keluar 2 berarti dihentikan breaker.
   ```sh
   node <folder>/jalan.mjs dev M1 "Kerjakan M1 sesuai <folder>/spec.md di branch saat ini. Berhenti setelah status qa."
   node <folder>/jalan.mjs qa M1 "Uji semua skenario M1 di <folder>/spec.md dan tulis buktinya."
   ```
3. Ada yang gagal: `T set M1 dikerjakan`, lalu `T perbaikan M1 "<satu temuan, bahasa awam>"` untuk tiap temuan QA dan temuanmu sendiri. Temuan muncul sebagai `M1-R1` dan seterusnya di tab Development, dan QA tertahan sampai semuanya beres. Jalankan dev lagi untuk butir `M1-R*`, lalu QA dari awal. Paling banyak 3 putaran.
4. Periksa sendiri. Laporan "selesai" dari agent bukan bukti: baca fungsi intinya, jalankan ulang gerbang dan minimal tiga skenario (satu ◆), cocokkan `git diff` dengan peran yang mengerjakannya. Lalu `T set M1 diperiksa`.
5. Bila milestone perlu dicoba manusia: pasang breaker (di bawah). Tracker menolak `selesai` sebelum owner menjawab.
6. Tulis `bukti/M1-serah-terima.md` (yang jadi, yang diperiksa ulang, batasan), lalu `T set M1 selesai --bukti bukti/M1-serah-terima.md` dan lanjut ke milestone berikutnya.

## Breaker

Breaker mematikan agent yang berjalan dan mengunci semua status. Pasang hanya bila:

- hasil milestone perlu dicoba manusia;
- 3 putaran gagal;
- spec, aturan, atau kontrak terasa harus berubah;
- perlu dependensi, biaya, deploy, atau data milik owner;
- ada dua pilihan yang mengubah hasil bagi user dan spec tidak menentukannya. Bila ada pilihan aman, ambil itu dan laporkan.

```sh
T breaker M1 "Buka http://…
1. …
Pertanyaan: apakah pesannya jelas?"
T tunggu        # jalankan di latar; selesai dan mencetak jawabannya begitu owner menjawab
```

Paling banyak tiga langkah dan satu pertanyaan, dalam bahasa awam. Jangan minta owner memeriksa kode, bukti, atau mengulang uji QA. Jawaban lewat chat dicatat dengan `T lanjut --owner "<kutipan>"`; jangan pernah mengarang jawabannya. Bila jawabannya berupa keluhan, `T set M1 dikerjakan`, catat dengan `T perbaikan`, dan perbaiki.

Tombol **Hentikan semua agent** adalah breaker dari owner. Bila `jalan.mjs` keluar dengan kode 2, jalankan `T tunggu`, baca arahannya, dan periksa `git status` sebelum melanjutkan.

## Batasan

- Tombol berhenti hanya mematikan agent yang dijalankan lewat `jalan.mjs`. Agent lain, termasuk kamu, harus memeriksa `T ringkas` sebelum melanjutkan.
- Izin di file agent adalah pagar, bukan jaminan: agent dengan akses shell bisa menulis file lewat jalan lain.
- `pantau.mjs` dan agent mati bila sesi atau laptop mati.
- Feed menampilkan perintah yang dijalankan agent (dipotong), dan `out/jalan/` menyimpan log lengkap. Keduanya tidak di-commit; jangan membagikannya tanpa dibaca.
- Satu folder tracker = satu agent berjalan pada satu waktu.
