import { userRoute } from "@/src/http/handle";
import { addPicksToCart, groupCode } from "@/src/services/groups";

export const POST = userRoute("add_group_picks", (ctx, _request, params) =>
  addPicksToCart(ctx, groupCode.parse(params.code)),
);
