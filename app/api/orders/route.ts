import { readJson, userRoute } from "@/src/http/handle";
import { listOrders, placeOrder, placeOrderInput } from "@/src/services/orders";

export const GET = userRoute("list_orders", (ctx) => listOrders(ctx));

export const POST = userRoute("place_order", async (ctx, request) =>
  Response.json(await placeOrder(ctx, await readJson(request, placeOrderInput)), { status: 201 }),
);
