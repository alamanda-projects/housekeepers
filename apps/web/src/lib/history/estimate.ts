import { DAY_MS } from "./status";
import type { DailyUsedPoint } from "./growth";

export interface FullEstimateInput {
  history: DailyUsedPoint[];
  currentUsedBytes: number;
  /** Empty space in bytes; null when capacity is unknown. */
  emptyBytes: number | null;
}

export interface FullEstimateResult {
  days: number;
  months: number;
  rangeDays: number;
}

const MAX_ESTIMATE_DAYS = 5 * 365;

function dayToMs(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`);
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Time until full from average daily used growth over 14..30 days (02 §6, D4). */
export function computeFullEstimate(
  input: FullEstimateInput,
  now: number,
): FullEstimateResult | null {
  if (input.emptyBytes === null) return null;
  if (input.emptyBytes < 0) return null;

  const todayMs = dayToMs(utcDay(now));
  let chosen: { day: string; usedBytes: number; ageDays: number } | null = null;
  for (const point of input.history) {
    const ms = dayToMs(point.day);
    if (!Number.isFinite(ms)) continue;
    const ageDays = Math.round((todayMs - ms) / DAY_MS);
    if (ageDays < 14 || ageDays > 30) continue;
    if (chosen === null || ageDays > chosen.ageDays) {
      chosen = { day: point.day, usedBytes: point.usedBytes, ageDays };
    }
  }
  if (!chosen) return null;

  const growthPerDay = (input.currentUsedBytes - chosen.usedBytes) / chosen.ageDays;
  if (growthPerDay <= 0) return null;

  const daysToFull = input.emptyBytes / growthPerDay;
  if (!Number.isFinite(daysToFull) || daysToFull > MAX_ESTIMATE_DAYS) return null;
  const days = Math.floor(daysToFull);
  const months = Math.round(days / 30);
  return { days, months, rangeDays: chosen.ageDays };
}
