"use client";

import { useState } from "react";
import type { Copy } from "@/lib/copy/types";
import type { Locale } from "@/lib/copy";
import type { OverviewTable, SnapshotInfo } from "@/lib/app-data";
import { fill, formatBytesValue, formatRowEstimate, formatTimestamp } from "@/lib/format";

interface DetailPanelProps {
  table: OverviewTable | null;
  snapshot: SnapshotInfo | null;
  onBack: () => void;
  copy: Copy;
  locale: Locale;
}

export default function DetailPanel({
  table,
  snapshot,
  onBack,
  copy,
  locale,
}: DetailPanelProps) {
  const [showSources, setShowSources] = useState(false);

  if (!table) {
    return <p className="text-sm text-[var(--muted-foreground)]">{copy.detail.hint}</p>;
  }

  const status = copy.status.notEnoughData;
  const warnings = snapshot?.warnings ?? [];

  return (
    <div className="flex flex-col gap-4">
      <button
        type="button"
        onClick={onBack}
        className="self-start border border-current px-2 py-1 text-sm"
      >
        {copy.detail.back}
      </button>

      <div>
        <h2 className="break-all text-base font-semibold">
          {table.schema}.{table.name}
        </h2>
        <p className="mt-1 text-sm">
          {status.symbol} {status.label}
        </p>
      </div>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-[var(--muted-foreground)]">{copy.detail.size}</dt>
        <dd>
          <div>{formatBytesValue(table.bytes, locale)}</div>
          <div className="text-[var(--muted-foreground)]">
            {fill(copy.detail.dataIndex, {
              data: formatBytesValue(table.dataBytes, locale),
              index: formatBytesValue(table.indexBytes, locale),
            })}
          </div>
        </dd>
        <dt className="text-[var(--muted-foreground)]">{copy.detail.rows}</dt>
        <dd>
          {formatRowEstimate(
            table.rowEstimate,
            copy.detail,
            copy.common.unavailable,
            locale,
          )}
        </dd>
      </dl>

      <div>
        <button
          type="button"
          aria-expanded={showSources}
          onClick={() => setShowSources((value) => !value)}
          className="border border-current px-2 py-1 text-sm"
        >
          {copy.detail.sourcesButton}
        </button>
        {showSources && (
          <section className="mt-2 space-y-2 border border-[var(--border)] p-2 text-xs">
            <h3 className="font-semibold">{copy.detail.sourcesTitle}</h3>
            <p>
              <span className="font-medium">{copy.detail.snapshotTime}: </span>
              {snapshot
                ? formatTimestamp(snapshot.takenAt)
                : copy.common.unavailable}
            </p>
            <p>
              <span className="font-medium">{copy.detail.statsReset}: </span>
              {snapshot?.statsResetAt !== null && snapshot?.statsResetAt !== undefined
                ? formatTimestamp(snapshot.statsResetAt)
                : copy.detail.neverReset}
            </p>
            {warnings.length > 0 && (
              <div>
                <p className="font-medium">{copy.detail.warnings}</p>
                {warnings.includes("REPLICA_STATS") && (
                  <p>
                    REPLICA_STATS: {copy.detail.replicaWarning}
                  </p>
                )}
              </div>
            )}
            <p>
              <span className="font-medium">{copy.detail.views}: </span>
              {copy.detail.viewsList}
            </p>
            <p>
              <span className="font-medium">{copy.detail.columns}: </span>
              {copy.detail.columnsList}
            </p>
            <div>
              <p className="font-medium">{copy.detail.caveats}</p>
              <ul className="list-disc pl-4">
                <li>{copy.detail.caveatSize}</li>
                <li>{copy.detail.caveatRows}</li>
                <li>{copy.detail.caveatReads}</li>
              </ul>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
