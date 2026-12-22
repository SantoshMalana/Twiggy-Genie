import {
  createMcpHandler, OAuthError, OAuthErrorCode, requireBearerAuth, type AuthInfo,
} from "@modelcontextprotocol/server";
import { database, type Db } from "../db/client";
import { createTwiggyServer } from "../mcp/server";
import { verifyToken } from "../services/accounts";

/**
 * Any website may call /mcp, because it only accepts a bearer token and never
 * looks at cookies. A page cannot use a visitor's login without their token.
 */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers":
    "authorization, content-type, accept, last-event-id, mcp-protocol-version, mcp-session-id, mcp-method, mcp-name",
  "access-control-expose-headers": "mcp-session-id, www-authenticate",
};

/** Builds the /mcp endpoint. The database is passed in so tests can use their own. */
export function mcpEndpoint(getDb: () => Db): (request: Request) => Promise<Response> {
  const checkToken = requireBearerAuth({
    verifier: {
      async verifyAccessToken(token): Promise<AuthInfo> {
        const owner = await verifyToken(getDb(), token);
        if (!owner) {
          throw new OAuthError(OAuthErrorCode.InvalidToken, "This token is unknown, expired or cancelled.");
        }
        return {
          token,
          clientId: owner.kind,
          scopes: [],
          expiresAt: Math.floor(owner.expiresAt.getTime() / 1000),
          extra: { userId: owner.userId },
        };
      },
    },
  });

  // A fresh server for every request. The user id comes from the verified token.
  const handler = createMcpHandler(({ authInfo }) =>
    createTwiggyServer({
      db: getDb(),
      userId: authInfo!.extra!.userId as string,
      now: new Date(),
    }),
  );

  return async (request) => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const auth = await checkToken(request);
    const response = auth instanceof Response ? auth : await handler.fetch(request, { authInfo: auth });
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
    return new Response(response.body, { status: response.status, headers });
  };
}

export const handleMcp = mcpEndpoint(database);
