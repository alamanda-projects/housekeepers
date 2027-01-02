// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NeedsAttentionPanel from "./NeedsAttentionPanel";
import id from "@/lib/copy/id";
import en from "@/lib/copy/en";
import type { AttentionItem } from "@/lib/history/attention";

const GB = 1_000_000_000;
const NOW = 1_800_000_000_000;

function item(
  overrides: Partial<AttentionItem> & Pick<AttentionItem, "id" | "name" | "involvedBytes">,
): AttentionItem {
  return {
    schema: "sales",
    bytes: overrides.involvedBytes,
    reasons: ["noReads"],
    involvedBasis: "size",
    status: {
      kind: "noReads",
      ageDays: 200,
      reference: "lastRead",
      referenceAt: NOW - 200 * 86_400_000,
    },
    growth: {
      deltaBytes: 0,
      baselineBytes: overrides.involvedBytes,
      isNew: false,
      growingFast: false,
    },
    lastReadAt: NOW - 200 * 86_400_000,
    lastReadSource: "source",
    lastWriteAt: null,
    observedSince: NOW - 240 * 86_400_000,
    firstSeenAt: NOW - 240 * 86_400_000,
    observedDays: 240,
    stillWritten: null,
    ...overrides,
  };
}

const items = [
  item({ id: 1, schema: "logs", name: "audit_2023", involvedBytes: 84 * GB }),
  item({
    id: 2,
    schema: "sales",
    name: "orders",
    involvedBytes: 22 * GB,
    involvedBasis: "growth",
    bytes: 96 * GB,
    reasons: ["growingFast"],
    status: { kind: "active", ageDays: 0, reference: "lastRead", referenceAt: NOW },
    growth: { deltaBytes: 22 * GB, baselineBytes: 74 * GB, isNew: false, growingFast: true },
  }),
  item({ id: 3, schema: "sales", name: "items", involvedBytes: 11 * GB }),
  item({ id: 4, schema: "crm", name: "customers_old", involvedBytes: 5 * GB }),
  item({ id: 5, schema: "logs", name: "log_c", involvedBytes: 2_666_666_666 }),
  item({ id: 6, schema: "logs", name: "keempat", involvedBytes: 2 * GB }),
];

afterEach(() => cleanup());

function renderPanel(props: Partial<React.ComponentProps<typeof NeedsAttentionPanel>> = {}) {
  const onSelectTable = vi.fn();
  const onShowAll = vi.fn();
  render(
    <NeedsAttentionPanel
      items={items}
      unassessedCount={0}
      snapshotTakenAt={NOW}
      connectionObservedSince={NOW - 240 * 86_400_000}
      onSelectTable={onSelectTable}
      onShowAll={onShowAll}
      copy={id}
      locale="id"
      {...props}
    />,
  );
  return { onSelectTable, onShowAll };
}

