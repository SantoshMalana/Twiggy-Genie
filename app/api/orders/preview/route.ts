import { userRoute } from "@/src/http/handle";
import { previewOrder } from "@/src/services/orders";

export const POST = userRoute("preview_order", (ctx) => previewOrder(ctx));
