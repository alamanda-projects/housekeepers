import type { Copy } from "./copy/types";
import type { Locale } from "./copy";
import { fill, formatBytesValue } from "./format";
import { DAY_MS, type StatusKind } from "./history/status";
import type { AttentionItem } from "./history/attention";

export function statusCopy(copy: Copy, kind: StatusKind): { symbol: string; label: string } {
  if (kind === "active") return copy.status.active;
  if (kind === "rare") return copy.status.rare;
  if (kind === "noReads") return copy.status.noReads;
  return copy.status.notEnoughData;
}

export interface GrowthDisplay {
  deltaBytes: number | null;
  isNew: boolean;
  growingFast: boolean;
}

function signedBytes(bytes: number, locale: Locale): string {
  const sign = bytes > 0 ? "+" : bytes < 0 ? "-" : "";
  return `${sign}${formatBytesValue(Math.abs(bytes), locale)}`;
}

export function formatSummaryGrowth(bytes: number, locale: Locale): string {
  if (bytes === 0) return "0 GB";
  return signedBytes(bytes, locale);
}

export function formatListGrowth(growth: GrowthDisplay, locale: Locale, copy: Copy): string {
  if (growth.isNew) return copy.common.new;
  if (growth.deltaBytes === null) return copy.common.unavailable;
  if (growth.deltaBytes === 0) return "0";
  return signedBytes(growth.deltaBytes, locale);
}

export function formatDetailGrowth(growth: GrowthDisplay, locale: Locale, copy: Copy): string {
  if (growth.deltaBytes === null && !growth.isNew) return copy.common.unavailable;
  if (growth.isNew && growth.deltaBytes !== null) {
    return `${formatBytesValue(growth.deltaBytes, locale)} (${copy.common.new})`;
  }
  if (growth.deltaBytes === 0) return "0 GB";
  if (growth.deltaBytes === null) return copy.common.unavailable;
  return signedBytes(growth.deltaBytes, locale);
}

export function formatFullEstimate(
  estimate: { days: number; months: number },
  copy: Copy,
): string {
  if (estimate.days < 30) {
    return fill(copy.summary.fullEstimateDays, { n: estimate.days });
  }
  return fill(copy.summary.fullEstimateMonths, { n: estimate.months });
}

export interface LastSeenInput {
  at: number | null;
  observedSince: number;
  firstSeenAt: number;
  connectionObservedSince: number | null;
  now: number;
  observedUntil?: number;
  activityAvailable?: boolean;
}

function formatAgeOf(at: number, now: number, copy: Copy): string {
  const days = Math.max(0, Math.floor((now - at) / DAY_MS));
  if (days < 1) return copy.time.today;
  if (days === 1) return copy.time.yesterday;
  return fill(copy.time.daysAgo, { n: days });
}

export function formatLastSeen(
  input: LastSeenInput,
  copy: Copy,
  short: boolean,
): string {
  if (input.activityAvailable === false) {
    if (input.at === null) return copy.common.unavailable;
    return fill(copy.time.oldRecord, {
      when: formatAgeOf(input.at, input.now, copy),
    });
  }
  if (input.at !== null) {
    return formatAgeOf(input.at, input.now, copy);
  }

  const observedDays = Math.max(
    0,
    Math.floor(((input.observedUntil ?? input.now) - input.observedSince) / DAY_MS),
  );
  const sinceStart =
    input.connectionObservedSince !== null &&
    input.firstSeenAt <= input.connectionObservedSince;
  if (sinceStart && observedDays >= 1) {
    const template =
      observedDays === 1
        ? copy.time.moreThanDaysAgoOne
        : copy.time.moreThanDaysAgo;
    return fill(template, { n: observedDays });
  }
  return short ? "-" : copy.common.unavailable;
}

export function formatAttentionInvolved(
  item: AttentionItem,
  locale: Locale,
  copy: Copy,
): string {
  if (item.involvedBasis === "growth") {
    const sign = item.involvedBytes > 0 ? "+" : "";
    return fill(copy.attention.growthInvolved, {
      bytes: `${sign}${formatBytesValue(item.involvedBytes, locale)}`,
    });
  }
  return formatBytesValue(item.involvedBytes, locale);
}

export function topGrowingFastBytes(items: AttentionItem[]): number | null {
  let top: number | null = null;
  for (const item of items) {
    if (!item.reasons.includes("growingFast")) continue;
    const delta = item.growth.deltaBytes;
    if (delta === null || delta <= 0) continue;
    if (top === null || delta > top) top = delta;
  }
  return top;
}

export function formatAttentionNotAssessed(n: number, copy: Copy): string {
  return fill(n === 1 ? copy.attention.notAssessedOne : copy.attention.notAssessed, { n });
}

export function attentionReasonLines(
  item: AttentionItem,
  topGrowthBytes: number | null,
  copy: Copy,
): string[] {
  const lines: string[] = [];
  if (item.reasons.includes("noReads")) {
    if (item.status.reference === "lastRead") {
      const template =
        item.status.ageDays === 1
          ? copy.attention.noReadsReasonOne
          : copy.attention.noReadsReason;
      lines.push(fill(template, { days: item.status.ageDays }));
    } else {
      const template =
        item.status.ageDays === 1
          ? copy.attention.noReadsObservedOne
          : copy.attention.noReadsObserved;
      lines.push(fill(template, { days: item.status.ageDays }));
    }
  }
  if (item.reasons.includes("growingFast")) {
    const delta = item.growth.deltaBytes ?? item.involvedBytes;
    lines.push(
      topGrowthBytes !== null && delta >= topGrowthBytes
        ? copy.attention.growingFastest
        : copy.status.growingFast,
    );
  }
  if (item.reasons.includes("noReads") && item.stillWritten === true) {
    lines.push(copy.attention.stillWritten);
  }
  return lines;
}

export function attentionEvidenceLines(
  item: AttentionItem,
  snapshotTakenAt: number,
  connectionObservedSince: number | null,
  copy: Copy,
  locale: Locale,
): string[] {
  const lines: string[] = [];
  const readWhen =
    item.activityAvailable !== false &&
    item.status.reference === "observed" &&
    item.lastReadAt !== null
      ? fill(
          item.status.ageDays === 1
            ? copy.time.moreThanDaysAgoOne
            : copy.time.moreThanDaysAgo,
          { n: item.status.ageDays },
        )
      : formatLastSeen(
          {
            at: item.lastReadAt,
            observedSince: item.observedSince,
            firstSeenAt: item.firstSeenAt,
            connectionObservedSince,
            now: snapshotTakenAt,
            observedUntil: snapshotTakenAt,
            activityAvailable: item.activityAvailable,
          },
          copy,
          false,
        );
  lines.push(fill(copy.attention.evidenceRead, { when: readWhen }));
  lines.push(
    item.activityAvailable === false
      ? copy.attention.evidenceObservedUnavailable
      : fill(
          item.observedDays === 1
            ? copy.attention.evidenceObservedOne
            : copy.attention.evidenceObserved,
          { n: item.observedDays },
        ),
  );
  if (item.reasons.includes("growingFast")) {
    const current = formatBytesValue(item.bytes, locale);
    if (item.growth.isNew) {
      lines.push(fill(copy.attention.evidenceGrowthNew, { current }));
    } else if (item.growth.baselineBytes !== null) {
      lines.push(
        fill(copy.attention.evidenceGrowthBaseline, {
          baseline: formatBytesValue(item.growth.baselineBytes, locale),
          current,
        }),
      );
    }
  }
  return lines;
}
