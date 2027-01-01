#!/usr/bin/env node
/**
 * Satu-satunya jalan mengubah status. Aturan: SKILL.md (agent-tracker).
 *
 *   tracker.mjs ringkas | cek | sinkron | build
 *   tracker.mjs set M1-L1 selesai
 *   tracker.mjs set M1-P1 lolos --bukti bukti/M1-P1.md
 *   tracker.mjs set M1 selesai --bukti bukti/M1-serah-terima.md
 *   tracker.mjs perbaikan M1 "yang harus diperbaiki"        # jadi M1-R1, dst.
 *   tracker.mjs breaker M1 "langkah dan satu pertanyaan"     # semua berhenti
 *   tracker.mjs lanjut --owner "kutipan jawaban owner"
 *   tracker.mjs tunggu                                       # selesai begitu breaker dijawab
 *
 * Isi berasal dari spec (config.json → spec); status hidup di tracker.json. tracker.html tidak di-commit.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const QA = process.env.TRACKER_DIR ?? DIR;
const DOC = () => path.resolve(DIR, konfig().spec);
const JSON_PATH = path.join(QA, "tracker.json");
const HTML_PATH = path.join(QA, "tracker.html");
const TEMPLATE = path.join(DIR, "tracker.template.html");
const MAKS_PUTARAN = 3;
const MAKS_RIWAYAT = 60;
export const konfig = () => JSON.parse(readFileSync(path.join(DIR, "config.json"), "utf8"));

const ALUR = {
  belum: ["dikerjakan"],
  dikerjakan: ["qa"],
  qa: ["diperiksa", "dikerjakan"],
  diperiksa: ["selesai", "dikerjakan"],
  selesai: [],
};
const HASIL = ["lolos", "gagal", "tidak_dijalankan"];

class Tolak extends Error {}
const tolak = (m) => {
  throw new Tolak(m);
};

/** Dokumen → isi milestone (tanpa status). */
export function bacaDokumen(md) {
  const out = [];
  const awal = md.search(/^## .*Milestone/m);
  if (awal < 0) tolak('spec tidak punya bagian "## Milestone"');
  const bagian = md.slice(awal).split(/^### (?=M\d+ ·)/m).slice(1);
  for (const b of bagian) {
    const [, id, judul] = /^(M\d+) · (.+)$/m.exec(b);
    const ukuran = /`(\w)`/.exec(judul)?.[1] ?? "";
    const owner = /\*\*Coba manusia:\*\*\s*([\s\S]*?)(?=\n\n|\n## |$)/.exec(b)?.[1].trim() ?? "";
    out.push({
      id,
      judul: judul.replace(/\s*—\s*`\w`.*$/, "").trim(),
      ukuran,
      langkah: [...b.matchAll(/^- \*\*(M\d+-L\d+)\*\* (.+)$/gm)].map((m) => ({ id: m[1], isi: m[2] })),
      skenario: [...b.matchAll(/^\| (M\d+-[PN]\d+) \| (.+?) \| (.+?) \|$/gm)].map((m) => ({
        id: m[1],
        isi: m[2],
        harapan: m[3].replace(/\s*◆/, ""),
        kontrol_negatif: m[3].includes("◆"),
      })),
      // "tidak" = lanjut sendiri; selain itu manusia harus mencoba dulu (breaker).
      coba_manusia: /^tidak\b/i.test(owner) ? null : owner || null,
    });
  }
  return out;
}

/** Spec yang salah tulis harus ketahuan, bukan diam-diam kehilangan skenario. */
export function periksaSpec(isi) {
  const salah = [], ada = new Set();
  if (!isi.length) salah.push('tidak ada "### M0 · Judul"');
  for (const m of isi) {
    if (!m.langkah.length) salah.push(`${m.id}: tidak ada langkah "- **${m.id}-L1** …"`);
    for (const [k, n] of [["P", "positif"], ["N", "negatif"]]) if (!m.skenario.some((s) => s.id.startsWith(`${m.id}-${k}`))) salah.push(`${m.id}: tidak ada uji ${n} "| ${m.id}-${k}1 | … | … |"`);
    for (const x of [...m.langkah, ...m.skenario]) {
      if (!x.id.startsWith(`${m.id}-`)) salah.push(`${x.id}: berada di bawah ${m.id}`);
      if (ada.has(x.id)) salah.push(`${x.id}: ganda`);
      ada.add(x.id);
    }
  }
  if (salah.length) tolak(`spec salah tulis:\n  - ${salah.join("\n  - ")}`);
  return isi;
}

/** Gabungkan isi dokumen dengan status yang sudah ada. */
export function gabung(isi, lama) {
  const sm = new Map((lama?.milestone ?? []).map((m) => [m.id, m]));
  return {
    diperbarui: lama?.diperbarui ?? null,
    riwayat: lama?.riwayat ?? [],
    breaker: lama?.breaker ?? null,
    keputusan: lama?.keputusan ?? [],
    milestone: isi.map((m) => {
      const o = sm.get(m.id);
      const st = (arr, x, awal) => arr?.find((y) => y.id === x.id)?.status ?? awal;
      return {
        ...m,
        status: o?.status ?? "belum",
        putaran: o?.putaran ?? 0,
        basis: o?.basis ?? null,
        serah_terima: o?.serah_terima ?? null,
        perbaikan: o?.perbaikan ?? [],
        langkah: m.langkah.map((l) => ({ ...l, status: st(o?.langkah, l, "belum") })),
        skenario: m.skenario.map((s) => {
          const p = o?.skenario?.find((y) => y.id === s.id);
          // Skenario yang isinya berubah harus diuji ulang.
          const sama = p && p.isi === s.isi && p.harapan === s.harapan;
          return { ...s, status: sama ? p.status : "belum", bukti: sama ? (p.bukti ?? null) : null };
        }),
      };
    }),
  };
}

const isiSaja = (d) =>
  d.milestone.map(({ id, judul, ukuran, langkah, skenario, coba_manusia }) => ({
    id, judul, ukuran, coba_manusia,
    langkah: langkah.map(({ id, isi }) => ({ id, isi })),
    skenario: skenario.map(({ id, isi, harapan, kontrol_negatif }) => ({ id, isi, harapan, kontrol_negatif })),
  }));

function bagianMd(md, judul) {
  const m = new RegExp(`^## ${judul}[^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "mi").exec(md);
  return (m?.[1] ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/```\w*/g, "").trim();
}

/** Bukti harus ada, menyebut hasil yang sama, dan memuat keluaran asli. */
function periksaBukti(id, status, rel, kontrol) {
  if (!rel) tolak(`${id}: status "${status}" wajib menyertakan --bukti`);
  const wajib = `bukti/${id}.md`;
  if (rel !== wajib) tolak(`${id}: bukti harus di ${wajib}, bukan ${rel}`);
  const file = path.join(QA, rel);
  if (!existsSync(file)) tolak(`${id}: file bukti tidak ada (${rel})`);
  const md = readFileSync(file, "utf8");
  const hasil = /^Hasil:\s*(\w+)\s*$/m.exec(md)?.[1];
  if (hasil !== status) tolak(`${id}: bukti menulis "Hasil: ${hasil ?? "(kosong)"}", bukan "${status}"`);
  if (!bagianMd(md, "Langkah")) tolak(`${id}: bagian "## Langkah" di bukti kosong`);
  if (!bagianMd(md, "Keluaran asli")) tolak(`${id}: bagian "## Keluaran asli" di bukti kosong`);
  if (status === "lolos" && kontrol && !/KONTROL NEGATIF BERHASIL/.test(bagianMd(md, "Kontrol negatif")))
    tolak(`${id}: skenario ◆ butuh keluaran kontrol-negatif.mjs yang berbunyi "KONTROL NEGATIF BERHASIL"`);
}

const catat = (data, id, status) => {
  data.diperbarui = new Date().toISOString();
  data.riwayat = [{ waktu: data.diperbarui, id, status }, ...(data.riwayat ?? [])].slice(0, MAKS_RIWAYAT);
  return data;
};

/** Breaker: satu-satunya hal yang menghentikan agent dan meminta keputusan owner. */
export function pasangBreaker(data, id, tanya, jenis) {
  if (!data.milestone.some((m) => m.id === id)) tolak(`ID tidak dikenal: ${id}`);
  if (!tanya?.trim()) tolak("breaker butuh pertanyaan untuk owner");
  if (data.breaker) tolak(`breaker ${data.breaker.id} masih aktif`);
  const m = data.milestone.find((x) => x.id === id);
  // Breaker saat "diperiksa" = giliran manusia mencoba hasilnya.
  data.breaker = { id, tanya: tanya.trim(), jenis: jenis ?? (m.status === "diperiksa" ? "coba" : "keputusan"), putaran: m.putaran, waktu: new Date().toISOString() };
  return catat(data, id, "breaker");
}
export function lepasBreaker(data, jawab) {
  if (!data.breaker) tolak("tidak ada breaker aktif");
  if (!jawab?.trim()) tolak(`breaker hanya dilepas dengan --owner "<kutipan jawaban owner>"`);
  const { id } = data.breaker;
  data.keputusan = [...(data.keputusan ?? []), { ...data.breaker, jawab: jawab.trim(), dijawab: new Date().toISOString() }];
  const m = data.milestone.find((x) => x.id === id);
  if (m.status !== "diperiksa" && m.putaran >= MAKS_PUTARAN) m.putaran = 0; // owner sudah memutuskan lanjut
  data.breaker = null;
  return catat(data, id, "lanjut");
}

/** Pekerjaan development di luar rencana: temuan QA atau Pemeriksa yang harus dibereskan sebelum QA berikutnya. */
export function tambahPerbaikan(data, id, isi) {
  if (data.breaker) tolak(`BREAKER ${data.breaker.id} aktif, berhenti: ${data.breaker.tanya}`);
  const m = data.milestone.find((x) => x.id === id) ?? tolak(`ID tidak dikenal: ${id}`);
  if (!isi?.trim()) tolak("perbaikan butuh penjelasan");
  if (["belum", "selesai"].includes(m.status)) tolak(`${id} berstatus "${m.status}"; perbaikan hanya untuk milestone yang berjalan`);
  m.perbaikan ??= [];
  const r = { id: `${id}-R${m.perbaikan.length + 1}`, isi: isi.trim(), status: "belum" };
  m.perbaikan.push(r);
  return catat(data, r.id, "ditambahkan");
}

export function ubah(data, id, status, opsi = {}) {
  if (data.breaker) tolak(`BREAKER ${data.breaker.id} aktif, berhenti: ${data.breaker.tanya}`);
  const mid = id.split("-")[0];
  const i = data.milestone.findIndex((m) => m.id === mid);
  if (i < 0) tolak(`ID tidak dikenal: ${id}`);
  const m = data.milestone[i];

  if (id === mid) {
    if (!(status in ALUR)) tolak(`status milestone tidak dikenal: ${status}`);
    if (!ALUR[m.status].includes(status)) tolak(`${id}: tidak boleh dari "${m.status}" ke "${status}" (boleh: ${ALUR[m.status].join(", ") || "tidak ada"})`);
    if (status === "dikerjakan") {
      const prev = data.milestone[i - 1];
      if (prev && prev.status !== "selesai") tolak(`${id}: ${prev.id} belum selesai`);
      if (m.putaran >= MAKS_PUTARAN) tolak(`${id}: sudah ${MAKS_PUTARAN} putaran. Pasang breaker: tracker.mjs breaker ${id} "<pertanyaan>"`);
      m.putaran += 1;
    }
    if (status === "qa") {
      const sisa = [...m.langkah, ...(m.perbaikan ?? [])].filter((l) => l.status !== "selesai").map((l) => l.id);
      if (sisa.length) tolak(`${id}: belum selesai: ${sisa.join(", ")}. Tandai yang sudah beres: tracker.mjs set <ID> selesai`);
      // Kode berubah → semua hasil lama tidak berlaku.
      for (const s of m.skenario) Object.assign(s, { status: "belum", bukti: null });
      m.serah_terima = null;
    }
    if (status === "diperiksa" || status === "selesai") {
      const buka = (m.perbaikan ?? []).filter((r) => r.status !== "selesai").map((r) => r.id);
      if (buka.length) tolak(`${id}: perbaikan belum selesai: ${buka.join(", ")}`);
      const sisa = m.skenario.filter((s) => s.status !== "lolos").map((s) => `${s.id} (${s.status})`);
      if (sisa.length) tolak(`${id}: skenario belum lolos: ${sisa.join(", ")}`);
      for (const s of m.skenario) periksaBukti(s.id, s.status, s.bukti, s.kontrol_negatif);
    }
    if (status === "selesai") {
      if (m.coba_manusia && !(data.keputusan ?? []).some((k) => k.id === id && k.jenis === "coba" && k.putaran === m.putaran)) tolak(`${id}: hasilnya harus dicoba manusia dulu. Pasang: tracker.mjs breaker ${id} "<langkah dan satu pertanyaan>"`);
      const rel = `bukti/${id}-serah-terima.md`;
      if (opsi.bukti !== rel || !existsSync(path.join(QA, rel))) tolak(`${id}: butuh ringkasan Pemeriksa di --bukti ${rel}`);
      m.serah_terima = rel;
    }
    m.status = status;
  } else if (/-[LR]\d+$/.test(id)) {
    const l = [...m.langkah, ...(m.perbaikan ?? [])].find((x) => x.id === id) ?? tolak(`ID tidak dikenal: ${id}`);
    if (!["belum", "selesai"].includes(status)) tolak(`status langkah: belum atau selesai`);
    if (m.status !== "dikerjakan") tolak(`${id}: ${mid} berstatus "${m.status}", harus "dikerjakan"`);
    l.status = status;
  } else {
    const s = m.skenario.find((x) => x.id === id) ?? tolak(`ID tidak dikenal: ${id}`);
    if (!HASIL.includes(status)) tolak(`hasil skenario: ${HASIL.join(", ")}`);
    if (m.status !== "qa") tolak(`${id}: ${mid} berstatus "${m.status}", harus "qa"`);
    periksaBukti(id, status, opsi.bukti, s.kontrol_negatif);
    s.status = status;
    s.bukti = opsi.bukti;
  }
  return catat(data, id, status);
}

/* Aktivitas langsung dari jalan.mjs; tidak di-commit. */
const AKTIVITAS = path.join(QA, "out/aktivitas.json");
const agent = () => { try { return JSON.parse(readFileSync(AKTIVITAS, "utf8")); } catch { return null; } };

/* Commit sejak milestone aktif mulai dikerjakan (basis dicatat saat itu). */
const git = (...a) => execFileSync("git", a, { cwd: DIR, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
function commit(data) {
  const { basis } = data.milestone.find((m) => m.status !== "selesai") ?? {};
  if (!basis) return [];
  try {
    const out = git("log", `${basis}..HEAD`, "-50", "--shortstat", "--format=%x01%h%x02%cI%x02%s");
    return out.split("\x01").slice(1).map((b) => {
      const [kepala, ...sisa] = b.split("\n"), [hash, waktu, judul] = kepala.split("\x02"), n = (r) => Number(r.exec(sisa.join(" "))?.[1] ?? 0);
      return { hash, waktu, judul, berkas: n(/(\d+) files? changed/), tambah: n(/(\d+) insertion/), hapus: n(/(\d+) deletion/) };
    });
  } catch { return []; }
}

function rakitHtml(data) {
  const teks = (rel) => {
    if (!rel) return null;
    const f = path.join(QA, rel);
    return existsSync(f) ? readFileSync(f, "utf8").slice(0, 6000) : null;
  };
  const kaya = {
    ...data,
    judul: konfig().judul,
    ringkas: konfig().ringkas,
    slug: konfig().slug,
    agent: agent(),
    commit: commit(data),
    milestone: data.milestone.map((m) => ({
      ...m,
      serah_terima_teks: teks(m.serah_terima),
      skenario: m.skenario.map((s) => ({ ...s, bukti_teks: teks(s.bukti) })),
    })),
  };
  const json = JSON.stringify(kaya).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return readFileSync(TEMPLATE, "utf8").replace("__DATA__", () => json);
}

export const muat = () => (existsSync(JSON_PATH) ? JSON.parse(readFileSync(JSON_PATH, "utf8")) : null);
/* Ganti nama, bukan timpa: halaman yang memuat ulang sendiri tidak boleh membaca file setengah jadi. */
function tulisUtuh(file, isi) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, isi);
  renameSync(tmp, file);
}
export function simpan(data) {
  tulisUtuh(JSON_PATH, JSON.stringify(data, null, 2) + "\n");
  tulisUtuh(HTML_PATH, rakitHtml(data));
}

export const segarkanHtml = () => tulisUtuh(HTML_PATH, rakitHtml(muat()));

function main(argv) {
  if (argv[0] === "breaker") {
    simpan(pasangBreaker(muat(), argv[1], argv.slice(2).join(" ")));
    return console.log(`■ BREAKER ${argv[1]} aktif. Semua berhenti sampai owner menjawab.`);
  }
  if (argv[0] === "perbaikan") {
    const d = tambahPerbaikan(muat(), argv[1], argv.slice(2).join(" "));
    simpan(d);
    return console.log(`✓ ${d.riwayat[0].id} ditambahkan`);
  }
  if (argv[0] === "tunggu") {
    // Dipakai Claude di latar: selesai begitu owner menjawab breaker.
    const cek = () => { try { const d = muat(); if (d.breaker) return; clearInterval(t); console.log(JSON.stringify(d.keputusan?.at(-1) ?? null)); } catch { /* sedang ditulis */ } };
    const t = setInterval(cek, 1000);
    return;
  }
  if (argv[0] === "lanjut") {
    simpan(lepasBreaker(muat(), argv[1] === "--owner" ? argv[2] : ""));
    return console.log("✓ breaker dilepas");
  }
  const [cmd, id, status, ...sisa] = argv;
  const opsi = {};
  for (let k = 0; k < sisa.length; k += 2) {
    if (!["--bukti"].includes(sisa[k]) || !sisa[k + 1]) tolak(`opsi tidak dikenal atau kosong: ${sisa[k]}`);
    opsi[sisa[k].slice(2)] = sisa[k + 1];
  }
  const dok = () => periksaSpec(bacaDokumen(readFileSync(DOC(), "utf8")));
  switch (cmd) {
    case "set":
      if (!id || !status) tolak("pakai: set <ID> <status> [--bukti f]");
      {
        const d = ubah(muat(), id, status, opsi), m = d.milestone.find((x) => x.id === id);
        if (m && status === "dikerjakan" && !m.basis) try { m.basis = git("rev-parse", "HEAD").trim(); } catch { /* repo belum punya commit */ }
        simpan(d);
      }
      console.log(`✓ ${id} → ${status}`);
      break;
    case "sinkron":
      simpan(gabung(dok(), muat()));
      console.log("✓ tracker disinkronkan dengan spec");
      break;
    case "build":
      segarkanHtml();
      console.log("✓ tracker.html dibuat ulang");
      break;
    case "cek": {
      const data = muat();
      if (JSON.stringify(isiSaja(data)) !== JSON.stringify(isiSaja({ milestone: dok() }))) tolak("tracker.json tidak sama dengan spec. Bila perubahan spec disetujui owner: jalankan `sinkron`");
      const n = (f) => data.milestone.reduce((a, m) => a + f(m).length, 0);
      console.log(`✓ sinkron: ${data.milestone.length} milestone, ${n((m) => m.langkah)} langkah, ${n((m) => m.skenario)} skenario`);
      break;
    }
    case "ringkas":
      if (muat().breaker) console.log(`■ BREAKER ${muat().breaker.id}: ${muat().breaker.tanya}`);
      for (const m of muat().milestone) {
        const ok = m.skenario.filter((s) => s.status === "lolos").length;
        const kerja = [...m.langkah, ...(m.perbaikan ?? [])];
        const ga = m.skenario.filter((s) => s.status === "gagal").length;
        console.log(`${m.id.padEnd(4)} ${m.status.padEnd(15)} development ${kerja.filter((l) => l.status === "selesai").length}/${kerja.length}  uji ${ok}/${m.skenario.length}${ga ? `  GAGAL ${ga}` : ""}  ${m.judul}`);
      }
      break;
    default:
      tolak("perintah: set | perbaikan | breaker | lanjut | tunggu | ringkas | cek | sinkron | build");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) try {
  main(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof Tolak)) throw e;
  console.error(`✗ DITOLAK: ${e.message}`);
  process.exit(1);
}
