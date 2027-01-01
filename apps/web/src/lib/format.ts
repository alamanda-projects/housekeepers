import type { Copy } from "./copy/types";
import type { Locale } from "./copy";

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : String(value);
  });
}

function decimal(value: number, locale: Locale): string {
  if (value >= 10) return String(Math.round(value));
  const rounded = Math.round(value * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return locale === "id" ? text.replace(".", ",") : text;
}

/** Formats bytes using 1000-based units and decimal display rules (05 §Satuan). */
export function formatBytesValue(bytes: number, locale: Locale): string {
  const abs = Math.abs(bytes);
  // GB is preferred down to 0.1 GB so 600 MB shows as "0,6 GB" (D5/07).
  if (abs >= 1_000_000_000_000) return `${decimal(bytes / 1_000_000_000_000, locale)} TB`;
  if (abs >= 100_000_000) return `${decimal(bytes / 1_000_000_000, locale)} GB`;
  if (abs >= 1_000_000) return `${decimal(bytes / 1_000_000, locale)} MB`;
  if (abs >= 1_000) return `${decimal(bytes / 1_000, locale)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatBytes(
  bytes: number | null,
  locale: Locale,
  unavailable: string,
): string {
  if (bytes === null) return unavailable;
  return formatBytesValue(bytes, locale);
}

export function formatAge(diffMs: number, time: Copy["time"]): string {
  const ms = Math.max(0, diffMs);
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return time.justNow;
  if (minutes < 60) return fill(time.minutesAgo, { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return fill(time.hoursAgo, { n: hours });
  const days = Math.floor(hours / 24);
  return fill(time.daysAgo, { n: days });
}

export function formatRowEstimate(
  rows: number | null,
  detail: Copy["detail"],
  unavailable: string,
  locale: Locale,
): string {
  if (rows === null) return unavailable;
  const abs = Math.abs(rows);
  const units: Array<[number, string]> = [
    [1_000_000_000_000, detail.rowUnits.trillion],
    [1_000_000_000, detail.rowUnits.billion],
    [1_000_000, detail.rowUnits.million],
    [1_000, detail.rowUnits.thousand],
  ];
  for (const [size, unit] of units) {
    if (abs >= size) {
      const value = rows / size;
      const n = decimal(value, locale);
      return `${fill(detail.rowApprox, { n })} ${unit}`;
    }
  }
  return fill(detail.rowApprox, { n: Math.round(rows) });
}

export function formatTimestamp(epochMs: number): string {
  return `${new Date(epochMs).toISOString().replace("T", " ").slice(0, 16)} UTC`;
}
