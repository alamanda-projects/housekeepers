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

export const MAP_MIN_FONT_PX = 12;
export const MAP_TITLE_HEIGHT_PX = 18;
/** Border + padding reserved inside every table box (matches MapView CSS). */
export const MAP_BOX_CHROME_X = 10;
export const MAP_BOX_CHROME_Y = 6;
const TITLE_H_PADDING = 12;
const TITLE_MIN_CONTENT_ROOM = 24;
const MAX_MERGE_ITERATIONS = 40;

export function mapLineHeight(fontSize: number): number {
  return Math.ceil(fontSize * 1.25);
}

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
  const visible = rect.width >= width && rect.height >= height + TITLE_MIN_CONTENT_ROOM;
  if (!visible) return { visible: false, rect: null };
  return { visible: true, rect: { x: rect.x, y: rect.y, width, height } };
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

interface SchemaData {
  kind: "schema";
  schema: string;
  bytes: number;
  value: number;
}

type RootChildData = SchemaData | CategoryData;

interface RootData {
  kind: "root";
  children: RootChildData[];
  value: number;
}

type LayoutNodeData = RootData | RootChildData;

function safeNumber(value: number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

/** Deterministic ordering by UTF-16 code units, never by changing sizes or locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareTable(a: NormalizedTable, b: NormalizedTable): number {
  return compareText(a.schema, b.schema) || compareText(a.name, b.name) || a.id - b.id;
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

function tableFitsAtSize(table: NormalizedTable, rect: BoxRect, insetTop: number): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  const contentWidth = rect.width - MAP_BOX_CHROME_X;
  const contentHeight = rect.height - MAP_BOX_CHROME_Y - insetTop;
  if (contentHeight < mapLineHeight(MAP_MIN_FONT_PX)) return false;
  return approxTextWidth(table.name, MAP_MIN_FONT_PX) <= contentWidth;
}

interface LeafRectMap {
  tableRects: Map<NormalizedTable, BoxRect>;
  otherRect: BoxRect | null;
}

function layoutSchemaLeaves(leaves: SchemaLeafData[], schemaRect: BoxRect): LeafRectMap {
  const tableRects = new Map<NormalizedTable, BoxRect>();
  let otherRect: BoxRect | null = null;
  const total = leaves.reduce((sum, leaf) => sum + leaf.value, 0);
  if (total <= 0 || schemaRect.width <= 0 || schemaRect.height <= 0) {
    for (const leaf of leaves) {
      const rect = zeroRectAt(schemaRect.x, schemaRect.y);
      if (leaf.kind === "table") tableRects.set(leaf.table, rect);
      else otherRect = rect;
    }
    return { tableRects, otherRect };
  }

  const root = hierarchy<{ kind: "root"; children: SchemaLeafData[] } | SchemaLeafData>({
    kind: "root",
    children: leaves,
  }, (node) => (node.kind === "root" ? node.children : undefined)).sum((node) =>
    node.kind === "table" || node.kind === "other" ? node.value : 0,
  );

  const layoutRoot = treemap<{ kind: "root"; children: SchemaLeafData[] } | SchemaLeafData>()
    .tile(treemapSquarify)
    .size([schemaRect.width, schemaRect.height])
    .paddingInner(0)
    .paddingOuter(0)(root) as HierarchyRectangularNode<{ kind: "root"; children: SchemaLeafData[] } | SchemaLeafData>;

  const byLeaf = new Map<SchemaLeafData, HierarchyRectangularNode<{ kind: "root"; children: SchemaLeafData[] } | SchemaLeafData>>();
  layoutRoot.each((node) => {
    if (node.data.kind === "table" || node.data.kind === "other") {
      byLeaf.set(node.data, node);
    }
  });

  for (const leaf of leaves) {
    const node = byLeaf.get(leaf);
    const rect = node
      ? sanitizeRect(
          node.x0 + schemaRect.x,
          node.y0 + schemaRect.y,
          node.x1 + schemaRect.x,
          node.y1 + schemaRect.y,
        )
      : zeroRectAt(schemaRect.x, schemaRect.y);
    if (leaf.kind === "table") tableRects.set(leaf.table, rect);
    else otherRect = rect;
  }
  return { tableRects, otherRect };
}

interface SchemaLeafResult {
  leaves: SchemaLeafData[];
  rects: LeafRectMap;
}

function layoutSchemaWithMerging(
  schemaName: string,
  schemaTables: NormalizedTable[],
  schemaRect: BoxRect,
  title: TitleInfo,
): SchemaLeafResult {
  const singleLeaves: SchemaLeafData[] = schemaTables.map((table) => ({
    kind: "table",
    schema: schemaName,
    table,
    bytes: table.bytes,
    value: table.bytes,
  }));
  if (schemaTables.length <= 1) {
    return { leaves: singleLeaves, rects: layoutSchemaLeaves(singleLeaves, schemaRect) };
  }

  let active = [...schemaTables];
  let merged: NormalizedTable[] = [];

  for (let iteration = 0; iteration < MAX_MERGE_ITERATIONS; iteration++) {
    const leaves: SchemaLeafData[] = active.map((table) => ({
      kind: "table",
      schema: schemaName,
      table,
      bytes: table.bytes,
      value: table.bytes,
    }));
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

    const rects = layoutSchemaLeaves(leaves, schemaRect);
    const failing = active.filter((table) => {
      const rect = rects.tableRects.get(table);
      if (!rect) return true;
      const inset = titleInsetTop(rect, title.rect);
      return !tableFitsAtSize(table, rect, inset);
    });

    if (failing.length === 0) {
      return { leaves, rects };
    }
    if (active.length === failing.length) {
      // Everything left is unreadable: keep one merged box.
      merged = [...merged, ...active].sort(compareTable);
      active = [];
      const finalLeaves: SchemaLeafData[] = [];
      const bytes = merged.reduce((sum, table) => sum + table.bytes, 0);
      finalLeaves.push({
        kind: "other",
        schema: schemaName,
        count: merged.length,
        bytes,
        tableIds: merged.map((table) => table.id),
        value: bytes,
      });
      return { leaves: finalLeaves, rects: layoutSchemaLeaves(finalLeaves, schemaRect) };
    }

    const failingIds = new Set(failing.map((table) => table.id));
    merged = [...merged, ...failing].sort(compareTable);
    active = active.filter((table) => !failingIds.has(table.id));
  }

  // Safety net for pathological inputs: merge anything still active.
  merged = [...merged, ...active].sort(compareTable);
  const finalLeaves: SchemaLeafData[] = merged.length > 0
    ? [{
        kind: "other",
        schema: schemaName,
        count: merged.length,
        bytes: merged.reduce((sum, table) => sum + table.bytes, 0),
        tableIds: merged.map((table) => table.id),
        value: merged.reduce((sum, table) => sum + table.bytes, 0),
      }]
    : [];
  return { leaves: finalLeaves, rects: layoutSchemaLeaves(finalLeaves, schemaRect) };
}

/**
 * Pure map layout (no time, randomness, or DOM).
 *
 * Ordering rule: schemas and tables are always ordered by their names
 * (UTF-16 code units), never by byte size, so a 1% size change cannot swap
 * them. Categories have a fixed order: system, outside, empty.
 *
 * A table is merged into one "+N lain" box per schema only when its box is too
 * small to show its name at the minimum font size (12 px) at the given screen
 * dimensions. Merging is deterministic for the same dimensions. The root area
 * always equals `width * height`; leaf areas are proportional to their bytes,
 * including system, outside, empty, and merged boxes.
 */
export function buildMapLayout(input: MapLayoutInput): MapLayout {
  const width = Number.isFinite(input.width) && input.width > 0 ? input.width : 0;
  const height = Number.isFinite(input.height) && input.height > 0 ? input.height : 0;

  const tables: NormalizedTable[] = [...input.tables]
    .map((table) => ({ ...table, bytes: safeNumber(table.bytes) }))
    .sort(compareTable);

  const tableSum = tables.reduce((sum, table) => sum + table.bytes, 0);
  let total = safeNumber(input.outerBytes);
  if (tableSum > total) total = tableSum;

  let remaining = total - tableSum;
  let systemBytes = Math.min(safeNumber(input.systemBytes), remaining);
  remaining -= systemBytes;
  const outside = input.outsideBytes === null ? 0 : Math.min(safeNumber(input.outsideBytes), remaining);
  remaining -= outside;
  let empty = input.emptyBytes === null ? 0 : Math.min(safeNumber(input.emptyBytes), remaining);
  remaining -= empty;
  if (remaining > 0) {
    // Keep the sum equal to the outer box even for slightly inconsistent input.
    if (input.emptyBytes !== null) empty += remaining;
    else systemBytes += remaining;
  }

  const schemaNames = [...new Set(tables.map((table) => table.schema))].sort(compareText);
  const schemaTablesByName = new Map<string, NormalizedTable[]>();
  for (const name of schemaNames) {
    schemaTablesByName.set(name, tables.filter((table) => table.schema === name));
  }

  const schemaData: SchemaData[] = schemaNames.map((schemaName) => {
    const bytes = schemaTablesByName
      .get(schemaName)!
      .reduce((sum, table) => sum + table.bytes, 0);
    return { kind: "schema", schema: schemaName, bytes, value: bytes };
  });

  const categories: CategoryData[] = [];
  if (systemBytes > 0) {
    categories.push({ kind: "category", key: "system", bytes: systemBytes, value: systemBytes });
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

  const root = hierarchy<LayoutNodeData>(rootData, (node) =>
    node.kind === "root" ? node.children : undefined,
  ).sum((node) => (node.kind === "root" ? 0 : node.value));

  const layoutRoot = treemap<LayoutNodeData>()
    .tile(treemapSquarify)
    .size([width, height])
    .paddingInner(0)
    .paddingOuter(0)(root) as HierarchyRectangularNode<LayoutNodeData>;

  const nodeByData = new Map<RootChildData, HierarchyRectangularNode<LayoutNodeData>>();
  layoutRoot.each((node) => {
    if (node.data.kind === "schema" || node.data.kind === "category") {
      nodeByData.set(node.data, node);
    }
  });

  const schemas: SchemaLayout[] = schemaData.map((schemaNodeData) => {
    const schemaNode = nodeByData.get(schemaNodeData);
    const schemaRect = schemaNode
      ? sanitizeRect(schemaNode.x0, schemaNode.y0, schemaNode.x1, schemaNode.y1)
      : sanitizeRect(0, 0, 0, 0);
    const title = schemaTitleInfo(schemaNodeData.schema, schemaNodeData.bytes, schemaRect);
    const result = layoutSchemaWithMerging(
      schemaNodeData.schema,
      schemaTablesByName.get(schemaNodeData.schema) ?? [],
      schemaRect,
      title,
    );

    const boxes: TableOrOtherBox[] = result.leaves.map((leaf) => {
      const rect =
        leaf.kind === "table"
          ? result.rects.tableRects.get(leaf.table) ?? zeroRectAt(schemaRect.x, schemaRect.y)
          : result.rects.otherRect ?? zeroRectAt(schemaRect.x, schemaRect.y);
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
