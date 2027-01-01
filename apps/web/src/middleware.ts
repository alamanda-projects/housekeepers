import { NextRequest, NextResponse } from "next/server";
import { isHostAllowed } from "@/lib/api/host";
import { tryLoadConfig } from "@/lib/config/config";
import { copy } from "@/lib/copy";

// Node runtime so the Host check can read allowed_hosts from housekeepers.yaml.
export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

/**
 * Host header protection applies to pages as well as API routes (05 §API).
 * Both this middleware and apiHandler read allowed_hosts from the same config.
 */
export function middleware(req: NextRequest) {
  const cfg = tryLoadConfig(process.env);
  const allowed = cfg?.allowedHosts ?? [];
  if (isHostAllowed(req.headers.get("host"), allowed)) {
    return NextResponse.next();
  }

  const locale = cfg?.language ?? "id";
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "HOST_NOT_ALLOWED",
          message: copy.en.errors.HOST_NOT_ALLOWED,
        },
      },
      { status: 403 },
    );
  }

  const message = copy[locale].errors.HOST_NOT_ALLOWED;
  const title = copy[locale].home.title;
  return new NextResponse(
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`,
    {
      status: 403,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}
