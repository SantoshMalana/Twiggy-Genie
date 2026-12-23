"use client";

import type { UIMessage } from "ai/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { WeatherHint } from "@/src/domain/weather";
import { api, type Cart, type Found, type Group, type Order, type Profile } from "./api";
import { Bill } from "./bill";
import { Browse } from "./browse";
import { Chat, useGenie } from "./chat";
import { baseName, type ShownDish } from "./dish-card";
import { ConnectDialog, ProfileDialog } from "./dialogs";
import { GroupDialog } from "./group";
import { Icon, Leaf } from "./icons";
import { moment } from "./moments";
import { Orders } from "./orders";
import { Toasts, useToasts } from "./toasts";

/** The page after logging in: chat or menu on the left, the live bill on the right. */
export function Shop({ profile: first, saved }: { profile: Profile; saved: UIMessage[] }) {
  const [profile, setProfile] = useState(first);
  const [view, setView] = useState<"chat" | "browse" | "orders">("chat");
  const [dialog, setDialog] = useState<"profile" | "connect" | "group" | null>(null);
  const [menu, setMenu] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [changing, setChanging] = useState(false);
  const [text, setText] = useState("");
  const toasts = useToasts();
  const genie = useGenie(saved);
  const { greeting, ideas } = useMemo(() => moment(), []);
  const [weather, setWeather] = useState<WeatherHint | null>(null);

  useEffect(() => {
    api<{ hint: WeatherHint | null }>("/api/weather").then((answer) => setWeather(answer.hint), () => setWeather(null));
  }, [profile.city]);

  // "Top rated near you" on the welcome screen: the best dish of each top restaurant,
  // already filtered by the user's diet and allergies on the server. No AI involved.
  const [popular, setPopular] = useState<ShownDish[]>([]);
  useEffect(() => {
    // Within the user's budget, so a ₹300 user is not shown ₹400 dishes first.
    const budget = profile.budget ? `&max_price=${profile.budget}` : "";
    api<Found>(`/api/restaurants?sort=rating&limit=10${budget}`).then(
      (found) => setPopular(onePerDish(found).slice(0, 8)),
      () => setPopular([]),
    );
  }, [profile]);

  const notify = toasts.show;
  const refresh = useCallback(() => {
    api<Cart>("/api/cart").then(setCart, (error: Error) => notify(error.message, "problem"));
  }, [notify]);

  // The bill follows the chat: it reloads each time a tool in the chat finishes.
  const finished = genie.messages
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "dynamic-tool" && part.state === "output-available").length;
  useEffect(refresh, [refresh, finished, profile]);

  // The host's group order, so the bill can say how many friends' picks are waiting.
  const [group, setGroup] = useState<{ friends: number; waiting: number } | null>(null);
  const hasGroup = group !== null;
  useEffect(() => {
    if (dialog === "group") return;
    const load = () =>
      api<{ group: Group | null }>("/api/groups").then(
        ({ group: mine }) => setGroup(mine && { friends: mine.members.length, waiting: mine.waiting_picks }),
        () => setGroup(null),
      );
    load();
    if (!hasGroup) return;
    const timer = setInterval(load, 8000);
    return () => clearInterval(timer);
  }, [dialog, finished, hasGroup]);

  // The newest order from the last few hours, shown live in the bill panel while the cart is empty.
  const [latest, setLatest] = useState<Order | null>(null);
  useEffect(() => {
    api<{ orders: Order[] }>("/api/orders").then(({ orders }) => setLatest(recentOrder(orders)), () => setLatest(null));
  }, [finished, view]);

  async function setQuantity(dish_id: string, quantity: number) {
    const before = cart?.items.find((item) => item.dish_id === dish_id);
    setChanging(true);
    try {
      const updated = await api<Cart>("/api/cart", { body: { dish_id, quantity, mode: "set" } });
      setCart(updated);
      const name = updated.items.find((item) => item.dish_id === dish_id)?.name ?? before?.name ?? "the dish";
      toasts.show(quantity === 0 ? `Removed ${name}` : before ? `${name}: ${quantity}` : `Added ${name}`);
    } catch (error) {
      toasts.show((error as Error).message, "problem");
    } finally {
      setChanging(false);
    }
  }

  const { address, city } = profile;
  const place = address.includes(city) ? address : `${address}, ${city}`;

  function review() {
    setView("chat");
    genie.sendMessage({ text: "review my order" });
  }

  async function logOut() {
    await api("/api/auth/logout", { method: "POST" });
    window.location.reload();
  }

  return (
    <div className="shop">
      <header className="bar">
        <h1 className="brand"><Leaf /> <span>Twiggy Genie</span></h1>
        <button className="where" onClick={() => setDialog("profile")} title="Change your address, diet or allergies">
          <Icon name="pin" size={15} /> <span>{place}</span>
        </button>
        <nav aria-label="Views">
          <button aria-pressed={view === "chat"} onClick={() => setView("chat")}>Ask Genie</button>
          <button aria-pressed={view === "browse"} onClick={() => setView("browse")}>Browse</button>
          <button aria-pressed={view === "orders"} onClick={() => setView("orders")}>Orders</button>
        </nav>
        <div className="more">
          <button className="plug" onClick={() => setDialog("connect")}><Icon name="plug" size={16} /> Use in Claude</button>
          <button className="menu-button" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Icon name="more" size={22} />
          </button>
          {menu && (
            <div className="menu" role="menu" onClick={() => setMenu(false)}>
              <button role="menuitem" onClick={() => setDialog("profile")}>Diet, allergies and address</button>
              <button role="menuitem" onClick={() => setDialog("group")}>Order with friends</button>
              <button role="menuitem" onClick={() => setDialog("connect")}>Use in Claude</button>
              <button role="menuitem" onClick={logOut}>Log out</button>
            </div>
          )}
        </div>
      </header>

      <main>
        <div hidden={view !== "chat"}>
          <Chat
            genie={genie}
            cart={cart}
            busy={changing}
            onQuantity={setQuantity}
            greeting={greeting}
            weather={weather}
            ideas={ideas}
            text={text}
            setText={setText}
            popular={popular}
          />
        </div>
        {view === "orders" && (
          <Orders
            onStart={() => setView("chat")}
            onReorder={() => {
              refresh();
              review();
            }}
          />
        )}
        {view === "browse" && <Browse key={JSON.stringify(profile)} cart={cart} busy={changing} onQuantity={setQuantity} />}
      </main>

      <Bill
        cart={cart}
        latest={view === "orders" ? null : latest}
        busy={changing || genie.status !== "ready"}
        group={group}
        onQuantity={setQuantity}
        onReview={review}
        onGroup={() => setDialog("group")}
      />

      <Toasts toasts={toasts.list} />

      {dialog === "group" && <GroupDialog onClose={() => setDialog(null)} onCartChanged={refresh} />}
      {dialog === "profile" && (
        <ProfileDialog
          profile={profile}
          onClose={() => setDialog(null)}
          onSaved={(changed) => {
            setProfile(changed);
            setDialog(null);
            toasts.show("Saved. Genie will use these from now on.");
          }}
        />
      )}
      {dialog === "connect" && <ConnectDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

/** One card per dish name, from the best-rated restaurants first. */
function onePerDish(found: Found): ShownDish[] {
  const seen = new Set<string>();
  const shown: ShownDish[] = [];
  for (const place of found.restaurants) {
    const dish = place.dishes.find((candidate) => !seen.has(baseName(candidate.name)));
    if (!dish) continue;
    seen.add(baseName(dish.name));
    shown.push({ dish, from: place.name, cuisine: place.cuisine });
  }
  return shown;
}

const RECENT_HOURS = 3;

function recentOrder(orders: Order[]): Order | null {
  const newest = orders[0];
  const placed = newest?.timeline.find((step) => step.status === "PLACED")?.at;
  if (!newest || !placed || newest.status === "CANCELLED") return null;
  return Date.now() - new Date(placed).getTime() < RECENT_HOURS * 3_600_000 ? newest : null;
}
