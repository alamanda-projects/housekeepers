import { describe, expect, it } from "vitest";
import {
  approxTextWidth,
  buildMapLayout,
  MAP_BOX_CHROME_X,
  MAP_BOX_CHROME_Y,
  MAP_MIN_FONT_PX,
  mapLineHeight,
  type MapLayoutInput,
  type MapTableInput,
} from "./layout";

const GB = 1_000_000_000;

function table(id: number, schema: string, name: string, bytes: number): MapTableInput {
  return { id, schema, name, bytes };
}

function d3Input(): MapLayoutInput {
  const tables = [
    table(1, "sales", "orders", 96 * GB),
    table(2, "sales", "items", 58 * GB),
    ...Array.from({ length: 14 }, (_, i) => table(3 + i, "sales", `other_${i}`, 1 * GB)),
    table(30, "logs", "audit_2023", 84 * GB),
    table(31, "logs", "log_a", (8 / 3) * GB),
    table(32, "logs", "log_b", (8 / 3) * GB),
    table(33, "logs", "log_c", (8 / 3) * GB),
    table(40, "crm", "customers", 31 * GB),
    ...Array.from({ length: 5 }, (_, i) => table(41 + i, "crm", `old_${i}`, (9 / 5) * GB)),
  ];
  return {
    width: 1000,
    height: 600,
    outerBytes: 500 * GB,
    systemBytes: 12 * GB,
    outsideBytes: 28 * GB,
    emptyBytes: 160 * GB,
    tables,
  };
}

