import { userRoute } from "@/src/http/handle";
import { getMenu } from "@/src/services/catalogue";

export const GET = userRoute("menu", (ctx, request, params) =>
  getMenu(ctx, {
    restaurant_id: params.id!,
    query: new URL(request.url).searchParams.get("query") ?? undefined,
  }),
);
