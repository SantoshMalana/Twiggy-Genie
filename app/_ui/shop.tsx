"use client";

import type { UIMessage } from "ai/ui";
import { useCallback, useEffect, useState } from "react";
import { api, type Cart, type Profile } from "./api";
import { Bill } from "./bill";
import { Browse } from "./browse";
import { Chat, useGenie } from "./chat";
import { ConnectDialog, ProfileDialog } from "./dialogs";

/** The page after logging in: chat or menu on the left, the live bill on the right. */
export function Shop({ profile: first, saved }: { profile: Profile; saved: UIMessage[] }) {
  const [profile, setProfile] = useState(first);
  const [view, setView] = useState<"chat" | "browse">("chat");
  const [dialog, setDialog] = useState<"profile" | "connect" | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState("");
  const genie = useGenie(saved);

  const refresh = useCallback(() => {
    api<Cart>("/api/cart").then(setCart, (error: Error) => setProblem(error.message));
  }, []);

  // The bill follows the chat: it reloads each time a tool in the chat finishes.
  const finished = genie.messages
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "dynamic-tool" && part.state === "output-available").length;
  useEffect(refresh, [refresh, finished, profile]);

  async function change(body: object) {
    setAdding(true);
    setProblem("");
    try {
      setCart(await api<Cart>("/api/cart", { body }));
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setAdding(false);
    }
  }
  const add = (dish_id: string) => change({ dish_id });

  const { address, city } = profile;
  const place = address.includes(city) ? address : `${address}, ${city}`;

  function review() {
    setView("chat");
    genie.sendMessage({ text: "review my order" });
  }

  return (
    <div className="shop">
      <header className="bar">
        <h1>Twiggy Genie</h1>
        <button className="where" onClick={() => setDialog("profile")}>{place}</button>
        <nav>
          <button aria-pressed={view === "chat"} onClick={() => setView("chat")}>Ask Genie</button>
          <button aria-pressed={view === "browse"} onClick={() => setView("browse")}>Browse</button>
        </nav>
        <div className="more">
          <button className="link" onClick={() => setDialog("connect")}>Use in Claude</button>
          <button
            className="link"
            onClick={async () => {
              await api("/api/auth/logout", { method: "POST" });
              window.location.reload();
            }}
          >
            Log out
          </button>
        </div>
      </header>

      <main>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div hidden={view !== "chat"}><Chat genie={genie} adding={adding} onAdd={add} /></div>
        {view === "browse" && <Browse key={JSON.stringify(profile)} busy={adding} onAdd={add} />}
      </main>

      <Bill
        cart={cart}
        busy={adding || genie.status !== "ready"}
        onQuantity={(dish_id, quantity) => change({ dish_id, quantity, mode: "set" })}
        onReview={review}
      />

      {dialog === "profile" && (
        <ProfileDialog
          profile={profile}
          onClose={() => setDialog(null)}
          onSaved={(changed) => {
            setProfile(changed);
            setDialog(null);
          }}
        />
      )}
      {dialog === "connect" && <ConnectDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
