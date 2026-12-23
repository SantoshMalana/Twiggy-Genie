import { and, count, desc, eq, gt } from "drizzle-orm";
import { messages } from "../db/schema";
import { settings } from "../settings";
import type { Ctx } from "./context";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  /** Text and tool results, in the format the chat page shows. */
  parts: { type: string; [key: string]: unknown }[];
}

/** The latest messages, oldest first. */
export async function loadChat(ctx: Ctx, limit: number): Promise<ChatMessage[]> {
  const rows = await ctx.db
    .select()
    .from(messages)
    .where(eq(messages.userId, ctx.userId))
    .orderBy(desc(messages.createdAt))
    .limit(limit);
  return rows.reverse().map((row) => ({
    id: row.id,
    role: row.role as ChatMessage["role"],
    parts: row.parts as ChatMessage["parts"],
  }));
}

export async function saveMessage(ctx: Ctx, message: Pick<ChatMessage, "role" | "parts">) {
  await ctx.db.insert(messages).values({ userId: ctx.userId, ...message });
}

/**
 * Stops one visitor, or a crowd of new users, from using up the AI budget.
 * Messages that need no AI, such as "yes" and "where is my order", are always
 * answered. Returns whose limit was reached, or null.
 */
export async function aiLimitReached(ctx: Ctx): Promise<"user" | "everyone" | null> {
  const dayAgo = new Date(ctx.now.getTime() - 24 * 60 * 60 * 1000);
  const sentBy = async (onlyThisUser: boolean) => {
    const [row] = await ctx.db
      .select({ sent: count() })
      .from(messages)
      .where(
        and(
          eq(messages.role, "user"),
          gt(messages.createdAt, dayAgo),
          onlyThisUser ? eq(messages.userId, ctx.userId) : undefined,
        ),
      );
    return row!.sent;
  };
  // The message being answered is already saved, hence "more than".
  if ((await sentBy(true)) > settings.agent.messagesPerDay) return "user";
  if ((await sentBy(false)) > settings.agent.messagesPerDayForEveryone) return "everyone";
  return null;
}
