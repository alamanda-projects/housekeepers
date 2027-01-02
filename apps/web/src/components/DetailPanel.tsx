"use client";

import { useEffect, useState } from "react";
import type { Copy } from "@/lib/copy/types";
import type { Locale } from "@/lib/copy";
import type { ConnectionType } from "@/lib/config/config";
import type { OverviewTable, SnapshotInfo, TableSeriesPoint } from "@/lib/app-data";
import { fill, formatBytesValue, formatRowEstimate, formatTimestamp } from "@/lib/format";
import {
  formatDetailGrowth,
  formatLastSeen,
  statusCopy,
} from "@/lib/display";
import { DAY_MS } from "@/lib/history/status";

interface DetailPanelProps {
  table: OverviewTable | null;
  snapshot: SnapshotInfo | null;
  series: TableSeriesPoint[];
  now: number;
  connectionObservedSince: number | null;
  connectionType?: ConnectionType;
  onBack: () => void;
  copy: Copy;
  locale: Locale;
}

function chartDays(
  endMs: number,
  series: TableSeriesPoint[],
): Array<{ day: string; reads: number | null }> {
  const endDay = new Date(endMs).toISOString().slice(0, 10);
  const endDate = Date.parse(`${endDay}T00:00:00.000Z`);
  const byDay = new Map(series.map((point) => [point.day, point.readsDelta]));
  const days: Array<{ day: string; reads: number | null }> = [];
  for (let offset = 29; offset >= 0; offset -= 1) {
    const day = new Date(endDate - offset * DAY_MS).toISOString().slice(0, 10);
    const reads = byDay.has(day) ? byDay.get(day) ?? null : null;
    days.push({ day, reads });
  }
  return days;
}

