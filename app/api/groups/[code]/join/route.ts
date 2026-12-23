import { readJson, userRoute } from "@/src/http/handle";
import { groupCode, joinGroup, joinGroupInput } from "@/src/services/groups";

export const POST = userRoute("join_group", async (ctx, request, params) =>
  joinGroup(ctx, groupCode.parse(params.code), await readJson(request, joinGroupInput)),
);
