import { userRoute } from "@/src/http/handle";
import { cancelOrder, orderIdInput } from "@/src/services/orders";

export const POST = userRoute("cancel_order", (ctx, _request, params) =>
  cancelOrder(ctx, orderIdInput.parse({ order_id: params.id })),
);
