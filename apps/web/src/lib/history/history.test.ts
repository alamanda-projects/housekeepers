import { describe, expect, it } from "vitest";
import { computeStatus, type StatusKind } from "./status";
import { computeGrowth, computeUsedGrowth30 } from "./growth";
import { computeFullEstimate } from "./estimate";

const GB = 1_000_000_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2027, 5, 30); // 2027-06-30T00:00Z
const RULES = { activeDays: 7, idleDays: 90 };

function at(iso: string): number {
  return Date.parse(`${iso}T00:00:00.000Z`);
}

describe("status table (M4-L2, D2)", () => {
  it("M4-P2 D2 kesembilan kasus sama persis", () => {
    const cases: Array<{
      name: string;
      lastReadAt: number | null;
      lastReadSource: "source" | "delta" | null;
      observedSince: number;
      kind: StatusKind;
      ageDays: number;
    }> = [
      {
        name: "a",
        lastReadAt: at("2027-06-28"),
        lastReadSource: "source",
        observedSince: at("2027-01-01"),
        kind: "active",
        ageDays: 2,
      },
      {
        name: "b",
        lastReadAt: at("2027-06-23"),
        lastReadSource: "source",
        observedSince: at("2027-01-01"),
        kind: "active",
        ageDays: 7,
      },
      {
        name: "c",
        lastReadAt: at("2027-04-02"),
        lastReadSource: "source",
        observedSince: at("2027-01-01"),
        kind: "rare",
        ageDays: 89,
      },
      {
        name: "d",
        lastReadAt: at("2027-04-01"),
        lastReadSource: "source",
        observedSince: at("2027-01-01"),
        kind: "noReads",
        ageDays: 90,
      },
      {
        name: "e",
        lastReadAt: null,
        lastReadSource: null,
        observedSince: at("2027-04-01"),
        kind: "noReads",
        ageDays: 90,
      },
      {
        name: "f",
        lastReadAt: null,
        lastReadSource: null,
        observedSince: at("2027-06-01"),
        kind: "notEnoughData",
        ageDays: 29,
      },
      {
        name: "g",
        lastReadAt: at("2027-03-01"),
        lastReadSource: "delta",
        observedSince: at("2027-06-01"),
        kind: "notEnoughData",
        ageDays: 29,
      },
      {
        name: "h",
        lastReadAt: at("2026-12-02"),
        lastReadSource: "source",
        observedSince: at("2027-06-29"),
        kind: "noReads",
        ageDays: 210,
      },
      {
        name: "i",
        lastReadAt: at("2027-06-25"),
        lastReadSource: "delta",
        observedSince: at("2027-01-01"),
        kind: "active",
        ageDays: 5,
      },
    ];

    for (const c of cases) {
      const result = computeStatus(
        {
          lastReadAt: c.lastReadAt,
          lastReadSource: c.lastReadSource,
          observedSince: c.observedSince,
        },
        NOW,
        RULES,
      );
      expect(result.kind, c.name).toBe(c.kind);
      expect(result.ageDays, c.name).toBe(c.ageDays);
    }
  });

  it("M4-N4 penghitung 0, statistik direset lama, table baru diamati: belum cukup data", () => {
    const observedSince = NOW - 3 * DAY;
    const result = computeStatus(
      { lastReadAt: null, lastReadSource: null, observedSince },
      NOW,
      RULES,
    );
    expect(result.kind).toBe("notEnoughData");
    expect(result.ageDays).toBe(3);
  });
});

