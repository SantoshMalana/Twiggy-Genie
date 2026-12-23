import { userRoute } from "@/src/http/handle";
import { weatherHere } from "@/src/services/weather";

/** A food idea for the weather where the user is. Null when the weather service does not answer. */
export const GET = userRoute("weather", async (ctx) => ({ hint: await weatherHere(ctx) }));
