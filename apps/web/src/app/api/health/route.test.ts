import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";

describe("GET /api/health", () => {
  it("M0-P2 menjawab { ok: true, ... } untuk host lokal", async () => {
    const req = new NextRequest("http://localhost:3200/api/health", {
      headers: { host: "localhost:3200" },
    });

    const res = await GET(req, { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.status).toBe("ok");
  });
});
