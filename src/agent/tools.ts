import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { dynamicTool, jsonSchema, type ToolSet } from "ai";

/** What a tool said: its data with ok: true, or a refusal with ok: false. */
export type Answer = { ok: boolean; code?: string; message?: string; [key: string]: any };

export interface TwiggyTools {
  call(name: string, input?: object): Promise<Answer>;
  /**
   * The tools in the AI SDK's format, limited to the names given. `adjust` lets
   * code add what the user's own words require, such as `milder` on a swap.
   */
  forModel(allowed: (name: string) => boolean, adjust?: (name: string, input: object) => object): ToolSet;
  close(): Promise<void>;
}

/**
 * Connects to our own MCP server as a normal client, with the user's own token.
 * Genie therefore has no more power than Claude Desktop would. The request goes
 * straight to the handler in the same process, so there is no network trip.
 */
export async function connectTools(
  mcp: (request: Request) => Promise<Response>,
  token: string,
): Promise<TwiggyTools> {
  const client = new Client(
    { name: "genie", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://genie.internal/mcp"), {
      fetch: (url, init) => mcp(new Request(url, init)),
      authProvider: { token: async () => token },
    }),
  );
  const { tools } = await client.listTools();

  // An AI may ask for "add to cart" and "preview" together. Running them one after
  // the other, in the order asked, means the preview always sees the new cart.
  let queue: Promise<unknown> = Promise.resolve();
  function call(name: string, input: object = {}): Promise<Answer> {
    const next = queue.then(async () => {
      const result = await client.callTool({ name, arguments: input as Record<string, unknown> });
      const text = (result.content as { text?: string }[])[0]?.text ?? "";
      if (!result.isError) return { ok: true, ...(result.structuredContent as object) };
      return text.startsWith("{")
        ? (JSON.parse(text) as Answer)
        : { ok: false, code: "INVALID_INPUT", message: text };
    });
    queue = next.catch(() => undefined);
    return next;
  }

  return {
    call,
    close: () => client.close(),
    forModel: (allowed, adjust = (_name, input) => input) =>
      Object.fromEntries(
        tools
          .filter((tool) => allowed(tool.name))
          .map((tool) => [
            tool.name,
            dynamicTool({
              description: tool.description,
              inputSchema: jsonSchema(tool.inputSchema as Parameters<typeof jsonSchema>[0]),
              execute: (input) => call(tool.name, adjust(tool.name, input as object)),
            }),
          ]),
      ),
  };
}
