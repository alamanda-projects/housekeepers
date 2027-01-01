import { describe, expect, it } from "vitest";
import { parseDuration, parseSize } from "./units";

describe("satuan ukuran", () => {
  it("M1-L1 membaca KB, MB, GB, TB sebagai kelipatan 1000", () => {
    expect(parseSize("1KB")).toBe(1_000);
    expect(parseSize("1MB")).toBe(1_000_000);
    expect(parseSize("1GB")).toBe(1_000_000_000);
    expect(parseSize("1TB")).toBe(1_000_000_000_000);
    expect(parseSize("500GB")).toBe(500_000_000_000);
    expect(parseSize("2.5GB")).toBe(2_500_000_000);
  });

  it("M1-L1 membaca KiB, MiB, GiB, TiB sebagai kelipatan 1024", () => {
    expect(parseSize("1KiB")).toBe(1_024);
    expect(parseSize("1MiB")).toBe(1_048_576);
    expect(parseSize("1GiB")).toBe(1_073_741_824);
    expect(parseSize("1TiB")).toBe(1_099_511_627_776);
    expect(parseSize("1.5KiB")).toBe(1_536);
  });

  it("M1-L1 menolak nilai di atas Number.MAX_SAFE_INTEGER, bukan membulatkan", () => {
    expect(() => parseSize("9007199255GB")).toThrow(/MAX_SAFE|terlalu besar/i);
    expect(() => parseSize(`${Number.MAX_SAFE_INTEGER}KB`)).toThrow();
  });

  it("M1-L1 menolak satuan dan angka yang tidak dikenal", () => {
    for (const value of ["", "1", "1PB", "1gb", "-1GB", "1,5GB", "GB", "null"]) {
      expect(() => parseSize(value), value).toThrow();
    }
  });
});

describe("satuan durasi", () => {
  it("M1-L1 membaca detik, menit, jam, hari ke milidetik", () => {
    expect(parseDuration("30s")).toBe(30_000);
    expect(parseDuration("5m")).toBe(300_000);
    expect(parseDuration("15m")).toBe(900_000);
    expect(parseDuration("24h")).toBe(86_400_000);
    expect(parseDuration("1d")).toBe(86_400_000);
  });

  it("M1-L1 menolak durasi yang tidak dikenal", () => {
    for (const value of ["", "15", "5w", "-5m", "1.5h", "m"]) {
      expect(() => parseDuration(value), value).toThrow();
    }
  });
});
