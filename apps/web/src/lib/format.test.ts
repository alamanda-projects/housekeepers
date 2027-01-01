import { describe, expect, it } from "vitest";
import id from "./copy/id";
import en from "./copy/en";
import { formatAge, formatBytes, formatBytesValue, formatRowEstimate, formatTimestamp } from "./format";

describe("format tampilan", () => {
  it("M3-L3 byte memakai desimal 1000 dan satu angka di belakang koma di bawah 10", () => {
    expect(formatBytesValue(500_000_000_000, "id")).toBe("500 GB");
    expect(formatBytesValue(600_000_000, "id")).toBe("0,6 GB");
    expect(formatBytesValue(600_000_000, "en")).toBe("0.6 GB");
    expect(formatBytesValue(340_000_000_000, "id")).toBe("340 GB");
    expect(formatBytesValue(12_000_000_000, "id")).toBe("12 GB");
  });

  it("M3-N5 rowEstimate null tampil tidak tersedia, bukan 0", () => {
    expect(formatRowEstimate(null, id.detail, id.common.unavailable, "id")).toBe("tidak tersedia");
    expect(formatRowEstimate(null, en.detail, en.common.unavailable, "en")).toBe("not available");
    expect(formatRowEstimate(412_000_000, id.detail, id.common.unavailable, "id")).toBe("± 412 juta");
    expect(formatRowEstimate(412_000_000, en.detail, en.common.unavailable, "en")).toBe("± 412 million");
  });

  it("M3-L3 umur data dan byte null aman", () => {
    expect(formatAge(5 * 60_000, id.time)).toBe("5 menit lalu");
    expect(
      formatAge(((12 * 24 + 13) * 3_600 + 36 * 60 + 40) * 1000, id.time),
    ).toBe("12 hari lalu");
    expect(formatAge(3 * 3_600_000, en.time)).toBe("3 hours ago");
    expect(formatAge(10_000, id.time)).toBe("baru saja");
    expect(formatBytes(null, "id", id.common.unavailable)).toBe("tidak tersedia");
    expect(formatTimestamp(0)).toBe("1970-01-01 00:00 UTC");
  });
});
