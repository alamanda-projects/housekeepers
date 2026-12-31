import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { apiHandler } from "./handler";
import { ApiError, ERROR_CODES, ERROR_STATUS } from "./errors";
import { isHostAllowed } from "./host";

const emptyCtx = { params: Promise.resolve({}) };

function get(path: string, host?: string) {
  return new NextRequest(`http://${host ?? "localhost:3200"}${path}`, {
    headers: host ? { host } : undefined,
  });
}

describe("host header", () => {
  it("M0-N1 menolak Host di luar daftar dengan kode error dari registry", async () => {
    const handler = vi.fn(() => ({ status: "ok" }));
    const route = apiHandler({ name: "test_host", handler });

    const res = await route(get("/api/health", "jahat.example"), emptyCtx);

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(ERROR_CODES).toContain(body.error.code);
    expect(body.error.code).toBe("HOST_NOT_ALLOWED");
    expect(body.error.message.length).toBeGreaterThan(5);
    expect(handler).not.toHaveBeenCalled();
  });

  it("menerima localhost, 127.0.0.1, dan [::1] dengan atau tanpa port", () => {
    expect(isHostAllowed("localhost")).toBe(true);
    expect(isHostAllowed("localhost:3200")).toBe(true);
    expect(isHostAllowed("127.0.0.1:3200")).toBe(true);
    expect(isHostAllowed("[::1]:3200")).toBe(true);
    expect(isHostAllowed("[::1]")).toBe(true);
    expect(isHostAllowed("jahat.example")).toBe(false);
    expect(isHostAllowed(null)).toBe(false);
  });

  it("menerima host tambahan dari allowedHosts", () => {
    expect(isHostAllowed("peta.contoh.id:3200", ["peta.contoh.id"])).toBe(true);
    expect(isHostAllowed("PETA.contoh.id", ["peta.contoh.id"])).toBe(true);
  });
});

describe("apiHandler", () => {
  it("M0-P2 membungkus data dengan { ok: true, data }", async () => {
    const route = apiHandler({ name: "test_ok", handler: () => ({ status: "ok" }) });

    const res = await route(get("/api/health", "localhost:3200"), emptyCtx);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, data: { status: "ok" } });
  });

  it("ApiError dipetakan ke status dan kode dari registry", async () => {
    const route = apiHandler({
      name: "test_not_found",
      handler: () => {
        throw new ApiError("NOT_FOUND");
      },
    });

    const res = await route(get("/api/health", "localhost:3200"), emptyCtx);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");
  });

  it("error tak terduga menjadi INTERNAL tanpa membocorkan detail", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const route = apiHandler({
      name: "test_boom",
      handler: () => {
        throw new Error("host=rahasia user=sandi");
      },
    });

    const res = await route(get("/api/health", "localhost:3200"), emptyCtx);
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.error.code).toBe("INTERNAL");
    expect(JSON.stringify(body)).not.toContain("rahasia");
    spy.mockRestore();
  });

  it("M0-R2 mencatat hanya nama route, kode, dan jenis error", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const secret = new Error("pesan-rahasia") as Error & { cause?: unknown };
    secret.cause = new Error("cause-rahasia");
    const route = apiHandler({
      name: "test_log_aman",
      handler: () => {
        throw secret;
      },
    });

    try {
      const res = await route(get("/api/health", "localhost:3200"), emptyCtx);
      expect(res.status).toBe(500);

      const args = spy.mock.calls.flat();
      expect(args).not.toContain(secret);

      const text = args
        .map((value) => {
          if (typeof value === "string") return value;
          if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack}`;
          return JSON.stringify(value);
        })
        .join("\n");

      expect(text).toContain("test_log_aman");
      expect(text).toContain("INTERNAL");
      expect(text).toContain("Error");
      expect(text).not.toContain("pesan-rahasia");
      expect(text).not.toContain("cause-rahasia");
      expect(text).not.toContain(secret.stack ?? "");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("registry error", () => {
  it("setiap kode punya status dan pesan", async () => {
    const { copy } = await import("@/lib/copy");
    for (const code of ERROR_CODES) {
      expect(ERROR_STATUS[code]).toBeGreaterThanOrEqual(400);
      expect(copy.en.errors[code].length).toBeGreaterThan(5);
      expect(copy.id.errors[code].length).toBeGreaterThan(5);
    }
  });
});
