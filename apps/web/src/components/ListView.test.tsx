// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ListView from "./ListView";
import id from "@/lib/copy/id";
import type { OverviewTable } from "@/lib/app-data";
import type { AttentionItem } from "@/lib/history/attention";

const NOW = 1_800_000_000_000;

function makeTable(
  id: number,
  schema: string,
  name: string,
  bytes: number,
  overrides: Partial<OverviewTable> = {},
): OverviewTable {
  return {
    id,
    schema,
    name,
    kind: "table",
    partitions: 0,
    dataBytes: bytes,
    indexBytes: 0,
    bytes,
    rowEstimate: null,
    readsTotal: null,
    writesTotal: null,
    readsDelta: null,
    writesDelta: null,
    reset: false,
    lastReadAt: null,
    lastReadSource: null,
    lastWriteAt: null,
    firstSeenAt: 1,
    observedSince: 1,
    status: {
      kind: "notEnoughData",
      ageDays: 0,
      reference: "observed",
      referenceAt: 1,
    },
    growth: {
      deltaBytes: null,
      baselineBytes: null,
      isNew: false,
      growingFast: false,
    },
    ...overrides,
  };
}

const tables = [
  makeTable(1, "sales", "orders", 96_000_000_000),
  makeTable(2, "sales", "items", 58_000_000_000),
  makeTable(3, "crm", "import_baru", 0),
  makeTable(4, "logs", "<b>audit</b>", 84_000_000_000),
  makeTable(5, "crm", "pengguna/日本", 5_000_000_000),
];

afterEach(() => cleanup());

