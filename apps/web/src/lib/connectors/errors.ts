import type { ConnectorErrorCode } from "./types";

export class ConnectorError extends Error {
  readonly code: ConnectorErrorCode;

  constructor(code: ConnectorErrorCode) {
    // Driver messages may contain host, user, or password. Only our code is kept.
    super(`connector: ${code}`);
    this.name = "ConnectorError";
    this.code = code;
  }
}

function codeOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  for (const key of ["code", "errno"]) {
    const candidate = record[key];
    if (typeof candidate === "string" || typeof candidate === "number") {
      return String(candidate);
    }
  }
  return undefined;
}

/**
 * Maps a driver error to our registry without keeping its message.
 * PostgreSQL SQLSTATE codes and Node network errno codes are handled first.
 */
export function mapDriverError(err: unknown): ConnectorErrorCode {
  const seen = new Set<unknown>();
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    if (seen.has(current)) break;
    seen.add(current);
    const code = codeOf(current);
    if (code) {
      switch (code) {
        case "28P01":
        case "28000":
          return "AUTH_FAILED";
        case "3D000":
          return "DATABASE_NOT_FOUND";
        case "42501":
        case "25006":
        case "0LP01":
          return "PERMISSION_DENIED";
        case "57014":
        case "ETIMEDOUT":
        case "CONNECT_TIMEOUT":
        case "TIMEOUT":
          return "TIMEOUT";
        case "ECONNREFUSED":
        case "ENOTFOUND":
        case "EAI_AGAIN":
        case "EHOSTUNREACH":
        case "ENETUNREACH":
        case "ECONNRESET":
        case "EPIPE":
          return "UNREACHABLE";
        default:
          break;
      }
    }
    const cause = (current as { cause?: unknown }).cause;
    if (!cause) break;
    current = cause;
  }
  return "UNKNOWN";
}

export function asConnectorError(err: unknown): ConnectorError {
  if (err instanceof ConnectorError) return err;
  return new ConnectorError(mapDriverError(err));
}
