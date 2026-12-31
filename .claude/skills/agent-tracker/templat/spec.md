# {{JUDUL}}

{{RINGKAS}}

<!-- Contoh di bawah harus diganti. Format judul, langkah, dan tabel dibaca mesin: jangan diubah bentuknya. -->

## Aturan yang tidak boleh ditafsirkan sendiri

1. <aturan bisnis atau teknis yang mengikat>

## Gerbang

Perintah yang harus hijau sebelum QA dan sebelum merge:

```sh
<perintah tes, lint, build milik repo ini>
```

## Data emas

Angka atau keluaran yang sudah dihitung manual. Agent tidak boleh mengubahnya supaya tes lolos.

## Milestone

### M0 · Persiapan — `S`

- **M0-L1** Jalankan gerbang tanpa perubahan kode; simpan keluarannya.
- **M0-L2** Buat data uji untuk semua skenario di bawah.

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M0-P1 | Gerbang kondisi awal | Hijau |
| M0-N1 | Tandai M0 selesai tanpa bukti | Skrip tracker menolak |

**Coba manusia:** tidak.

### M1 · <hasil kecil yang bisa dilihat> — `M`

- **M1-L1** <langkah>

| ID | Skenario | Harapan |
| :--- | :--- | :--- |
| M1-P1 | <masukan yang benar> | <hasil persis> ◆ |
| M1-N1 | <masukan yang salah> | <ditolak dengan pesan apa> |

**Coba manusia:** <apa yang dicoba owner, dan apa yang dinilai>.
