"use client";

import type { MouseEvent } from "react";
import type { Copy } from "@/lib/copy/types";
import type { Locale } from "@/lib/copy";
import type { OverviewTable } from "@/lib/app-data";
import { fill, formatBytesValue } from "@/lib/format";
import {
  formatLastSeen,
  formatListGrowth,
  statusCopy,
} from "@/lib/display";

export type SortKey = "size-desc" | "size-asc" | "name-asc" | "name-desc";

interface ListViewProps {
  tables: OverviewTable[];
  selectedTableId: number | null;
  query: string;
  sort: SortKey;
  schemaFilter: string | null;
  now: number;
  snapshotAt: number;
  connectionObservedSince: number | null;
  onClearSchemaFilter: () => void;
  onQuery: (value: string) => void;
  onSort: (sort: SortKey) => void;
  onSelectTable: (id: number) => void;
  hrefForTable: (id: number) => string;
  copy: Copy;
  locale: Locale;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function filteredAndSorted(
  tables: OverviewTable[],
  query: string,
  sort: SortKey,
  schemaFilter: string | null,
): OverviewTable[] {
  const needle = query.trim().toLowerCase();
  const scoped = schemaFilter
    ? tables.filter((table) => table.schema === schemaFilter)
    : tables;
  const filtered =
    needle.length === 0
      ? [...scoped]
      : scoped.filter((table) => {
          const full = `${table.schema}.${table.name}`.toLowerCase();
          return full.includes(needle);
        });
  filtered.sort((a, b) => {
    if (sort === "name-asc" || sort === "name-desc") {
      const cmp =
        compareText(a.schema, b.schema) ||
        compareText(a.name, b.name) ||
        a.id - b.id;
      return sort === "name-asc" ? cmp : -cmp;
    }
    const cmp =
      a.bytes - b.bytes ||
      compareText(a.schema, b.schema) ||
      compareText(a.name, b.name) ||
      a.id - b.id;
    return sort === "size-asc" ? cmp : -cmp;
  });
  return filtered;
}

export default function ListView({
  tables,
  selectedTableId,
  query,
  sort,
  schemaFilter,
  now,
  snapshotAt,
  connectionObservedSince,
  onClearSchemaFilter,
  onQuery,
  onSort,
  onSelectTable,
  hrefForTable,
  copy,
  locale,
}: ListViewProps) {
  const rows = filteredAndSorted(tables, query, sort, schemaFilter);
  const totalInScope = schemaFilter
    ? tables.filter((table) => table.schema === schemaFilter).length
    : tables.length;

  const activate = (event: MouseEvent<HTMLAnchorElement>, id: number) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onSelectTable(id);
  };

  const toggleSort = (kind: "name" | "size") => {
    if (kind === "size") {
      onSort(sort === "size-desc" ? "size-asc" : "size-desc");
    } else {
      onSort(sort === "name-asc" ? "name-desc" : "name-asc");
    }
  };

  const ariaSort = (kind: "name" | "size"): "ascending" | "descending" | "none" => {
    if (kind === "size" && sort === "size-desc") return "descending";
    if (kind === "size" && sort === "size-asc") return "ascending";
    if (kind === "name" && sort === "name-asc") return "ascending";
    if (kind === "name" && sort === "name-desc") return "descending";
    return "none";
  };

  const indicator = (kind: "name" | "size") => {
    const value = ariaSort(kind);
    if (value === "none") return "";
    return value === "ascending" ? " ↑" : " ↓";
  };

  return (
    <div>
      {schemaFilter && (
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <span>{fill(copy.list.schemaFilter, { schema: schemaFilter })}</span>
          <button
            type="button"
            onClick={onClearSchemaFilter}
            className="border border-current px-2 py-0.5 text-sm"
          >
            {copy.map.allSchemas}
          </button>
        </div>
      )}
      <div className="mb-2">
        <input
          type="search"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder={copy.list.searchPlaceholder}
          aria-label={copy.list.searchPlaceholder}
          className="w-full max-w-sm border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-sm"
        />
      </div>
      <div className="overflow-x-auto border border-[var(--border)]">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--border)]">
              <th
                scope="col"
                aria-sort={ariaSort("name")}
                className="px-2 py-2 font-semibold"
              >
                <button
                  type="button"
                  onClick={() => toggleSort("name")}
                  aria-label={copy.list.sortByTable}
                  className="flex items-center gap-1"
                >
                  {copy.list.tableHeader}
                  <span aria-hidden="true">{indicator("name")}</span>
                </button>
              </th>
              <th
                scope="col"
                aria-sort={ariaSort("size")}
                className="px-2 py-2 text-right font-semibold"
              >
                <button
                  type="button"
                  onClick={() => toggleSort("size")}
                  aria-label={copy.list.sortBySize}
                  className="inline-flex items-center gap-1"
                >
                  {copy.list.sizeHeader}
                  <span aria-hidden="true">{indicator("size")}</span>
                </button>
              </th>
              <th scope="col" className="px-2 py-2 text-right font-semibold">
                {copy.list.growthHeader}
              </th>
              <th scope="col" className="px-2 py-2 font-semibold">
                {copy.list.readsHeader}
              </th>
              <th scope="col" className="px-2 py-2 font-semibold">
                {copy.list.writesHeader}
              </th>
              <th scope="col" className="px-2 py-2 font-semibold">
                {copy.list.statusHeader}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((table) => {
              const selected = table.id === selectedTableId;
              const status = statusCopy(copy, table.status?.kind ?? "notEnoughData");
              const growth = table.growth ?? {
                deltaBytes: null,
                isNew: false,
                growingFast: false,
              };
              const lastRead = formatLastSeen(
                {
                  at: table.lastReadAt,
                  observedSince: table.observedSince,
                  firstSeenAt: table.firstSeenAt,
                  connectionObservedSince,
                  now,
                  observedUntil: snapshotAt,
                },
                copy,
                true,
              );
              const lastWrite = formatLastSeen(
                {
                  at: table.lastWriteAt,
                  observedSince: table.observedSince,
                  firstSeenAt: table.firstSeenAt,
                  connectionObservedSince,
                  now,
                  observedUntil: snapshotAt,
                },
                copy,
                true,
              );
              return (
                <tr
                  key={table.id}
                  onClick={() => onSelectTable(table.id)}
                  className={`cursor-pointer border-b border-[var(--border)] ${
                    selected ? "bg-[var(--muted)]" : ""
                  }`}
                >
                  <td className="px-2 py-1">
                    <a
                      data-table-id={table.id}
                      href={hrefForTable(table.id)}
                      onClick={(event) => activate(event, table.id)}
                      className="underline-offset-2 hover:underline"
                    >
                      {table.schema}.{table.name}
                    </a>
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">
                    {formatBytesValue(table.bytes, locale)}
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums whitespace-nowrap">
                    {formatListGrowth(growth, locale, copy)}
                  </td>
                  <td className="px-2 py-1 whitespace-nowrap">{lastRead}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{lastWrite}</td>
                  <td className="px-2 py-1 whitespace-nowrap">
                    {status.symbol} {status.label}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-[var(--muted-foreground)]">
        {rows.length === 0
          ? copy.list.noMatches
          : copy.list.showing
              .replace("{shown}", String(rows.length))
              .replace("{total}", String(totalInScope))}
      </p>
    </div>
  );
}
