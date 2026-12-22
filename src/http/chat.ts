import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { genie } from "../agent/genie";
import { chainedModel, configuredModels } from "../agent/models";
import { connectTools } from "../agent/tools";
import { checkDailyLimit, loadChat } from "../services/chat";
import type { Ctx } from "../services/context";
import { settings } from "../settings";
import { bearerToken, loginCookie, readJson } from "./handle";
import { handleMcp } from "./mcp";

const chatInput = z.object({ text: z.string().trim().min(1).max(settings.agent.maxMessageLength) });

/** Answers one chat message. The browser sends only the new text, so nobody can fake the history. */
export async function sendMessage(ctx: Ctx, request: Request): Promise<Response> {
  const { text } = await readJson(request, chatInput);
  await checkDailyLimit(ctx);
  const token = bearerToken(request) ?? loginCookie(request)!;
  const tools = await connectTools(handleMcp, token);
  const model = chainedModel(configuredModels());
  return createUIMessageStreamResponse({ stream: genie(ctx, tools, model, text) });
}

export async function chatHistory(ctx: Ctx) {
  return { messages: await loadChat(ctx, 50) };
}
