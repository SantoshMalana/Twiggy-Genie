import { loginCookie, publicRoute, setLoginCookie } from "@/src/http/handle";
import { revokeToken } from "@/src/services/accounts";

export const POST = publicRoute("logout", async (db, request) => {
  const token = loginCookie(request);
  if (token) await revokeToken(db, token);
  return setLoginCookie(Response.json({ ok: true }), "", new Date(0));
});
