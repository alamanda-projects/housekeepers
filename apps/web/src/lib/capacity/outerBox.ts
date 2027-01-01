export type CapacitySource = "manual" | "node_exporter" | "unknown";

export type CapacityInfo =
  | { source: "manual"; capacityBytes: number }
  | { source: "node_exporter"; capacityBytes: number; availBytes: number }
  | { source: "unknown" };

export interface OuterBoxInput {
  databaseBytes: number;
  tableBytes: number;
  capacity: CapacityInfo;
}

export interface OuterBox {
  source: CapacitySource;
  /** Total table bytes. */
  tableBytes: number;
  /** Database bytes not attributed to tables (db - table, never negative). */
  systemBytes: number;
  /** Space on disk outside this database. Only known for node_exporter. */
  outsideBytes: number | null;
  /** Free space. null means unknown, never 0. */
  emptyBytes: number | null;
  /** Outer box size. Equals databaseBytes when capacity is unknown or exceeded. */
  outerBytes: number;
  usedBytes: number;
  /** Whole percent, or null when capacity is unknown. */
  usedPercent: number | null;
  /** Bytes the database exceeds the configured capacity by, 0 if not exceeded. */
  excessBytes: number;
}

function nonNegative(value: number): number {
  return value < 0 ? 0 : value;
}

function assertSafe(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} harus bilangan bulat yang aman`);
  }
}

/** Calculates the outer storage box as defined in 02 §5 (data emas D3). */
export function computeOuterBox(input: OuterBoxInput): OuterBox {
  const { databaseBytes, tableBytes, capacity } = input;
  assertSafe(databaseBytes, "databaseBytes");
  assertSafe(tableBytes, "tableBytes");

  const systemBytes = nonNegative(databaseBytes - tableBytes);
  let outsideBytes: number | null = null;
  let emptyBytes: number | null = null;
  let outerBytes: number;
  let usedPercent: number | null;
  let excessBytes = 0;

  if (capacity.source === "manual") {
    const cap = capacity.capacityBytes;
    assertSafe(cap, "capacityBytes");
    excessBytes = nonNegative(databaseBytes - cap);
    outerBytes = excessBytes > 0 ? databaseBytes : cap;
    emptyBytes = nonNegative(cap - databaseBytes);
    usedPercent = outerBytes > 0 ? Math.round((databaseBytes / outerBytes) * 100) : null;
  } else if (capacity.source === "node_exporter") {
    const size = capacity.capacityBytes;
    const avail = capacity.availBytes;
    assertSafe(size, "capacityBytes");
    assertSafe(avail, "availBytes");
    excessBytes = nonNegative(databaseBytes - size);
    outerBytes = excessBytes > 0 ? databaseBytes : size;
    outsideBytes = nonNegative(size - avail - databaseBytes);
    emptyBytes = avail;
    usedPercent = outerBytes > 0 ? Math.round(((outerBytes - avail) / outerBytes) * 100) : null;
  } else {
    outerBytes = databaseBytes;
    usedPercent = null;
  }

  const usedBytes = capacity.source === "unknown" ? outerBytes : nonNegative(outerBytes - (emptyBytes ?? 0));

  return {
    source: capacity.source,
    tableBytes,
    systemBytes,
    outsideBytes,
    emptyBytes,
    outerBytes,
    usedBytes,
    usedPercent,
    excessBytes,
  };
}
