import { apiHandler } from "@/lib/api/handler";
import { withAppData } from "@/lib/api/app-context";
import { listConnections } from "@/lib/app-data";

export const dynamic = "force-dynamic";

export const GET = apiHandler({
  name: "connections",
  handler: () =>
    withAppData((db, config) => ({ connections: listConnections(db, config) })),
});
