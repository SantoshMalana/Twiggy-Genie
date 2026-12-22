import { userRoute } from "@/src/http/handle";
import { createToken } from "@/src/services/accounts";

/** Creates a token for Claude Desktop, Cursor or MCP Inspector. It is shown only once. */
export const POST = userRoute("create_mcp_token", async (ctx) => {
  const { token, expiresAt } = await createToken(ctx.db, ctx.userId, "mcp");
  return Response.json({ token, expires_at: expiresAt.toISOString() }, { status: 201 });
});
