// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import DetailPanel from "./DetailPanel";
import id from "@/lib/copy/id";
import en from "@/lib/copy/en";
import type { OverviewTable, SnapshotInfo } from "@/lib/app-data";

const NOW = 1_800_000_000_000;

const table: OverviewTable = {
  id: 7,
  schema: "logs",
  name: "<b>audit_2023</b>",
  kind: "table",
  partitions: 0,
  dataBytes: 71_000_000_000,
  indexBytes: 13_000_000_000,
  bytes: 84_000_000_000,
  rowEstimate: 412_000_000,
  readsTotal: null,
  writesTotal: null,
  readsDelta: null,
  writesDelta: null,
  reset: false,
  lastReadAt: null,
  lastReadSource: null,
  lastWriteAt: null,
  firstSeenAt: 1_800_000_000_000,
  observedSince: 1_800_000_000_000,
  status: {
    kind: "notEnoughData",
    ageDays: 0,
    reference: "observed",
    referenceAt: 1_800_000_000_000,
  },
  growth: {
    deltaBytes: null,
    baselineBytes: null,
    isNew: false,
    growingFast: false,
  },
};

const snapshot: SnapshotInfo = {
  takenAt: 1_800_000_000_000,
  databaseBytes: 312_000_000_000,
  statsResetAt: 1_700_000_000_000,
  startedAt: 1_600_000_000_000,
  warnings: ["REPLICA_STATS"],
};

