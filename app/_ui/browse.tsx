"use client";

import { useEffect, useState } from "react";
import { rupees } from "@/src/domain/money";
import { api, type Dish, type Found } from "./api";
import { FoodMark, Spice } from "./marks";

/** A plain menu search. It uses no AI, so ordering still works when every AI provider is down. */
export function Browse({ busy, onAdd }: { busy: boolean; onAdd: (dishId: string) => void }) {
  const [query, setQuery] = useState("");
  const [spicy, setSpicy] = useState(false);
  const [cheap, setCheap] = useState(false);
  const [fast, setFast] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let current = true;
    const wait = setTimeout(async () => {
      const filters = new URLSearchParams({ query, limit: "10" });
      if (spicy) filters.set("min_spice", "3");
      if (cheap) filters.set("max_price", "300");
      if (fast) filters.set("sort", "eta");
      try {
        const result = await api<Found>(`/api/restaurants?${filters}`);
        if (current) (setFound(result), setProblem(""));
      } catch (error) {
        if (current) setProblem((error as Error).message);
      }
    }, 250); // wait until typing pauses
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [query, spicy, cheap, fast]);

  const empty = found?.why_empty;
  return (
    <section className="browse">
      <div className="filters">
        <input
          type="search"
          aria-label="Search dishes, restaurants or cuisines"
          placeholder="Dosa, Chinese, biryani"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label><input type="checkbox" checked={spicy} onChange={(e) => setSpicy(e.target.checked)} /> Spicy</label>
        <label><input type="checkbox" checked={cheap} onChange={(e) => setCheap(e.target.checked)} /> Up to ₹300</label>
        <label><input type="checkbox" checked={fast} onChange={(e) => setFast(e.target.checked)} /> Fastest first</label>
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {!found && !problem && <p className="quiet">Loading dishes</p>}
      {empty && (
        <div className="empty">
          <p>{empty.message}</p>
          {empty.closest.length > 0 && <p>The closest options that are safe for you:</p>}
          {empty.closest.map((dish) => (
            <DishRow key={dish.misses} dish={dish} from={dish.restaurant.name} busy={busy} onAdd={onAdd} />
          ))}
        </div>
      )}
      {found?.restaurants.map((place) => (
        <section key={place.restaurant_id} className="place">
          <h3>{place.name}</h3>
          <p className="quiet">{place.cuisine}, rated {place.rating}</p>
          {place.dishes.map((dish) => <DishRow key={dish.dish_id} dish={dish} busy={busy} onAdd={onAdd} />)}
        </section>
      ))}
    </section>
  );
}

export function DishRow({ dish, from, busy, onAdd }: {
  dish: Dish;
  from?: string;
  busy: boolean;
  onAdd: (dishId: string) => void;
}) {
  return (
    <div className="dish">
      <FoodMark type={dish.type} />
      <div>
        <b>{dish.name}</b>
        <small>
          <Spice level={dish.spice_level} />
          <span className="quiet">{dish.eta_minutes} min{from && ` from ${from}`}</span>
        </small>
      </div>
      <span className="amount">{rupees(dish.price)}</span>
      <button className="add" disabled={busy} aria-label={`Add ${dish.name}`} onClick={() => onAdd(dish.dish_id)}>Add</button>
    </div>
  );
}
