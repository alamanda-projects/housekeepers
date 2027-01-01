// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ListView from "./ListView";
import id from "@/lib/copy/id";
import type { OverviewTable } from "@/lib/app-data";

function makeTable(id: number, schema: string, name: string, bytes: number): OverviewTable {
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
    lastReadAt: null,
    lastWriteAt: null,
    firstSeenAt: 1,
    observedSince: 1,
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
        onClearSchemaFilter={vi.fn()}
        onQuery={onQuery}
        onSort={onSort}
        onSelectTable={onSelectTable}
        hrefForTable={(id) => `/?table=${id}`}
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
    expect(screen.queryByText(/30 HARI/)).toBeNull();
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
