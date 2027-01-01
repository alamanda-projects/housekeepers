"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Copy } from "@/lib/copy/types";
import type { Locale } from "@/lib/copy";
import type { OuterBox } from "@/lib/capacity/outerBox";
import type { OverviewTable } from "@/lib/app-data";
import type { AttentionFilter } from "@/lib/history/attention";
import { matchesAttentionFilter } from "@/lib/history/attention";
import {
  buildMapLayout,
  MAP_MIN_FONT_PX,
  mapLineHeight,
  type BoxRect,
  type TableOrOtherBox,
} from "@/lib/map/layout";
import {
  approxTextMeasurer,
  createCanvasTextMeasurer,
  type TextMeasurer,
} from "@/lib/map/measure";
import { fill, formatBytesValue } from "@/lib/format";
import { statusCopy } from "@/lib/display";

const DEFAULT_WIDTH = 1000;
const DEFAULT_HEIGHT = 600;
/** Padding lives on an inner element (px-1 / py-1) so the box itself keeps its exact layout size. */
const BOX_PADDING_X = 8;
const BOX_PADDING_Y = 8;
const BOX_PADDING_TOP = 4;
const NAME_WEIGHT = 500;
const TEXT_WEIGHT = 400;

interface MapViewProps {
  tables: OverviewTable[];
  box: OuterBox;
  zoomSchema: string | null;
  selectedTableId: number | null;
  filter: AttentionFilter;
  onSelectTable: (id: number) => void;
  onZoomSchema: (schema: string) => void;
  onOpenSchemaList: (schema: string) => void;
  onClearZoom: () => void;
  copy: Copy;
  locale: Locale;
}

function rectStyle(rect: BoxRect, width: number, height: number): React.CSSProperties {
  const safeWidth = width > 0 ? width : 1;
  const safeHeight = height > 0 ? height : 1;
  return {
    left: `${(rect.x / safeWidth) * 100}%`,
    top: `${(rect.y / safeHeight) * 100}%`,
    width: `${(rect.width / safeWidth) * 100}%`,
    height: `${(rect.height / safeHeight) * 100}%`,
  };
}

function contentSize(box: BoxRect & { insetTop: number }): { width: number; height: number } {
  return {
    width: Math.max(0, box.width - BOX_PADDING_X),
    height: Math.max(0, box.height - BOX_PADDING_Y - box.insetTop),
  };
}

function fontSizesFor(box: BoxRect): { name: number; size: number; status: number } {
  if (box.width >= 120 && box.height >= 70) return { name: 16, size: 14, status: 12 };
  if (box.width >= 70 && box.height >= 44) return { name: 14, size: 12, status: 12 };
  return { name: MAP_MIN_FONT_PX, size: MAP_MIN_FONT_PX, status: MAP_MIN_FONT_PX };
}

function pickFont(
  measure: TextMeasurer,
  text: string,
  wanted: number,
  contentWidth: number,
  weight: number,
): number | null {
  const candidates = [...new Set([wanted, 14, MAP_MIN_FONT_PX])]
    .filter((value) => value <= wanted && value >= MAP_MIN_FONT_PX)
    .sort((a, b) => b - a);
  for (const candidate of candidates) {
    if (measure(text, candidate, weight) <= contentWidth - 0.5) return candidate;
  }
  return null;
}

