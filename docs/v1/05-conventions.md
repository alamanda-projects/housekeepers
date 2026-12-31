# 05 Konvensi

## Kode

- TypeScript strict. Identifier dan commit dalam bahasa Inggris; dokumen kerja dalam bahasa Indonesia.
- Perhitungan (selisih, status, tata letak) adalah fungsi murni yang menerima waktu `now` sebagai parameter. Jangan memanggil `Date.now()` di dalamnya.
- Byte disimpan sebagai integer. Nilai di atas `Number.MAX_SAFE_INTEGER` ditolak dengan error, bukan dibulatkan.
- Waktu disimpan sebagai UTC epoch milidetik.

## Satuan

- `KB`, `MB`, `GB`, `TB` = kelipatan 1000. `KiB`, `MiB`, `GiB`, `TiB` = kelipatan 1024. Berlaku untuk konfigurasi dan tampilan.
- Tampilan memakai desimal: satu angka di belakang koma bila di bawah 10, selain itu bulat.

## API

- Semua route lewat `apiHandler`: `{ ok: true, data }` atau `{ ok: false, error: { code, message } }`.
- Kode error berasal dari registry. v1 hanya punya `GET`.
- Header `Host` di luar daftar yang diizinkan ditolak (mencegah DNS rebinding, karena aplikasi tanpa login). Bawaan: `localhost`, `127.0.0.1`, `[::1]`, ditambah `allowed_hosts`.

## Teks

- Teks UI hidup di `src/lib/copy/{id,en}.ts` dengan bentuk tipe yang sama, jadi kunci yang hilang gagal di typecheck.
- Bahasa sehari-hari. Istilah teknis hanya di "Sumber angka".
- Nama schema dan table dirender sebagai teks, tidak pernah lewat `dangerouslySetInnerHTML`.

## SQL ke database sumber

- Hanya dari `skills/data-housekeeping/queries/`. `npm run queries:build` menyalinnya ke modul TypeScript yang di-commit; `queries:check` gagal bila berbeda.
- Query tidak menerima nama table dari pengguna. Penyaringan schema dilakukan setelah hasil diterima.
- Sesi read-only dengan timeout 30 detik dan paling banyak satu koneksi per database.

## Rahasia

- Hanya `${NAMA}` di YAML yang dibaca dari env.
- Error driver diubah menjadi kode milik kita sebelum dicatat. Pesan aslinya tidak diteruskan karena bisa memuat host, user, atau URL.

## Dependensi yang disetujui

| Jenis | Paket |
| :--- | :--- |
| Runtime | `next` 15, `react` 19, `react-dom` 19, `zod`, `yaml`, `postgres`, `mysql2`, `better-sqlite3`, `drizzle-orm`, `d3-hierarchy`, `server-only` |
| Dev | `typescript`, `tsx`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@playwright/test`, `eslint`, `eslint-config-next`, `@eslint/eslintrc`, `drizzle-kit`, `tailwindcss`, `postcss`, `autoprefixer`, dan `@types/*` untuk paket di atas |

Di luar daftar ini: berhenti dan minta keputusan.

## Aksesibilitas

Semua fungsi bisa dipakai lewat keyboard, fokus terlihat, dan status tidak pernah hanya berupa warna.

## Gerbang

`npm run check` di `apps/web` menjalankan, berurutan: typecheck, lint, `check-conventions.sh`, `queries:check`, validasi contoh konfigurasi, tes, build.
