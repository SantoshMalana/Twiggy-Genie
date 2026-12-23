"use client";

import { Chat as ChatState, useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai/ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { WeatherHint } from "@/src/domain/weather";
import { orderWaitingForYes } from "@/src/agent/waiting";
import type { Cart, Found, Order, Preview } from "./api";
import { BillCard, RefusalCard, SecondYesCard } from "./cards";
import { Carousel } from "./carousel";
import { DishCard, type CardDish, type ShownDish } from "./dish-card";
import { Icon } from "./icons";
import { OrderCard } from "./order-card";
import { RichText } from "./rich-text";
import { Trail, working, type ReplyInfo, type ToolPart } from "./trail";
import { MicButton, SpeakerButton, speak, useReadAloud } from "./voice";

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

export type Genie = ReturnType<typeof useGenie>;

interface Props {
  genie: Genie;
  cart: Cart | null;
  busy: boolean;
  onQuantity: (dishId: string, quantity: number) => void;
  /** A food idea for the weather where the user is. */
  weather?: WeatherHint | null;
  ideas: string[];
  greeting: string;
  text: string;
  setText: (text: string) => void;
  popular: ShownDish[];
}

export function Chat({ genie, cart, busy: changing, onQuantity, weather, ideas, greeting, text, setText, popular }: Props) {
  const { messages, sendMessage, status, error } = genie;
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const busy = status === "submitted" || status === "streaming";
  const readAloud = useReadAloud();
  const narrow = useNarrow();
  const spoken = useRef(messages.at(-1)?.id);

  // "/" jumps to the message box, as in many chat apps.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]");
      if (event.key === "/" && !typing) {
        event.preventDefault();
        box.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Read each new reply aloud once it is complete, if the user switched that on.
  useEffect(() => {
    const reply = messages.at(-1);
    if (!readAloud.on || busy || reply?.role !== "assistant" || spoken.current === reply.id) return;
    spoken.current = reply.id;
    const words = reply.parts.map((part) => (part.type === "text" ? part.text : "")).join(" ").trim();
    if (words) speak(words);
  }, [messages, busy, readAloud.on]);

  // Follow new messages, unless the user has scrolled up to read something.
  // The jump is instant: a smooth scroll reports positions on the way down,
  // and a tall card (a bill) would make those look like the user scrolled up.
  useEffect(() => {
    if (atBottom) list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "instant" });
  }, [messages, status, atBottom]);

  function send(message: string) {
    if (busy || !message.trim()) return;
    sendMessage({ text: message.trim() });
    setText("");
    setAtBottom(true);
  }

  const inCart = (dishId: string) => cart?.items.find((item) => item.dish_id === dishId)?.quantity ?? 0;
  const lastReply = messages.findLast((message) => message.role === "assistant");
  const waiting = !busy && !!orderWaitingForYes(messages);
  const streamingParts = (busy && messages.at(-1)?.role === "assistant" ? messages.at(-1)!.parts : []) as ToolPart[];
  const doing = busy
    ? (working(streamingParts.filter((part) => part.type === "dynamic-tool")) ?? (status === "submitted" ? "Genie is thinking" : undefined))
    : undefined;

  return (
    <section className="chat">
      <div
        className="messages"
        role="log"
        aria-label="Conversation with Genie"
        ref={list}
        onScroll={(event) => {
          const el = event.currentTarget;
          setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 120);
        }}
      >
        {messages.length === 0 && (
          <div className="welcome">
            <h2>{greeting}</h2>
            <p className="quiet">Say what you feel like eating. Genie finds it, fills your cart and shows the bill. Nothing is ordered until you say yes.</p>
            {weather && (
              <div className={`weather ${weather.mood}`}>
                <Icon name={weather.mood === "rain" ? "rain" : "sun"} size={22} />
                <div>
                  <p>{weather.text}</p>
                  {weather.idea && <button className="link" onClick={() => send(weather.idea!)}>{weather.idea}</button>}
                  <small>Weather by <a href="https://open-meteo.com" target="_blank" rel="noreferrer">Open-Meteo</a></small>
                </div>
              </div>
            )}
            <div className="ideas">
              {ideas.map((idea) => <button key={idea} onClick={() => send(idea)}>{idea}</button>)}
            </div>
            {popular.length > 0 && (
              <section className="popular" aria-labelledby="popular-title">
                <h3 id="popular-title">Top rated near you</h3>
                <p className="quiet">Only dishes that fit your diet and allergies. Add one, or just ask.</p>
                <Carousel label="Top rated dishes near you">
                  {popular.map(({ dish, from, cuisine }) => (
                    <div role="listitem" key={dish.dish_id}>
                      <DishCard dish={dish} from={from} cuisine={cuisine} inCart={inCart(dish.dish_id)} busy={changing || busy} onQuantity={onQuantity} />
                    </div>
                  ))}
                </Carousel>
              </section>
            )}
          </div>
        )}

        {messages.map((message) =>
          message.role === "user" ? (
            <div key={message.id} className="message user">
              {message.parts.map((part, i) => (part.type === "text" ? <p key={i}>{part.text}</p> : null))}
            </div>
          ) : (
            <GenieMessage
              key={message.id}
              message={message}
              current={message === lastReply && waiting}
              inCart={inCart}
              busy={changing || busy}
              onQuantity={onQuantity}
            />
          ),
        )}

        {doing && (
          <p className="working" role="status">
            <span className="dots" aria-hidden="true"><i /><i /><i /></span> {doing}
          </p>
        )}
        {!busy && lastReply && lastReply === messages.at(-1) && (
          <QuickReplies message={lastReply} waiting={waiting} cart={cart} send={send} focus={() => box.current?.focus()} />
        )}
        {error && <p className="problem" role="alert">{readable(error)}</p>}
      </div>

      {!atBottom && (
        <button className="jump" onClick={() => setAtBottom(true)}>
          <Icon name="down" size={16} /> Latest
        </button>
      )}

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
          placeholder={
            waiting
              ? narrow ? "Say yes, or change it" : "Say yes, or tell Genie what to change"
              : narrow ? "What would you like?" : "Tell Genie what you want, in English or Hinglish"
          }
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <MicButton
          disabled={busy}
          onWords={setText}
          onDone={(words) => {
            // Voice never places an order by itself: with a bill waiting, the words wait for Send.
            if (waiting) box.current?.focus();
            else send(words);
          }}
        />
        {readAloud.supported && <SpeakerButton on={readAloud.on} toggle={readAloud.toggle} />}
        <button className="go send" disabled={busy || !text.trim()} aria-label="Send">
          <span>Send</span>
          <Icon name="send" size={18} />
        </button>
      </form>
    </section>
  );
}