export default function MapView({
  tables,
  box,
  zoomSchema,
  selectedTableId,
  filter,
  onSelectTable,
  onZoomSchema,
  onOpenSchemaList,
  onClearZoom,
  copy,
  locale,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const resetRef = useRef<HTMLButtonElement>(null);
  const previousZoomRef = useRef<string | null>(zoomSchema);
  const [size, setSize] = useState({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
  const [measurement, setMeasurement] = useState<{ measure: TextMeasurer; ready: boolean }>({
    measure: approxTextMeasurer,
    ready: false,
  });

  useEffect(() => {
    const measure = createCanvasTextMeasurer() ?? approxTextMeasurer;
    setMeasurement({ measure, ready: true });
  }, []);

  const measure = measurement.measure;

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      setSize((previous) => {
        if (
          Math.abs(previous.width - rect.width) < 0.5 &&
          Math.abs(previous.height - rect.height) < 0.5
        ) {
          return previous;
        }
        return { width: rect.width, height: rect.height };
      });
    };
    update();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const layout = useMemo(() => {
    if (zoomSchema) {
      const scoped = tables.filter((table) => table.schema === zoomSchema);
      const bytes = scoped.reduce((sum, table) => sum + table.bytes, 0);
      return buildMapLayout({
        width: size.width,
        height: size.height,
        outerBytes: bytes,
        systemBytes: 0,
        outsideBytes: null,
        emptyBytes: null,
        tables: scoped,
      });
    }
    return buildMapLayout({
      width: size.width,
      height: size.height,
      outerBytes: box.outerBytes,
      systemBytes: box.systemBytes,
      outsideBytes: box.source === "node_exporter" ? box.outsideBytes : null,
      emptyBytes: box.emptyBytes,
      tables,
    });
  }, [tables, box, zoomSchema, size]);

  const tablesById = useMemo(
    () => new Map(tables.map((table) => [table.id, table])),
    [tables],
  );

  const schemaOptions = useMemo(() => {
    const bytesBySchema = new Map<string, number>();
    for (const table of tables) {
      bytesBySchema.set(table.schema, (bytesBySchema.get(table.schema) ?? 0) + table.bytes);
    }
    return [...bytesBySchema.entries()].sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
    );
  }, [tables]);

  useEffect(() => {
    const previous = previousZoomRef.current;
    if (previous === zoomSchema) return;
    previousZoomRef.current = zoomSchema;
    if (zoomSchema) {
      resetRef.current?.focus();
    } else {
      containerRef.current?.focus();
    }
  }, [zoomSchema]);

  const renderTableBox = (boxLayout: TableOrOtherBox, schemaName: string) => {
    const content = contentSize(boxLayout);
    const sizeText = formatBytesValue(boxLayout.bytes, locale);
    const wanted = fontSizesFor(boxLayout);

    if (boxLayout.kind === "other") {
      const baseLabel = fill(copy.map.other, { n: boxLayout.count });
      const matchingCount = boxLayout.tableIds.filter((tableId) => {
        const meta = tablesById.get(tableId);
        return meta ? matchesAttentionFilter(meta, filter) === true && filter !== "all" : false;
      }).length;
      const matches = filter === "all" || matchingCount > 0;
      const matchText = fill(copy.map.matchingCount, { n: matchingCount });
      const filteredLabel =
        filter === "all" ? baseLabel : `${baseLabel} · ${matchText}`;
      const fullLabel =
        filter === "all"
          ? `${baseLabel} · ${schemaName} · ${sizeText}`
          : `${filteredLabel} · ${schemaName} · ${sizeText}${
              matches ? "" : ` · ${copy.map.excluded}`
            }`;
      let nameFont = pickFont(
        measure,
        filteredLabel,
        wanted.name,
        content.width,
        NAME_WEIGHT,
      );
      let label = filteredLabel;
      if (nameFont === null && filter !== "all") {
        nameFont = pickFont(measure, baseLabel, wanted.name, content.width, NAME_WEIGHT);
        label = baseLabel;
      }
      const showLabel = nameFont !== null;
      const nameLine = nameFont === null ? 0 : mapLineHeight(nameFont);
      const sizeFont = showLabel
        ? pickFont(measure, sizeText, wanted.size, content.width, TEXT_WEIGHT)
        : null;
      const showSize =
        showLabel &&
        sizeFont !== null &&
        content.height >= nameLine + mapLineHeight(sizeFont) + 2;
      return (
        <button
          key={`other:${schemaName}`}
          type="button"
          onClick={() => {
            if (zoomSchema === schemaName) onOpenSchemaList(schemaName);
            else onZoomSchema(schemaName);
          }}
          aria-label={fullLabel}
          title={fullLabel}
          data-map-box="other"
          data-schema={schemaName}
          data-other-count={boxLayout.count}
          data-bytes={boxLayout.bytes}
          data-filter-match={matches ? "true" : "false"}
          data-filter-matching-count={filter === "all" ? undefined : matchingCount}
          className={`map-box absolute z-10 overflow-hidden bg-[var(--background)] text-left hover:bg-[var(--muted)] ${
            boxLayout.width >= 2 && boxLayout.height >= 2 ? "map-outline" : ""
          } ${filter !== "all" && !matches ? "opacity-40" : ""}`}
          style={rectStyle(boxLayout, layout.width, layout.height)}
        >
          <span
            data-box-content
            className="pointer-events-none absolute inset-0 flex flex-col overflow-hidden px-1 pb-1"
            style={{ paddingTop: `${BOX_PADDING_TOP + boxLayout.insetTop}px` }}
          >
            {nameFont !== null && (
              <span
                data-box-line="name"
                className="block whitespace-nowrap font-medium"
                style={{ fontSize: nameFont, lineHeight: 1.25 }}
              >
                {label}
              </span>
            )}
            {showSize && sizeFont !== null && (
              <span
                data-box-line="size"
                className="block whitespace-nowrap"
                style={{ fontSize: sizeFont, lineHeight: 1.25 }}
              >
                {sizeText}
              </span>
            )}
          </span>
        </button>
      );
    }

    const selected = boxLayout.id === selectedTableId;
    const tableMeta = tablesById.get(boxLayout.id);
    const matches =
      filter === "all" ||
      (tableMeta ? matchesAttentionFilter(tableMeta, filter) : false);
    const status = statusCopy(copy, tableMeta?.status?.kind ?? "notEnoughData");
    const statusText = `${status.symbol} ${status.label}`;
    const label = `${schemaName}.${boxLayout.name}`;
    const fullLabel = `${label} ${sizeText} ${status.symbol} ${status.label}${
      filter !== "all" && !matches ? ` · ${copy.map.excluded}` : ""
    }`;
    const nameFont = pickFont(
      measure,
      boxLayout.name,
      wanted.name,
      content.width,
      NAME_WEIGHT,
    );
    const showName = nameFont !== null;
    const nameLine = nameFont === null ? 0 : mapLineHeight(nameFont);
    const sizeFont = showName
      ? pickFont(measure, sizeText, wanted.size, content.width, TEXT_WEIGHT)
      : null;
    const sizeLine = sizeFont === null ? 0 : mapLineHeight(sizeFont);
    const showSize =
      showName &&
      sizeFont !== null &&
      content.height >= nameLine + sizeLine + 2;
    const statusLine = mapLineHeight(MAP_MIN_FONT_PX);
    const showStatus =
      showSize &&
      content.height >= nameLine + sizeLine + statusLine + 4 &&
      measure(statusText, MAP_MIN_FONT_PX, TEXT_WEIGHT) <= content.width - 0.5;

    return (
      <button
        key={`table:${boxLayout.id}`}
        type="button"
        onClick={() => onSelectTable(boxLayout.id)}
        aria-pressed={selected}
        aria-label={fullLabel}
        title={fullLabel}
        data-map-box="table"
        data-table-id={boxLayout.id}
        data-schema={schemaName}
        data-bytes={boxLayout.bytes}
        data-filter-match={matches ? "true" : "false"}
        className={`map-box absolute z-10 overflow-hidden text-left ${
          selected
            ? "map-selected bg-[var(--muted)]"
            : `bg-[var(--background)] hover:bg-[var(--muted)] ${
                boxLayout.width >= 2 && boxLayout.height >= 2 ? "map-outline" : ""
              }`
        } ${filter !== "all" && !matches ? "opacity-40" : ""}`}
        style={rectStyle(boxLayout, layout.width, layout.height)}
      >
        <span
          data-box-content
          className="pointer-events-none absolute inset-0 flex flex-col overflow-hidden px-1 pb-1"
          style={{ paddingTop: `${BOX_PADDING_TOP + boxLayout.insetTop}px` }}
        >
          {nameFont !== null && (
            <span
              data-box-line="name"
              className="block whitespace-nowrap font-medium"
              style={{ fontSize: nameFont, lineHeight: 1.25 }}
            >
              {boxLayout.name}
            </span>
          )}
          {showSize && sizeFont !== null && (
            <span
              data-box-line="size"
              className="block whitespace-nowrap"
              style={{ fontSize: sizeFont, lineHeight: 1.25 }}
            >
              {sizeText}
            </span>
          )}
          {showStatus && (
            <span
              data-box-line="status"
              className="block whitespace-nowrap"
              style={{ fontSize: MAP_MIN_FONT_PX, lineHeight: 1.25 }}
            >
              {status.symbol} {status.label}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <span>{copy.map.schemaLabel}</span>
          <select
            aria-label={copy.map.schemaLabel}
            value={zoomSchema ?? ""}
            onChange={(event) => {
              const next = event.target.value;
              if (next) onZoomSchema(next);
              else onClearZoom();
            }}
            className="border border-[var(--border)] bg-[var(--background)] px-2 py-1"
          >
            <option value="">{copy.map.allSchemas}</option>
            {schemaOptions.map(([name, bytes]) => (
              <option key={name} value={name}>
                {name} ({formatBytesValue(bytes, locale)})
              </option>
            ))}
          </select>
        </label>
        {zoomSchema && (
          <div className="flex items-center gap-3">
            <button
              ref={resetRef}
              type="button"
              onClick={onClearZoom}
              className="focus-always border border-current px-2 py-1 text-sm"
            >
              {copy.map.allSchemas}
            </button>
            <span className="truncate">
              {zoomSchema} · {formatBytesValue(
                layout.schemas.reduce((sum, schema) => sum + schema.bytes, 0),
                locale,
              )}
            </span>
          </div>
        )}
      </div>
      <div className="w-full border border-[var(--border)]">
        <div
          ref={containerRef}
          tabIndex={-1}
          data-map-region
          data-map-width={Math.round(layout.width)}
          data-map-height={Math.round(layout.height)}
          data-text-ready={measurement.ready ? "true" : "false"}
          className="map-region relative w-full overflow-hidden bg-[var(--muted)]"
          style={{ aspectRatio: "5 / 3" }}
          role="group"
          aria-label={copy.map.mapRegion}
        >
          {layout.schemas.map((schema) => (
            <div
              key={`schema:${schema.schema}`}
              className={`pointer-events-none absolute ${
                schema.width >= 2 && schema.height >= 2 ? "map-outline" : ""
              }`}
              data-schema-region={schema.schema}
              data-bytes={schema.bytes}
              style={rectStyle(schema, layout.width, layout.height)}
            />
          ))}
          {layout.categories.map((category) => {
            const label =
              category.key === "system"
                ? copy.map.system
                : category.key === "outside"
                  ? copy.map.outside
                  : copy.map.free;
            const sizeText = formatBytesValue(category.bytes, locale);
            const fullLabel = `${label} · ${sizeText}`;
            const contentWidth = Math.max(0, category.width - BOX_PADDING_X);
            const contentHeight = Math.max(0, category.height - BOX_PADDING_Y);
            const showLabel =
              contentHeight >= 16 &&
              measure(label, MAP_MIN_FONT_PX, TEXT_WEIGHT) <= contentWidth - 0.5;
            const showSize =
              showLabel &&
              contentHeight >= 34 &&
              measure(sizeText, MAP_MIN_FONT_PX, TEXT_WEIGHT) <= contentWidth - 0.5;
            return (
              <div
                key={category.key}
                role="img"
                aria-label={fullLabel}
                title={fullLabel}
                data-map-box="category"
                data-category={category.key}
                data-bytes={category.bytes}
                className={`pointer-events-none absolute overflow-hidden bg-[var(--muted)] ${
                  category.width >= 2 && category.height >= 2 ? "map-outline" : ""
                }`}
                style={rectStyle(category, layout.width, layout.height)}
              >
                <span
                  data-box-content
                  className="pointer-events-none absolute inset-0 flex flex-col justify-center overflow-hidden p-1"
                >
                  {showLabel && (
                    <span
                      data-box-line="name"
                      className="block whitespace-nowrap"
                      style={{ fontSize: MAP_MIN_FONT_PX, lineHeight: 1.25 }}
                    >
                      {label}
                    </span>
                  )}
                  {showSize && (
                    <span
                      data-box-line="size"
                      className="block whitespace-nowrap"
                      style={{ fontSize: MAP_MIN_FONT_PX, lineHeight: 1.25 }}
                    >
                      {sizeText}
                    </span>
                  )}
                </span>
              </div>
            );
          })}
          {layout.schemas.flatMap((schema) =>
            schema.tables.map((boxLayout) => renderTableBox(boxLayout, schema.schema)),
          )}
          {layout.schemas.map((schema) => {
            if (!schema.titleVisible || !schema.titleRect) return null;
            const titleText = `${schema.schema} ${formatBytesValue(schema.bytes, locale)}`;
            const titleFits =
              measure(titleText, MAP_MIN_FONT_PX, 600) <= schema.titleRect.width - 8 - 0.5;
            return (
              <div
                key={`title:${schema.schema}`}
                data-schema-title={schema.schema}
                className="pointer-events-none absolute z-30 overflow-hidden map-outline bg-[var(--background)] font-semibold"
                style={{
                  ...rectStyle(schema.titleRect, layout.width, layout.height),
                  fontSize: MAP_MIN_FONT_PX,
                  lineHeight: 1.25,
                }}
              >
                <span
                  data-box-content
                  className="flex h-full items-center overflow-hidden px-1"
                >
                  {titleFits && <span className="whitespace-nowrap">{titleText}</span>}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {layout.categories.length > 0 && (
        <ul data-map-legend className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {layout.categories.map((category) => {
            const label =
              category.key === "system"
                ? copy.map.system
                : category.key === "outside"
                  ? copy.map.outside
                  : copy.map.free;
            return (
              <li key={category.key} data-legend-category={category.key}>
                <span className="font-medium">{label}</span> ·{" "}
                {formatBytesValue(category.bytes, locale)}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
