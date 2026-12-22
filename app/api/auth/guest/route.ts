import { publicRoute, readJson, setLoginCookie } from "@/src/http/handle";
import { createEvalUser, createToken, evalTokenInput } from "@/src/services/accounts";

/** Lets someone try Genie with just a diet and a city, without signing up. */
export const POST = publicRoute("guest", async (db, request) => {
  const userId = await createEvalUser(db, await readJson(request, evalTokenInput));
  const { token, expiresAt } = await createToken(db, userId, "login");
  return setLoginCookie(Response.json({ ok: true }, { status: 201 }), token, expiresAt);
});