function GenieMessage({
  message,
  current,
  inCart,
  busy,
  onQuantity,
}: {
  message: UIMessage;
  current: boolean;
  inCart: (dishId: string) => number;
  busy: boolean;
  onQuantity: (dishId: string, quantity: number) => void;
}) {
  const tools = message.parts.filter((part) => part.type === "dynamic-tool") as unknown as ToolPart[];
  const hasBill = tools.some((t) => t.toolName === "preview_order" && t.output?.ok);
  const cards: ReactNode[] = [];

  for (const tool of tools) {
    const { output, toolName, toolCallId: key } = tool;
    if (!output) continue;
    if (toolName === "search_restaurants" && output.ok && !hasBill) {
      const found = output as Found;
      const dishes: { dish: CardDish; from: string; cuisine: string }[] = found.restaurants.flatMap((place) =>
        place.dishes.map((dish) => ({ dish, from: place.name, cuisine: place.cuisine })),
      );
      const closest = (found.why_empty?.closest ?? []).map((dish) => ({ dish, from: dish.restaurant.name, cuisine: dish.restaurant.cuisine }));
      const shown = (dishes.length ? dishes : closest).slice(0, 6);
      if (shown.length) {
        cards.push(
          <Carousel key={key} label={dishes.length ? "Dishes found" : "The closest dishes"}>
            {shown.map(({ dish, from, cuisine }) => (
              <div role="listitem" key={dish.dish_id}>
                <DishCard dish={dish} from={from} cuisine={cuisine} inCart={inCart(dish.dish_id)} busy={busy} onQuantity={onQuantity} />
              </div>
            ))}
          </Carousel>,
        );
      }
    }
    if (toolName === "get_menu" && output.ok && !hasBill) {
      cards.push(
        <Carousel key={key} label={`Menu at ${output.restaurant.name}`}>
          {(output.dishes as CardDish[]).slice(0, 8).map((dish) => (
            <div role="listitem" key={dish.dish_id}>
              <DishCard dish={dish} from={output.restaurant.name} cuisine={output.restaurant.cuisine} inCart={inCart(dish.dish_id)} busy={busy} onQuantity={onQuantity} />
            </div>
          ))}
        </Carousel>,
      );
    }
    if (toolName === "add_to_cart" && !output.ok) cards.push(<RefusalCard key={key} code={output.code} message={output.message} />);
    if (toolName === "preview_order" && output.ok) cards.push(<BillCard key={key} preview={output as Preview} current={current} />);
    if (toolName === "place_order" && output.code === "SECOND_YES_NEEDED") cards.push(<SecondYesCard key={key} message={output.message} />);
    if (["place_order", "track_order", "cancel_order"].includes(toolName) && output.ok) {
      cards.push(<OrderCard key={key} first={output as Order} />);
    }
  }

  return (
    <div className="message assistant">
      <Trail parts={tools} info={message.metadata as ReplyInfo | undefined} />
      {message.parts.map((part, i) => (part.type === "text" && part.text.trim() ? <RichText key={i} text={part.text} /> : null))}
      {cards}
    </div>
  );
}