describe("daftar (M3-L5)", () => {
  function renderList(overrides: Partial<React.ComponentProps<typeof ListView>> = {}) {
    const onSelectTable = vi.fn();
    const onSort = vi.fn();
    const onQuery = vi.fn();
    render(
      <ListView
        tables={tables}
        selectedTableId={null}
        query=""
        sort="size-desc"
        schemaFilter={null}
        now={NOW}
        snapshotAt={NOW}
        connectionObservedSince={1}
        onClearSchemaFilter={vi.fn()}
        onQuery={onQuery}
        onSort={onSort}
        onSelectTable={onSelectTable}
        hrefForTable={(id) => `/?table=${id}`}
        filter="all"
        attentionItems={[]}
        attentionAll={false}
        unassessedCount={0}
        snapshotTakenAt={NOW}
        onClearAttention={vi.fn()}
      copy={id}
        locale="id"
        {...overrides}
      />,
    );
    return { onSelectTable, onSort, onQuery };
  }

  it("M3-L5 menampilkan semua table termasuk yang 0 byte dan nama khusus sebagai teks", () => {
    renderList();
    expect(screen.getByText("sales.orders")).toBeTruthy();
    expect(screen.getByText("crm.import_baru")).toBeTruthy();
    expect(screen.getByText("logs.<b>audit</b>")).toBeTruthy();
    expect(screen.getByText("crm.pengguna/日本")).toBeTruthy();
    expect(document.querySelector("b")).toBeNull();
    expect(screen.getByText("0 B")).toBeTruthy();
    expect(screen.getByText(/Menampilkan 5 dari 5/)).toBeTruthy();
    expect(screen.getByText("30 HARI")).toBeTruthy();
    expect(screen.getByText("DIBACA")).toBeTruthy();
    expect(screen.getByText("DITULIS")).toBeTruthy();
  });

  it("M4-R13 lama pengamatan pecahan di daftar tetap bilangan bulat ke bawah", () => {
    const observed = NOW - ((12 * 24 + 13) * 3_600 + 36 * 60 + 40) * 1000;
    renderList({
      tables: [
        makeTable(1, "logs", "audit_2023", 84_000_000_000, {
          firstSeenAt: observed,
          observedSince: observed,
        }),
      ],
      connectionObservedSince: observed,
    });
    expect(screen.getAllByText("> 12 hari lalu")).toHaveLength(2);
    expect(screen.queryByText(/> 12\./)).toBeNull();
  });

  it("M4-L4 kolom 30 hari, dibaca, ditulis, dan status memakai nilai jujur", () => {
    const observed = NOW - 60 * 86_400_000;
    const tablesWithHistory: OverviewTable[] = [
      makeTable(1, "sales", "orders", 96_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        lastReadAt: NOW - 2 * 86_400_000,
        lastReadSource: "source",
        lastWriteAt: NOW - 86_400_000,
        status: { kind: "active", ageDays: 2, reference: "lastRead", referenceAt: NOW - 2 * 86_400_000 },
        growth: { deltaBytes: 22_000_000_000, baselineBytes: 74_000_000_000, isNew: false, growingFast: true },
      }),
      makeTable(2, "logs", "audit_2023", 84_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        status: { kind: "noReads", ageDays: 240, reference: "observed", referenceAt: observed },
      }),
      makeTable(3, "crm", "import_baru", 600_000_000, {
        firstSeenAt: NOW - 2 * 86_400_000,
        observedSince: NOW - 2 * 86_400_000,
        growth: { deltaBytes: 600_000_000, baselineBytes: 0, isNew: true, growingFast: false },
      }),
    ];
    renderList({ tables: tablesWithHistory, connectionObservedSince: observed });
    expect(screen.getByText("+22 GB")).toBeTruthy();
    expect(screen.getByText("2 hari lalu")).toBeTruthy();
    expect(screen.getByText("kemarin")).toBeTruthy();
    expect(screen.getByText("baru")).toBeTruthy();
    expect(screen.getByText("baru", { selector: "td" })).toBeTruthy();
    expect(screen.getAllByText("> 60 hari lalu")).toHaveLength(2);
    expect(screen.getAllByText("tidak tersedia").length).toBeGreaterThan(0);
    expect(screen.getByText("● aktif")).toBeTruthy();
    expect(screen.getByText("○ tidak terlihat dipakai")).toBeTruthy();
  });

  it("M4-R10 umur dibaca dan ditulis yang diketahui memakai jam sekarang, pengamatan sampai snapshot", () => {
    const snapshotAt = NOW;
    const wallNow = snapshotAt + 96 * 86_400_000;
    const observed = snapshotAt - 60 * 86_400_000;
    const rows: OverviewTable[] = [
      makeTable(1, "sales", "orders", 96_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        lastReadAt: snapshotAt - 2 * 3_600_000,
        lastReadSource: "source",
        lastWriteAt: snapshotAt,
        status: {
          kind: "active",
          ageDays: 0,
          reference: "lastRead",
          referenceAt: snapshotAt,
        },
      }),
      makeTable(2, "logs", "audit_2023", 84_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        status: {
          kind: "noReads",
          ageDays: 60,
          reference: "observed",
          referenceAt: observed,
        },
      }),
    ];
    renderList({
      tables: rows,
      now: wallNow,
      snapshotAt,
      connectionObservedSince: observed,
    });
    expect(screen.getAllByText("96 hari lalu")).toHaveLength(2);
    expect(screen.queryByText("hari ini")).toBeNull();
    expect(screen.getAllByText("> 60 hari lalu")).toHaveLength(2);
  });

  it("M3-L5 pencarian menyaring daftar dan jumlahnya ikut benar", () => {
    const { onQuery } = renderList({ query: "audit" });
    expect(screen.getByText("logs.<b>audit</b>")).toBeTruthy();
    expect(screen.queryByText("sales.orders")).toBeNull();
    expect(screen.getByText(/Menampilkan 1 dari 5/)).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "crm" } });
    expect(onQuery).toHaveBeenCalledWith("crm");
  });

  it("M3-L5 tombol urut memanggil perubahan urutan dan aria-sort sesuai", () => {
    const { onSort } = renderList({ sort: "size-desc" });
    expect(screen.getByRole("columnheader", { name: /UKURAN/ }).getAttribute("aria-sort")).toBe(
      "descending",
    );
    fireEvent.click(screen.getByRole("button", { name: id.list.sortBySize }));
    expect(onSort).toHaveBeenCalledWith("size-asc");
    fireEvent.click(screen.getByRole("button", { name: id.list.sortByTable }));
    expect(onSort).toHaveBeenCalledWith("name-asc");
  });

  it("M3-L5 baris bisa dibuka dengan klik dan dengan keyboard (Enter pada tautan)", async () => {
    const user = userEvent.setup();
    const { onSelectTable } = renderList();
    const link = screen.getByRole("link", { name: "sales.orders" });
    expect(link.getAttribute("href")).toBe("/?table=1");
    await user.click(link);
    expect(onSelectTable).toHaveBeenCalledWith(1);

    onSelectTable.mockClear();
    link.focus();
    expect(document.activeElement).toBe(link);
    await user.keyboard("{Enter}");
    expect(onSelectTable).toHaveBeenCalledWith(1);
  });

  it("M3-R2 schemaFilter menyaring daftar ke satu schema dan bisa dibersihkan", () => {
    const onClear = vi.fn();
    renderList({ schemaFilter: "sales", onClearSchemaFilter: onClear });
    expect(screen.getByText("sales.orders")).toBeTruthy();
    expect(screen.getByText("sales.items")).toBeTruthy();
    expect(screen.queryByText("crm.import_baru")).toBeNull();
    expect(screen.getByText(/Menampilkan 2 dari 2/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Semua schema" }));
    expect(onClear).toHaveBeenCalled();
  });

  it("M5-L2 filter Tidak terlihat dipakai dan Tumbuh cepat menyaring baris daftar", () => {
    const observed = NOW - 240 * 86_400_000;
    const rows: OverviewTable[] = [
      makeTable(1, "sales", "orders", 96_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        status: { kind: "active", ageDays: 0, reference: "lastRead", referenceAt: NOW },
        growth: { deltaBytes: 22_000_000_000, baselineBytes: 74_000_000_000, isNew: false, growingFast: true },
      }),
      makeTable(2, "logs", "audit_2023", 84_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        status: { kind: "noReads", ageDays: 210, reference: "lastRead", referenceAt: NOW - 210 * 86_400_000 },
        growth: { deltaBytes: 0, baselineBytes: 84_000_000_000, isNew: false, growingFast: false },
      }),
      makeTable(3, "crm", "customers", 31_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        status: { kind: "rare", ageDays: 12, reference: "lastRead", referenceAt: NOW - 12 * 86_400_000 },
        growth: { deltaBytes: 1_000_000_000, baselineBytes: 30_000_000_000, isNew: false, growingFast: false },
      }),
    ];
    renderList({ tables: rows, connectionObservedSince: observed, filter: "noReads" });
    expect(screen.getByText("logs.audit_2023")).toBeTruthy();
    expect(screen.queryByText("sales.orders")).toBeNull();
    expect(screen.queryByText("crm.customers")).toBeNull();
    cleanup();

    renderList({ tables: rows, connectionObservedSince: observed, filter: "growingFast" });
    expect(screen.getByText("sales.orders")).toBeTruthy();
    expect(screen.queryByText("logs.audit_2023")).toBeNull();
  });

  it("M5-L2 Lihat semua menampilkan semua butir perlu perhatian termasuk yang keenam dengan urutan byte terlibat", () => {
    const items: AttentionItem[] = [
      {
        id: 10,
        schema: "logs",
        name: "audit_2023",
        bytes: 84_000_000_000,
        reasons: ["noReads"],
        involvedBytes: 84_000_000_000,
        involvedBasis: "size",
        status: { kind: "noReads", ageDays: 210, reference: "lastRead", referenceAt: NOW - 210 * 86_400_000 },
        growth: { deltaBytes: 0, baselineBytes: 84_000_000_000, isNew: false, growingFast: false },
        lastReadAt: NOW - 210 * 86_400_000,
        lastReadSource: "source",
        lastWriteAt: null,
        observedSince: NOW - 240 * 86_400_000,
        firstSeenAt: NOW - 240 * 86_400_000,
        observedDays: 240,
        stillWritten: null,
      },
      ...Array.from({ length: 5 }, (_, i) => ({
        id: 11 + i,
        schema: "sales",
        name: `extra_${i}`,
        bytes: (10 - i) * 1_000_000_000,
        reasons: ["noReads" as const],
        involvedBytes: (10 - i) * 1_000_000_000,
        involvedBasis: "size" as const,
        status: { kind: "noReads" as const, ageDays: 120, reference: "lastRead" as const, referenceAt: NOW - 120 * 86_400_000 },
        growth: { deltaBytes: 0, baselineBytes: (10 - i) * 1_000_000_000, isNew: false, growingFast: false },
        lastReadAt: NOW - 120 * 86_400_000,
        lastReadSource: "source" as const,
        lastWriteAt: null,
        observedSince: NOW - 240 * 86_400_000,
        firstSeenAt: NOW - 240 * 86_400_000,
        observedDays: 240,
        stillWritten: null,
      })),
    ];
    const onSelect = vi.fn();
    renderList({
      tables,
      attentionItems: items,
      attentionAll: true,
      onSelectTable: onSelect,
    });
    const rows = [...document.querySelectorAll<HTMLElement>("[data-attention-row]")];
    expect(rows).toHaveLength(6);
    expect(rows.map((row) => row.dataset.attentionRow)).toEqual(["10", "11", "12", "13", "14", "15"]);
    expect(screen.getByText("sales.extra_4")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "sales.extra_4" }));
    expect(onSelect).toHaveBeenCalledWith(15);
  });

  it("M5-R4 Lihat semua kosong menampilkan kalimat keadaan kosong dan catatan, bukan table kosong", () => {
    renderList({
      attentionItems: [],
      attentionAll: true,
      unassessedCount: 2,
      connectionObservedSince: NOW - 10 * 86_400_000,
    });
    expect(screen.getByText("Tidak ada yang perlu dibereskan sekarang")).toBeTruthy();
    expect(screen.getByText(/2 table belum bisa dinilai/)).toBeTruthy();
    expect(screen.getByText(/Pertumbuhan belum bisa dinilai/)).toBeTruthy();
    expect(document.querySelector("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Kembali ke semua table" })).toBeTruthy();
  });

  it("M6-R8 daftar menulis tidak tersedia untuk Dibaca dan Ditulis saat aktivitas tidak tersedia", () => {
    const observed = NOW - 240 * 86_400_000;
    const rows: OverviewTable[] = [
      makeTable(1, "sales", "orders", 96_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        activityAvailable: false,
        readsTotal: null,
        writesTotal: null,
        status: { kind: "notEnoughData", ageDays: 240, reference: "observed", referenceAt: observed },
      }),
      makeTable(2, "logs", "audit_2023", 84_000_000_000, {
        firstSeenAt: observed,
        observedSince: observed,
        activityAvailable: false,
        lastReadAt: NOW - 12 * 86_400_000,
        lastReadSource: "delta",
        status: { kind: "notEnoughData", ageDays: 12, reference: "lastRead", referenceAt: NOW - 12 * 86_400_000 },
      }),
    ];
    renderList({ tables: rows, connectionObservedSince: observed });
    const firstRow = document.querySelector('tr:has([data-table-id="1"])')?.textContent ?? "";
    expect(firstRow).toContain("tidak tersedia");
    expect(firstRow).not.toContain("> 240 hari lalu");
    const secondRow = document.querySelector('tr:has([data-table-id="2"])')?.textContent ?? "";
    expect(secondRow).toContain("12 hari lalu");
    expect(secondRow).toContain("catatan lama");
  });

  it("M3-L5 nomor urut tidak bergantung pada ukuran yang sama (stabil)", () => {
    renderList({ sort: "size-desc" });
    const rows = screen.getAllByRole("link");
    expect(rows.map((row) => row.textContent)).toEqual([
      "sales.orders",
      "logs.<b>audit</b>",
      "sales.items",
      "crm.pengguna/日本",
      "crm.import_baru",
    ]);
  });
});
