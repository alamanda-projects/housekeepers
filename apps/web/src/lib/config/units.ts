const SIZE_MULTIPLIERS: Record<string, bigint> = {
  KB: BigInt(1_000),
  MB: BigInt(1_000_000),
  GB: BigInt(1_000_000_000),
  TB: BigInt(1_000_000_000_000),
  KiB: BigInt(1_024),
  MiB: BigInt(1_048_576),
  GiB: BigInt(1_073_741_824),
  TiB: BigInt(1_099_511_627_776),
};

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Parse a human-readable size (05-conventions §Satuan).
 * KB/MB/GB/TB are multiples of 1000; KiB/MiB/GiB/TiB are multiples of 1024.
 * Values above Number.MAX_SAFE_INTEGER are rejected, never rounded.
 */
export function parseSize(input: unknown): number {
  if (typeof input !== "string") throw new Error("ukuran harus berupa teks");
  const match = /^(\d+)(?:\.(\d+))?\s*(KB|MB|GB|TB|KiB|MiB|GiB|TiB)$/.exec(input.trim());
  if (!match) throw new Error("ukuran tidak dikenal");

  const [, whole, fraction = ""] = match;
  const unit = match[3];
  const multiplier = SIZE_MULTIPLIERS[unit];
  const numerator = BigInt(whole + fraction);
  const denominator = BigInt(10) ** BigInt(fraction.length);
  const product = numerator * multiplier;
  if (product % denominator !== BigInt(0)) {
    throw new Error("ukuran bukan jumlah byte bulat");
  }
  const bytes = product / denominator;
  if (bytes > MAX_SAFE_BIGINT) {
    throw new Error("ukuran terlalu besar (melebihi MAX_SAFE_INTEGER)");
  }
  return Number(bytes);
}

const DURATION_MULTIPLIERS: Record<string, number> = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/** Parse a duration such as `15m`, `24h`, or `30s` into milliseconds. */
export function parseDuration(input: unknown): number {
  if (typeof input !== "string") throw new Error("durasi harus berupa teks");
  const match = /^(\d+)\s*(ms|s|m|h|d)$/.exec(input.trim());
  if (!match) throw new Error("durasi tidak dikenal");
  const value = Number(match[1]);
  const ms = value * DURATION_MULTIPLIERS[match[2]];
  if (!Number.isSafeInteger(ms)) throw new Error("durasi terlalu besar");
  return ms;
}

/** Shared guard for byte counts received from config or database drivers. */
export function toSafeInteger(value: number | bigint | string, label: string): number {
  const big = typeof value === "bigint" ? value : BigInt(value);
  if (big > MAX_SAFE_BIGINT || big < -MAX_SAFE_BIGINT) {
    throw new Error(`${label} melebihi MAX_SAFE_INTEGER`);
  }
  return Number(big);
}
