import { describe, expect, it } from "vitest";
import { computeGrowth, computeUsedGrowth30 } from "./growth";

const GB = 1_000_000_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2027, 5, 30);

function dayAgo(days: number): string {
  return new Date(NOW - days * DAY).toISOString().slice(0, 10);
}

describe("perbaikan pertumbuhan M4-R5", () => {
  it("M4-R5 pembanding pertumbuhan harus berumur 23 sampai 37 hari, bukan 60 hari", () => {
    const observed = NOW - 60 * DAY;
    const result = computeGrowth(
      {
        currentBytes: 96 * GB,
        firstSeenAt: observed,
        connectionObservedSince: observed,
        daily: [
          { day: dayAgo(60), lastSizeBytes: 64 * GB },
          { day: dayAgo(0), lastSizeBytes: 74 * GB },
        ],
      },
      NOW,
      GB,
    );
    expect(result).toEqual({
      deltaBytes: null,
      baselineBytes: null,
      isNew: false,
      growingFast: false,
    });
  });

  it("M4-R5 pembanding pemakaian yang hanya ada hari ini tidak menghasilkan 0", () => {
    const observed = NOW - 60 * DAY;
    expect(
      computeUsedGrowth30(
        [{ day: dayAgo(0), usedBytes: 340 * GB }],
        340 * GB,
        observed,
        NOW,
      ),
    ).toBeNull();
    expect(
      computeUsedGrowth30(
        [
          { day: dayAgo(60), usedBytes: 302 * GB },
          { day: dayAgo(0), usedBytes: 340 * GB },
        ],
        340 * GB,
        observed,
        NOW,
      ),
    ).toBeNull();
  });

  it("M4-R5 pembanding berumur 23 dan 37 hari masih diterima, 38 hari ditolak", () => {
    const observed = NOW - 60 * DAY;
    const at37 = computeGrowth(
      {
        currentBytes: 96 * GB,
        firstSeenAt: observed,
        connectionObservedSince: observed,
        daily: [{ day: dayAgo(37), lastSizeBytes: 74 * GB }],
      },
      NOW,
      GB,
    );
    expect(at37).toMatchObject({ deltaBytes: 22 * GB, baselineBytes: 74 * GB });
    const at23 = computeGrowth(
      {
        currentBytes: 96 * GB,
        firstSeenAt: observed,
        connectionObservedSince: observed,
        daily: [{ day: dayAgo(23), lastSizeBytes: 74 * GB }],
      },
      NOW,
      GB,
    );
    expect(at23).toMatchObject({ deltaBytes: 22 * GB, baselineBytes: 74 * GB });
    const at38 = computeGrowth(
      {
        currentBytes: 96 * GB,
        firstSeenAt: observed,
        connectionObservedSince: observed,
        daily: [{ day: dayAgo(38), lastSizeBytes: 74 * GB }],
      },
      NOW,
      GB,
    );
    expect(at38.deltaBytes).toBeNull();
  });
});
