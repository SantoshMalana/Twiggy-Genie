"use client";

import { rupees } from "@/src/domain/money";
import { Icon } from "./icons";
import { FoodMark, Spice } from "./marks";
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
function missed(dish: CardDish): string {
  const asked = dish.you_asked;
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

/** One dish with its photo. Once it is in the cart, Add turns into − and +. */
export function DishCard({
  dish,
  from,
  inCart,
  busy,
  onQuantity,
}: {
  dish: CardDish;
  from?: string;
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
          <Spice level={dish.spice_level} />
        </p>
        {dish.misses && <p className="misses">{missed(dish)}</p>}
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
