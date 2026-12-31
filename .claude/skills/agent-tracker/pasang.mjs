#!/usr/bin/env node
/**
 * Memasang tracker untuk satu epic ke repo.
 *
 *   node <skill>/pasang.mjs --slug impor-yaml --judul "Impor YAML" --ringkas "Satu kalimat tujuan." \
 *     [--folder ops/impor-yaml] [--port 4520] [--model opencode-go/deepseek-v4.1-flash]
 *
 * Menolak menimpa folder atau agent yang sudah ada. Jalankan dari dalam repo tujuan.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = path.dirname(fileURLToPath(import.meta.url)), a = process.argv.slice(2), o = {};
const gagal = (m) => { console.error(`✗ ${m}`); process.exit(1); };
for (let i = 0; i < a.length; i += 2) {
  if (!/^--(slug|judul|ringkas|folder|port|model)$/.test(a[i]) || !a[i + 1]) gagal(`opsi tidak dikenal atau kosong: ${a[i]}`);
  o[a[i].slice(2)] = a[i + 1];
}
if (!/^[a-z0-9-]+$/.test(o.slug ?? "") || !o.judul || !o.ringkas) gagal('wajib: --slug huruf-kecil --judul "…" --ringkas "…"');
const akar = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const folder = path.join(akar, o.folder ?? `ops/${o.slug}`), rel = path.relative(akar, folder);
if (rel.startsWith("..")) gagal("--folder harus di dalam repo");
const port = Number(o.port ?? 4520), model = o.model ?? "opencode-go/deepseek-v4.1-flash";
if (!Number.isInteger(port) || port < 1024 || port > 65535) gagal("--port harus 1024–65535");
const agen = ["dev", "qa"].map((p) => path.join(akar, `.opencode/agents/${o.slug}-${p}.md`));
for (const f of [folder, ...agen]) if (existsSync(f)) gagal(`${path.relative(akar, f)} sudah ada; tidak ditimpa`);

const isi = (s) => s.replaceAll("{{SLUG}}", o.slug).replaceAll("{{JUDUL}}", o.judul).replaceAll("{{RINGKAS}}", o.ringkas).replaceAll("{{FOLDER}}", rel).replaceAll("{{MODEL}}", model).replaceAll("{{PORT}}", String(port));
const templat = (n) => isi(readFileSync(path.join(SKILL, "templat", n), "utf8"));
mkdirSync(path.join(folder, "bukti"), { recursive: true });
cpSync(path.join(SKILL, "alat"), folder, { recursive: true });
writeFileSync(path.join(folder, "config.json"), JSON.stringify({ slug: o.slug, judul: o.judul, ringkas: o.ringkas, spec: "spec.md", akar: path.relative(folder, akar), port, model }, null, 2) + "\n");
writeFileSync(path.join(folder, "spec.md"), templat("spec.md"));
writeFileSync(path.join(folder, "bukti/TEMPLAT.md"), templat("bukti.md"));
writeFileSync(path.join(folder, ".gitignore"), "out/\ntracker.html\n*.tmp\n");
mkdirSync(path.dirname(agen[0]), { recursive: true });
writeFileSync(agen[0], templat("agent-dev.md"));
writeFileSync(agen[1], templat("agent-qa.md"));
console.log(`✓ terpasang di ${rel}/ dan .opencode/agents/${o.slug}-{dev,qa}.md
Berikutnya:
  1. Tulis milestone di ${rel}/spec.md, minta owner menyetujuinya.
  2. node ${rel}/tracker.mjs sinkron
  3. node ${rel}/pantau.mjs   → http://127.0.0.1:${port}`);
