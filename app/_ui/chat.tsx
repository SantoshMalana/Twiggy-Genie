"use client";

import { Chat as ChatState, useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { orderWaitingForYes } from "@/src/agent/waiting";
import { DishRow } from "./browse";
import type { Found, Order } from "./api";
import { OrderCard } from "./order-card";
import { ToolLine, type ToolPart } from "./tool-line";

const IDEAS = [
  "Something spicy under ₹300 that arrives in 30 minutes",
  "I want something sweet",
  "Kuch halka khilao, zyada teekha nahi",
];

/** Only the new text is sent. The server keeps the conversation, so it cannot be faked. */
const transport = new DefaultChatTransport({
  api: "/api/chat",
  prepareSendMessagesRequest: ({ messages }) => {
    const text = messages.at(-1)!.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
    return { body: { text } };
  },
});

export function useGenie(saved: UIMessage[]) {
  const chat = useMemo(() => new ChatState({ messages: saved, transport }), [saved]);
  return useChat({ chat });
}

export function Chat({
  genie,
  adding,
  onAdd,
}: {
  genie: ReturnType<typeof useGenie>;
  adding: boolean;
  onAdd: (dishId: string) => void;
}) {
  const { messages, sendMessage, status, error } = genie;
  const [text, setText] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  function send(message: string) {
    if (busy || !message.trim()) return;
    sendMessage({ text: message.trim() });
    setText("");
  }

  const last = messages.at(-1);
  return (
    <section className="chat">
      <div className="messages">
        {messages.length === 0 && (
          <div className="ideas">
            <h2>What do you feel like eating?</h2>
            {IDEAS.map((idea) => <button key={idea} onClick={() => send(idea)}>{idea}</button>)}
          </div>
        )}
        {messages.map((message) => (
          <div key={message.id} className={`message ${message.role}`}>
            {message.parts.map((part, i) => {
              if (part.type === "text") return <p key={i}>{part.text}</p>;
              if (part.type !== "dynamic-tool") return null;
              return <Tool key={i} part={part as ToolPart} adding={adding || busy} onAdd={onAdd} />;
            })}
            {message === last && !busy && orderWaitingForYes(messages) && (
              <div className="answers">
                <button className="go" onClick={() => send("yes")}>Yes, place the order</button>
                <button className="plain" onClick={() => box.current?.focus()}>Change something</button>
              </div>
            )}
          </div>
        ))}
        {status === "submitted" && <p className="thinking" role="status">Genie is looking</p>}
        {error && <p className="problem" role="alert">{readable(error)}</p>}
        <div ref={end} />
      </div>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          send(text);
        }}
      >
        <input
          ref={box}
          aria-label="Message to Genie"
          placeholder="Tell Genie what you want"
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="go" disabled={busy || !text.trim()}>Send</button>
      </form>
    </section>
  );
}

function Tool({ part, adding, onAdd }: { part: ToolPart; adding: boolean; onAdd: (dishId: string) => void }) {
  if (part.toolName === "view_cart") return null;
  const { output } = part;
  if ((part.toolName === "place_order" || part.toolName === "track_order") && output?.ok) {
    return <OrderCard first={output as Order} />;
  }
  const found = part.toolName === "search_restaurants" && output?.ok ? (output as Found) : null;
  const best = found?.restaurants.flatMap((place) => place.dishes.map((dish) => ({ dish, place }))).slice(0, 4);
  return (
    <>
      <ToolLine part={part} />
      {best && best.length > 0 && (
        <div className="results">
          {best.map(({ dish, place }) => (
            <DishRow key={dish.dish_id} dish={dish} from={place.name} busy={adding} onAdd={onAdd} />
          ))}
        </div>
      )}
    </>
  );
}

/** Errors arrive as the server's JSON answer. */
function readable(error: Error): string {
  try {
    return JSON.parse(error.message).message;
  } catch {
    return "Genie lost the connection. Send your message again.";
  }
}
