import type Database from "better-sqlite3";
import type { AppConfig, ConnectionConfig } from "../config/config";
import { createPostgresConnector } from "../connectors/postgres";
import { createMysqlConnector } from "../connectors/mysql";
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

export const CONNECTION_TIMEOUT_MS = 90_000;

export interface SnapshotRunOptions {
  config: AppConfig;
  db: Database.Database;
  now?: () => number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Overall per-connection time limit; tests may lower it. */
  connectionTimeoutMs?: number;
  /** Test seam for connectors; production uses the real PostgreSQL connector. */
  connectorFactory?: (connection: ConnectionConfig) => Connector | null;
}

function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(new ConnectorError("TIMEOUT"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new ConnectorError("TIMEOUT"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function defaultConnector(connection: ConnectionConfig): Connector | null {
  if (connection.type === "postgres") {
    return createPostgresConnector(connection.url);
  }
  if (connection.type === "mysql") {
    return createMysqlConnector(connection.url);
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
  const timeoutMs = options.connectionTimeoutMs ?? CONNECTION_TIMEOUT_MS;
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

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
    const connectionSignal = AbortSignal.any([signal, timeoutController.signal]);

    try {
      const connector = connectorFactory(connection);
      if (!connector) {
        errorCode = "UNKNOWN";
      } else {
        const collected = await raceWithAbort(
          connector.collect(connectionSignal),
          connectionSignal,
        );
        reading = filterReading(collected, connection.excludeSchemas);
        capacity = await raceWithAbort(
          resolveCapacity(connection, {
            fetchImpl: options.fetchImpl,
          }),
          connectionSignal,
        );
      }
    } catch (err) {
      reading = null;
      if (connectionSignal.aborted) {
        errorCode = "TIMEOUT";
      } else {
        errorCode = err instanceof ConnectorError ? err.code : "UNKNOWN";
      }
    } finally {
      clearTimeout(timer);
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
