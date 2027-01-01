import { describe, expect, it } from "vitest";
import id from "./copy/id";
import en from "./copy/en";
import { formatLastSeen, type LastSeenInput } from "./display";

const NOW = Date.UTC(2027, 5, 30, 12, 0, 0);
// 12 hari 13 jam 36 menit 40 detik, sengaja bukan kelipatan 24 jam.
const SPAN_MS = ((12 * 24 + 13) * 60 * 60 + 36 * 60 + 40) * 1000;

function observedInput(): LastSeenInput {
  const observedSince = NOW - SPAN_MS;
  return {
    at: null,
    observedSince,
    firstSeenAt: observedSince,
    connectionObservedSince: observedSince,
    now: NOW,
    observedUntil: NOW,
  };
}

describe("display", () => {
  it("M4-R13 pengamatan pecahan dibulatkan ke bawah sesudah dibagi DAY_MS (daftar dan panel)", () => {
    const input = observedInput();
    expect(formatLastSeen(input, id, true)).toBe("> 12 hari lalu");
    expect(formatLastSeen(input, id, false)).toBe("> 12 hari lalu");
    expect(formatLastSeen(input, en, true)).toBe("> 12 days ago");
    expect(formatLastSeen(input, en, false)).toBe("> 12 days ago");
  });

  it("M4-R13 umur baca pecahan tetap bilangan bulat ke bawah di daftar dan panel", () => {
    const input: LastSeenInput = {
      at: NOW - SPAN_MS,
      observedSince: NOW - 30 * 86_400_000,
      firstSeenAt: NOW - 30 * 86_400_000,
      connectionObservedSince: NOW - 30 * 86_400_000,
      now: NOW,
    };
    expect(formatLastSeen(input, id, true)).toBe("12 hari lalu");
    expect(formatLastSeen(input, id, false)).toBe("12 hari lalu");
    expect(formatLastSeen(input, en, true)).toBe("12 days ago");
    expect(formatLastSeen(input, en, false)).toBe("12 days ago");
  });

  it("M4-R13 satu hari kurang pecahan tetap kemarin, bukan hari ini atau dua hari", () => {
    const input: LastSeenInput = {
      at: NOW - (86_400_000 + 13 * 3_600_000),
      observedSince: NOW - 30 * 86_400_000,
      firstSeenAt: NOW - 30 * 86_400_000,
      connectionObservedSince: NOW - 30 * 86_400_000,
      now: NOW,
    };
    expect(formatLastSeen(input, id, true)).toBe("kemarin");
    expect(formatLastSeen(input, en, false)).toBe("yesterday");
  });
});
