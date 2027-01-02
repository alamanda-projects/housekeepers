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

  it("M5-R7 table baru yang tumbuh cepat tidak ditulis pernah dibaca berapa hari lalu", () => {
    const connectionObservedSince = NOW - 100 * 86_400_000;
    const fresh0: AttentionItem = {
      id: 1,
      schema: "logs",
      name: "baru_0",
      bytes: 5_000_000_000,
      reasons: ["growingFast"],
      involvedBytes: 5_000_000_000,
      involvedBasis: "growth",
      status: {
        kind: "notEnoughData",
        ageDays: 0,
        reference: "observed",
        referenceAt: NOW,
      },
      growth: {
        deltaBytes: 5_000_000_000,
        baselineBytes: 0,
        isNew: true,
        growingFast: true,
      },
      lastReadAt: null,
      lastReadSource: null,
      lastWriteAt: null,
      observedSince: NOW,
      firstSeenAt: NOW,
      observedDays: 0,
      stillWritten: null,
    };
    const fresh10: AttentionItem = {
      ...fresh0,
      id: 2,
      name: "baru_10",
      status: {
        kind: "notEnoughData",
        ageDays: 10,
        reference: "observed",
        referenceAt: NOW - 10 * 86_400_000,
      },
      observedSince: NOW - 10 * 86_400_000,
      firstSeenAt: NOW - 10 * 86_400_000,
      observedDays: 10,
    };

    const e0Id = attentionEvidenceLines(fresh0, NOW, connectionObservedSince, id, "id").join(
      " | ",
    );
    expect(e0Id).toContain("Dibaca tidak tersedia");
    expect(e0Id).not.toContain("> 0 hari lalu");
    const e0En = attentionEvidenceLines(fresh0, NOW, connectionObservedSince, en, "en").join(
      " | ",
    );
    expect(e0En).toContain("Read not available");
    expect(e0En).not.toContain("> 0 days ago");

    const e10Id = attentionEvidenceLines(fresh10, NOW, connectionObservedSince, id, "id").join(
      " | ",
    );
    expect(e10Id).toContain("Dibaca tidak tersedia");
    expect(e10Id).not.toContain("> 10 hari lalu");
    const e10En = attentionEvidenceLines(fresh10, NOW, connectionObservedSince, en, "en").join(
      " | ",
    );
    expect(e10En).toContain("Read not available");
    expect(e10En).not.toContain("> 10 days ago");
  });

  it("M5-R7 table yang diamati sejak awal tanpa pernah dibaca tetap ditulis lebih dari N hari", () => {
    const connectionObservedSince = NOW - 100 * 86_400_000;
    const sinceStart: AttentionItem = {
      id: 1,
      schema: "logs",
      name: "lama",
      bytes: 84_000_000_000,
      reasons: ["noReads"],
      involvedBytes: 84_000_000_000,
      involvedBasis: "size",
      status: {
        kind: "noReads",
        ageDays: 100,
        reference: "observed",
        referenceAt: connectionObservedSince,
      },
      growth: {
        deltaBytes: 0,
        baselineBytes: 84_000_000_000,
        isNew: false,
        growingFast: false,
      },
      lastReadAt: null,
      lastReadSource: null,
      lastWriteAt: null,
      observedSince: connectionObservedSince,
      firstSeenAt: connectionObservedSince,
      observedDays: 100,
      stillWritten: null,
    };

    const evidenceId = attentionEvidenceLines(
      sinceStart,
      NOW,
      connectionObservedSince,
      id,
      "id",
    ).join(" | ");
    expect(evidenceId).toContain("Dibaca > 100 hari lalu");
    expect(evidenceId).not.toContain("tidak tersedia");
    const evidenceEn = attentionEvidenceLines(
      sinceStart,
      NOW,
      connectionObservedSince,
      en,
      "en",
    ).join(" | ");
    expect(evidenceEn).toContain("Read > 100 days ago");
    expect(evidenceEn).not.toContain("not available");
  });

  it("M5-R7 kasus R2 tetap memakai acuan pengamatan saat lastReadAt masih ada", () => {
    const connectionObservedSince = NOW - 200 * 86_400_000;
    const oldRead: AttentionItem = {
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
        referenceAt: connectionObservedSince,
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
      observedSince: connectionObservedSince,
      firstSeenAt: connectionObservedSince,
      observedDays: 200,
      stillWritten: null,
    };

    const evidenceId = attentionEvidenceLines(
      oldRead,
      NOW,
      connectionObservedSince,
      id,
      "id",
    ).join(" | ");
    expect(evidenceId).toContain("Dibaca > 200 hari lalu");
    expect(evidenceId).not.toContain("212 hari lalu");
    const evidenceEn = attentionEvidenceLines(
      oldRead,
      NOW,
      connectionObservedSince,
      en,
      "en",
    ).join(" | ");
    expect(evidenceEn).toContain("Read > 200 days ago");
    expect(evidenceEn).not.toContain("212 days ago");
  });

  it("M6-R8 aktivitas tidak tersedia: Dibaca dan Diamati menulis tidak tersedia; catatan lama boleh tampil", () => {
    const observedSince = NOW - 240 * 86_400_000;
    const unavailable: LastSeenInput = {
      at: null,
      observedSince,
      firstSeenAt: observedSince,
      connectionObservedSince: observedSince,
      now: NOW,
      observedUntil: NOW,
      activityAvailable: false,
    };
    expect(formatLastSeen(unavailable, id, true)).toBe("tidak tersedia");
    expect(formatLastSeen(unavailable, en, false)).toBe("not available");
    const oldRead = formatLastSeen(
      { ...unavailable, at: NOW - 12 * 86_400_000 },
      id,
      false,
    );
    expect(oldRead).toContain("12 hari lalu");
    expect(oldRead).toContain("catatan lama");
    const oldReadEn = formatLastSeen(
      { ...unavailable, at: NOW - 12 * 86_400_000 },
      en,
      true,
    );
    expect(oldReadEn).toContain("12 days ago");
    expect(oldReadEn).toContain("old record");

    const item: AttentionItem = {
      id: 1,
      schema: "sales",
      name: "orders",
      bytes: 96_000_000_000,
      reasons: ["growingFast"],
      involvedBytes: 22_000_000_000,
      involvedBasis: "growth",
      status: {
        kind: "notEnoughData",
        ageDays: 240,
        reference: "observed",
        referenceAt: observedSince,
      },
      growth: {
        deltaBytes: 22_000_000_000,
        baselineBytes: 74_000_000_000,
        isNew: false,
        growingFast: true,
      },
      lastReadAt: null,
      lastReadSource: null,
      lastWriteAt: null,
      observedSince,
      firstSeenAt: observedSince,
      observedDays: 240,
      stillWritten: null,
      activityAvailable: false,
    };
    const evidenceId = attentionEvidenceLines(
      item,
      NOW,
      observedSince,
      id,
      "id",
    ).join(" | ");
    expect(evidenceId).toContain("Dibaca tidak tersedia");
    expect(evidenceId).toContain("Pengamatan tidak tersedia");
    expect(evidenceId).not.toContain("Diamati 240 hari");
    expect(evidenceId).not.toContain("> 240 hari lalu");
    const evidenceEn = attentionEvidenceLines(
      item,
      NOW,
      observedSince,
      en,
      "en",
    ).join(" | ");
    expect(evidenceEn).toContain("Read not available");
    expect(evidenceEn).toContain("Observation not available");
    expect(evidenceEn).not.toContain("Observed 240 days");
    const oldItem = { ...item, lastReadAt: NOW - 12 * 86_400_000 };
    const oldEvidence = attentionEvidenceLines(
      oldItem,
      NOW,
      observedSince,
      id,
      "id",
    ).join(" | ");
    expect(oldEvidence).toContain("12 hari lalu");
    expect(oldEvidence).toContain("catatan lama");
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
