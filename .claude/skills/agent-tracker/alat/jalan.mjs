#!/usr/bin/env node
/**
 * Menjalankan agent OpenCode dan menampilkan pekerjaannya langsung di tracker.html.
 *
 *   node jalan.mjs dev M1 "Kerjakan M1 …"
 *   node jalan.mjs qa  M1 "Uji semua skenario M1 …"
 *
 * Yang ditampilkan hanya nama tindakan dan perintah/berkasnya, bukan keluarannya. Log mentah: out/jalan/.
 */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { konfig, segarkanHtml } from "./tracker.mjs";

const QA = path.dirname(fileURLToPath(import.meta.url)), K = konfig(), ROOT = path.resolve(QA, K.akar), FILE = path.join(QA, "out/aktivitas.json");
const [peran, id, ...pesan] = process.argv.slice(2);
if (!["dev", "qa"].includes(peran) || !/^M\d+$/.test(id ?? "") || !pesan.length) {
  console.error("pakai: jalan.mjs dev|qa MN <pesan>");
  process.exit(1);
}
const { breaker } = JSON.parse(readFileSync(path.join(QA, "tracker.json"), "utf8"));
if (breaker) {
  console.error(`■ BREAKER ${breaker.id} aktif: ${breaker.tanya}`);
  process.exit(2);
}
mkdirSync(path.join(QA, "out/jalan"), { recursive: true });
const mulai = new Date().toISOString(), log = createWriteStream(path.join(QA, `out/jalan/${id}-${peran}-${mulai.replace(/[:.]/g, "")}.jsonl`));
const lama = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")).butir ?? [] : [];
const A = { peran, id, mulai, selesai: null, kode: null, butir: lama.slice(0, 40) };
const pendek = (s, n) => { const x = String(s ?? "").replace(/\s+/g, " ").trim(); return x.length > n ? x.slice(0, n - 1) + "…" : x; };
const rel = (p) => pendek(String(p ?? "").replace(ROOT + "/", ""), 90);
let tunda = null;
const simpan = () => {
  tunda = null;
  writeFileSync(`${FILE}.tmp`, JSON.stringify(A));
  renameSync(`${FILE}.tmp`, FILE);
  try { segarkanHtml(); } catch (e) { console.error(`tracker.html tidak bisa disegarkan: ${e.message}`); }
};
const tambah = (teks) => {
  A.butir = [{ waktu: new Date().toISOString(), peran, id, teks }, ...A.butir].slice(0, 80);
  tunda ??= setTimeout(simpan, 1500);
};
const KATA = { read: "Membaca", write: "Menulis", edit: "Mengubah", patch: "Mengubah", apply_patch: "Mengubah" };
function tindakan(p) {
  const i = p.state?.input ?? {}, gagal = p.state?.status === "error" ? " (gagal atau ditolak)" : "";
  const berkas = i.path ?? i.filePath ?? i.file_path;
  if (p.tool === "shell" || p.tool === "bash") return `Menjalankan: ${pendek(i.description || i.command, 140)}${gagal}`;
  return KATA[p.tool] ? `${KATA[p.tool]} ${berkas ? rel(berkas) : "berkas"}${gagal}` : `Memakai alat ${p.tool} ${pendek(i.pattern ?? berkas ?? "", 80)}${gagal}`;
}

tambah(`Mulai mengerjakan ${id}`);
simpan();
let akhir = "";
const anak = spawn("opencode", ["run", "--standalone", "--agent", `${K.slug}-${peran}`, "--format", "json", "--title", `${K.judul} ${id} ${peran}`, pesan.join(" ")], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"], detached: true });
/* Breaker (dari owner, Claude, atau tombol) mematikan agent beserta semua proses turunannya. --standalone: tanpa itu sesi tetap hidup di layanan latar OpenCode. */
let dihentikan = "";
const bunuh = (sebab) => {
  if (dihentikan) return;
  dihentikan = sebab;
  const kirim = (s) => { try { process.kill(-anak.pid, s); } catch { /* sudah mati */ } };
  kirim("SIGTERM");
  setTimeout(() => kirim("SIGKILL"), 3000).unref();
};
const jaga = setInterval(() => {
  try { if (JSON.parse(readFileSync(path.join(QA, "tracker.json"), "utf8")).breaker) bunuh("breaker"); } catch { /* sedang ditulis */ }
}, 500);
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => bunuh(s));
createInterface({ input: anak.stdout }).on("line", (b) => {
  log.write(b + "\n");
  let e;
  try { e = JSON.parse(b); } catch { return; }
  if (e.type === "tool_use") tambah(tindakan(e.part));
  if (e.type === "text") { akhir = e.part.text; tambah(pendek(akhir, 200)); }
  if (e.type === "error") tambah("Galat dari OpenCode; lihat log");
});
anak.on("error", (e) => { console.error(e.message); process.exitCode = 1; });
anak.on("close", (kode) => {
  clearInterval(jaga);
  try { process.kill(-anak.pid, "SIGKILL"); } catch { /* tidak ada sisa */ }
  clearTimeout(tunda);
  Object.assign(A, { selesai: new Date().toISOString(), kode });
  tambah(dihentikan ? `Dihentikan (${dihentikan})` : kode === 0 ? `Selesai bekerja pada ${id}` : `Berhenti dengan galat (kode ${kode})`);
  clearTimeout(tunda);
  simpan();
  console.log(akhir);
  process.exitCode = dihentikan ? 2 : (kode ?? 1);
});
