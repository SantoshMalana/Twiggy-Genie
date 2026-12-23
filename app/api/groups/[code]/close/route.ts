import { userRoute } from "@/src/http/handle";
import { closeGroup, groupCode } from "@/src/services/groups";

export const POST = userRoute("close_group", (ctx, _request, params) => closeGroup(ctx, groupCode.parse(params.code)));
