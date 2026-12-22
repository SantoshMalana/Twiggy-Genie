import { userRoute } from "@/src/http/handle";
import { orderIdInput, trackOrder } from "@/src/services/orders";

export const GET = userRoute("track_order", (ctx, _request, params) =>
  trackOrder(ctx, orderIdInput.parse({ order_id: params.id })),
);