describe("panel perlu perhatian (M5-L2)", () => {
  it("M5-L2 menampilkan paling banyak lima butir teratas dengan urutan yang diberikan", () => {
    const { onSelectTable } = renderPanel();
    expect(screen.getByRole("heading", { name: "Perlu perhatian" })).toBeTruthy();
    const rendered = [...document.querySelectorAll<HTMLElement>("[data-attention-item]")];
    expect(rendered).toHaveLength(5);
    expect(rendered.map((el) => el.dataset.attentionItem)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    expect(screen.queryByText("logs.keempat")).toBeNull();
    expect(screen.getByRole("button", { name: "Lihat semua" })).toBeTruthy();
    rendered[0].click();
    expect(onSelectTable).toHaveBeenCalledWith(1);
  });

  it("M5-L2 Lihat semua memanggil pengubahan tampilan", async () => {
    const user = userEvent.setup();
    const { onShowAll } = renderPanel();
    await user.click(screen.getByRole("button", { name: "Lihat semua" }));
    expect(onShowAll).toHaveBeenCalled();
  });

  it("M5-L3 tiap butir punya alasan, byte terlibat, dan bukti; M5-P3 masih ditulis", () => {
    const observed = NOW - 240 * 86_400_000;
    const detailed = [
      item({
        id: 1,
        schema: "logs",
        name: "audit_2023",
        involvedBytes: 84 * GB,
        status: { kind: "noReads", ageDays: 210, reference: "lastRead", referenceAt: NOW - 210 * 86_400_000 },
        lastReadAt: NOW - 210 * 86_400_000,
        observedSince: observed,
        firstSeenAt: observed,
        observedDays: 240,
        stillWritten: null,
      }),
      item({
        id: 2,
        schema: "sales",
        name: "orders",
        involvedBytes: 22 * GB,
        involvedBasis: "growth",
        bytes: 96 * GB,
        reasons: ["growingFast"],
        status: { kind: "active", ageDays: 0, reference: "lastRead", referenceAt: NOW },
        growth: { deltaBytes: 22 * GB, baselineBytes: 74 * GB, isNew: false, growingFast: true },
        lastReadAt: NOW - 2 * 3_600_000,
        observedSince: observed,
        firstSeenAt: observed,
        observedDays: 240,
        stillWritten: null,
      }),
      item({
        id: 3,
        schema: "sales",
        name: "items",
        involvedBytes: 11 * GB,
        involvedBasis: "growth",
        bytes: 58 * GB,
        reasons: ["growingFast"],
        status: { kind: "active", ageDays: 0, reference: "lastRead", referenceAt: NOW },
        growth: { deltaBytes: 11 * GB, baselineBytes: 47 * GB, isNew: false, growingFast: true },
        lastReadAt: NOW - 2 * 3_600_000,
        observedSince: observed,
        firstSeenAt: observed,
        observedDays: 240,
        stillWritten: null,
      }),
      item({
        id: 4,
        schema: "crm",
        name: "customers_old",
        involvedBytes: 5 * GB,
        status: { kind: "noReads", ageDays: 95, reference: "lastRead", referenceAt: NOW - 95 * 86_400_000 },
        lastReadAt: NOW - 95 * 86_400_000,
        observedSince: observed,
        firstSeenAt: observed,
        observedDays: 240,
        stillWritten: true,
      }),
      item({
        id: 5,
        schema: "logs",
        name: "log_c",
        involvedBytes: 2_666_666_666,
        status: { kind: "noReads", ageDays: 240, reference: "observed", referenceAt: observed },
        lastReadAt: null,
        lastReadSource: null,
        observedSince: observed,
        firstSeenAt: observed,
        observedDays: 240,
        stillWritten: null,
      }),
    ];
    renderPanel({
      items: detailed,
      snapshotTakenAt: NOW,
      connectionObservedSince: observed,
    });
    const panel = document.querySelector("[data-needs-attention]") as HTMLElement;
    const text = panel.textContent ?? "";
    expect(text).toContain("tidak terbaca 210 hari");
    expect(text).toContain("Dibaca 210 hari lalu");
    expect(text).toContain("Diamati 240 hari");
    expect(text).toContain("30 hari lalu 74 GB, sekarang 96 GB");
    expect(text).toContain("tumbuh paling cepat");
    expect(text).toContain("tumbuh cepat");
    expect(text).toContain("tidak terbaca 95 hari");
    expect(text).toContain("masih ditulis");
    expect(text).toContain("tidak terbaca > 240 hari");
    expect(text).toContain("Dibaca > 240 hari lalu");
    expect(text).not.toMatch(/aman dihapus|safe to delete/i);
  });

  it("M5-R1 keterangan masih ditulis hanya tampil bila alasan noReads ada", () => {
    const observed = NOW - 240 * 86_400_000;
    const growing = item({
      id: 1,
      schema: "sales",
      name: "orders",
      involvedBytes: 22 * GB,
      involvedBasis: "growth",
      bytes: 96 * GB,
      reasons: ["growingFast"],
      status: { kind: "active", ageDays: 0, reference: "lastRead", referenceAt: NOW },
      growth: { deltaBytes: 22 * GB, baselineBytes: 74 * GB, isNew: false, growingFast: true },
      lastReadAt: NOW - 2 * 3_600_000,
      observedSince: observed,
      firstSeenAt: observed,
      observedDays: 240,
      stillWritten: true,
    });
    const noReads = item({
      id: 2,
      schema: "crm",
      name: "customers_old",
      involvedBytes: 5 * GB,
      reasons: ["noReads"],
      status: { kind: "noReads", ageDays: 95, reference: "lastRead", referenceAt: NOW - 95 * 86_400_000 },
      lastReadAt: NOW - 95 * 86_400_000,
      observedSince: observed,
      firstSeenAt: observed,
      observedDays: 240,
      stillWritten: true,
    });
    renderPanel({ items: [growing, noReads], snapshotTakenAt: NOW, connectionObservedSince: observed });
    const rendered = [...document.querySelectorAll<HTMLElement>("[data-attention-item]")];
    expect(rendered).toHaveLength(2);
    expect(rendered[0].textContent ?? "").not.toContain("masih ditulis");
    expect(rendered[1].textContent ?? "").toContain("masih ditulis");
  });

  it("M6-R8 Perlu perhatian menulis Dibaca dan Pengamatan tidak tersedia saat aktivitas tidak tersedia", () => {
    const observed = NOW - 240 * 86_400_000;
    const unavailable = [
      item({
        id: 1,
        schema: "logs",
        name: "audit_2023",
        involvedBytes: 84 * GB,
        status: { kind: "notEnoughData", ageDays: 240, reference: "observed", referenceAt: observed },
        lastReadAt: null,
        lastReadSource: null,
        observedSince: observed,
        firstSeenAt: observed,
        observedDays: 240,
        activityAvailable: false,
      }),
    ];
    renderPanel({
      items: unavailable,
      snapshotTakenAt: NOW,
      connectionObservedSince: observed,
    });
    const text = document.querySelector("[data-needs-attention]")?.textContent ?? "";
    expect(text).toContain("Dibaca tidak tersedia");
    expect(text).toContain("Pengamatan tidak tersedia");
    expect(text).not.toContain("Diamati 240 hari");
    expect(text).not.toContain("> 240 hari lalu");
    cleanup();
    renderPanel({
      items: unavailable,
      snapshotTakenAt: NOW,
      connectionObservedSince: observed,
      copy: en,
      locale: "en",
    });
    const enText = document.querySelector("[data-needs-attention]")?.textContent ?? "";
    expect(enText).toContain("Read not available");
    expect(enText).toContain("Observation not available");
  });

  it("M5-N3 keadaan kosong menampilkan kalimat yang diminta", () => {
    renderPanel({ items: [], unassessedCount: 0 });
    expect(screen.getByText("Tidak ada yang perlu dibereskan sekarang")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Lihat semua" })).toBeNull();
  });

  it("M5-L2 status belum bisa dinilai disebutkan, tidak berpura-pura sudah diperiksa", () => {
    renderPanel({ items: [], unassessedCount: 3 });
    expect(screen.getByText("Tidak ada yang perlu dibereskan sekarang")).toBeTruthy();
    expect(screen.getByText(/3 table belum bisa dinilai/)).toBeTruthy();
  });

  it("M5-R5 bahasa Inggris memakai bentuk tunggal untuk jumlah satu", () => {
    renderPanel({ items: [], unassessedCount: 1, copy: en, locale: "en" });
    expect(
      screen.getByText(
        "1 table cannot be assessed yet because there has not been enough observation.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/1 tables/)).toBeNull();
    cleanup();

    renderPanel({ items: [], unassessedCount: 2, copy: en, locale: "en" });
    expect(
      screen.getByText(
        "2 tables cannot be assessed yet because there has not been enough observation.",
      ),
    ).toBeTruthy();
  });

  it("M5-R3 pertumbuhan belum bisa dinilai saat koneksi diamati kurang dari 30 hari, juga saat daftar berisi", () => {
    const observed = NOW - 10 * 86_400_000;
    renderPanel({ items: [], snapshotTakenAt: NOW, connectionObservedSince: observed });
    expect(screen.getByText(/Pertumbuhan belum bisa dinilai/)).toBeTruthy();
    cleanup();

    renderPanel({ items, snapshotTakenAt: NOW, connectionObservedSince: observed });
    expect(screen.getByText(/Pertumbuhan belum bisa dinilai/)).toBeTruthy();
    cleanup();

    renderPanel({ items, snapshotTakenAt: NOW, connectionObservedSince: NOW - 30 * 86_400_000 });
    expect(screen.queryByText(/Pertumbuhan belum bisa dinilai/)).toBeNull();
    cleanup();

    renderPanel({
      items: [],
      snapshotTakenAt: NOW,
      connectionObservedSince: NOW - 10 * 86_400_000,
      copy: en,
      locale: "en",
    });
    expect(screen.getByText(/Growth cannot be assessed/)).toBeTruthy();
  });
});
