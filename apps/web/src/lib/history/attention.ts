import { DAY_MS, type StatusResult } from "./status";
import type { GrowthResult } from "./growth";

export type AttentionReason = "noReads" | "growingFast";

export type AttentionFilter = "all" | "noReads" | "growingFast";

export interface AttentionRules {
  idleDays: number;
  minSizeBytes: number;
}

export interface AttentionTableInput {
  id: number;
  schema: string;
  name: string;
  bytes: number;
  status: StatusResult;
  growth: GrowthResult;
  lastReadAt: number | null;
  lastReadSource: "source" | "delta" | null;
  lastWriteAt: number | null;
  observedSince: number;
  firstSeenAt: number;
  activityAvailable?: boolean;
}

export interface AttentionItem {
  id: number;
  schema: string;
  name: string;
  bytes: number;
  reasons: AttentionReason[];
  /** Bytes used for ordering and display: size for noReads, growth for growingFast, the larger if both. */
  involvedBytes: number;
  involvedBasis: "size" | "growth";
  status: StatusResult;
  growth: GrowthResult;
  lastReadAt: number | null;
  lastReadSource: "source" | "delta" | null;
  lastWriteAt: number | null;
  observedSince: number;
  firstSeenAt: number;
  observedDays: number;
  /** true when the last write was seen less than idle_days before the snapshot; null when unknown. */
  stillWritten: boolean | null;
  activityAvailable?: boolean;
}

export interface AttentionResult {
  items: AttentionItem[];
  /** Tables whose status could not be assessed because observation is still too short. */
  unassessedCount: number;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * "Perlu perhatian" rule from 02 §6: union of noReads tables at or above
 * min_size and growing-fast tables, sorted by involved bytes (size or growth),
 * ties by schema then name. A table matching both appears once with both
 * reasons and the larger byte figure. Ages follow the last successful snapshot.
 */
export function computeNeedsAttention(
  tables: AttentionTableInput[],
  now: number,
  rules: AttentionRules,
): AttentionResult {
  const items: AttentionItem[] = [];
  let unassessedCount = 0;

  for (const table of tables) {
    if (table.status.kind === "notEnoughData") unassessedCount += 1;

    const reasons: AttentionReason[] = [];
    const noReads =
      table.status.kind === "noReads" && table.bytes >= rules.minSizeBytes;
    const growthBytes = table.growth.deltaBytes;
    const growingFast =
      table.growth.growingFast && growthBytes !== null && growthBytes > 0;

    if (noReads) reasons.push("noReads");
    if (growingFast) reasons.push("growingFast");
    if (reasons.length === 0) continue;

    let involvedBytes: number;
    let involvedBasis: "size" | "growth";
    if (noReads && growingFast) {
      if ((growthBytes as number) > table.bytes) {
        involvedBytes = growthBytes as number;
        involvedBasis = "growth";
      } else {
        involvedBytes = table.bytes;
        involvedBasis = "size";
      }
    } else if (noReads) {
      involvedBytes = table.bytes;
      involvedBasis = "size";
    } else {
      involvedBytes = growthBytes as number;
      involvedBasis = "growth";
    }

    const activityAvailable = table.activityAvailable !== false;
    const stillWritten =
      !activityAvailable || table.lastWriteAt === null
        ? null
        : now - table.lastWriteAt < rules.idleDays * DAY_MS;
    const observedDays = Math.max(
      0,
      Math.floor((now - table.observedSince) / DAY_MS),
    );

    items.push({
      id: table.id,
      schema: table.schema,
      name: table.name,
      bytes: table.bytes,
      reasons,
      involvedBytes,
      involvedBasis,
      status: table.status,
      growth: table.growth,
      lastReadAt: table.lastReadAt,
      lastReadSource: table.lastReadSource,
      lastWriteAt: table.lastWriteAt,
      observedSince: table.observedSince,
      firstSeenAt: table.firstSeenAt,
      observedDays,
      stillWritten,
      activityAvailable,
    });
  }

  items.sort(
    (a, b) =>
      b.involvedBytes - a.involvedBytes ||
      compareText(a.schema, b.schema) ||
      compareText(a.name, b.name) ||
      a.id - b.id,
  );

  return { items, unassessedCount };
}

export function parseAttentionFilter(raw: unknown): AttentionFilter {
  if (raw === "noReads" || raw === "growingFast") return raw;
  return "all";
}

export function matchesAttentionFilter(
  table: { status?: StatusResult; growth?: GrowthResult },
  filter: AttentionFilter,
): boolean {
  if (filter === "noReads") return table.status?.kind === "noReads";
  if (filter === "growingFast") return table.growth?.growingFast === true;
  return true;
}

export function countAttentionFilter(
  tables: Array<{ status?: StatusResult; growth?: GrowthResult }>,
  filter: AttentionFilter,
): number {
  if (filter === "all") return tables.length;
  return tables.filter((table) => matchesAttentionFilter(table, filter)).length;
}
