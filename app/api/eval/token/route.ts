import { publicRoute, readJson } from "@/src/http/handle";
import { createEvalUser, createToken, evalTokenInput } from "@/src/services/accounts";

/** Required by the contest: makes a fresh user with this profile and returns an MCP token. */
export const POST = publicRoute("eval_token", async (db, request) => {
  const userId = await createEvalUser(db, await readJson(request, evalTokenInput));
  const { token } = await createToken(db, userId, "eval");
  return { token };
});
