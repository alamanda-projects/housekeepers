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

function codesOf(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const codes: string[] = [];
  for (const key of ["code", "errno", "sqlState"]) {
    const candidate = record[key];
    if (typeof candidate === "string" || typeof candidate === "number") {
      codes.push(String(candidate));
    }
  }
  return codes;
}

/**
 * Maps a driver error to our registry without keeping its message.
 * PostgreSQL SQLSTATE codes, MySQL error codes/SQLSTATE, and Node network
 * errno codes are handled first.
 */
export function mapDriverError(err: unknown): ConnectorErrorCode {
  const seen = new Set<unknown>();
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    if (seen.has(current)) break;
    seen.add(current);
    for (const code of codesOf(current)) {
      switch (code) {
        case "28P01":
        case "28000":
        case "ER_ACCESS_DENIED_ERROR":
        case "ER_ACCESS_DENIED_NO_PASSWORD_ERROR":
        case "ER_NOT_SUPPORTED_AUTH_MODE":
        case "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED":
        case "1045":
        case "1698":
        case "1251":
          return "AUTH_FAILED";
        case "3D000":
        case "ER_BAD_DB_ERROR":
        case "1049":
          return "DATABASE_NOT_FOUND";
        case "42501":
        case "25006":
        case "0LP01":
        case "ER_DBACCESS_DENIED_ERROR":
        case "ER_TABLEACCESS_DENIED_ERROR":
        case "ER_COLUMNACCESS_DENIED_ERROR":
        case "ER_SPECIFIC_ACCESS_DENIED_ERROR":
        case "ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION":
        case "ER_OPTION_PREVENTS_STATEMENT":
        case "1044":
        case "1142":
        case "1143":
        case "1227":
        case "1290":
        case "1792":
          return "PERMISSION_DENIED";
        case "57014":
        case "ETIMEDOUT":
        case "CONNECT_TIMEOUT":
        case "TIMEOUT":
        case "PROTOCOL_SEQUENCE_TIMEOUT":
        case "ER_QUERY_TIMEOUT":
        case "ER_QUERY_INTERRUPTED":
        case "3024":
        case "1317":
          return "TIMEOUT";
        case "ECONNREFUSED":
        case "ENOTFOUND":
        case "EAI_AGAIN":
        case "EHOSTUNREACH":
        case "ENETUNREACH":
        case "ECONNRESET":
        case "EPIPE":
        case "PROTOCOL_CONNECTION_LOST":
        case "ER_SERVER_SHUTDOWN":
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