/** Buttons for the likely next step, so nobody has to type "yes". */
function QuickReplies({ message, waiting, cart, send, focus }: { message: UIMessage; waiting: boolean; cart: Cart | null; send: (text: string) => void; focus: () => void }) {
  const tools = message.parts.filter((part) => part.type === "dynamic-tool") as unknown as ToolPart[];
  const order = tools.findLast((t) => ["place_order", "track_order"].includes(t.toolName) && t.output?.ok)?.output as Order | undefined;
  const askedAgain = tools.some((t) => t.toolName === "place_order" && t.output?.code === "SECOND_YES_NEEDED");
  // "Make it two" only makes sense for a single dish ordered once.
  const justOne = cart?.items.length === 1 && cart.items[0]!.quantity === 1;
  if (waiting) {
    return (
      <div className="answers">
        <button className="go" onClick={() => send("yes")}>{askedAgain ? "Yes, still place it" : "Yes, place the order"}</button>
        {justOne && <button className="chip" onClick={() => send("make it two")}>Make it two</button>}
        <button className="chip" onClick={() => send("something cheaper")}>Something cheaper</button>
        <button className="chip" onClick={focus}>Change something</button>
      </div>
    );
  }
  if (order && order.status !== "CANCELLED") {
    return (
      <div className="answers">
        <button className="chip" onClick={() => send("where is my order?")}>Where is my order?</button>
        <button className="chip" onClick={() => send("order my usual")}>Order my usual again</button>
      </div>
    );
  }
  return null;
}

/** Errors arrive as the server's JSON answer. */
function readable(error: Error): string {
  try {
    return JSON.parse(error.message).message;
  } catch {
    return "Genie lost the connection. Send your message again.";
  }
}

/** True on phone-width screens, where long placeholders get cut off. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 600px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}
