# 01 Solusi

## Masalah

Pemilik database tahu storage-nya hampir penuh, tetapi tidak tahu apa yang memenuhinya dan mana yang masih dipakai. Akibatnya ada dua: disk terus diperbesar, atau table dihapus tanpa dasar.

## Pertanyaan yang dijawab

1. Seberapa penuh, dan kapan habis?
2. Apa yang memenuhinya?
3. Apa yang tumbuh cepat?
4. Table besar mana yang tidak terlihat dipakai?
5. Siapa yang memutuskan, dan atas bukti apa? (skill)

## Pengguna

| Pengguna | Kebutuhan | Produk |
| :--- | :--- | :--- |
| Data engineer, DBA | Menemukan penyebab storage penuh dalam satu menit | Aplikasi |
| Pemilik data, data steward | Memutuskan simpan, arsip, atau musnah dengan bukti | Skill |
| Pengguna Claude Code/OpenCode | Housekeeping yang konsisten tanpa memasang server | Skill |

## Cakupan v0.1.0

PostgreSQL 14+ dan MySQL 8+. Peta, daftar, panel detail, riwayat, dan panel "Perlu perhatian". Skill dengan alur enam langkah. Tampilan Indonesia dan Inggris.

**Di luar cakupan:** alert, monitoring real-time, tombol hapus atau arsip, login dan multi-user, estimasi biaya, saran AI di aplikasi, dan database lain. Lihat [03](03-backlog.md).

## Ukuran keberhasilan

- Dari folder kosong sampai peta tampil: di bawah 10 menit, hanya mengikuti README.
- Lima detik pertama melihat layar cukup untuk menyebut table terbesar dan sisa ruang.
- Tidak ada table yang baru diamati sebentar masuk daftar kandidat.
