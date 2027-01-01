# M3 · Serah terima

Tanggal: 2027-01-01 · Branch: `feat/m3-map` · Kode yang diuji: `fcee017`

**Status: selesai.** Owner menutup breaker percobaan dengan perintah: "merge M3 dan berhenti dulu untuk M4". Pertanyaan percobaannya (apakah dalam lima detik pertama terlihat apa yang paling memenuhi storage) tidak dijawab secara khusus.

## Yang jadi

- Peta kotak: luas kotak sebanding ukuran table, dikelompokkan per schema. Table yang terlalu kecil untuk diberi nama digabung menjadi "+N lain".
- Panel detail dengan "Sumber angka", daftar yang bisa diurutkan dan dicari, serta layar untuk keadaan kosong, gagal, dan data lama. Bahasa Indonesia dan Inggris.
- `Dockerfile` dan `docker-compose.yml` untuk menjalankan aplikasi dari kode sumber.

## Putaran perbaikan

Dua putaran, 13 butir (R1 sampai R13), semuanya temuan pemeriksa. QA dijalankan satu kali sesudahnya: 12 dari 12 lolos.

## Yang diperiksa ulang oleh pemeriksa

- `npm run check`: lolos, 182 tes. Uji browser: 23 lolos. Gitleaks: tidak ada temuan.
- Ke-12 bukti QA dibaca.
- M3-P7 diulang dengan mengikuti README: peta tampil, port hanya terbuka di `127.0.0.1`, Host asing ditolak 403, dan alamat serta user database tidak muncul di halaman, API koneksi, atau log. Penolakan dari alamat jaringan tidak diulang; dasarnya bukti QA.
- M3-N2 ◆ diulang di browser: tanpa kapasitas, tidak ada persen atau area kosong, dan tombol "Cara mengisi" tampil. Kontrol negatifnya dibaca, tidak diulang.
- M3-N1 diulang di daftar: nama table `<b>` tampil sebagai teks.

## Perubahan sesudah QA

- `README.md`: cara menghubungkan database di komputer yang sama (`host.docker.internal`), dan catatan bahwa MySQL belum didukung. Tidak ada kode yang berubah.
- Alamat jaringan laptop di bukti M3-P7 disamarkan.

## Batasan

- Semua table masih berstatus "belum cukup data". Status, pertumbuhan, dan perkiraan penuh dikerjakan di M4; "Perlu perhatian" di M5.
- Koneksi MySQL menampilkan "Koneksi gagal karena sebab yang tidak dikenal", belum "MySQL belum didukung". MySQL dikerjakan di M6.
- Ukuran antara 100 MB dan 1 GB tampil dalam GB satu desimal, sehingga table sekitar 150 MB tertulis "0,2 GB".
- Pada database yang sangat kecil, hampir seluruh peta berisi "sistem dan lainnya" dan table hanya terbaca di daftar.
- Tema masih abu-abu.

## Sisa uji

Di container `postgres16` ada database `hk_contoh` (data buatan, sekitar 0,5 GB) untuk percobaan owner.
