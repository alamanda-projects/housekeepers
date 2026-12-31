import { describe, expect, it } from "vitest";
import { computeOuterBox } from "./outerBox";

const GB = 1_000_000_000;

describe("kotak luar (D3)", () => {
  const tableBytes = 300 * GB;
  const databaseBytes = 312 * GB;

  it("M1-P3 baris 1: node_exporter size 500, avail 160", () => {
    expect(
      computeOuterBox({
        databaseBytes,
        tableBytes,
        capacity: { source: "node_exporter", capacityBytes: 500 * GB, availBytes: 160 * GB },
      }),
    ).toEqual({
      source: "node_exporter",
      tableBytes: 300 * GB,
      systemBytes: 12 * GB,
      outsideBytes: 28 * GB,
      emptyBytes: 160 * GB,
      outerBytes: 500 * GB,
      usedBytes: 340 * GB,
      usedPercent: 68,
      excessBytes: 0,
    });
  });

  it("M1-P3 baris 2: manual 500", () => {
    expect(
      computeOuterBox({
        databaseBytes,
        tableBytes,
        capacity: { source: "manual", capacityBytes: 500 * GB },
      }),
    ).toEqual({
      source: "manual",
      tableBytes: 300 * GB,
      systemBytes: 12 * GB,
      outsideBytes: null,
      emptyBytes: 188 * GB,
      outerBytes: 500 * GB,
      usedBytes: 312 * GB,
      usedPercent: 62,
      excessBytes: 0,
    });
  });

  it("M1-P3 baris 3: manual 300 lebih kecil dari database", () => {
    expect(
      computeOuterBox({
        databaseBytes,
        tableBytes,
        capacity: { source: "manual", capacityBytes: 300 * GB },
      }),
    ).toEqual({
      source: "manual",
      tableBytes: 300 * GB,
      systemBytes: 12 * GB,
      outsideBytes: null,
      emptyBytes: 0,
      outerBytes: 312 * GB,
      usedBytes: 312 * GB,
      usedPercent: 100,
      excessBytes: 12 * GB,
    });
  });

  it("M1-P3 baris 4: kapasitas tidak diketahui", () => {
    expect(
      computeOuterBox({
        databaseBytes,
        tableBytes,
        capacity: { source: "unknown" },
      }),
    ).toEqual({
      source: "unknown",
      tableBytes: 300 * GB,
      systemBytes: 12 * GB,
      outsideBytes: null,
      emptyBytes: null,
      outerBytes: 312 * GB,
      usedBytes: 312 * GB,
      usedPercent: null,
      excessBytes: 0,
    });
  });

  it("M1-N4 kapasitas tidak diketahui tetap null, bukan 0", () => {
    const box = computeOuterBox({
      databaseBytes,
      tableBytes,
      capacity: { source: "unknown" },
    });
    expect(box.emptyBytes).toBeNull();
    expect(box.usedPercent).toBeNull();
    expect(box.outsideBytes).toBeNull();
  });

  it("hasil negatif menjadi 0", () => {
    const box = computeOuterBox({
      databaseBytes: 100 * GB,
      tableBytes: 120 * GB,
      capacity: { source: "node_exporter", capacityBytes: 110 * GB, availBytes: 100 * GB },
    });
    expect(box.systemBytes).toBe(0);
    expect(box.outsideBytes).toBe(0);
  });

  it("menolak byte di atas MAX_SAFE_INTEGER", () => {
    expect(() =>
      computeOuterBox({
        databaseBytes: Number.MAX_SAFE_INTEGER + 1,
        tableBytes,
        capacity: { source: "unknown" },
      }),
    ).toThrow();
  });
});
