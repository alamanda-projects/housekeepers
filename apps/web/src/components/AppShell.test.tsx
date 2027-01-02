import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AppShell from "./AppShell";
import type { ConnectionSummary, OverviewData } from "@/lib/app-data";
import { computeOuterBox } from "@/lib/capacity/outerBox";
import { getCopy } from "@/lib/copy";

const GB = 1_000_000_000;

const connection: ConnectionSummary = {
  name: "toko-produksi",
  type: "postgres",
  capacityBytes: 500 * GB,
  thresholdBytes: null,
  lastSnapshot: { takenAt: 1_000, ok: true, errorCode: null },
  lastSuccessAt: 1_000,
  snapshotCount: 1,
};

const table = {
  id: 1,
  schema: "sales",
  name: "orders",
  kind: "table" as const,
  partitions: 0,
  dataBytes: 96 * GB,
  indexBytes: 0,
  bytes: 96 * GB,
  rowEstimate: 1000,
  readsTotal: null,
  writesTotal: null,
  readsDelta: null,
  writesDelta: null,
  reset: false,
  lastReadAt: null,
  lastReadSource: null,
  lastWriteAt: null,
  firstSeenAt: 1000,
  observedSince: 1000,
  status: {
    kind: "notEnoughData" as const,
    ageDays: 0,
    reference: "observed" as const,
    referenceAt: 1000,
  },
  growth: {
    deltaBytes: null,
    baselineBytes: null,
    isNew: false,
    growingFast: false,
  },
};

function overview(overrides: Partial<OverviewData> = {}): OverviewData {
  const box = computeOuterBox({
    databaseBytes: 312 * GB,
    tableBytes: 96 * GB,
    capacity: { source: "manual", capacityBytes: 500 * GB },
  });
  return {
    connection: { name: "toko-produksi", type: "postgres" },
    snapshot: {
      takenAt: 1_000,
      databaseBytes: 312 * GB,
      statsResetAt: null,
      startedAt: null,
      warnings: [],
    },
    latestAttempt: { takenAt: 1_000, ok: true, errorCode: null },
    snapshotCount: 2,
    box,
    tables: [table],
    connectionObservedSince: 1000,
    usedGrowth30Bytes: null,
    fullEstimate: null,
    attention: { items: [], unassessedCount: 0 },
    ...overrides,
  };
}

function render(props: Partial<React.ComponentProps<typeof AppShell>> = {}) {
  const initialOverview = props.initialOverview ?? overview();
  return renderToStaticMarkup(
    <AppShell
      connections={[connection]}
      initialOverview={initialOverview}
      initialQuery={{ connection: initialOverview.connection.name }}
      defaultLang="id"
      initialNow={1_000 + 3 * 3_600_000}
      {...props}
    />,
  );
}

