import { chatHistory, sendMessage } from "@/src/http/chat";
import { userRoute } from "@/src/http/handle";

export const maxDuration = 60; // seconds, enough for several AI steps

export const POST = userRoute("chat", sendMessage);

export const GET = userRoute("chat_history", chatHistory);
