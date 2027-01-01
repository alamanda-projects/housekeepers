import { apiHandler } from "@/lib/api/handler";

export const dynamic = "force-dynamic";

export const GET = apiHandler({
  name: "health",
  handler: () => ({ status: "ok" }),
});
