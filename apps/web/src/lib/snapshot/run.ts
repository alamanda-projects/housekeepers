import type Database from "better-sqlite3";
import type { AppConfig, ConnectionConfig } from "../config/config";
import { createPostgresConnector } from "../connectors/postgres";
import { ConnectorError } from "../connectors/errors";
import type { Connector, ConnectorErrorCode, SourceReading } from "../connectors/types";
import { saveSnapshot, type SnapshotCapacity } from "../storage/snapshots";
import { resolveCapacity } from "./capacity";

export interface SnapshotConnectionResult {
  name: string;
  ok: boolean;
  errorCode: ConnectorErrorCode | null;
}

export interface SnapshotRunResult {
  takenAt: number;
  connections: SnapshotConnectionResult[];
}

export interface SnapshotRunOptions {
  config: AppConfig;
  db: Database.Database;
  now?: () => number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Test seam for connectors; production uses the real PostgreSQL connector. */
  connectorFactory?: (connection: ConnectionConfig) => Connector | null;
}

function defaultConnector(connection: ConnectionConfig): Connector | null {
  if (connection.type === "postgres") {
    return createPostgresConnector(connection.url);
  }
  return null;
}

function filterReading(reading: SourceReading, exclude: string[]): SourceReading {
  if (exclude.length === 0) return reading;
  const excluded = new Set(exclude);
  return {
    ...reading,
    tables: reading.tables.filter((table) => !excluded.has(table.schema)),
  };
}

/** One snapshot pass over every configured connection; failures do not stop the rest. */
export async function runSnapshot(options: SnapshotRunOptions): Promise<SnapshotRunResult> {
  const { config, db } = options;
  const takenAt = options.now ? options.now() : Date.now();
  const signal = options.signal ?? new AbortController().signal;
  const connectorFactory = options.connectorFactory ?? defaultConnector;
  const results: SnapshotConnectionResult[] = [];

  for (const connection of config.connections) {
    let reading: SourceReading | null = null;
    let errorCode: ConnectorErrorCode | null = null;
    let capacity: SnapshotCapacity = {
      source: "unknown",
      capacityBytes: null,
      availBytes: null,
      status: null,
      mounts: null,
    };

    try {
      const connector = connectorFactory(connection);
      if (!connector) {
        errorCode = "UNKNOWN";
      } else {
        reading = filterReading(await connector.collect(signal), connection.excludeSchemas);
      }
    } catch (err) {
      errorCode = err instanceof ConnectorError ? err.code : "UNKNOWN";
    }

    if (reading !== null) {
      capacity = await resolveCapacity(connection, {
        fetchImpl: options.fetchImpl,
      });
    }

    saveSnapshot(db, {
      connection: { name: connection.name, type: connection.type },
      takenAt,
      reading,
      errorCode,
      capacity,
    });
    results.push({
      name: connection.name,
      ok: reading !== null,
      errorCode,
    });
  }

  return { takenAt, connections: results };
}
