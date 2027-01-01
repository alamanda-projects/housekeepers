import { apiHandler } from "@/lib/api/handler";
import { withAppData } from "@/lib/api/app-context";
import { ApiError } from "@/lib/api/errors";
import { getTableDetail } from "@/lib/app-data";

export const dynamic = "force-dynamic";

export const GET = apiHandler({
  name: "table_detail",
  handler: ({ params }) =>
    withAppData((db, config) => {
      if (!/^\d+$/.test(params.id ?? "")) throw new ApiError("NOT_FOUND");
      const id = Number(params.id);
      if (!Number.isSafeInteger(id) || id <= 0) throw new ApiError("NOT_FOUND");
      const data = getTableDetail(db, config, params.name, id);
      if (!data) throw new ApiError("NOT_FOUND");
      return data;
    }),
});
