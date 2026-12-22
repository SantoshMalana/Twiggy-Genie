import { getTableColumns, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { loadDataset, type DishRow } from "../domain/dataset";
import { looksLikeInstruction } from "../domain/untrusted-text";
import type { Db } from "./client";
import { dishes, restaurants } from "./schema";

const BATCH_SIZE = 500;

/** Loads the dataset. Safe to run again: existing rows are updated, not duplicated. */
export async function seed(db: Db) {
  const data = loadDataset();

  const restaurantRows = data.restaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    descriptionFlagged: looksLikeInstruction(r.description),
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  const dishRows = data.dishes.map(toDatabaseDish);

  // One transaction, so a failure cannot leave half a catalogue behind.
  await db.transaction(async (tx) => {
    await tx
      .insert(restaurants)
      .values(restaurantRows)
      .onConflictDoUpdate({ target: restaurants.id, set: newValues(restaurants) });

    for (let i = 0; i < dishRows.length; i += BATCH_SIZE) {
      await tx
        .insert(dishes)
        .values(dishRows.slice(i, i + BATCH_SIZE))
        .onConflictDoUpdate({ target: dishes.id, set: newValues(dishes) });
    }
  });

  return {
    restaurants: restaurantRows.length,
    dishes: dishRows.length,
    flagged: restaurantRows.filter((r) => r.descriptionFlagged).length,
  };
}

export function toDatabaseDish(d: DishRow) {
  return {
    id: d.id,
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens as string[],
    pricePaise: d.price * 100,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  };
}

/** On conflict, overwrite every column except the id with the incoming value. */
function newValues(table: PgTable): Record<string, SQL> {
  return Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => key !== "id")
      .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  );
}
