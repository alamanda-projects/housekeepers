import { readNodeExporter, type ReadNodeExporterOptions } from "../capacity/nodeExporter";
import type { ConnectionConfig } from "../config/config";
import type { SnapshotCapacity } from "../storage/snapshots";

export interface ResolveCapacityOptions {
  fetchImpl?: ReadNodeExporterOptions["fetchImpl"];
  timeoutMs?: number;
}

export async function resolveCapacity(
  connection: ConnectionConfig,
  options: ResolveCapacityOptions = {},
): Promise<SnapshotCapacity> {
  if (connection.capacityBytes !== null) {
    return {
      source: "manual",
      capacityBytes: connection.capacityBytes,
      availBytes: null,
      status: null,
      mounts: null,
    };
  }

  if (connection.nodeExporter) {
    const result = await readNodeExporter(connection.nodeExporter, {
      mount: connection.mount,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
    if (result.ok) {
      return {
        source: "node_exporter",
        capacityBytes: result.sizeBytes,
        availBytes: result.availBytes,
        status: null,
        mounts: null,
      };
    }
    return {
      source: "node_exporter",
      capacityBytes: null,
      availBytes: null,
      status: result.code,
      mounts: result.mounts.length > 0 ? result.mounts : null,
    };
  }

  return {
    source: "unknown",
    capacityBytes: null,
    availBytes: null,
    status: null,
    mounts: null,
  };
}
