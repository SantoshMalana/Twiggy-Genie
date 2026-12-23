import { readJson, userRoute } from "@/src/http/handle";
import { myGroup, startGroup, startGroupInput } from "@/src/services/groups";

/** The host's open group for their current cart, or null. */
export const GET = userRoute("my_group", (ctx) => myGroup(ctx));

export const POST = userRoute("start_group", async (ctx, request) =>
  startGroup(ctx, await readJson(request, startGroupInput)),
);
