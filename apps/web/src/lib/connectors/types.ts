export type ConnectorErrorCode =
  | "UNREACHABLE"
  | "AUTH_FAILED"
  | "DATABASE_NOT_FOUND"
  | "PERMISSION_DENIED"
  | "TIMEOUT"
  | "UNSUPPORTED_VERSION"
  | "UNKNOWN";

export interface TableReading {
  schema: string;
  name: string;
  /** Identitas fisik dari sumber (oid di PostgreSQL). Berubah = table dibuat ulang. */
  sourceId: string | null;
  kind: "table" | "partitioned" | "materialized_view";
  partitions: number;
  dataBytes: number;
  indexBytes: number;
  rowEstimate: number | null; // null = tidak diketahui
  readsTotal: number | null; // kumulatif sejak statistik direset
  writesTotal: number | null;
  lastReadAt: number | null; // hanya bila sumber mencatatnya
}

export interface SourceReading {
  takenAt: number;
  databaseBytes: number | null;
  statsResetAt: number | null;
  startedAt: number | null;
  readUnit: string; // "scan" di PostgreSQL
  writeUnit: string; // "row"
  warnings: ("REPLICA_STATS")[];
  tables: TableReading[];
}

export interface Connector {
  check(
    signal: AbortSignal,
  ): Promise<{ ok: true; version: string } | { ok: false; code: ConnectorErrorCode }>;
  collect(signal: AbortSignal): Promise<SourceReading>;
}
