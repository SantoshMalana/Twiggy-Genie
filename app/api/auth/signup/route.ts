import { publicRoute, readJson, setLoginCookie } from "@/src/http/handle";
import { createToken, signUp, signUpInput } from "@/src/services/accounts";

export const POST = publicRoute("signup", async (db, request) => {
  const userId = await signUp(db, await readJson(request, signUpInput));
  const { token, expiresAt } = await createToken(db, userId, "login");
  return setLoginCookie(Response.json({ ok: true }, { status: 201 }), token, expiresAt);
});
