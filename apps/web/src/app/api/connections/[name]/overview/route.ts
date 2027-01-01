import { apiHandler } from "@/lib/api/handler";
import { withAppData } from "@/lib/api/app-context";
import { ApiError } from "@/lib/api/errors";
import { getConnectionOverview } from "@/lib/app-data";

export const dynamic = "force-dynamic";

export const GET = apiHandler({
  name: "overview",
  handler: ({ params }) =>
    withAppData((db, config) => {
      const data = getConnectionOverview(db, config, params.name);
      if (!data) throw new ApiError("NOT_FOUND");
      return data;
    }),
});
