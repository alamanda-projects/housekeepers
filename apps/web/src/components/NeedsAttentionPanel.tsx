"use client";

import type { Copy } from "@/lib/copy/types";
import type { Locale } from "@/lib/copy";
import type { AttentionItem } from "@/lib/history/attention";
import { fill } from "@/lib/format";
import { canAssessGrowth } from "@/lib/history/growth";
import {
  attentionEvidenceLines,
  attentionReasonLines,
  formatAttentionInvolved,
  topGrowingFastBytes,
} from "@/lib/display";

const PANEL_LIMIT = 5;

interface NeedsAttentionPanelProps {
  items: AttentionItem[];
  unassessedCount: number;
  snapshotTakenAt: number;
  connectionObservedSince: number | null;
  onSelectTable: (id: number) => void;
  onShowAll: () => void;
  copy: Copy;
  locale: Locale;
}

export default function NeedsAttentionPanel({
  items,
  unassessedCount,
  snapshotTakenAt,
  connectionObservedSince,
  onSelectTable,
  onShowAll,
  copy,
  locale,
}: NeedsAttentionPanelProps) {
  const top = items.slice(0, PANEL_LIMIT);
  const topGrowthBytes = topGrowingFastBytes(items);
  const growthAssessable = canAssessGrowth(snapshotTakenAt, connectionObservedSince);
  return (
    <section aria-labelledby="needs-attention-title" data-needs-attention>
      <h2 id="needs-attention-title" className="text-sm font-semibold uppercase tracking-wide">
        {copy.attention.title}
      </h2>
      {items.length === 0 ? (
        <p className="mt-2 text-sm">{copy.attention.empty}</p>
      ) : (
        <ol className="mt-2 space-y-2">
          {top.map((item, index) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onSelectTable(item.id)}
                data-attention-item={item.id}
                data-table-id={item.id}
                data-involved-bytes={item.involvedBytes}
                className="w-full border border-[var(--border)] px-2 py-1 text-left text-sm hover:bg-[var(--muted)]"
              >
                <span className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">
                    {index + 1}. {item.schema}.{item.name}
                  </span>
                  <span className="tabular-nums">
                    {formatAttentionInvolved(item, locale, copy)}
                  </span>
                </span>
                {attentionReasonLines(item, topGrowthBytes, copy).map((line, lineIndex) => (
                  <span key={`reason:${lineIndex}`} className="mt-0.5 block text-sm">
                    {line}
                  </span>
                ))}
                {attentionEvidenceLines(
                  item,
                  snapshotTakenAt,
                  connectionObservedSince,
                  copy,
                  locale,
                ).map((line, lineIndex) => (
                  <span
                    key={`evidence:${lineIndex}`}
                    className="block text-xs text-[var(--muted-foreground)]"
                  >
                    {line}
                  </span>
                ))}
              </button>
            </li>
          ))}
        </ol>
      )}
      {unassessedCount > 0 && (
        <p className="mt-2 text-xs text-[var(--muted-foreground)]">
          {fill(copy.attention.notAssessed, { n: unassessedCount })}
        </p>
      )}
      {!growthAssessable && (
        <p
          data-growth-not-assessed
          className="mt-2 text-xs text-[var(--muted-foreground)]"
        >
          {copy.attention.growthNotAssessed}
        </p>
      )}
      {items.length > 0 && (
        <button
          type="button"
          onClick={onShowAll}
          className="mt-3 border border-current px-2 py-1 text-sm"
        >
          {copy.attention.showAll}
        </button>
      )}
    </section>
  );
}
