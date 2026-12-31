#!/usr/bin/env node
/**
 * Layar pantau + tombol berhenti. Port dari config.json (atau env TRACKER_PORT).
 *
 * Hanya mendengarkan di 127.0.0.1. POST wajib membawa header x-tracker (situs lain tidak bisa mengirimnya
 * tanpa izin CORS) dan Host yang benar (menolak DNS rebinding).
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { konfig, lepasBreaker, muat, pasangBreaker, segarkanHtml, simpan } from "./tracker.mjs";

const PORT = Number(process.env.TRACKER_PORT ?? konfig().port), HOST = `127.0.0.1:${PORT}`;
const HTML = path.join(process.env.TRACKER_DIR ?? path.dirname(fileURLToPath(import.meta.url)), "tracker.html");
const json = (res, kode, isi) => res.writeHead(kode, { "content-type": "application/json" }).end(JSON.stringify(isi));

const aksi = {
  "/berhenti": () => {
    const d = muat(), m = d.milestone.find((x) => x.status !== "selesai");
    if (!m) throw Error("semua milestone sudah selesai");
    simpan(pasangBreaker(d, m.id, "Kamu menekan tombol berhenti. Apa yang harus diubah atau dilakukan sebelum dilanjutkan?", "manual"));
  },
  "/lanjut": (b) => simpan(lepasBreaker(muat(), String(b.jawab ?? "").slice(0, 4000))),
};

createServer(async (req, res) => {
  if (req.headers.host !== HOST) return json(res, 403, { galat: "host ditolak" });
  if (req.method === "GET" && req.url === "/") {
    segarkanHtml();
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(readFileSync(HTML));
  }
  if (req.method !== "POST" || !aksi[req.url]) return json(res, 404, { galat: "tidak ada" });
  if (req.headers["x-tracker"] !== "1") return json(res, 403, { galat: "ditolak" });
  try {
    let isi = "";
    for await (const p of req) if ((isi += p).length > 20000) throw Error("terlalu panjang");
    aksi[req.url](JSON.parse(isi || "{}"));
    json(res, 200, { ok: true });
  } catch (e) {
    json(res, 400, { galat: e.message });
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Layar pantau: http://${HOST}`));
