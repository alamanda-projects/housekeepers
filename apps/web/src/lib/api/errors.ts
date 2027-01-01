import { copy } from "@/lib/copy";
import { ERROR_CODES, ERROR_STATUS, type ErrorCode } from "./error-codes";

export { ERROR_CODES, ERROR_STATUS, type ErrorCode };

export type ApiSuccess<T> = { ok: true; data: T };
export type ApiFailure = {
  ok: false;
  error: { code: ErrorCode; message: string };
};
export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

export class ApiError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message?: string) {
    super(message ?? copy.en.errors[code]);
    this.name = "ApiError";
    this.code = code;
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }
}

export function toFailure(err: ApiError): ApiFailure {
  return { ok: false, error: { code: err.code, message: err.message } };
}
