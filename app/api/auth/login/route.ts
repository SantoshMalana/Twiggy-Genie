import { publicRoute, readJson, setLoginCookie } from "@/src/http/handle";
import { createToken, logIn, logInInput } from "@/src/services/accounts";

export const POST = publicRoute("login", async (db, request) => {
  const userId = await logIn(db, await readJson(request, logInInput));
  const { token, expiresAt } = await createToken(db, userId, "login");
  return setLoginCookie(Response.json({ ok: true }), token, expiresAt);
});
