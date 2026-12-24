import { userRoute } from "@/src/http/handle";
import { cuisinesNearby } from "@/src/services/catalogue";

/** The cuisines Browse should offer this user. */
export const GET = userRoute("cuisines", (ctx) => cuisinesNearby(ctx));
