import { userRoute } from "@/src/http/handle";
import { orderEvents } from "@/src/http/order-events";
import { orderIdInput } from "@/src/services/orders";

export const maxDuration = 300; // seconds, because this stream stays open while food is on its way

export const GET = userRoute("order_events", (ctx, request, params) =>
  orderEvents(ctx, orderIdInput.required().parse({ order_id: params.id }).order_id, request.signal),
);
