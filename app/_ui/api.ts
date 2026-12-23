import type { z } from "zod";
import type { ShownProfile } from "@/src/http/session";
import type { cartOutput, orderOutput, previewOutput, searchOutput } from "@/src/mcp/outputs";
import type { addPicksToCart, invitePreview, viewGroup } from "@/src/services/groups";

// The page and the MCP tools share one description of the data, so they cannot drift apart.
export type Profile = ShownProfile;
export type Cart = z.output<typeof cartOutput>;
export type Preview = z.output<typeof previewOutput>;
export type Order = z.output<typeof orderOutput>;
export type Found = z.output<typeof searchOutput>;
export type Dish = Found["restaurants"][number]["dishes"][number];
export type Group = Awaited<ReturnType<typeof viewGroup>>;
export type GroupAdded = Awaited<ReturnType<typeof addPicksToCart>>;
export type Invite = Awaited<ReturnType<typeof invitePreview>>;

/** Calls our API. Throws an Error with a message that can be shown to the user. */
export async function api<T>(path: string, options: { method?: string; body?: object } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: { "content-type": "application/json" },
      body: options.body && JSON.stringify(options.body),
    });
  } catch {
    throw new Error("You seem to be offline. Check your connection and try again.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? "Something went wrong. Try again.");
  return data as T;
}
