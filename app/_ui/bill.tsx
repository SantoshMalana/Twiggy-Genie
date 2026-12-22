"use client";

import { rupees } from "@/src/domain/money";
import type { Cart } from "./api";

const DIET_NAMES = { veg: "vegetarian", jain: "Jain", eggetarian: "vegetarian with eggs", nonveg: "" };

/** The live cart, drawn as a restaurant bill. */
export function Bill({
  cart,
  busy,
  onQuantity,
  onReview,
}: {
  cart: Cart | null;
  busy: boolean;
  onQuantity: (dishId: string, quantity: number) => void;
  onReview: () => void;
}) {
  const { diet, allergens } = cart?.limits_in_force ?? { diet: "nonveg" as const, allergens: [] };
  const checks = [DIET_NAMES[diet], ...allergens.map((name) => `no ${name}`)].filter(Boolean);

  return (
    <aside className="bill" aria-label="Your cart">
      <h2>{cart?.restaurant?.name ?? "Your bill"}</h2>
      {!cart?.items.length ? (
        <p className="quiet">Nothing here yet. Ask Genie for something, or pick a dish from Browse.</p>
      ) : (
        <>
          <ul>
            {cart.items.map((item) => (
              <li key={item.dish_id}>
                <span className="name">{item.name}</span>
                <span className="stepper">
                  <button aria-label={`One less ${item.name}`} disabled={busy} onClick={() => onQuantity(item.dish_id, item.quantity - 1)}>&minus;</button>
                  <b>{item.quantity}</b>
                  <button aria-label={`One more ${item.name}`} disabled={busy || item.quantity >= 20} onClick={() => onQuantity(item.dish_id, item.quantity + 1)}>+</button>
                </span>
                <span className="amount">{rupees(item.line_total)}</span>
              </li>
            ))}
          </ul>
          {cart.over_budget && (
            <p className="refused">This is over your budget of {rupees(cart.budget!)}. Genie will ask you twice.</p>
          )}
          <p className="total"><span>Total</span><span>{rupees(cart.total)}</span></p>
          <button className="review" disabled={busy} onClick={onReview}>Review order</button>
        </>
      )}
      {checks.length > 0 && <p className="checks">Every dish is checked: {checks.join(", ")}.</p>}
    </aside>
  );
}
