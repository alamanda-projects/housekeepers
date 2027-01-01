import { hierarchy, treemap, treemapSquarify, type HierarchyRectangularNode } from "d3-hierarchy";
import { formatBytesValue } from "../format";

export interface MapTableInput {
  id: number;
  schema: string;
  name: string;
  /** Bytes (integer); null or negative values are treated as 0 for layout. */
  bytes: number | null;
}

export interface MapLayoutInput {
  width: number;
  height: number;
  outerBytes: number | null;
  systemBytes: number | null;
  outsideBytes: number | null;
  emptyBytes: number | null;
  tables: MapTableInput[];
  /**
   * Tables smaller than this share of the root are merged into "+N lain".
   * Default is 2% of the outer box.
   */
  minBoxShare?: number;
}

export interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TableBoxLayout extends BoxRect {
  kind: "table";
  id: number;
  schema: string;
  name: string;
  bytes: number;
  /** Height of the schema title overlay that covers the top of this box. */
  insetTop: number;
}

export interface OtherBoxLayout extends BoxRect {
  kind: "other";
  schema: string;
  count: number;
  bytes: number;
  tableIds: number[];
  /** Height of the schema title overlay that covers the top of this box. */
  insetTop: number;
}

export type TableOrOtherBox = TableBoxLayout | OtherBoxLayout;

export interface SchemaLayout extends BoxRect {
  schema: string;
  bytes: number;
  tables: TableOrOtherBox[];
  titleVisible: boolean;
  titleRect: BoxRect | null;
}

export interface CategoryLayout extends BoxRect {
  key: "system" | "outside" | "empty";
  bytes: number;
}

export interface MapLayout {
  width: number;
  height: number;
  outerBytes: number;
  schemas: SchemaLayout[];
  categories: CategoryLayout[];
}

const DEFAULT_MIN_SHARE = 0.02;

export const MAP_MIN_FONT_PX = 12;
export const MAP_TITLE_HEIGHT_PX = 18;
const TITLE_H_PADDING = 12;
const TITLE_MIN_CONTENT_ROOM = 24;

/**
 * Deterministic width estimate for text rendered in the map. Conservative
 * enough for the system font stack at 12-16 px; no DOM measurement is used so
 * the layout stays a pure function.
 */
export function approxTextWidth(text: string, fontSize: number = MAP_MIN_FONT_PX): number {
  let units = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code > 0x2e7f) units += 1.8;
    else if (char === " " || char === "." || char === ":" || char === "," || char === "'" || char === "i" || char === "l" || char === "I") units += 0.45;
    else if (char >= "A" && char <= "Z") units += 0.72;
    else units += 0.61;
  }
  return Math.ceil(units * fontSize);
}

interface TitleInfo {
  visible: boolean;
  rect: BoxRect | null;
}

function schemaTitleInfo(schema: string, bytes: number, rect: BoxRect): TitleInfo {
  const title = `${schema} ${formatBytesValue(bytes, "en")}`;
  const width = approxTextWidth(title, MAP_MIN_FONT_PX) + TITLE_H_PADDING;
  const height = MAP_TITLE_HEIGHT_PX;
  const visible =
    rect.width >= width &&
    rect.height >= height + TITLE_MIN_CONTENT_ROOM;
  if (!visible) return { visible: false, rect: null };
  return {
    visible: true,
    rect: { x: rect.x, y: rect.y, width, height },
  };
}

function titleInsetTop(box: BoxRect, title: BoxRect | null): number {
  if (!title) return 0;
  if (box.width <= 0 || box.height <= 0) return 0;
  const overlapsX = box.x < title.x + title.width && box.x + box.width > title.x;
  const overlapsY = box.y < title.y + title.height && box.y + box.height > title.y;
  if (!overlapsX || !overlapsY) return 0;
  const top = Math.max(box.y, title.y);
  const bottom = Math.min(box.y + box.height, title.y + title.height);
  return Math.max(0, bottom - top);
}

