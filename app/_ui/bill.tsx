"use client";

import { useEffect, useRef, useState } from "react";
import { rupees } from "@/src/domain/money";
import type { Cart, Order } from "./api";
import { Icon } from "./icons";
import { OrderCard } from "./order-card";
import { dishPhoto, Photo } from "./photos";

const DIET_NAMES = { veg: "Vegetarian", jain: "Jain", eggetarian: "Vegetarian with eggs", nonveg: "" };

/**
 * The live cart, drawn as a restaurant bill. On phones it is a bar that opens into the full bill.
 * With an empty cart it shows your latest order instead, live, so you can watch it while you chat.
 */
export function Bill({
  cart,
  busy,
  latest,
  group,
  onQuantity,
  onReview,
  onGroup,
}: {
  cart: Cart | null;
  busy: boolean;
  latest?: Order | null;
  /** The host's open group order, if any: how many friends joined and how many picks wait. */
  group?: { friends: number; waiting: number } | null;
  onQuantity: (dishId: string, quantity: number) => void;
  onReview: () => void;
  onGroup: () => void;
}) {
  const [open, setOpen] = useState(false);
  const changed = useChangedLines(cart);
  const { diet, allergens } = cart?.limits_in_force ?? { diet: "nonveg" as const, allergens: [] };
  const checks = [DIET_NAMES[diet], ...allergens.map((name) => `No ${name.replace("_", " ")}`)].filter(Boolean);

  // On phones the open bill covers half the screen, so Escape or a tap outside closes it.
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
  const share = cart?.budget ? cart.total / cart.budget : 0;

  return (
    <aside className={`bill ${open ? "open" : ""} ${count ? "" : "empty"}`} aria-label="Your cart">
      {open && <div className="bill-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />}
      {count > 0 && (
        <button className="bill-bar" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Icon name="cart" size={18} />
          <span>{count} {count === 1 ? "item" : "items"}</span>
          <b className="amount">{rupees(cart!.total)}</b>
          <span className="toggle">{open ? "Hide bill" : "View bill"}</span>
        </button>
      )}
      <div className="bill-body">
        {!count && latest ? (
          <>
            <p className="kicker">Your order</p>
            <OrderCard key={latest.order_id} first={latest} compact />
            <p className="quiet next-cart">Want something else? Ask Genie or add a dish from Browse, and a new bill starts here.</p>
          </>
        ) : (
          <header>
            <p className="kicker">Your bill</p>
            <h2>{cart?.restaurant?.name ?? "Your cart is empty"}</h2>
          </header>
        )}
        {!count ? (
          !latest && <p className="quiet">Ask Genie for something, or add a dish from Browse. It appears here as soon as it is in your cart.</p>
        ) : (
          <>
            <ul className="bill-lines">
              {cart!.items.map((item) => (
                <li key={item.dish_id} className={changed.has(item.dish_id) ? "flash" : ""}>
                  <Photo src={dishPhoto(item.name)} label={item.name} className="thumb" />
                  <span className="name">{item.name}</span>
                  <span className="stepper">
                    <button aria-label={`One less ${item.name}`} disabled={busy} onClick={() => onQuantity(item.dish_id, item.quantity - 1)}>&minus;</button>
                    <b>{item.quantity}</b>
                    <button aria-label={`One more ${item.name}`} disabled={busy || item.quantity >= 20} onClick={() => onQuantity(item.dish_id, item.quantity + 1)}>+</button>
                  </span>
                  <span className="amount">{rupees(item.line_total)}</span>
                  {item.quantity > 1 && <span className="each">{rupees(item.unit_price)} each</span>}
                </li>
              ))}
            </ul>
            <p className="total"><span>Total</span><span>{rupees(cart!.total)}</span></p>
            {cart!.budget && (
              <div className={`budget ${share > 1 ? "over" : share > 0.8 ? "near" : ""}`}>
                <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={cart!.budget} aria-valuenow={cart!.total} aria-label="Budget used">
                  <i style={{ width: `${Math.min(share, 1) * 100}%` }} />
                </div>
                <p>
                  {share > 1
                    ? `${rupees(cart!.total - cart!.budget)} over your ${rupees(cart!.budget)} budget`
                    : `${rupees(cart!.budget - cart!.total)} left of your ${rupees(cart!.budget)} budget`}
                </p>
              </div>
            )}
            <button className="review" disabled={busy} onClick={() => { setOpen(false); onReview(); }}>Review order</button>
            <button className="group-button" onClick={() => { setOpen(false); onGroup(); }}>
              <Icon name="people" size={18} />
              {group ? (
                <span>
                  Group order: {group.friends} {group.friends === 1 ? "friend" : "friends"}
                  {group.waiting > 0 && <b> · {group.waiting} {group.waiting === 1 ? "pick" : "picks"} waiting</b>}
                </span>
              ) : (
                <span>Order with friends</span>
              )}
            </button>
          </>
        )}
        {checks.length > 0 && (
          <div className="limits">
            <p className="kicker">Checked on every dish</p>
            <ul aria-label="Checked on every dish">
              {checks.map((check) => <li key={check}><Icon name="check" size={13} /> {check}</li>)}
            </ul>
          </div>
        )}
      </div>
    </aside>
  );
}

/** Which lines changed since the last render, so they can light up for a moment. */
function useChangedLines(cart: Cart | null): Set<string> {
  const before = useRef<Map<string, number> | null>(null);
  const [changed, setChanged] = useState(new Set<string>());
  useEffect(() => {
    if (!cart) return;
    const now = new Map(cart.items.map((item) => [item.dish_id, item.quantity]));
    const previous = before.current;
    before.current = now;
    if (!previous) return; // the first load is not a change
    const different = [...now].filter(([id, quantity]) => previous.get(id) !== quantity).map(([id]) => id);
    if (different.length === 0) return;
    setChanged(new Set(different));
    const done = setTimeout(() => setChanged(new Set()), 1200);
    return () => clearTimeout(done);
  }, [cart]);
  return changed;
}
