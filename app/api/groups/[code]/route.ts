import { userRoute } from "@/src/http/handle";
import { groupCode, viewGroup } from "@/src/services/groups";

export const GET = userRoute("view_group", (ctx, _request, params) => viewGroup(ctx, groupCode.parse(params.code)));
