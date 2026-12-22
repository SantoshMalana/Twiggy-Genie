import { readJson, userRoute } from "@/src/http/handle";
import { getProfile, showProfile, updateProfile, updateProfileInput } from "@/src/services/accounts";

export const GET = userRoute("get_profile", async (ctx) =>
  showProfile(await getProfile(ctx.db, ctx.userId)),
);

export const PUT = userRoute("update_profile", async (ctx, request) =>
  showProfile(await updateProfile(ctx, await readJson(request, updateProfileInput))),
);
