#!/usr/bin/env node
/**
 * Kontrol negatif: rusak satu potong kode, jalankan tes, pulihkan.
 * Membuktikan tesnya benar-benar menjaga perilaku itu, bukan selalu hijau.
 *
 *   kontrol-negatif.mjs --file src/hitung.ts --cari "< akhir" --ganti "<= akhir" -- npm test -- hitung
 *
 * Tes dijalankan dua kali: utuh (harus lolos) dan rusak (harus gagal).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
const pisah = argv.indexOf("--");
const opsi = {};
for (let i = 0; i < pisah; i += 2) opsi[argv[i].replace(/^--/, "")] = argv[i + 1];
const perintah = argv.slice(pisah + 1);
const gagal = (m) => {
  console.error(`✗ KONTROL NEGATIF TIDAK SAH: ${m}`);
  process.exit(1);
};
if (pisah < 0 || !opsi.file || !opsi.cari || opsi.ganti === undefined || !perintah.length) gagal("pakai: --file f --cari teks --ganti teks -- <perintah tes>");

const asli = readFileSync(opsi.file, "utf8");
if (asli.split(opsi.cari).length !== 2) gagal(`teks --cari harus muncul tepat sekali di ${opsi.file} (sekarang ${asli.split(opsi.cari).length - 1})`);
if (opsi.cari === opsi.ganti) gagal("--cari dan --ganti sama");

const jalan = () => {
  const r = spawnSync(perintah[0], perintah.slice(1), { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.error) gagal(`perintah tidak bisa dijalankan: ${r.error.message}`);
  return { kode: r.status, ekor: `${r.stdout}${r.stderr}`.trim().split("\n").slice(-25).join("\n") };
};
const pulihkan = () => writeFileSync(opsi.file, asli);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => (pulihkan(), process.exit(130)));

const utuh = jalan();
if (utuh.kode !== 0) gagal(`tes sudah gagal sebelum kode dirusak (kode ${utuh.kode})\n${utuh.ekor}`);
let rusak;
try {
  writeFileSync(opsi.file, asli.replace(opsi.cari, () => opsi.ganti));
  rusak = jalan();
} finally {
  pulihkan();
}
console.log(`File    : ${opsi.file}\nDirusak : ${JSON.stringify(opsi.cari)} → ${JSON.stringify(opsi.ganti)}\nPerintah: ${perintah.join(" ")}\nUtuh    : kode ${utuh.kode}\nRusak   : kode ${rusak.kode}\n--- keluaran saat rusak ---\n${rusak.ekor}\n---`);
if (rusak.kode === 0) gagal("tes tetap lolos walau kode dirusak, jadi tes tidak menjaga perilaku ini");
console.log("✓ KONTROL NEGATIF BERHASIL: tes gagal saat kode rusak; file sudah dipulihkan. Baca keluaran di atas: kegagalannya harus karena angka/perilaku, bukan salah ketik.");
