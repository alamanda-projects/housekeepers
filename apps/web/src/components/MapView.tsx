"use client";

import { useEffect, useMemo, useRef } from "react";
import type { Copy } from "@/lib/copy/types";
import type { Locale } from "@/lib/copy";
import type { OuterBox } from "@/lib/capacity/outerBox";
import type { OverviewTable } from "@/lib/app-data";
import { buildMapLayout, type BoxRect } from "@/lib/map/layout";
import { fill, formatBytesValue } from "@/lib/format";

const WIDTH = 1000;
const HEIGHT = 600;

interface MapViewProps {
  tables: OverviewTable[];
  box: OuterBox;
  zoomSchema: string | null;
  selectedTableId: number | null;
  onSelectTable: (id: number) => void;
  onZoomSchema: (schema: string) => void;
  onClearZoom: () => void;
  copy: Copy;
  locale: Locale;
}

function rectStyle(rect: BoxRect): React.CSSProperties {
  return {
    left: `${(rect.x / WIDTH) * 100}%`,
    top: `${(rect.y / HEIGHT) * 100}%`,
    width: `${(rect.width / WIDTH) * 100}%`,
    height: `${(rect.height / HEIGHT) * 100}%`,
  };
}

export default function MapView({
  tables,
  box,
  zoomSchema,
  selectedTableId,
  onSelectTable,
  onZoomSchema,
  onClearZoom,
  copy,
  locale,
}: MapViewProps) {
  const layout = useMemo(() => {
    if (zoomSchema) {
      const scoped = tables.filter((table) => table.schema === zoomSchema);
      const bytes = scoped.reduce((sum, table) => sum + table.bytes, 0);
      return buildMapLayout({
        width: WIDTH,
        height: HEIGHT,
        outerBytes: bytes,
        systemBytes: 0,
        outsideBytes: null,
        emptyBytes: null,
        tables: scoped,
        minBoxShare: 0.0005,
      });
    }
    return buildMapLayout({
      width: WIDTH,
      height: HEIGHT,
      outerBytes: box.outerBytes,
      systemBytes: box.systemBytes,
      outsideBytes: box.source === "node_exporter" ? box.outsideBytes : null,
      emptyBytes: box.emptyBytes,
      tables,
    });
  }, [tables, box, zoomSchema]);

  const status = copy.status.notEnoughData;
  const containerRef = useRef<HTMLDivElement>(null);
  const resetRef = useRef<HTMLButtonElement>(null);
  const previousZoomRef = useRef<string | null>(zoomSchema);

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

  return (
    <div>
      {zoomSchema && (
        <div className="mb-2 flex items-center gap-3">
          <button
            ref={resetRef}
            type="button"
            onClick={onClearZoom}
            className="focus-always border border-current px-2 py-1 text-sm"
          >
            {copy.map.allSchemas}
          </button>
          <span className="truncate text-sm">
            {zoomSchema} · {formatBytesValue(
              layout.schemas.reduce((sum, schema) => sum + schema.bytes, 0),
              locale,
            )}
          </span>
        </div>
      )}
      <div
        ref={containerRef}
        tabIndex={-1}
        className="map-region relative w-full overflow-hidden border border-[var(--border)] bg-[var(--muted)]"
        style={{ aspectRatio: "5 / 3" }}
        role="group"
        aria-label={copy.map.mapRegion}
      >
        {layout.schemas.map((schema) => (
          <div
            key={schema.schema}
            className="pointer-events-none absolute border border-[var(--border)] bg-[var(--background)]"
            style={rectStyle(schema)}
          >
            <span className="absolute left-0 top-0 z-20 max-w-full truncate bg-[var(--background)]/90 px-1 text-[10px] font-semibold">
              {schema.schema} {formatBytesValue(schema.bytes, locale)}
            </span>
          </div>
        ))}
        {layout.categories.map((category) => {
          const label =
            category.key === "system"
              ? copy.map.system
              : category.key === "outside"
                ? copy.map.outside
                : copy.map.free;
          return (
            <div
              key={category.key}
              className="pointer-events-none absolute flex flex-col justify-center overflow-hidden border border-[var(--border)] bg-[var(--muted)] p-1 text-[10px]"
              style={rectStyle(category)}
            >
              <span className="truncate">{label}</span>
              <span className="truncate">{formatBytesValue(category.bytes, locale)}</span>
            </div>
          );
        })}
        {layout.schemas.flatMap((schema) =>
          schema.tables.map((boxLayout) => {
            const selected =
              boxLayout.kind === "table" && boxLayout.id === selectedTableId;
            const size = formatBytesValue(boxLayout.bytes, locale);
            if (boxLayout.kind === "other") {
              const label = fill(copy.map.other, { n: boxLayout.count });
              return (
                <button
                  key={`other:${schema.schema}`}
                  type="button"
                  onClick={() => onZoomSchema(schema.schema)}
                  aria-label={`${label} · ${schema.schema} · ${size}`}
                  className="map-box absolute z-10 flex flex-col overflow-hidden border border-[var(--border)] bg-[var(--background)] p-1 text-left hover:bg-[var(--muted)]"
                  style={rectStyle(boxLayout)}
                >
                  <span className="w-full truncate text-[11px] font-medium">{label}</span>
                  {boxLayout.height >= 40 && (
                    <span className="w-full truncate text-[10px]">{size}</span>
                  )}
                </button>
              );
            }
            const label = `${schema.schema}.${boxLayout.name}`;
            return (
              <button
                key={`table:${boxLayout.id}`}
                type="button"
                onClick={() => onSelectTable(boxLayout.id)}
                aria-pressed={selected}
                aria-label={`${label} ${size} ${status.symbol} ${status.label}`}
                className={`map-box absolute z-10 flex flex-col overflow-hidden border p-1 text-left ${
                  selected
                    ? "border-current bg-[var(--muted)] outline outline-2 outline-current"
                    : "border-[var(--border)] bg-[var(--background)] hover:bg-[var(--muted)]"
                }`}
                style={rectStyle(boxLayout)}
              >
                <span className="w-full truncate text-[11px] font-medium">
                  {boxLayout.name}
                </span>
                {boxLayout.height >= 40 && (
                  <span className="w-full truncate text-[10px]">{size}</span>
                )}
                {boxLayout.height >= 60 && boxLayout.width >= 80 && (
                  <span className="w-full truncate text-[10px]">
                    {status.symbol} {status.label}
                  </span>
                )}
              </button>
            );
          }),
        )}
      </div>
    </div>
  );
}
