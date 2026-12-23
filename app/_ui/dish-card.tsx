"use client";

import { rupees } from "@/src/domain/money";
import { Icon } from "./icons";
import { isSweet } from "@/src/domain/taste";
import { FoodMark, Taste } from "./marks";
import { dishPhoto, Photo } from "./photos";

export interface CardDish {
  dish_id: string;
  name: string;
  price: number;
  type: "veg" | "egg" | "nonveg";
  spice_level: number;
  rating: number;
  eta_minutes?: number;
  /** For a near match: the filter it does not meet, and what the user asked for. */
  misses?: string;
  you_asked?: number;
}

/** "max_price" with you_asked 200 becomes "₹23 over ₹200". */
function missed(dish: CardDish, sweet: boolean): string {
  const asked = dish.you_asked;
  // A sweet's spice level means nothing, so it never misses "on spice" in words.
  if (sweet && (dish.misses === "min_spice" || dish.misses === "max_spice")) return "Close match";
  switch (dish.misses) {
    case "max_price":
      return asked ? `${rupees(dish.price - asked)} over ${rupees(asked)}` : "Costs more";
    case "max_eta_minutes":
      return asked && dish.eta_minutes ? `${dish.eta_minutes - asked} min slower` : "Takes longer";
    case "min_spice":
      return "Less spicy than asked";
    case "max_spice":
      return "Spicier than asked";
    case "min_rating":
      return "Rated lower";
    default:
      return "Close match";
  }
}

/** A dish card's data with where it comes from. */
export interface ShownDish {
  dish: CardDish;
  from: string;
  cuisine: string;
}

/** "Masala Dosa (Combo)" and "Masala Dosa" are one dish for "show each dish once". */
export const baseName = (name: string) => name.replace(/ \((Regular|Large|Combo|Special|Small|Half|Full)\)$/, "");

/** One dish with its photo. Once it is in the cart, Add turns into − and +. */
export function DishCard({
  dish,
  from,
  cuisine,
  inCart,
  busy,
  onQuantity,
}: {
  dish: CardDish;
  from?: string;
  /** The restaurant's cuisine. Desserts show "Sweet" instead of a spice level. */
  cuisine?: string;
  inCart: number;
  busy: boolean;
  onQuantity: (dishId: string, quantity: number) => void;
}) {
  return (
    <article className="dish-card">
      <Photo src={dishPhoto(dish.name)} label={dish.name} />
      <div className="dish-body">
        <h4>
          <FoodMark type={dish.type} /> {dish.name}
        </h4>
        {from && <p className="quiet from">{from}</p>}
        <p className="facts">
          <span className="rating"><Icon name="star" size={13} /> {dish.rating.toFixed(1)}</span>
          {dish.eta_minutes !== undefined && <span>{dish.eta_minutes} min</span>}
          <Taste level={dish.spice_level} cuisine={cuisine} />
        </p>
        {dish.misses && <p className="misses">{missed(dish, isSweet(cuisine))}</p>}
        <div className="dish-foot">
          <b className="amount">{rupees(dish.price)}</b>
          {inCart > 0 ? (
            <span className="stepper small">
              <button aria-label={`One less ${dish.name}`} disabled={busy} onClick={() => onQuantity(dish.dish_id, inCart - 1)}>&minus;</button>
              <b>{inCart}</b>
              <button aria-label={`One more ${dish.name}`} disabled={busy || inCart >= 20} onClick={() => onQuantity(dish.dish_id, inCart + 1)}>+</button>
            </span>
          ) : (
            <button className="add" disabled={busy} aria-label={`Add ${dish.name}`} onClick={() => onQuantity(dish.dish_id, 1)}>Add</button>
          )}
        </div>
      </div>
    </article>
  );
}