describe("pertumbuhan dan perkiraan penuh (M4-L2, D4 dan D5)", () => {
  const dayAgo = (days: number) => new Date(NOW - days * DAY).toISOString().slice(0, 10);

  it("M4-P3 D5 pertumbuhan dan tumbuh cepat sama persis", () => {
    const observed = NOW - 60 * DAY;
    const old = NOW - 60 * DAY;

    const orders = computeGrowth(
      {
        currentBytes: 96 * GB,
        firstSeenAt: old,
        connectionObservedSince: observed,
        daily: [{ day: dayAgo(30), lastSizeBytes: 74 * GB }],
      },
      NOW,
      1 * GB,
    );
    expect(orders).toMatchObject({ deltaBytes: 22 * GB, isNew: false, growingFast: true });

    const items = computeGrowth(
      {
        currentBytes: 58 * GB,
        firstSeenAt: old,
        connectionObservedSince: observed,
        daily: [{ day: dayAgo(30), lastSizeBytes: 47 * GB }],
      },
      NOW,
      1 * GB,
    );
    expect(items).toMatchObject({ deltaBytes: 11 * GB, isNew: false, growingFast: true });

    const customers = computeGrowth(
      {
        currentBytes: 31 * GB,
        firstSeenAt: old,
        connectionObservedSince: observed,
        daily: [{ day: dayAgo(30), lastSizeBytes: 30 * GB }],
      },
      NOW,
      1 * GB,
    );
    expect(customers).toMatchObject({ deltaBytes: 1 * GB, isNew: false, growingFast: false });

    const imported = computeGrowth(
      {
        currentBytes: 0.6 * GB,
        firstSeenAt: NOW - 10 * DAY,
        connectionObservedSince: observed,
        daily: [],
      },
      NOW,
      1 * GB,
    );
    expect(imported).toMatchObject({
      deltaBytes: 0.6 * GB,
      baselineBytes: 0,
      isNew: true,
      growingFast: false,
    });
  });

  it("M4-L2 koneksi belum diamati 30 hari: pertumbuhan null, bukan 0", () => {
    const result = computeGrowth(
      {
        currentBytes: 96 * GB,
        firstSeenAt: NOW - 20 * DAY,
        connectionObservedSince: NOW - 20 * DAY,
        daily: [{ day: dayAgo(20), lastSizeBytes: 90 * GB }],
      },
      NOW,
      1 * GB,
    );
    expect(result).toEqual({
      deltaBytes: null,
      baselineBytes: null,
      isNew: false,
      growingFast: false,
    });
  });

  it("M4-P3 D4 perkiraan penuh sama persis", () => {
    const history = [{ day: dayAgo(30), usedBytes: 302 * GB }];
    expect(
      computeFullEstimate(
        { history, currentUsedBytes: 340 * GB, emptyBytes: 160 * GB },
        NOW,
      ),
    ).toEqual({ days: 126, months: 4, rangeDays: 30 });

    expect(
      computeFullEstimate(
        { history: [{ day: dayAgo(30), usedBytes: 340 * GB }], currentUsedBytes: 340 * GB, emptyBytes: 160 * GB },
        NOW,
      ),
    ).toBeNull();

    expect(
      computeFullEstimate(
        { history: [{ day: dayAgo(13), usedBytes: 330 * GB }], currentUsedBytes: 340 * GB, emptyBytes: 160 * GB },
        NOW,
      ),
    ).toBeNull();

    expect(
      computeFullEstimate(
        { history, currentUsedBytes: 340 * GB, emptyBytes: null },
        NOW,
      ),
    ).toBeNull();
  });

  it("M4-L2 perkiraan penuh ditampilkan bila riwayat 14 hari, dan tersembunyi bila > 5 tahun", () => {
    const history14 = [{ day: dayAgo(14), usedBytes: 330 * GB }];
    const result = computeFullEstimate(
      { history: history14, currentUsedBytes: 340 * GB, emptyBytes: 500 * GB },
      NOW,
    );
    expect(result).not.toBeNull();
    expect(result?.rangeDays).toBe(14);

    const tooFar = computeFullEstimate(
      {
        history: [{ day: dayAgo(30), usedBytes: 302 * GB }],
        currentUsedBytes: 340 * GB,
        emptyBytes: 10_000 * GB,
      },
      NOW,
    );
    expect(tooFar).toBeNull();
  });

  it("M4-L2 pertumbuhan pemakaian koneksi 30 hari dari riwayat harian", () => {
    const observed = NOW - 60 * DAY;
    expect(
      computeUsedGrowth30(
        [{ day: dayAgo(30), usedBytes: 302 * GB }],
        340 * GB,
        observed,
        NOW,
      ),
    ).toBe(38 * GB);
    expect(
      computeUsedGrowth30(
        [{ day: dayAgo(30), usedBytes: 302 * GB }],
        340 * GB,
        NOW - 10 * DAY,
        NOW,
      ),
    ).toBeNull();
  });
});
