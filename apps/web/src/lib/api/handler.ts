import { NextRequest, NextResponse } from "next/server";
import { ApiError, toFailure, type ApiEnvelope } from "./errors";
import { isHostAllowed } from "./host";
import { allowedHostsFromConfig } from "@/lib/config/config";

export interface HandlerContext {
  req: NextRequest;
  params: Record<string, string>;
}

export type NextRouteHandler = (
  req: NextRequest,
  ctx: { params: Promise<Record<string, string>> },
) => Promise<NextResponse>;

export interface ApiHandlerOptions<TData> {
  name: string;
  /** Additional allowed Host header values on top of the defaults. */
  allowedHosts?: readonly string[];
  handler: (ctx: HandlerContext) => Promise<TData> | TData;
}

/**
 * Mandatory wrapper for every API route (05-conventions §API).
 * Rejects unknown Host headers, then wraps the result in `{ ok, ... }`.
 */
export function apiHandler<TData>(opts: ApiHandlerOptions<TData>): NextRouteHandler {
  return async function route(req, ctx): Promise<NextResponse> {
    try {
      const allowedHosts = opts.allowedHosts ?? allowedHostsFromConfig();
      if (!isHostAllowed(req.headers.get("host"), allowedHosts)) {
        throw new ApiError("HOST_NOT_ALLOWED");
      }

      const params = ctx?.params ? await ctx.params : {};
      const data = await opts.handler({ req, params });
      return NextResponse.json({ ok: true, data } satisfies ApiEnvelope<TData>);
    } catch (err) {
      const apiErr = normalizeError(err, opts.name);
      return NextResponse.json(toFailure(apiErr), { status: apiErr.status });
    }
  };
}

function errorType(err: unknown): string {
  if (err instanceof Error) return err.name || "Error";
  return typeof err;
}

function normalizeError(err: unknown, routeName: string): ApiError {
  if (err instanceof ApiError) return err;

  const apiErr = new ApiError("INTERNAL");
  console.error(`[api:${routeName}] code=${apiErr.code} type=${errorType(err)}`);
  return apiErr;
}