interface NormalizedTable {
  id: number;
  schema: string;
  name: string;
  bytes: number;
}

type SchemaLeafData =
  | { kind: "table"; schema: string; table: NormalizedTable; bytes: number; value: number }
  | { kind: "other"; schema: string; count: number; bytes: number; tableIds: number[]; value: number };

type CategoryData = { kind: "category"; key: "system" | "outside" | "empty"; bytes: number; value: number };

type LeafData = SchemaLeafData | CategoryData;

interface SchemaData {
  kind: "schema";
  schema: string;
  bytes: number;
  leaves: SchemaLeafData[];
  value: number;
}

interface RootData {
  kind: "root";
  children: Array<SchemaData | CategoryData>;
  value: number;
}

type LayoutNodeData = RootData | SchemaData | LeafData;

function safeNumber(value: number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

/** Deterministic ordering by UTF-16 code units, never by changing sizes or locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sanitizeRect(x0: number, y0: number, x1: number, y1: number): BoxRect {
  const x = Number.isFinite(x0) ? Math.max(0, x0) : 0;
  const y = Number.isFinite(y0) ? Math.max(0, y0) : 0;
  const width = Number.isFinite(x1 - x0) ? Math.max(0, x1 - x0) : 0;
  const height = Number.isFinite(y1 - y0) ? Math.max(0, y1 - y0) : 0;
  return { x, y, width, height };
}

function zeroRectAt(x: number, y: number): BoxRect {
  return { x, y, width: 0, height: 0 };
}

/**
 * Pure map layout (no time, randomness, or DOM).
 *
 * Ordering rule: schemas and tables are always ordered by their names
 * (UTF-16 code units), never by byte size, so a 1% size change cannot swap
 * them. Categories have a fixed order: system, outside, empty. Tables below
 * `minBoxShare` of the root (unless they are the only table in a schema) are
 * merged into one "+N lain" box per schema whose bytes and count are exact.
 *
 * The root area always equals `width * height`; leaf areas are proportional
 * to their bytes, including system, outside, empty, and merged boxes.
 */
export function buildMapLayout(input: MapLayoutInput): MapLayout {
  const width = Number.isFinite(input.width) && input.width > 0 ? input.width : 0;
  const height = Number.isFinite(input.height) && input.height > 0 ? input.height : 0;

  const tables: NormalizedTable[] = [...input.tables]
    .map((table) => ({ ...table, bytes: safeNumber(table.bytes) }))
    .sort(
      (a, b) =>
        compareText(a.schema, b.schema) ||
        compareText(a.name, b.name) ||
        a.id - b.id,
    );

  const tableSum = tables.reduce((sum, table) => sum + table.bytes, 0);
  let total = safeNumber(input.outerBytes);
  if (tableSum > total) total = tableSum;

  let remaining = total - tableSum;
  let system = Math.min(safeNumber(input.systemBytes), remaining);
  remaining -= system;
  const outside = input.outsideBytes === null ? 0 : Math.min(safeNumber(input.outsideBytes), remaining);
  remaining -= outside;
  let empty = input.emptyBytes === null ? 0 : Math.min(safeNumber(input.emptyBytes), remaining);
  remaining -= empty;
  if (remaining > 0) {
    // Keep the sum equal to the outer box even for slightly inconsistent input.
    if (input.emptyBytes !== null) empty += remaining;
    else system += remaining;
  }

  const minShare = input.minBoxShare ?? DEFAULT_MIN_SHARE;
  const thresholdBytes = total * Math.max(0, minShare);

  const schemaNames = [...new Set(tables.map((table) => table.schema))].sort(compareText);

  const schemaData: SchemaData[] = schemaNames.map((schemaName) => {
    const schemaTables = tables.filter((table) => table.schema === schemaName);
    const leaves: SchemaLeafData[] = [];
    const merged: NormalizedTable[] = [];
    const canMerge = schemaTables.length > 1;

    for (const table of schemaTables) {
      const keep = !canMerge || (table.bytes > 0 && table.bytes >= thresholdBytes);
      if (keep) {
        leaves.push({
          kind: "table",
          schema: schemaName,
          table,
          bytes: table.bytes,
          value: table.bytes,
        });
      } else {
        merged.push(table);
      }
    }

    if (merged.length > 0) {
      const bytes = merged.reduce((sum, table) => sum + table.bytes, 0);
      leaves.push({
        kind: "other",
        schema: schemaName,
        count: merged.length,
        bytes,
        tableIds: merged.map((table) => table.id),
        value: bytes,
      });
    }

    const bytes = schemaTables.reduce((sum, table) => sum + table.bytes, 0);
    return { kind: "schema", schema: schemaName, bytes, leaves, value: bytes };
  });

  const categories: CategoryData[] = [];
  if (system > 0) {
    categories.push({ kind: "category", key: "system", bytes: system, value: system });
  }
  if (outside > 0) {
    categories.push({ kind: "category", key: "outside", bytes: outside, value: outside });
  }
  if (empty > 0) {
    categories.push({ kind: "category", key: "empty", bytes: empty, value: empty });
  }

  const rootData: RootData = {
    kind: "root",
    children: [...schemaData, ...categories],
    value: total,
  };

  const root = hierarchy<LayoutNodeData>(rootData, (node) => {
    if (node.kind === "root") return node.children;
    if (node.kind === "schema") return node.leaves;
    return undefined;
  }).sum((node) =>
    node.kind === "table" || node.kind === "other" || node.kind === "category"
      ? node.value
      : 0,
  );

  const layoutRoot = treemap<LayoutNodeData>()
    .tile(treemapSquarify)
    .size([width, height])
    .paddingInner(0)
    .paddingOuter(0)(root) as HierarchyRectangularNode<LayoutNodeData>;

  const nodeByData = new Map<LayoutNodeData, HierarchyRectangularNode<LayoutNodeData>>();
  layoutRoot.each((node) => {
    nodeByData.set(node.data, node);
  });

  const schemas: SchemaLayout[] = schemaData.map((schemaNodeData) => {
    const schemaNode = nodeByData.get(schemaNodeData);
    const schemaRect = schemaNode
      ? sanitizeRect(schemaNode.x0, schemaNode.y0, schemaNode.x1, schemaNode.y1)
      : sanitizeRect(0, 0, 0, 0);

    const title = schemaTitleInfo(schemaNodeData.schema, schemaNodeData.bytes, schemaRect);
    const boxes: TableOrOtherBox[] = schemaNodeData.leaves.map((leaf) => {
      const leafNode = nodeByData.get(leaf);
      const rect = leafNode
        ? sanitizeRect(leafNode.x0, leafNode.y0, leafNode.x1, leafNode.y1)
        : zeroRectAt(schemaRect.x, schemaRect.y);
      const insetTop = titleInsetTop(rect, title.rect);
      if (leaf.kind === "table") {
        return {
          kind: "table",
          id: leaf.table.id,
          schema: leaf.schema,
          name: leaf.table.name,
          bytes: leaf.bytes,
          insetTop,
          ...rect,
        };
      }
      return {
        kind: "other",
        schema: leaf.schema,
        count: leaf.count,
        bytes: leaf.bytes,
        tableIds: leaf.tableIds,
        insetTop,
        ...rect,
      };
    });

    return {
      schema: schemaNodeData.schema,
      bytes: schemaNodeData.bytes,
      ...schemaRect,
      titleVisible: title.visible,
      titleRect: title.rect,
      tables: boxes,
    };
  });

  const categoryLayouts: CategoryLayout[] = [];
  for (const category of categories) {
    const node = nodeByData.get(category);
    if (!node) continue;
    categoryLayouts.push({
      key: category.key,
      bytes: category.bytes,
      ...sanitizeRect(node.x0, node.y0, node.x1, node.y1),
    });
  }

  return { width, height, outerBytes: total, schemas, categories: categoryLayouts };
}