describe("tata letak peta (M3-L2)", () => {
  it("M3-P1 luas tiap kotak sebanding byte, selisih paling banyak 1%, dan jumlah luas = kotak luar", () => {
    const input = d3Input();
    const layout = buildMapLayout(input);
    const totalArea = input.width * input.height;
    const outerBytes = input.outerBytes!;

    const boxes = [
      ...layout.schemas.flatMap((schema) => schema.tables),
      ...layout.categories,
    ];
    const sumArea = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
    expect(sumArea).toBeCloseTo(totalArea, 1);

    for (const box of boxes) {
      const area = box.width * box.height;
      const expected = (box.bytes / outerBytes) * totalArea;
      const label = "kind" in box ? `${box.kind} ${box.bytes}` : `${box.key} ${box.bytes}`;
      expect(area, label).toBeGreaterThanOrEqual(0);
      expect(Math.abs(area - expected) / Math.max(expected, 1), label).toBeLessThanOrEqual(0.01);
    }

    const sales = layout.schemas.find((s) => s.schema === "sales")!;
    expect(sales.bytes).toBe(168 * GB);
    expect(sales.tables.map((t) => t.kind === "table" ? t.name : `+${t.count}`)).toEqual([
      "items",
      "orders",
      "+14",
    ]);
    const logs = layout.schemas.find((s) => s.schema === "logs")!;
    expect(logs.tables.map((t) => (t.kind === "table" ? t.name : `+${t.count}`))).toEqual([
      "audit_2023",
      "log_a",
      "log_b",
      "log_c",
    ]);
    const crm = layout.schemas.find((s) => s.schema === "crm")!;
    expect(crm.tables.map((t) => (t.kind === "table" ? t.name : `+${t.count}`))).toEqual([
      "customers",
      "old_4",
      "+4",
    ]);
    expect(crm.tables.find((t) => t.kind === "other")).toMatchObject({ count: 4, bytes: (4 * 9) / 5 * GB });

    expect(layout.categories.map((c) => [c.key, c.bytes])).toEqual([
      ["system", 12 * GB],
      ["outside", 28 * GB],
      ["empty", 160 * GB],
    ]);
  });

  it("M3-P1 jumlah byte di +N lain sama persis dengan table yang digabung", () => {
    const input = d3Input();
    const layout = buildMapLayout(input);
    const allTables = new Map(input.tables.map((t) => [t.id, t]));
    for (const schema of layout.schemas) {
      for (const box of schema.tables) {
        if (box.kind !== "other") continue;
        const ids = box.tableIds;
        expect(ids).toHaveLength(box.count);
        expect(new Set(ids).size).toBe(box.count);
        const sum = ids.reduce((acc, id) => acc + (allTables.get(id)?.bytes ?? 0), 0);
        expect(sum).toBe(box.bytes);
      }
    }
  });

  it("M3-P2 perubahan ukuran 1% tidak mengubah urutan schema dan table", () => {
    const base = d3Input();
    const baseLayout = buildMapLayout(base);
    const changed: MapLayoutInput = {
      ...base,
      tables: base.tables.map((t) => ({
        ...t,
        bytes: Math.round((t.bytes ?? 0) * (t.name === "orders" ? 1.01 : t.name === "items" ? 0.99 : 1)),
      })),
    };
    const changedLayout = buildMapLayout(changed);

    expect(changedLayout.schemas.map((s) => s.schema)).toEqual(
      baseLayout.schemas.map((s) => s.schema),
    );
    for (let i = 0; i < baseLayout.schemas.length; i++) {
      const a = baseLayout.schemas[i].tables.map((t) => (t.kind === "table" ? t.name : `+${t.count}`));
      const b = changedLayout.schemas[i].tables.map((t) => (t.kind === "table" ? t.name : `+${t.count}`));
      expect(b).toEqual(a);
    }
  });

  it("byte 0 dan nilai null tidak menghasilkan NaN atau luas negatif", () => {
    const layout = buildMapLayout({
      width: 1000,
      height: 600,
      outerBytes: 100 * GB,
      systemBytes: null,
      outsideBytes: null,
      emptyBytes: null,
      tables: [
        { id: 1, schema: "s", name: "zero", bytes: 0 },
        { id: 2, schema: "s", name: "nil", bytes: null },
        { id: 3, schema: "s", name: "ok", bytes: 100 * GB },
      ],
    });
    const boxes = [...layout.schemas.flatMap((s) => s.tables), ...layout.categories];
    for (const box of boxes) {
      for (const value of [box.x, box.y, box.width, box.height]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(box.width).toBeGreaterThanOrEqual(0);
      expect(box.height).toBeGreaterThanOrEqual(0);
    }
    const sum = boxes.reduce((acc, box) => acc + box.width * box.height, 0);
    expect(sum).toBeCloseTo(600_000, 1);
  });

  it("hasil nol total tetap aman tanpa NaN", () => {
    const layout = buildMapLayout({
      width: 1000,
      height: 600,
      outerBytes: 0,
      systemBytes: 0,
      outsideBytes: 0,
      emptyBytes: 0,
      tables: [{ id: 1, schema: "s", name: "zero", bytes: 0 }],
    });
    expect(layout.schemas).toHaveLength(1);
    for (const box of layout.schemas.flatMap((s) => s.tables)) {
      expect(Number.isFinite(box.width)).toBe(true);
      expect(box.width).toBeGreaterThanOrEqual(0);
      expect(box.height).toBeGreaterThanOrEqual(0);
    }
  });

  it("M3-R2 60 table besar tidak digabung menjadi satu +60 lain", () => {
    const bytes = 1_000_000_000_000;
    const tables = Array.from({ length: 60 }, (_, i) =>
      table(i + 1, "besar", `table_${String(i).padStart(2, "0")}`, i < 10 ? bytes * 0.019 : bytes * 0.0162),
    );
    const layout = buildMapLayout({
      width: 1000,
      height: 600,
      outerBytes: bytes,
      systemBytes: 0,
      outsideBytes: null,
      emptyBytes: 0,
      tables,
    });
    const schema = layout.schemas[0];
    const others = schema.tables.filter((box) => box.kind === "other");
    expect(others.some((box) => box.count === 60)).toBe(false);
    const visibleTables = schema.tables.filter((box) => box.kind === "table");
    expect(visibleTables.length).toBeGreaterThan(1);
    const totalCount =
      visibleTables.length + others.reduce((sum, box) => sum + (box.kind === "other" ? box.count : 0), 0);
    expect(totalCount).toBe(60);
  });

  it("M3-R2 gabung hanya bila kotak tidak muat nama pada ukuran sebenarnya dan deterministik", () => {
    const input: MapLayoutInput = {
      width: 468,
      height: 281,
      outerBytes: 500 * GB,
      systemBytes: 12 * GB,
      outsideBytes: 28 * GB,
      emptyBytes: 160 * GB,
      tables: [
        ...Array.from({ length: 80 }, (_, i) =>
          table(i + 1, "sales", `very_long_table_name_${String(i).padStart(3, "0")}`, (i + 1) * GB),
        ),
        table(500, "crm", "customers", 30 * GB),
      ],
    };
    const layout = buildMapLayout(input);
    const repeat = buildMapLayout({ ...input, tables: [...input.tables].reverse() });
    expect(repeat).toEqual(layout);

    for (const schema of layout.schemas) {
      if (schema.tables.length === 1) continue;
      for (const box of schema.tables) {
        if (box.kind !== "table") continue;
        const contentWidth = box.width - MAP_BOX_CHROME_X;
        const contentHeight = box.height - MAP_BOX_CHROME_Y - box.insetTop;
        expect(approxTextWidth(box.name, MAP_MIN_FONT_PX)).toBeLessThanOrEqual(contentWidth);
        expect(contentHeight).toBeGreaterThanOrEqual(mapLineHeight(MAP_MIN_FONT_PX));
      }
    }
    const sales = layout.schemas.find((s) => s.schema === "sales")!;
    const other = sales.tables.find((box) => box.kind === "other");
    expect(other).toBeDefined();
    const salesTotal =
      sales.tables.filter((box) => box.kind === "table").length +
      sales.tables.reduce((sum, box) => sum + (box.kind === "other" ? box.count : 0), 0);
    expect(salesTotal).toBe(80);
    const crm = layout.schemas.find((s) => s.schema === "crm")!;
    expect(crm.tables[0]).toMatchObject({ kind: "table", name: "customers" });
  });
  it("M3-R2 di schema diperbesar kotak tak terbaca digabung dan jumlah tetap", () => {
    const tables = Array.from({ length: 50 }, (_, i) =>
      table(i + 1, "sales", `panjang_sekali_${String(i).padStart(3, "0")}`, (i + 1) * GB),
    );
    const bytes = tables.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
    const layout = buildMapLayout({
      width: 320,
      height: 240,
      outerBytes: bytes,
      systemBytes: 0,
      outsideBytes: null,
      emptyBytes: null,
      tables,
    });
    const schema = layout.schemas[0];
    const others = schema.tables.filter((box) => box.kind === "other");
    const visible = schema.tables.filter((box) => box.kind === "table");
    expect(others.length).toBeGreaterThan(0);
    const total =
      visible.length + others.reduce((sum, box) => sum + (box.kind === "other" ? box.count : 0), 0);
    expect(total).toBe(50);
  });

  it("M3-R1 judul schema punya lapisan sendiri dan tidak mengubah luas kotak table", () => {
    const layout = buildMapLayout(d3Input());
    const sales = layout.schemas.find((s) => s.schema === "sales")!;
    expect(sales.titleVisible).toBe(true);
    expect(sales.titleRect).not.toBeNull();
    expect(sales.titleRect!.height).toBeGreaterThanOrEqual(16);
    expect(sales.titleRect!.width).toBeGreaterThan(0);

    const covered = sales.tables.filter((box) => box.insetTop > 0);
    expect(covered.length).toBeGreaterThan(0);
    expect(Math.max(...covered.map((box) => box.insetTop))).toBeCloseTo(sales.titleRect!.height, 5);

    const sum = [...layout.schemas.flatMap((s) => s.tables), ...layout.categories].reduce(
      (acc, box) => acc + box.width * box.height,
      0,
    );
    expect(sum).toBeCloseTo(1000 * 600, 1);

    const tiny = buildMapLayout({
      width: 80,
      height: 30,
      outerBytes: 100 * GB,
      systemBytes: 0,
      outsideBytes: null,
      emptyBytes: 0,
      tables: [table(1, "sales", "orders", 100 * GB)],
    });
    expect(tiny.schemas[0].titleVisible).toBe(false);
    expect(tiny.schemas[0].titleRect).toBeNull();
    expect(tiny.schemas[0].tables[0].insetTop).toBe(0);
  });

  it("M3-N3 dan M3-N2 kapasitas terlampaui dan tidak diketahui tidak membuat luas negatif", () => {
    const exceeded = buildMapLayout({
      width: 1000,
      height: 600,
      outerBytes: 312 * GB,
      systemBytes: 12 * GB,
      outsideBytes: null,
      emptyBytes: 0,
      tables: [table(1, "sales", "orders", 300 * GB)],
    });
    expect(exceeded.categories.map((c) => c.key)).toEqual(["system"]);
    for (const box of [...exceeded.schemas.flatMap((s) => s.tables), ...exceeded.categories]) {
      expect(box.width).toBeGreaterThanOrEqual(0);
      expect(box.height).toBeGreaterThanOrEqual(0);
    }
    const unknown = buildMapLayout({
      width: 1000,
      height: 600,
      outerBytes: 312 * GB,
      systemBytes: 12 * GB,
      outsideBytes: null,
      emptyBytes: null,
      tables: [table(1, "sales", "orders", 300 * GB)],
    });
    expect(unknown.categories.map((c) => c.key)).toEqual(["system"]);
    const total = [...unknown.schemas.flatMap((s) => s.tables), ...unknown.categories].reduce(
      (sum, box) => sum + box.width * box.height,
      0,
    );
    expect(total).toBeCloseTo(600_000, 1);
  });
  it("M3-R10 5.000 table banyak schema beragam ukuran: jumlah kotak dan +N lain tepat 5.000", () => {
    const tables: MapTableInput[] = [];
    let id = 1;
    for (let s = 0; s < 20; s++) {
      for (let j = 0; j < 250; j++) {
        const gb = 1000 / ((j + 1) * (j + 1));
        tables.push(
          table(id++, `schema_${String(s).padStart(2, "0")}`, `table_${String(j).padStart(3, "0")}`, Math.round(gb * GB)),
        );
      }
    }
    const tableBytes = tables.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
    const layout = buildMapLayout({
      width: 900,
      height: 540,
      outerBytes: Math.round(tableBytes * 1.3),
      systemBytes: Math.round(tableBytes * 0.04),
      outsideBytes: null,
      emptyBytes: Math.round(tableBytes * 0.26),
      tables,
    });
    expect(layout.schemas).toHaveLength(20);
    let total = 0;
    let tableBoxes = 0;
    let otherBoxes = 0;
    for (const schema of layout.schemas) {
      for (const box of schema.tables) {
        if (box.kind === "table") {
          tableBoxes += 1;
          total += 1;
        } else {
          otherBoxes += 1;
          total += box.count;
        }
      }
    }
    expect(total).toBe(5000);
    expect(tableBoxes).toBeGreaterThan(0);
    expect(otherBoxes).toBeGreaterThan(0);
  });

});
