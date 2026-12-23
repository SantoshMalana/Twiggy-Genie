import { readJson, userRoute } from "@/src/http/handle";
import { groupCode, pickDish, pickInput } from "@/src/services/groups";

export const POST = userRoute("pick_dish", async (ctx, request, params) =>
  pickDish(ctx, groupCode.parse(params.code), await readJson(request, pickInput)),
);
