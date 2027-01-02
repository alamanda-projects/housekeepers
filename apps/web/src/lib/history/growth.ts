import { DAY_MS } from "./status";

export interface DailySizePoint {
  day: string;
  lastSizeBytes: number;
}

export interface DailyUsedPoint {
  day: string;
  usedBytes: number;
}

export interface GrowthInput {
  currentBytes: number;
  firstSeenAt: number;
  connectionObservedSince: number;
  daily: DailySizePoint[];
}

export interface GrowthResult {
  /** Size change over 30 days, or null when the connection has not been observed 30 days. */
  deltaBytes: number | null;
  baselineBytes: number | null;
  isNew: boolean;
  growingFast: boolean;
}

function dayToMs(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`);
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** A 30-day baseline must be 23 to 37 days old; older or newer days are not comparable. */
const BASELINE_WINDOW_DAYS = 7;

/** Nearest daily point to 30 days before now within the baseline window; ties prefer the earlier day. */
export function nearestDayAgo(
  points: Array<{ day: string; value: number }>,
  now: number,
  daysAgo: number,
): { day: string; value: number; distanceDays: number } | null {
  if (points.length === 0) return null;
  const todayMs = dayToMs(utcDay(now));
  let best: { day: string; value: number; distanceDays: number } | null = null;
  for (const point of points) {
    const ms = dayToMs(point.day);
    if (!Number.isFinite(ms) || ms > todayMs) continue;
    const ageDays = Math.round((todayMs - ms) / DAY_MS);
    if (
      ageDays < daysAgo - BASELINE_WINDOW_DAYS ||
      ageDays > daysAgo + BASELINE_WINDOW_DAYS
    ) {
      continue;
    }
    const distanceDays = Math.abs(ageDays - daysAgo);
    if (
      best === null ||
      distanceDays < best.distanceDays ||
      (distanceDays === best.distanceDays && point.day < best.day)
    ) {
      best = { day: point.day, value: point.value, distanceDays };
    }
  }
  return best;
}

/** Whether the connection has been observed long enough to assess 30-day growth. */
export function canAssessGrowth(
  now: number,
  connectionObservedSince: number | null,
): boolean {
  return (
    connectionObservedSince !== null &&
    now - connectionObservedSince >= 30 * DAY_MS
  );
}

/** Table growth over 30 days and the growing-fast rule (02 §6, data emas D5). */
export function computeGrowth(
  input: GrowthInput,
  now: number,
  minSizeBytes: number,
): GrowthResult {
  if (!canAssessGrowth(now, input.connectionObservedSince)) {
    return { deltaBytes: null, baselineBytes: null, isNew: false, growingFast: false };
  }

  const periodStart = now - 30 * DAY_MS;
  if (input.firstSeenAt > periodStart) {
    const deltaBytes = input.currentBytes;
    const growingFast =
      deltaBytes > 0 && deltaBytes >= Math.max(minSizeBytes, 0);
    return { deltaBytes, baselineBytes: 0, isNew: true, growingFast };
  }

  const points = input.daily
    .filter((point) => dayToMs(point.day) <= dayToMs(utcDay(now)))
    .map((point) => ({ day: point.day, value: point.lastSizeBytes }));
  const nearest = nearestDayAgo(points, now, 30);
  if (!nearest) {
    return { deltaBytes: null, baselineBytes: null, isNew: false, growingFast: false };
  }

  const deltaBytes = input.currentBytes - nearest.value;
  const threshold = Math.max(minSizeBytes, nearest.value * 0.1);
  const growingFast = deltaBytes > 0 && deltaBytes >= threshold;
  return {
    deltaBytes,
    baselineBytes: nearest.value,
    isNew: false,
    growingFast,
  };
}

/** Connection used-size growth over 30 days, or null when unavailable (data emas D4). */
export function computeUsedGrowth30(
  history: DailyUsedPoint[],
  currentUsedBytes: number,
  connectionObservedSince: number,
  now: number,
): number | null {
  if (!canAssessGrowth(now, connectionObservedSince)) return null;
  const points = history.map((point) => ({ day: point.day, value: point.usedBytes }));
  const nearest = nearestDayAgo(points, now, 30);
  if (!nearest) return null;
  return currentUsedBytes - nearest.value;
}
