/** node --test tracker.test.mjs — memakai folder sementara, tidak menyentuh tracker asli. */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const DIR = mkdtempSync(path.join(tmpdir(), "tracker-"));
process.env.TRACKER_DIR = DIR;
mkdirSync(path.join(DIR, "bukti"));
const { bacaDokumen, gabung, lepasBreaker, pasangBreaker, periksaSpec, tambahPerbaikan, ubah } = await import("./tracker.mjs");
const ms = (n, coba) => `### M${n} · Judul ${n} — \`S\`\n\n- **M${n}-L1** Langkah\n\n| ID | Skenario | Harapan |\n| :--- | :--- | :--- |\n| M${n}-P1 | benar | jadi ◆ |\n| M${n}-N1 | salah | ditolak |\n\n**Coba manusia:** ${coba}\n\n`;
const SPEC = `# X\n\n## Milestone\n\n${ms(0, "tidak.")}${ms(1, "buka halamannya.")}`;

let d;
const m = (id) => d.milestone.find((x) => x.id === id);
const bukti = (id, hasil, kontrol = "") => writeFileSync(path.join(DIR, `bukti/${id}.md`), `Hasil: ${hasil}\n\n## Langkah\n\nx\n\n## Keluaran asli\n\ny\n\n## Kontrol negatif\n\n${kontrol}\n`);
const sampaiPeriksa = (id) => {
  if (m(id).status !== "dikerjakan") ubah(d, id, "dikerjakan");
  ubah(d, `${id}-L1`, "selesai");
  ubah(d, id, "qa");
  bukti(`${id}-P1`, "lolos", "✓ KONTROL NEGATIF BERHASIL");
  bukti(`${id}-N1`, "lolos");
  for (const s of ["P1", "N1"]) ubah(d, `${id}-${s}`, "lolos", { bukti: `bukti/${id}-${s}.md` });
  ubah(d, id, "diperiksa");
  writeFileSync(path.join(DIR, `bukti/${id}-serah-terima.md`), "x");
};
const selesai = (id) => ubah(d, id, "selesai", { bukti: `bukti/${id}-serah-terima.md` });
beforeEach(() => { d = gabung(periksaSpec(bacaDokumen(SPEC)), null); });

test("spec salah tulis ditolak, bukan diam-diam kehilangan skenario", () => {
  assert.throws(() => periksaSpec(bacaDokumen(SPEC.replace("| M1-N1 |", "| M1-X1 |"))), /M1: tidak ada uji negatif/);
  assert.throws(() => periksaSpec(bacaDokumen(SPEC.replace("| M1-N1 |", "| M0-N1 |"))), /M0-N1: berada di bawah M1/);
  assert.throws(() => bacaDokumen("# kosong"), /Milestone/);
});
test("selesai butuh skenario lolos dan ringkasan pemeriksa", () => {
  assert.throws(() => ubah(d, "M0", "selesai"), /tidak boleh dari "belum"/);
  ubah(d, "M0", "dikerjakan");
  assert.throws(() => ubah(d, "M0", "qa"), /belum selesai: M0-L1/);
  ubah(d, "M0-L1", "selesai");
  ubah(d, "M0", "qa");
  assert.throws(() => ubah(d, "M0", "diperiksa"), /skenario belum lolos/);
});
test("lolos butuh bukti yang isinya cocok, dan ◆ butuh kontrol negatif", () => {
  ubah(d, "M0", "dikerjakan"); ubah(d, "M0-L1", "selesai"); ubah(d, "M0", "qa");
  assert.throws(() => ubah(d, "M0-N1", "lolos"), /--bukti/);
  bukti("M0-N1", "gagal");
  assert.throws(() => ubah(d, "M0-N1", "lolos", { bukti: "bukti/M0-N1.md" }), /Hasil: gagal/);
  bukti("M0-P1", "lolos");
  assert.throws(() => ubah(d, "M0-P1", "lolos", { bukti: "bukti/M0-P1.md" }), /◆/);
});
test("milestone berikutnya terkunci; yang tidak perlu manusia lanjut sendiri", () => {
  assert.throws(() => ubah(d, "M1", "dikerjakan"), /belum selesai/);
  sampaiPeriksa("M0"); selesai("M0");
  ubah(d, "M1", "dikerjakan");
});
test("milestone yang perlu dicoba manusia tidak bisa selesai tanpa jawaban owner di putaran itu", () => {
  sampaiPeriksa("M0"); selesai("M0"); sampaiPeriksa("M1");
  assert.throws(() => selesai("M1"), /dicoba manusia/);
  pasangBreaker(d, "M1", "berhenti", "manual"); lepasBreaker(d, "lanjut");
  assert.throws(() => selesai("M1"), /dicoba manusia/);
  pasangBreaker(d, "M1", "Jelas?"); lepasBreaker(d, "tidak jelas");
  ubah(d, "M1", "dikerjakan"); sampaiPeriksa("M1");
  assert.throws(() => selesai("M1"), /dicoba manusia/);
  pasangBreaker(d, "M1", "Jelas?"); lepasBreaker(d, "ya");
  selesai("M1");
});
test("perbaikan menahan QA sampai dibereskan, dan bertahan saat sinkron", () => {
  assert.throws(() => tambahPerbaikan(d, "M0", "x"), /milestone yang berjalan/);
  sampaiPeriksa("M0");
  tambahPerbaikan(d, "M0", "temuan pemeriksa");
  assert.throws(() => selesai("M0"), /perbaikan belum selesai: M0-R1/);
  ubah(d, "M0", "dikerjakan");
  assert.throws(() => ubah(d, "M0", "qa"), /belum selesai: M0-R1/);
  d = gabung(periksaSpec(bacaDokumen(SPEC)), d);
  ubah(d, "M0-R1", "selesai"); sampaiPeriksa("M0"); selesai("M0");
});
test("breaker mengunci semua perubahan sampai dijawab", () => {
  ubah(d, "M0", "dikerjakan");
  assert.throws(() => pasangBreaker(d, "M0", " "), /pertanyaan/);
  pasangBreaker(d, "M0", "A atau B?");
  assert.throws(() => ubah(d, "M0-L1", "selesai"), /BREAKER M0/);
  assert.throws(() => lepasBreaker(d, ""), /--owner/);
  lepasBreaker(d, "A");
  ubah(d, "M0-L1", "selesai");
});
test("putaran ke-4 butuh breaker; masuk qa lagi menghapus hasil lama", () => {
  ubah(d, "M0", "dikerjakan"); ubah(d, "M0-L1", "selesai"); ubah(d, "M0", "qa");
  bukti("M0-N1", "gagal"); ubah(d, "M0-N1", "gagal", { bukti: "bukti/M0-N1.md" });
  for (let i = 2; i <= 3; i++) { ubah(d, "M0", "dikerjakan"); ubah(d, "M0", "qa"); }
  assert.equal(m("M0").skenario[1].status, "belum");
  assert.throws(() => ubah(d, "M0", "dikerjakan"), /3 putaran/);
  pasangBreaker(d, "M0", "Naik model?"); lepasBreaker(d, "ya");
  ubah(d, "M0", "dikerjakan");
});