function renderPanel(
  props: Partial<React.ComponentProps<typeof DetailPanel>> = {},
) {
  return render(
    <DetailPanel
      table={table}
      snapshot={snapshot}
      series={[]}
      now={NOW}
      connectionObservedSince={table.firstSeenAt}
      onBack={vi.fn()}
      copy={id}
      locale="id"
      {...props}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("panel detail (M3-L4)", () => {
  it("M3-L4 panel tanpa pilihan hanya berisi petunjuk, bukan klaim aman", () => {
    renderPanel({ table: null, snapshot: null });
    expect(screen.getByText("Klik kotak untuk melihat detail table.")).toBeTruthy();
    expect(screen.queryByText(/Tidak ada yang perlu dibereskan/i)).toBeNull();
    expect(screen.queryByText(/Perlu perhatian/i)).toBeNull();
  });

  it("M4-R13 lama pengamatan pecahan di panel detail tetap bilangan bulat ke bawah", () => {
    const observed = NOW - ((12 * 24 + 13) * 3_600 + 36 * 60 + 40) * 1000;
    renderPanel({
      table: {
        ...table,
        firstSeenAt: observed,
        observedSince: observed,
      },
      connectionObservedSince: observed,
      snapshot: { ...snapshot, takenAt: NOW, statsResetAt: null },
    });
    expect(screen.getAllByText("> 12 hari lalu")).toHaveLength(2);
    expect(screen.getByText("Diamati 12 hari, tanpa reset statistik.")).toBeTruthy();
    expect(screen.queryByText(/> 12\./)).toBeNull();
  });

  it("M4-L4 menampilkan ukuran, data/index, baris, status, pertumbuhan, dibaca, ditulis, dan grafik", () => {
    renderPanel();
    expect(screen.getByText("logs.<b>audit_2023</b>")).toBeTruthy();
    expect(document.querySelector("b")).toBeNull();
    expect(screen.getByText("? belum cukup data")).toBeTruthy();
    expect(screen.getByText("84 GB")).toBeTruthy();
    expect(screen.getByText("data 71 GB · index 13 GB")).toBeTruthy();
    expect(screen.getByText("± 412 juta")).toBeTruthy();
    expect(screen.getByText("Tumbuh")).toBeTruthy();
    expect(screen.getAllByText("tidak tersedia").length).toBeGreaterThan(0);
    expect(screen.getByText("Dibaca")).toBeTruthy();
    expect(screen.getByText("Ditulis")).toBeTruthy();
    expect(screen.getByText("Baca, 30 hari terakhir")).toBeTruthy();
  });

  it("M4-L4 grafik 30 hari tidak menggambarkan hari tanpa data sebagai 0 pembacaan", () => {
    renderPanel({
      series: [{ day: "2027-01-15", lastSizeBytes: 84_000_000_000, readsDelta: 0, writesDelta: 0 }],
    });
    const chart = document.querySelector("[data-reads-chart]") as HTMLElement;
    const cells = [...chart.querySelectorAll<HTMLElement>("[data-chart-day]")];
    expect(cells).toHaveLength(30);
    const missing = cells.filter((cell) => cell.dataset.chartMissing === "true");
    expect(missing).toHaveLength(29);
    for (const cell of missing) {
      expect(cell.dataset.reads).toBeUndefined();
    }
    const present = cells.find((cell) => cell.dataset.reads !== undefined);
    expect(present?.dataset.reads).toBe("0");
  });

  it("M4-L4 paling jauh yang diamati ditulis > N hari lalu dan catatan pengamatan", () => {
    const observedSince = NOW - 240 * 86_400_000;
    renderPanel({
      table: {
        ...table,
        observedSince,
        firstSeenAt: observedSince,
        lastReadAt: NOW - 210 * 86_400_000,
        lastReadSource: "source",
        lastWriteAt: null,
        status: { kind: "noReads", ageDays: 210, reference: "lastRead", referenceAt: NOW - 210 * 86_400_000 },
        growth: { deltaBytes: 0, baselineBytes: 84_000_000_000, isNew: false, growingFast: false },
      },
      connectionObservedSince: observedSince,
      snapshot: { ...snapshot, statsResetAt: null },
    });
    expect(screen.getByText("210 hari lalu")).toBeTruthy();
    expect(screen.getByText("> 240 hari lalu")).toBeTruthy();
    expect(screen.getByText("0 GB / 30 hari")).toBeTruthy();
    expect(screen.getByText("Diamati 240 hari, tanpa reset statistik.")).toBeTruthy();
  });

  it("M4-R10 panel detail menghitung umur kejadian dari jam sekarang dan pengamatan sampai snapshot", () => {
    const snapshotAt = NOW;
    const wallNow = snapshotAt + 96 * 86_400_000;
    const observedSince = snapshotAt - 240 * 86_400_000;
    renderPanel({
      now: wallNow,
      table: {
        ...table,
        firstSeenAt: observedSince,
        observedSince,
        lastReadAt: snapshotAt - 2 * 3_600_000,
        lastReadSource: "source",
        lastWriteAt: null,
        status: {
          kind: "noReads",
          ageDays: 210,
          reference: "lastRead",
          referenceAt: snapshotAt - 210 * 86_400_000,
        },
      },
      connectionObservedSince: observedSince,
      snapshot: { ...snapshot, takenAt: snapshotAt, statsResetAt: null },
    });
    expect(screen.getByText("96 hari lalu")).toBeTruthy();
    expect(screen.getByText("> 240 hari lalu")).toBeTruthy();
    expect(screen.getByText("Diamati 240 hari, tanpa reset statistik.")).toBeTruthy();
  });

  it("M3-N5 rowEstimate null tampil tidak tersedia, bukan 0", () => {
    renderPanel({ table: { ...table, rowEstimate: null } });
    expect(screen.getAllByText("tidak tersedia").length).toBeGreaterThan(0);
    expect(screen.queryByText("± 0")).toBeNull();
  });

  it("M3-R8 Salin nama menyalin nama lengkap dan memberi umpan balik", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderPanel();
    const button = screen.getByRole("button", { name: "Salin nama" });
    fireEvent.click(button);
    expect(writeText).toHaveBeenCalledWith("logs.<b>audit_2023</b>");
    expect(await screen.findByText("Nama disalin")).toBeTruthy();
  });

  it("M3-R8 Salin nama tetap berguna saat clipboard ditolak", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Salin nama" }));
    expect(await screen.findByText(/Clipboard tidak tersedia/)).toBeTruthy();
    const input = screen.getByRole("textbox", { name: "Salin nama" }) as HTMLInputElement;
    expect(input.value).toBe("logs.<b>audit_2023</b>");
    expect(input.readOnly).toBe(true);
  });

  it("M3-L4 Sumber angka menjelaskan view, kolom, waktu snapshot, reset, dan peringatan REPLICA_STATS", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Sumber angka" }));
    expect(screen.getByText(/pg_stat_user_tables/)).toBeTruthy();
    expect(screen.getByText(/relname/)).toBeTruthy();
    expect(screen.getByText(/Waktu snapshot/)).toBeTruthy();
    expect(screen.getByText(/2027-01-15 08:00 UTC/)).toBeTruthy();
    expect(screen.getByText(/REPLICA_STATS/)).toBeTruthy();
    expect(screen.getByText(/hanya mencatat pembacaan di replica ini/)).toBeTruthy();
  });

  it("M4-R4 selisih null pada seri tampil sebagai hari tanpa data", () => {
    renderPanel({
      series: [
        {
          day: "2027-01-15",
          lastSizeBytes: 84_000_000_000,
          readsDelta: null,
          writesDelta: null,
        },
      ],
    });
    const chart = document.querySelector("[data-reads-chart]") as HTMLElement;
    const cell = chart.querySelector<HTMLElement>(
      '[data-chart-day="2027-01-15"]',
    );
    expect(cell?.dataset.chartMissing).toBe("true");
    expect(cell?.dataset.reads).toBeUndefined();
  });

  it("M4-R7 reset sebelum pengamatan dimulai tidak ditulis sebagai reset selama pengamatan", () => {
    const observedSince = NOW - 240 * 86_400_000;
    renderPanel({
      table: {
        ...table,
        observedSince,
        firstSeenAt: observedSince,
      },
      connectionObservedSince: observedSince,
      snapshot: { ...snapshot, statsResetAt: NOW - 300 * 86_400_000 },
    });
    expect(screen.queryByText(/statistik direset/)).toBeNull();
    expect(screen.getByText("Diamati 240 hari, tanpa reset statistik.")).toBeTruthy();
  });

  it("M4-R7 reset setelah pengamatan dimulai menampilkan waktunya", () => {
    const observedSince = NOW - 240 * 86_400_000;
    renderPanel({
      table: {
        ...table,
        observedSince,
        firstSeenAt: observedSince,
      },
      connectionObservedSince: observedSince,
      snapshot: { ...snapshot, statsResetAt: NOW - 100 * 86_400_000 },
    });
    expect(screen.getByText(/Diamati 240 hari, statistik direset/)).toBeTruthy();
  });

  it("M6-L2 Sumber angka MySQL memakai view, kolom, satuan, dan caveat MySQL tanpa nama katalog PostgreSQL", () => {
    renderPanel({ connectionType: "mysql" });
    fireEvent.click(screen.getByRole("button", { name: "Sumber angka" }));
    const text = document.querySelector("[data-detail-panel]")?.parentElement?.textContent ?? document.body.textContent ?? "";
    expect(text).toContain("information_schema.TABLES");
    expect(text).toContain("table_io_waits_summary_by_table");
    expect(text).toContain("replication_connection_configuration");
    expect(text).toContain("COUNT_READ");
    expect(text).toContain("baris untuk baca dan tulis");
    expect(text).toContain("Membaca table kosong dan pemeriksaan FK");
    expect(text).toContain("Ukuran adalah perkiraan");
    expect(text).toContain("Log biner, undo, redo, dan schema sistem");
    expect(text).toContain("replica atau innodb_read_only");
    expect(document.body.textContent).not.toContain("pg_class");
    expect(document.body.textContent).not.toContain("pg_stat_user_tables");
    expect(document.body.textContent).not.toContain("reltuples");
    expect(document.body.textContent).not.toContain("seq_scan");
  });

  it("M6-L2 caveat MySQL tersedia dalam bahasa Inggris", () => {
    renderPanel({ connectionType: "mysql", copy: en, locale: "en" });
    fireEvent.click(screen.getByRole("button", { name: "Number sources" }));
    const text = document.body.textContent ?? "";
    expect(text).toContain("information_schema.TABLES");
    expect(text).toContain("rows read and written");
    expect(text).toContain("Reading an empty table and foreign-key checks");
    expect(text).toContain("Size is an estimate");
    expect(text).toContain("system schemas");
    expect(text).not.toContain("pg_class");
  });

  it("M6-R9 caveat perkiraan baris MySQL tidak menyebut tidak tersedia saat aktivitas tidak bisa dibaca", () => {
    renderPanel({ connectionType: "mysql" });
    fireEvent.click(screen.getByRole("button", { name: "Sumber angka" }));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Perkiraan baris berasal dari TABLE_ROWS");
    expect(text).not.toContain("tidak tersedia bila aktivitas");
    cleanup();
    renderPanel({ connectionType: "mysql", copy: en, locale: "en" });
    fireEvent.click(screen.getByRole("button", { name: "Number sources" }));
    const textEn = document.body.textContent ?? "";
    expect(textEn).toContain("The row estimate comes from TABLE_ROWS");
    expect(textEn).not.toContain("not available when activity");
  });

  it("M6-R8 panel detail menulis keterangan pengamatan tidak tersedia dan Dibaca/Ditulis tidak tersedia", () => {
    const observed = NOW - 240 * 86_400_000;
    renderPanel({
      table: {
        ...table,
        firstSeenAt: observed,
        observedSince: observed,
        activityAvailable: false,
        readsTotal: null,
        writesTotal: null,
        status: { kind: "notEnoughData", ageDays: 240, reference: "observed", referenceAt: observed },
      },
      connectionObservedSince: observed,
      snapshot: { ...snapshot, takenAt: NOW, statsResetAt: null },
    });
    const text = document.body.textContent ?? "";
    expect(text).toContain("Pengamatan aktivitas tidak tersedia.");
    expect(text).not.toContain("tanpa reset statistik");
    expect(text).not.toContain("> 240 hari lalu");
    expect(screen.getAllByText("tidak tersedia").length).toBeGreaterThanOrEqual(2);
    cleanup();
    renderPanel({
      table: {
        ...table,
        firstSeenAt: observed,
        observedSince: observed,
        activityAvailable: false,
        lastReadAt: NOW - 12 * 86_400_000,
        lastReadSource: "delta",
        status: { kind: "notEnoughData", ageDays: 12, reference: "lastRead", referenceAt: NOW - 12 * 86_400_000 },
      },
      connectionObservedSince: observed,
      snapshot: { ...snapshot, takenAt: NOW, statsResetAt: null },
    });
    expect(screen.getByText(/12 hari lalu.*catatan lama/)).toBeTruthy();
    cleanup();
    renderPanel({
      table: {
        ...table,
        firstSeenAt: observed,
        observedSince: observed,
        activityAvailable: false,
        status: { kind: "notEnoughData", ageDays: 240, reference: "observed", referenceAt: observed },
      },
      connectionObservedSince: observed,
      snapshot: { ...snapshot, takenAt: NOW, statsResetAt: null },
      copy: en,
      locale: "en",
    });
    expect(document.body.textContent ?? "").toContain("Activity observation is not available.");
  });

  it("M4-R7 waktu reset tidak diketahui tidak ditulis sebagai tanpa reset bila reset terdeteksi", () => {
    const observedSince = NOW - 120 * 86_400_000;
    renderPanel({
      table: {
        ...table,
        observedSince,
        firstSeenAt: observedSince,
        reset: true,
        resetSeenAt: NOW - 86_400_000,
      },
      connectionObservedSince: observedSince,
      snapshot: { ...snapshot, statsResetAt: null },
    });
    expect(screen.queryByText(/tanpa reset statistik/)).toBeNull();
    expect(
      screen.getByText(
        "Diamati 120 hari, reset statistik terdeteksi tetapi waktunya tidak diketahui.",
      ),
    ).toBeTruthy();
  });
});
