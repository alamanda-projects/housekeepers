import { describe, expect, it } from "vitest";
import id from "./copy/id";
import en from "./copy/en";
import {
  attentionEvidenceLines,
  attentionReasonLines,
  formatLastSeen,
  type LastSeenInput,
} from "./display";
import type { AttentionItem } from "./history/attention";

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

  it("M5-R2 alasan dan bukti memakai acuan pengamatan bila status memilih observed", () => {
    const item: AttentionItem = {
      id: 1,
      schema: "logs",
      name: "audit_lama",
      bytes: 84_000_000_000,
      reasons: ["noReads"],
      involvedBytes: 84_000_000_000,
      involvedBasis: "size",
      status: {
        kind: "noReads",
        ageDays: 200,
        reference: "observed",
        referenceAt: NOW - 200 * 86_400_000,
      },
      growth: {
        deltaBytes: 0,
        baselineBytes: 84_000_000_000,
        isNew: false,
        growingFast: false,
      },
      lastReadAt: NOW - 212 * 86_400_000,
      lastReadSource: "delta",
      lastWriteAt: null,
      observedSince: NOW - 200 * 86_400_000,
      firstSeenAt: NOW - 200 * 86_400_000,
      observedDays: 200,
      stillWritten: null,
    };
    const reasonsId = attentionReasonLines(item, null, id).join(" | ");
    const evidenceId = attentionEvidenceLines(
      item,
      NOW,
      NOW - 200 * 86_400_000,
      id,
      "id",
    ).join(" | ");
    expect(reasonsId).toContain("tidak terbaca > 200 hari");
    expect(reasonsId).not.toContain("tidak terbaca 200 hari");
    expect(evidenceId).toContain("Dibaca > 200 hari lalu");
    expect(evidenceId).not.toContain("Dibaca 212 hari lalu");

    const reasonsEn = attentionReasonLines(item, null, en).join(" | ");
    const evidenceEn = attentionEvidenceLines(
      item,
      NOW,
      NOW - 200 * 86_400_000,
      en,
      "en",
    ).join(" | ");
    expect(reasonsEn).toContain("not read for > 200 days");
    expect(evidenceEn).toContain("Read > 200 days ago");
    expect(evidenceEn).not.toContain("Read 212 days ago");
  });

  it("M5-R5 kalimat berjumlah satu di bahasa Inggris memakai bentuk tunggal", () => {
    const oneDay: AttentionItem = {
      id: 1,
      schema: "logs",
      name: "satu",
      bytes: 2_000_000_000,
      reasons: ["noReads"],
      involvedBytes: 2_000_000_000,
      involvedBasis: "size",
      status: {
        kind: "noReads",
        ageDays: 1,
        reference: "lastRead",
        referenceAt: NOW - 86_400_000,
      },
      growth: {
        deltaBytes: 0,
        baselineBytes: 2_000_000_000,
        isNew: false,
        growingFast: false,
      },
      lastReadAt: NOW - 86_400_000,
      lastReadSource: "source",
      lastWriteAt: null,
      observedSince: NOW - 86_400_000,
      firstSeenAt: NOW - 86_400_000,
      observedDays: 1,
      stillWritten: null,
    };
    expect(attentionReasonLines(oneDay, null, en).join(" | ")).toContain(
      "not read for 1 day",
    );
    expect(attentionReasonLines(oneDay, null, en).join(" | ")).not.toContain(
      "1 days",
    );
    const observedItem: AttentionItem = {
      ...oneDay,
      lastReadAt: null,
      lastReadSource: null,
      status: {
        kind: "noReads",
        ageDays: 1,
        reference: "observed",
        referenceAt: NOW - 86_400_000,
      },
    };
    expect(attentionReasonLines(observedItem, null, en).join(" | ")).toContain(
      "not read for > 1 day",
    );
    expect(
      attentionEvidenceLines(observedItem, NOW, NOW - 86_400_000, en, "en").join(" | "),
    ).toContain("Observed 1 day");
    expect(
      attentionEvidenceLines(observedItem, NOW, NOW - 86_400_000, en, "en").join(" | "),
    ).not.toContain("1 days");
    expect(
      attentionEvidenceLines(observedItem, NOW, NOW - 86_400_000, id, "id").join(" | "),
    ).toContain("Diamati 1 hari");
  });
});