export default function DetailPanel({
  table,
  snapshot,
  series,
  now,
  connectionObservedSince,
  connectionType = "postgres",
  onBack,
  copy,
  locale,
}: DetailPanelProps) {
  const isMysql = connectionType === "mysql";
  const [showSources, setShowSources] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    setCopyState("idle");
  }, [table?.id]);

  if (!table) {
    return <p className="text-sm text-[var(--muted-foreground)]">{copy.detail.hint}</p>;
  }

  const status = statusCopy(copy, table.status?.kind ?? "notEnoughData");
  const growth = table.growth ?? {
    deltaBytes: null,
    isNew: false,
    growingFast: false,
  };
  const warnings = snapshot?.warnings ?? [];
  const fullName = `${table.schema}.${table.name}`;
  const snapshotAt = snapshot?.takenAt ?? now;
  const activityAvailable = table.activityAvailable !== false;
  const lastRead = formatLastSeen(
    {
      at: table.lastReadAt,
      observedSince: table.observedSince,
      firstSeenAt: table.firstSeenAt,
      connectionObservedSince,
      now,
      observedUntil: snapshotAt,
      activityAvailable,
    },
    copy,
    false,
  );
  const lastWrite = formatLastSeen(
    {
      at: activityAvailable ? table.lastWriteAt : null,
      observedSince: table.observedSince,
      firstSeenAt: table.firstSeenAt,
      connectionObservedSince,
      now,
      observedUntil: snapshotAt,
      activityAvailable,
    },
    copy,
    false,
  );
  const growthValue = formatDetailGrowth(growth, locale, copy);
  const growthText =
    growth.deltaBytes === null && !growth.isNew
      ? growthValue
      : fill(copy.detail.growthWindow, { growth: growthValue });
  const observedDays = Math.max(
    0,
    Math.floor((snapshotAt - table.observedSince) / DAY_MS),
  );
  const statsResetAt = snapshot?.statsResetAt ?? null;
  const resetAfterStart =
    statsResetAt !== null && statsResetAt > table.observedSince;
  const resetDetected =
    table.reset ||
    (table.resetSeenAt !== null &&
      table.resetSeenAt !== undefined &&
      table.resetSeenAt > table.observedSince);
  const observedNote =
    table.activityAvailable === false
      ? copy.detail.observedUnavailable
      : resetAfterStart
        ? fill(copy.detail.observedDaysWithReset, {
            n: observedDays,
            when: formatTimestamp(statsResetAt as number),
          })
        : resetDetected
          ? fill(copy.detail.observedDaysResetUnknown, { n: observedDays })
          : fill(copy.detail.observedDays, { n: observedDays });
  const days = chartDays(snapshot?.takenAt ?? now, series);
  const maxReads = days.reduce(
    (max, point) => (point.reads !== null && point.reads > max ? point.reads : max),
    0,
  );

  const handleCopyName = async () => {
    try {
      if (
        typeof navigator === "undefined" ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== "function"
      ) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(fullName);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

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
        <dt className="text-[var(--muted-foreground)]">{copy.detail.growth}</dt>
        <dd>{growthText}</dd>
        <dt className="text-[var(--muted-foreground)]">{copy.detail.reads}</dt>
        <dd>{lastRead}</dd>
        <dt className="text-[var(--muted-foreground)]">{copy.detail.writes}</dt>
        <dd>{lastWrite}</dd>
      </dl>

      <section className="space-y-1">
        <h3 className="text-sm text-[var(--muted-foreground)]">{copy.detail.chartTitle}</h3>
        <div
          role="img"
          aria-label={copy.detail.chartTitle}
          data-reads-chart
          className="flex h-12 items-end gap-px border-b border-[var(--border)]"
        >
          {days.map((point) => {
            if (point.reads === null) {
              return (
                <span
                  key={point.day}
                  data-chart-day={point.day}
                  data-chart-missing="true"
                  className="block w-full"
                />
              );
            }
            const height =
              point.reads <= 0 || maxReads <= 0
                ? 2
                : Math.max(2, Math.round((point.reads / maxReads) * 44));
            return (
              <span
                key={point.day}
                data-chart-day={point.day}
                data-reads={point.reads}
                className="block w-full bg-current"
                style={{ height: `${height}px` }}
              />
            );
          })}
        </div>
      </section>

      <p className="text-xs text-[var(--muted-foreground)]">{observedNote}</p>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleCopyName()}
            className="border border-current px-2 py-1 text-sm"
          >
            {copy.detail.copyName}
          </button>
          <button
            type="button"
            aria-expanded={showSources}
            onClick={() => setShowSources((value) => !value)}
            className="border border-current px-2 py-1 text-sm"
          >
            {copy.detail.sourcesButton}
          </button>
        </div>
        {copyState === "copied" && (
          <p role="status" className="text-sm">
            {copy.detail.copied}
          </p>
        )}
        {copyState === "failed" && (
          <div role="status" className="space-y-1 text-sm">
            <p>{copy.detail.copyFailed}</p>
            <input
              readOnly
              value={fullName}
              aria-label={copy.detail.copyName}
              onFocus={(event) => event.currentTarget.select()}
              className="w-full border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs"
            />
          </div>
        )}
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
                    REPLICA_STATS:{" "}
                    {isMysql ? copy.detail.replicaWarningMysql : copy.detail.replicaWarning}
                  </p>
                )}
              </div>
            )}
            <p>
              <span className="font-medium">{copy.detail.units}: </span>
              {isMysql ? copy.detail.unitsMysql : copy.detail.unitsPostgres}
            </p>
            <p>
              <span className="font-medium">{copy.detail.views}: </span>
              {isMysql ? copy.detail.viewsListMysql : copy.detail.viewsList}
            </p>
            <p>
              <span className="font-medium">{copy.detail.columns}: </span>
              {isMysql ? copy.detail.columnsListMysql : copy.detail.columnsList}
            </p>
            <div>
              <p className="font-medium">{copy.detail.caveats}</p>
              <ul className="list-disc pl-4">
                <li>{isMysql ? copy.detail.caveatSizeMysql : copy.detail.caveatSize}</li>
                <li>{isMysql ? copy.detail.caveatRowsMysql : copy.detail.caveatRows}</li>
                <li>{isMysql ? copy.detail.caveatReadsMysql : copy.detail.caveatReads}</li>
                {isMysql && <li>{copy.detail.caveatSystemMysql}</li>}
              </ul>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
