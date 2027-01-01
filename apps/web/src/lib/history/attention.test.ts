import { describe, expect, it } from "vitest";
import { computeStatus, DAY_MS, type StatusResult } from "./status";
import { computeGrowth, type GrowthResult } from "./growth";
import {
  computeNeedsAttention,
  matchesAttentionFilter,
  parseAttentionFilter,
  type AttentionTableInput,
} from "./attention";

const GB = 1_000_000_000;
const NOW = Date.UTC(2027, 5, 30);
const OBSERVED = NOW - 240 * DAY_MS;
const RULES = { activeDays: 7, idleDays: 90, minSizeBytes: GB };

function statusOf(
  options: {
    lastReadAt?: number | null;
    lastReadSource?: "source" | "delta" | null;
    observedSince?: number;
  } = {},
): StatusResult {
  return computeStatus(
    {
      lastReadAt: options.lastReadAt ?? null,
      lastReadSource: options.lastReadSource ?? (options.lastReadAt ? "source" : null),
      observedSince: options.observedSince ?? OBSERVED,
    },
    NOW,
    RULES,
  );
}

function growthOf(
  options: {
    bytes: number;
    baselineBytes?: number | null;
    firstSeenAt?: number;
    connectionObservedSince?: number;
    deltaBytes?: number | null;
    growingFast?: boolean;
  },
): GrowthResult {
  if (options.growingFast !== undefined || options.deltaBytes !== undefined) {
    return {
      deltaBytes: options.deltaBytes ?? null,
      baselineBytes: options.baselineBytes ?? null,
      isNew: false,
      growingFast: options.growingFast ?? false,
    };
  }
  const daily = options.baselineBytes
    ? [{ day: "2027-05-31", lastSizeBytes: options.baselineBytes }]
    : [];
  return computeGrowth(
    {
      currentBytes: options.bytes,
      firstSeenAt: options.firstSeenAt ?? OBSERVED,
      connectionObservedSince: options.connectionObservedSince ?? OBSERVED,
      daily,
    },
    NOW,
    RULES.minSizeBytes,
  );
}

function table(
  id: number,
  schema: string,
  name: string,
  bytes: number,
  overrides: Partial<AttentionTableInput> = {},
): AttentionTableInput {
  return {
    id,
    schema,
    name,
    bytes,
    status: statusOf({ lastReadAt: NOW - 2 * DAY_MS }),
    growth: growthOf({ bytes, baselineBytes: bytes }),
    lastReadAt: NOW - 2 * DAY_MS,
    lastReadSource: "source",
    lastWriteAt: null,
    observedSince: OBSERVED,
    firstSeenAt: OBSERVED,
    ...overrides,
  };
}

