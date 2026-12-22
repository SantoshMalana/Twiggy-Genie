import { userRoute } from "@/src/http/handle";
import { trackOrder } from "@/src/services/orders";

export const GET = userRoute("track_latest_order", (ctx) => trackOrder(ctx, {}));
