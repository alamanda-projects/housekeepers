// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import DetailPanel from "./DetailPanel";
import id from "@/lib/copy/id";
import type { OverviewTable, SnapshotInfo } from "@/lib/app-data";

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
  lastReadAt: null,
  lastWriteAt: null,
  firstSeenAt: 1_800_000_000_000,
  observedSince: 1_800_000_000_000,
};

const snapshot: SnapshotInfo = {
  takenAt: 1_800_000_000_000,
  databaseBytes: 312_000_000_000,
  statsResetAt: 1_700_000_000_000,
  startedAt: 1_600_000_000_000,
  warnings: ["REPLICA_STATS"],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("panel detail (M3-L4)", () => {
  it("M3-L4 panel tanpa pilihan hanya berisi petunjuk, bukan klaim aman", () => {
    render(
      <DetailPanel table={null} snapshot={null} onBack={vi.fn()} copy={id} locale="id" />,
    );
    expect(screen.getByText("Klik kotak untuk melihat detail table.")).toBeTruthy();
    expect(screen.queryByText(/Tidak ada yang perlu dibereskan/i)).toBeNull();
    expect(screen.queryByText(/Perlu perhatian/i)).toBeNull();
  });

  it("M3-L4 menampilkan ukuran, data/index, baris, dan status ? belum cukup data", () => {
    render(
      <DetailPanel table={table} snapshot={snapshot} onBack={vi.fn()} copy={id} locale="id" />,
    );
    expect(screen.getByText("logs.<b>audit_2023</b>")).toBeTruthy();
    expect(document.querySelector("b")).toBeNull();
    expect(screen.getByText("? belum cukup data")).toBeTruthy();
    expect(screen.getByText("84 GB")).toBeTruthy();
    expect(screen.getByText("data 71 GB · index 13 GB")).toBeTruthy();
    expect(screen.getByText("± 412 juta")).toBeTruthy();
    expect(screen.queryByText(/30 hari/i)).toBeNull();
    expect(screen.queryByText(/Tumbuh/i)).toBeNull();
  });

  it("M3-N5 rowEstimate null tampil tidak tersedia, bukan 0", () => {
    render(
      <DetailPanel
        table={{ ...table, rowEstimate: null }}
        snapshot={snapshot}
        onBack={vi.fn()}
        copy={id}
        locale="id"
      />,
    );
    expect(screen.getByText("tidak tersedia")).toBeTruthy();
    expect(screen.queryByText("± 0")).toBeNull();
  });

  it("M3-R8 Salin nama menyalin nama lengkap dan memberi umpan balik", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(
      <DetailPanel table={table} snapshot={snapshot} onBack={vi.fn()} copy={id} locale="id" />,
    );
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
    render(
      <DetailPanel table={table} snapshot={snapshot} onBack={vi.fn()} copy={id} locale="id" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Salin nama" }));
    expect(await screen.findByText(/Clipboard tidak tersedia/)).toBeTruthy();
    const input = screen.getByRole("textbox", { name: "Salin nama" }) as HTMLInputElement;
    expect(input.value).toBe("logs.<b>audit_2023</b>");
    expect(input.readOnly).toBe(true);
  });

  it("M3-L4 Sumber angka menjelaskan view, kolom, waktu snapshot, reset, dan peringatan REPLICA_STATS", () => {
    render(
      <DetailPanel table={table} snapshot={snapshot} onBack={vi.fn()} copy={id} locale="id" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Sumber angka" }));
    expect(screen.getByText(/pg_stat_user_tables/)).toBeTruthy();
    expect(screen.getByText(/relname/)).toBeTruthy();
    expect(screen.getByText(/Waktu snapshot/)).toBeTruthy();
    expect(screen.getByText(/2027-01-15 08:00 UTC/)).toBeTruthy();
    expect(screen.getByText(/REPLICA_STATS/)).toBeTruthy();
    expect(screen.getByText(/hanya mencatat pembacaan di replica ini/)).toBeTruthy();
  });
});