describe("aturan perlu perhatian (M5-L1)", () => {
  it("M5-L1 data contoh 240 hari menghasilkan lima kandidat dengan urutan byte terlibat", () => {
    const tables: AttentionTableInput[] = [
      table(1, "sales", "orders", 96 * GB, {
        status: statusOf({ lastReadAt: NOW - 2 * 3_600_000 }),
        lastReadAt: NOW - 2 * 3_600_000,
        growth: growthOf({ bytes: 96 * GB, baselineBytes: 74 * GB }),
      }),
      table(2, "sales", "items", 58 * GB, {
        status: statusOf({ lastReadAt: NOW - 2 * 3_600_000 }),
        lastReadAt: NOW - 2 * 3_600_000,
        growth: growthOf({ bytes: 58 * GB, baselineBytes: 47 * GB }),
      }),
      table(3, "logs", "audit_2023", 84 * GB, {
        status: statusOf({ lastReadAt: NOW - 210 * DAY_MS }),
        lastReadAt: NOW - 210 * DAY_MS,
        lastWriteAt: null,
        growth: growthOf({ bytes: 84 * GB, baselineBytes: 84 * GB }),
      }),
      table(4, "crm", "customers_old", 5 * GB, {
        status: statusOf({ lastReadAt: NOW - 95 * DAY_MS }),
        lastReadAt: NOW - 95 * DAY_MS,
        lastWriteAt: NOW - 130 * DAY_MS,
        growth: growthOf({ bytes: 5 * GB, baselineBytes: 5 * GB }),
      }),
      table(5, "logs", "log_c", 2_666_666_666, {
        status: statusOf({ lastReadAt: null, observedSince: OBSERVED }),
        lastReadAt: null,
        lastReadSource: null,
        growth: growthOf({ bytes: 2_666_666_666, baselineBytes: 2_666_666_666 }),
      }),
      table(6, "crm", "customers", 31 * GB, {
        status: statusOf({ lastReadAt: NOW - 12 * DAY_MS }),
        lastReadAt: NOW - 12 * DAY_MS,
        growth: growthOf({ bytes: 31 * GB, baselineBytes: 30 * GB }),
      }),
      table(7, "crm", "import_baru", 600_000_000, {
        status: statusOf({ lastReadAt: null, observedSince: NOW - 2 * DAY_MS }),
        lastReadAt: null,
        lastReadSource: null,
        firstSeenAt: NOW - 2 * DAY_MS,
        observedSince: NOW - 2 * DAY_MS,
        growth: growthOf({ bytes: 600_000_000, baselineBytes: 0 }),
      }),
    ];

    const result = computeNeedsAttention(tables, NOW, RULES);
    expect(result.items.map((item) => `${item.schema}.${item.name}`)).toEqual([
      "logs.audit_2023",
      "sales.orders",
      "sales.items",
      "crm.customers_old",
      "logs.log_c",
    ]);
    expect(result.items.map((item) => item.involvedBytes)).toEqual([
      84 * GB,
      22 * GB,
      11 * GB,
      5 * GB,
      2_666_666_666,
    ]);
    expect(result.items[0].reasons).toEqual(["noReads"]);
    expect(result.items[1].reasons).toEqual(["growingFast"]);
    expect(result.items[4].reasons).toEqual(["noReads"]);
    expect(result.items[0].stillWritten).toBeNull();
    expect(result.items[3].stillWritten).toBe(false);
    expect(result.unassessedCount).toBe(1);
  });

  it("M5-L1 table yang memenuhi keduanya tampil sekali dengan kedua alasan dan byte terbesar", () => {
    const noReadsBigger = table(1, "b", "no_reads_bigger", 50 * GB, {
      status: statusOf({ lastReadAt: NOW - 120 * DAY_MS }),
      lastReadAt: NOW - 120 * DAY_MS,
      growth: growthOf({ bytes: 50 * GB, deltaBytes: 2 * GB, growingFast: true }),
    });
    const growthBigger = table(2, "a", "growth_bigger", 5 * GB, {
      status: statusOf({ lastReadAt: NOW - 120 * DAY_MS }),
      lastReadAt: NOW - 120 * DAY_MS,
      growth: growthOf({ bytes: 5 * GB, deltaBytes: 10 * GB, growingFast: true }),
    });
    const result = computeNeedsAttention([growthBigger, noReadsBigger], NOW, RULES);
    expect(result.items).toHaveLength(2);
    expect(result.items.map((item) => item.name)).toEqual([
      "no_reads_bigger",
      "growth_bigger",
    ]);
    expect(result.items[0].reasons).toEqual(["noReads", "growingFast"]);
    expect(result.items[0].involvedBytes).toBe(50 * GB);
    expect(result.items[1].reasons).toEqual(["noReads", "growingFast"]);
    expect(result.items[1].involvedBytes).toBe(10 * GB);
  });

  it("M5-L1 seri diurutkan menurut schema lalu nama", () => {
    const tables = [
      table(1, "zeta", "b", 2 * GB, {
        status: statusOf({ lastReadAt: NOW - 120 * DAY_MS }),
        lastReadAt: NOW - 120 * DAY_MS,
        growth: growthOf({ bytes: 2 * GB, baselineBytes: 2 * GB }),
      }),
      table(2, "alpha", "z", 2 * GB, {
        status: statusOf({ lastReadAt: NOW - 120 * DAY_MS }),
        lastReadAt: NOW - 120 * DAY_MS,
        growth: growthOf({ bytes: 2 * GB, baselineBytes: 2 * GB }),
      }),
      table(3, "alpha", "a", 2 * GB, {
        status: statusOf({ lastReadAt: NOW - 120 * DAY_MS }),
        lastReadAt: NOW - 120 * DAY_MS,
        growth: growthOf({ bytes: 2 * GB, baselineBytes: 2 * GB }),
      }),
    ];
    const result = computeNeedsAttention(tables, NOW, RULES);
    expect(result.items.map((item) => `${item.schema}.${item.name}`)).toEqual([
      "alpha.a",
      "alpha.z",
      "zeta.b",
    ]);
  });

  it("M5-L1 ambang min_size tepat di batas dan di bawahnya", () => {
    const exact = table(1, "a", "exact", GB, {
      status: statusOf({ lastReadAt: NOW - 200 * DAY_MS }),
      lastReadAt: NOW - 200 * DAY_MS,
      growth: growthOf({ bytes: GB, baselineBytes: GB }),
    });
    const below = table(2, "a", "below", 999_999_999, {
      status: statusOf({ lastReadAt: NOW - 200 * DAY_MS }),
      lastReadAt: NOW - 200 * DAY_MS,
      growth: growthOf({ bytes: 999_999_999, baselineBytes: 999_999_999 }),
    });
    const result = computeNeedsAttention([below, exact], NOW, RULES);
    expect(result.items.map((item) => item.name)).toEqual(["exact"]);
  });

  it("M5-N1 table besar yang baru diamati 10 hari tidak masuk kandidat", () => {
    const observedSince = NOW - 10 * DAY_MS;
    const fresh = table(1, "logs", "baru", 200 * GB, {
      status: statusOf({ lastReadAt: null, observedSince }),
      lastReadAt: null,
      lastReadSource: null,
      firstSeenAt: observedSince,
      observedSince,
      growth: growthOf({
        bytes: 200 * GB,
        baselineBytes: null,
        firstSeenAt: observedSince,
        connectionObservedSince: observedSince,
      }),
    });
    const result = computeNeedsAttention([fresh], NOW, RULES);
    expect(result.items).toEqual([]);
    expect(result.unassessedCount).toBe(1);
  });

  it("M5-N2 table 0,9 GB dan tidak terbaca 200 hari tidak masuk kandidat", () => {
    const small = table(1, "logs", "kecil", 900_000_000, {
      status: statusOf({ lastReadAt: NOW - 200 * DAY_MS }),
      lastReadAt: NOW - 200 * DAY_MS,
      growth: growthOf({ bytes: 900_000_000, baselineBytes: 900_000_000 }),
    });
    expect(computeNeedsAttention([small], NOW, RULES).items).toEqual([]);
  });

  it("M5-N3 tidak ada kandidat menghasilkan daftar kosong", () => {
    const active = table(1, "sales", "orders", 96 * GB, {
      status: statusOf({ lastReadAt: NOW - 2 * DAY_MS }),
      lastReadAt: NOW - 2 * DAY_MS,
      growth: growthOf({ bytes: 96 * GB, baselineBytes: 90 * GB }),
    });
    const result = computeNeedsAttention([active], NOW, RULES);
    expect(result.items).toEqual([]);
  });

  it("M5-P3 masih ditulis hanya bila penulisan terakhir terlihat kurang dari idle_days", () => {
    const base = {
      status: statusOf({ lastReadAt: NOW - 200 * DAY_MS }),
      lastReadAt: NOW - 200 * DAY_MS,
      growth: growthOf({ bytes: 2 * GB, baselineBytes: 2 * GB }),
    };
    const recent = table(1, "a", "recent", 2 * GB, {
      ...base,
      lastWriteAt: NOW - 10 * DAY_MS,
    });
    const boundary = table(2, "a", "boundary", 2 * GB, {
      ...base,
      lastWriteAt: NOW - 90 * DAY_MS,
    });
    const unknown = table(3, "a", "unknown", 2 * GB, { ...base, lastWriteAt: null });
    const result = computeNeedsAttention([recent, boundary, unknown], NOW, RULES);
    const byName = new Map(result.items.map((item) => [item.name, item]));
    expect(byName.get("recent")?.stillWritten).toBe(true);
    expect(byName.get("boundary")?.stillWritten).toBe(false);
    expect(byName.get("unknown")?.stillWritten).toBeNull();
  });

  it("M5-L1 filter asing dianggap Semua dan filter status/pertumbuhan memakai status yang dihitung", () => {
    expect(parseAttentionFilter(undefined)).toBe("all");
    expect(parseAttentionFilter("noReads")).toBe("noReads");
    expect(parseAttentionFilter("growingFast")).toBe("growingFast");
    expect(parseAttentionFilter("aneh")).toBe("all");
    const noReads = table(1, "a", "old", 2 * GB, {
      status: statusOf({ lastReadAt: NOW - 200 * DAY_MS }),
      lastReadAt: NOW - 200 * DAY_MS,
    });
    const growth = table(2, "a", "fast", 2 * GB, {
      status: statusOf({ lastReadAt: NOW - 2 * DAY_MS }),
      lastReadAt: NOW - 2 * DAY_MS,
      growth: growthOf({ bytes: 2 * GB, deltaBytes: 2 * GB, growingFast: true }),
    });
    expect(matchesAttentionFilter(noReads, "all")).toBe(true);
    expect(matchesAttentionFilter(noReads, "noReads")).toBe(true);
    expect(matchesAttentionFilter(noReads, "growingFast")).toBe(false);
    expect(matchesAttentionFilter(growth, "growingFast")).toBe(true);
    expect(matchesAttentionFilter(growth, "noReads")).toBe(false);
  });
});