describe("keadaan lain dan bahasa (M3-L6)", () => {
  it("M7-L3 penanda data contoh hanya tampil pada demo", () => {
    expect(render()).not.toContain("data contoh");
    const html = render({ demoNotice: true });
    expect(html).toContain('data-demo-notice');
    expect(html).toContain("data contoh");
  });

  it("M3-L6 snapshot pertama berjalan menampilkan pesan mengambil data pertama", () => {
    const html = render({
      initialOverview: overview({
        snapshot: null,
        latestAttempt: null,
        snapshotCount: 0,
        box: null,
        tables: [],
      }),
    });
    expect(html).toContain("Mengambil data pertama dari toko-produksi…");
  });

  it("M3-L6 gagal terhubung tanpa data menyebut penyebab dan satu langkah perbaikan", () => {
    const html = render({
      initialOverview: overview({
        snapshot: null,
        latestAttempt: { takenAt: 1000, ok: false, errorCode: "AUTH_FAILED" },
        snapshotCount: 0,
        box: null,
        tables: [],
      }),
    });
    expect(html).toContain("Password atau user ditolak oleh database.");
    expect(html).toContain("Periksa user dan password di file .env");
  });

  it("M3-L6 gagal terhubung dengan data lama tetap menampilkan data dan umur datanya", () => {
    const html = render({
      initialOverview: overview({
        latestAttempt: { takenAt: 1000 + 3 * 3_600_000, ok: false, errorCode: "UNREACHABLE" },
      }),
    });
    expect(html).toContain("Data 3 jam lalu · gagal memperbarui");
    expect(html).toContain("sales.orders");
  });

  it("M3-L6 database tanpa table menampilkan pesannya", () => {
    const html = render({ initialOverview: overview({ tables: [] }) });
    expect(html).toContain("Belum ada table yang bisa dilihat user ini");
  });

  it("M3-L6 baru satu snapshot menampilkan catatan keaktifan", () => {
    const html = render({ initialOverview: overview({ snapshotCount: 1 }) });
    expect(html).toContain("Keaktifan mulai terbaca setelah snapshot berikutnya");
  });

  it("M6-L2 pesan versi tidak didukung untuk koneksi MySQL menyebut MySQL 8, bukan PostgreSQL", () => {
    const html = render({
      connections: [{ ...connection, name: "erp", type: "mysql" }],
      initialOverview: overview({
        connection: { name: "erp", type: "mysql" },
        snapshot: null,
        latestAttempt: { takenAt: 1000, ok: false, errorCode: "UNSUPPORTED_VERSION" },
        snapshotCount: 0,
        box: null,
        tables: [],
      }),
    });
    expect(html).toContain("Versi MySQL ini belum didukung.");
    expect(html).toContain("MySQL 8.0");
    expect(html).not.toContain("PostgreSQL 14");
  });

  it("M6-L2 pesan versi tidak didukung untuk koneksi PostgreSQL tetap menyebut PostgreSQL", () => {
    const html = render({
      initialOverview: overview({
        snapshot: null,
        latestAttempt: { takenAt: 1000, ok: false, errorCode: "UNSUPPORTED_VERSION" },
        snapshotCount: 0,
        box: null,
        tables: [],
      }),
    });
    expect(html).toContain("Pakai PostgreSQL 14 atau lebih baru.");
  });

  it("M3-N3 kapasitas terlampaui tampil tanpa persen dengan kalimat peringatan", () => {
    const box = computeOuterBox({
      databaseBytes: 312 * GB,
      tableBytes: 96 * GB,
      capacity: { source: "manual", capacityBytes: 300 * GB },
    });
    const html = render({ initialOverview: overview({ box }) });
    expect(html).toContain("12 GB di atas kapasitas yang diisi. Periksa nilai capacity.");
    expect(html).not.toMatch(/\(\d+%\)/);
  });

  it("M3-N2 kapasitas tidak diketahui tampil tanpa persen dan punya cara mengisi", () => {
    const box = computeOuterBox({
      databaseBytes: 312 * GB,
      tableBytes: 96 * GB,
      capacity: { source: "unknown" },
    });
    const html = render({ initialOverview: overview({ box }) });
    expect(html).toContain("kapasitas belum diisi");
    expect(html).toContain("Cara mengisi");
    expect(html).not.toMatch(/\(\d+%\)/);
  });

  it("M3-R3 pemakaian di atas 0 tetapi di bawah 1% ditulis <1%", () => {
    const box = computeOuterBox({
      databaseBytes: 300_000_000,
      tableBytes: 100_000_000,
      capacity: { source: "manual", capacityBytes: 500 * GB },
    });
    expect(box.usedPercent).toBe(0);
    const html = render({ initialOverview: overview({ box }) });
    expect(html).toContain("(&lt;1%)");
    expect(html).not.toContain("(0%)");
  });

  it("M5-L2 tombol filter dan panel perlu perhatian tampil dengan jumlah yang sama", () => {
    const html = render({ initialOverview: overview({ snapshotCount: 2 }) });
    expect(html).toContain("Perlu perhatian");
    expect(html).toContain("Tidak ada yang perlu dibereskan sekarang");
    expect(html).toContain("Semua 1");
    expect(html).toContain("Tidak terlihat dipakai 0");
    expect(html).toContain("Tumbuh cepat 0");
  });

  it("M5-R4 Lihat semua tidak menandai tombol filter mana pun terpilih", () => {
    const html = render({
      initialQuery: { connection: "toko-produksi", view: "list", attention: "all" },
    });
    for (const key of ["all", "noReads", "growingFast"]) {
      const button =
        html.match(new RegExp(`<button[^>]*data-filter="${key}"[^>]*>`))?.[0] ?? "";
      expect(button, key).toContain('aria-pressed="false"');
    }
  });

  it("M4-L4 ringkasan atas menampilkan pemakaian, pertumbuhan 30 hari, dan perkiraan penuh", () => {
    const box = computeOuterBox({
      databaseBytes: 312 * GB,
      tableBytes: 300 * GB,
      capacity: { source: "node_exporter", capacityBytes: 500 * GB, availBytes: 160 * GB },
    });
    const activeTable = {
      ...table,
      status: {
        kind: "active" as const,
        ageDays: 0,
        reference: "lastRead" as const,
        referenceAt: 1_000,
      },
      growth: {
        deltaBytes: 22 * GB,
        baselineBytes: 74 * GB,
        isNew: false,
        growingFast: true,
      },
    };
    const html = render({
      initialOverview: overview({
        box,
        tables: [activeTable],
        usedGrowth30Bytes: 38 * GB,
        fullEstimate: { days: 126, months: 4, rangeDays: 30 },
      }),
    });
    expect(html).toContain("340 GB dari 500 GB terpakai (68%)");
    expect(html).toContain("+38 GB / 30 hari");
    expect(html).toContain("perkiraan penuh ± 4 bulan lagi");
    expect(html).toContain("● aktif");
    expect(html).toContain("Tumbuh cepat 1");
  });

  it("M4-R10 daftar menghitung umur kejadian dari jam sekarang walau snapshot lama", () => {
    const snapshotAt = 1_000_000_000;
    const wallNow = snapshotAt + 96 * 86_400_000;
    const observed = snapshotAt - 60 * 86_400_000;
    const html = render({
      initialNow: wallNow,
      initialQuery: { connection: "toko-produksi", view: "list" },
      initialOverview: overview({
        snapshot: {
          takenAt: snapshotAt,
          databaseBytes: 312 * GB,
          statsResetAt: null,
          startedAt: null,
          warnings: [],
        },
        connectionObservedSince: observed,
        tables: [
          {
            ...table,
            firstSeenAt: observed,
            observedSince: observed,
            lastReadAt: snapshotAt - 2 * 3_600_000,
            lastReadSource: "source",
            lastWriteAt: snapshotAt,
          },
        ],
      }),
    });
    expect(html).toContain("96 hari lalu");
    expect(html).not.toContain("hari ini");
  });

  it("M3-L6 bahasa Inggris memakai istilah dari 07 §7", () => {
    const html = render({ defaultLang: "en", initialQuery: { connection: "toko-produksi", lang: "en" } });
    const en = getCopy("en");
    expect(html).toContain(en.nav.map);
    expect(html).toContain(en.nav.list);
    expect(html).toContain(en.status.notEnoughData.label);
    expect(html).toContain(en.detail.hint);
    expect(html).not.toContain(getCopy("id").detail.hint);
  });

  it("M4-R8 catatan satu snapshot tidak muncul bila riwayatnya ada walau rincian lama dibersihkan", () => {
    const withHistory = render({
      initialOverview: overview({ snapshotCount: 1, hasHistory: true }),
    });
    expect(withHistory).not.toContain("Keaktifan mulai terbaca setelah snapshot berikutnya");

    const trulyNew = render({
      initialOverview: overview({ snapshotCount: 1, hasHistory: false }),
    });
    expect(trulyNew).toContain("Keaktifan mulai terbaca setelah snapshot berikutnya");
  });
});
