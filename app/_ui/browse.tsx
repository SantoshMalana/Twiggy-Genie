"use client";

import { useEffect, useState } from "react";
import { api, type Cart, type Found } from "./api";
import { DishCard, type CardDish } from "./dish-card";
import { Icon } from "./icons";
import { cuisinePhoto, Photo } from "./photos";

const CUISINES = ["South Indian", "North Indian", "Biryani", "Street Food", "Chinese", "Desserts", "Healthy", "Seafood"];

const FILTERS = {
  // Only tightens: a Jain user who taps it still sees only Jain dishes.
  veg: { label: "Veg only", set: { diet: "veg" } },
  spicy: { label: "Spicy", set: { min_spice: "3" } },
  mild: { label: "Mild", set: { max_spice: "2" } },
  cheap: { label: "Up to ₹200", set: { max_price: "200" } },
  fast: { label: "Within 30 min", set: { max_eta_minutes: "30" } },
  top: { label: "Rated 4.5+", set: { min_rating: "4.5" } },
} as const;
type Filter = keyof typeof FILTERS;

interface Menu {
  restaurant: { restaurant_id: string; name: string };
  dishes: CardDish[];
  hidden_by_food_limits: Record<string, number>;
}

/** A plain menu search. It uses no AI, so ordering still works when every AI provider is down. */
export function Browse({
  cart,
  busy,
  onQuantity,
}: {
  cart: Cart | null;
  busy: boolean;
  onQuantity: (dishId: string, quantity: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [cuisine, setCuisine] = useState<string | null>(null);
  const [filters, setFilters] = useState<Set<Filter>>(new Set());
  const [sort, setSort] = useState<"rating" | "eta" | "price">("rating");
  const [found, setFound] = useState<Found | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState("");
  const [menus, setMenus] = useState<Record<string, Menu>>({});
  // Only cuisines this user can order from in their city. Until it loads, all are shown.
  const [nearby, setNearby] = useState<string[] | null>(null);

  useEffect(() => {
    api<{ cuisines: string[] }>("/api/cuisines").then((answer) => setNearby(answer.cuisines), () => setNearby(null));
  }, []);

  useEffect(() => {
    let current = true;
    setLoading(true);
    const wait = setTimeout(async () => {
      const params = new URLSearchParams({ limit: "10", sort });
      if (query.trim()) params.set("query", query.trim());
      if (cuisine) params.set("cuisine", cuisine);
      for (const filter of filters) for (const [key, value] of Object.entries(FILTERS[filter].set)) params.set(key, value);
      try {
        const result = await api<Found>(`/api/restaurants?${params}`);
        if (current) {
          setFound(result);
          setProblem("");
        }
      } catch (error) {
        if (current) setProblem((error as Error).message);
      } finally {
        if (current) setLoading(false);
      }
    }, 250); // wait until typing pauses
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [query, cuisine, filters, sort]);

  // Someone who is already vegetarian or Jain gets nothing from a Veg only button.
  const alreadyVeg = ["veg", "jain"].includes(cart?.limits_in_force.diet ?? "");

  const toggle = (filter: Filter) => {
    const next = new Set(filters);
    if (next.has(filter)) next.delete(filter);
    else {
      next.add(filter);
      if (filter === "spicy") next.delete("mild");
      if (filter === "mild") next.delete("spicy");
    }
    setFilters(next);
  };

  async function openMenu(id: string) {
    if (menus[id]) {
      const { [id]: _, ...rest } = menus;
      setMenus(rest);
      return;
    }
    try {
      const menu = await api<Menu>(`/api/restaurants/${id}/menu`);
      setMenus({ ...menus, [id]: menu });
    } catch (error) {
      setProblem((error as Error).message);
    }
  }

  const inCart = (dishId: string) => cart?.items.find((item) => item.dish_id === dishId)?.quantity ?? 0;
  const empty = found?.why_empty;

  return (
    <section className="browse">
      <div className="search-row">
        <label className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            aria-label="Search dishes, restaurants or cuisines"
            placeholder="Dosa, paneer, biryani…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="rating">Best rated</option>
          <option value="eta">Fastest</option>
          <option value="price">Cheapest</option>
        </select>
      </div>

      <div className="cuisines" role="group" aria-label="Cuisine">
        {CUISINES.filter((name) => !nearby || nearby.includes(name) || name === cuisine).map((name) => (
          <button key={name} aria-pressed={cuisine === name} onClick={() => setCuisine(cuisine === name ? null : name)}>
            <Photo src={cuisinePhoto(name)} label={name} />
            <span>{name}</span>
          </button>
        ))}
      </div>

      <div className="filter-chips" role="group" aria-label="Filters">
        {(Object.keys(FILTERS) as Filter[]).filter((filter) => filter !== "veg" || !alreadyVeg).map((filter) => (
          <button key={filter} className="chip" aria-pressed={filters.has(filter)} onClick={() => toggle(filter)}>
            {FILTERS[filter].label}
          </button>
        ))}
      </div>

      {problem && <p className="problem" role="alert">{problem}</p>}

      {loading && !found && (
        <div className="grid" aria-hidden="true">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" />)}
        </div>
      )}

      {empty && (
        <div className="nothing">
          <h3>{query.trim() ? `Nothing found for “${query.trim()}”` : "Nothing fits all of these"}</h3>
          <p className="quiet">{emptyReason(empty)}</p>
          <div className="nothing-actions">
            {query.trim() && <button className="plain" onClick={() => setQuery("")}>Clear the search</button>}
            {(filters.size > 0 || cuisine) && (
              <button className="plain" onClick={() => { setFilters(new Set()); setCuisine(null); }}>Clear the filters</button>
            )}
          </div>
          {empty.closest.length > 0 && (
            <>
              <p className="quiet">The closest dishes that are safe for you:</p>
              <div className="grid">
                {empty.closest.map((dish) => (
                  <DishCard key={dish.dish_id} dish={dish} from={dish.restaurant.name} cuisine={dish.restaurant.cuisine} inCart={inCart(dish.dish_id)} busy={busy} onQuantity={onQuantity} />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      <div className={loading ? "results loading" : "results"}>
        {found?.restaurants.map((place) => {
          const menu = menus[place.restaurant_id];
          const hidden = menu ? Object.values(menu.hidden_by_food_limits).reduce((a, b) => a + b, 0) : 0;
          const shown = menu ? inOrder(menu.dishes, sort) : place.dishes;
          // The fastest of the dishes on screen, so the header never promises a time no card shows.
          const times = shown.map((dish) => dish.eta_minutes).filter((eta): eta is number => eta !== undefined);
          const fastest = times.length ? Math.min(...times) : place.fastest_eta_minutes;
          return (
            <section key={place.restaurant_id} className={menu ? "place open" : "place"}>
              <header>
                <Photo src={cuisinePhoto(place.cuisine)} label={place.cuisine} className="thumb" />
                <div>
                  <h3>{place.name}</h3>
                  <p className="quiet">
                    {place.cuisine} <span className="rating"><Icon name="star" size={13} /> {place.rating.toFixed(1)}</span> from {fastest} min
                  </p>
                </div>
                <button className="link" onClick={() => openMenu(place.restaurant_id)}>
                  {menu ? "Show fewer" : "See full menu"}
                </button>
              </header>
              <div className="grid">
                {shown.map((dish) => (
                  <DishCard key={dish.dish_id} dish={dish} cuisine={place.cuisine} inCart={inCart(dish.dish_id)} busy={busy} onQuantity={onQuantity} />
                ))}
              </div>
              {hidden > 0 && <p className="quiet hidden-note">{hidden} more {hidden === 1 ? "dish is" : "dishes are"} hidden because of your diet or allergies.</p>}
            </section>
          );
        })}
      </div>
    </section>
  );
}

/** The full menu in the order the user picked, so it is never a random list. */
function inOrder(dishes: CardDish[], sort: "rating" | "eta" | "price"): CardDish[] {
  const by = {
    rating: (a: CardDish, b: CardDish) => b.rating - a.rating,
    eta: (a: CardDish, b: CardDish) => (a.eta_minutes ?? 0) - (b.eta_minutes ?? 0),
    price: (a: CardDish, b: CardDish) => a.price - b.price,
  }[sort];
  return [...dishes].sort((a, b) => by(a, b) || a.name.localeCompare(b.name));
}

/** The server's reason, in words for the user rather than for an AI. */
function emptyReason(empty: NonNullable<Found["why_empty"]>): string {
  switch (empty.reason) {
    case "BLOCKED_BY_FOOD_LIMITS":
      return "Everything that matches has something your diet or allergies rule out.";
    case "FILTERS_TOO_STRICT":
      return "Some dishes come close but miss one filter.";
    default:
      return empty.message;
  }
}
