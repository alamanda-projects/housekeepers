# M1: serah terima

Diperiksa Claude Code, 2027-01-01. Kode yang diperiksa: `98a10d3`.

## Yang jadi

- Pembaca `housekeepers.yaml` dengan pesan salah yang menyebut kunci dan baris, tanpa nilainya.
- Konektor PostgreSQL 14+ hanya-baca, pembaca `node_exporter`, dan perhitungan kotak luar.
- Riwayat di SQLite, penjadwal, dan `npm run snapshot`.

## Putaran

Pemeriksaan sebelum QA menemukan lima cacat (M1-R1 sampai M1-R5); semuanya diperbaiki dev. QA sesudahnya: 14/14 lolos. Satu percobaan QA sebelumnya berhenti karena internet putus, tanpa hasil.

## Yang diulang pemeriksa

| Uji | Hasil |
| :--- | :--- |
| `npm run check`, `npm audit`, `gitleaks git` | exit 0 (92 tes), 0 kerentanan, tidak ada kebocoran |
| P1, P2 | Ukuran 9 table sama persis dengan query langsung di PostgreSQL 14 dan 16; table berpartisi satu baris |
| P5, N1 | Koneksi berpassword salah tercatat `AUTH_FAILED`; yang lain tetap tersimpan |
| N2 | Password, user, dan host tidak ditemukan di keluaran CLI dan file SQLite |
| N3 ◆ | Tes gagal saat sesi read-only dimatikan. Parameter di URL koneksi tidak bisa mematikannya |
| N4, N5 | Kapasitas `NULL` dengan `UNREACHABLE` dan `MOUNT_AMBIGUOUS` |
| R1 sampai R4 | Uji yang semula gagal diulang dan lolos |

Skenario lain dan R5 mengandalkan bukti QA serta tes dev.

## Batasan yang diketahui

- N2 untuk respons API koneksi belum bisa diuji; endpoint-nya baru ada di M3.
- `allowed_hosts` sudah dibaca dari konfigurasi tetapi belum dipakai `apiHandler` (M3).
- Peringatan `REPLICA_STATS` belum disimpan di SQLite (perlu diputuskan sebelum M3).
- Saat kapasitas terlampaui, `usedPercent` bernilai 100; tampilannya diputuskan di M3.
- YAML rusak bisa ditunjuk satu baris di bawah penyebabnya, yaitu tempat kesalahannya terdeteksi.
