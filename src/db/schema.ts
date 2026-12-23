import { sql } from "drizzle-orm";
import {
  boolean, check, doublePrecision, foreignKey, index, integer, jsonb, pgEnum,
  pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

// Money is stored in paise as whole numbers, so totals never pick up rounding errors.

export const dietEnum = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const tokenKindEnum = pgEnum("token_kind", ["login", "mcp", "eval"]);
export const cartStatusEnum = pgEnum("cart_status", ["open", "ordered"]);
export const orderStatusEnum = pgEnum("order_status", [
  "PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED",
]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---------- People ----------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  // Empty for users made by the test-token endpoint. They cannot log in.
  passwordHash: text("password_hash"),
  createdAt: createdAt(),
});

export const profiles = pgTable(
  "profiles",
  {
    userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
    diet: dietEnum("diet").notNull(),
    allergens: text("allergens").array().notNull().default([]),
    budgetPaise: integer("budget_paise"),
    city: text("city").notNull(),
    address: text("address").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
  },
  (t) => [check("budget_is_positive", sql`${t.budgetPaise} > 0`)],
);

/** Wrong passwords, so guessing can be slowed down. Kept for a day, then deleted. */
export const loginFailures = pgTable("login_failures", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
}, (t) => [index("login_failures_by_email").on(t.email, t.at)]);

export const tokens = pgTable("tokens", {
  // We store only a hash, so a leaked database does not leak working tokens.
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: tokenKindEnum("kind").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// ---------- Catalogue ----------

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  // There is no description column on purpose. See src/domain/untrusted-text.ts.
  descriptionFlagged: boolean("description_flagged").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(), // shown to users, never enforced
  isOpen: boolean("is_open").notNull(), // this is what decides
  priceBand: integer("price_band").notNull(),
}, (t) => [index("restaurants_by_city").on(t.city, t.cuisine)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: vegTypeEnum("veg_type").notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergens: text("allergens").array().notNull(),
  pricePaise: integer("price_paise").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
}, (t) => [
  index("dishes_by_restaurant").on(t.restaurantId),
  check("price_is_positive", sql`${t.pricePaise} > 0`),
]);

// ---------- Cart and confirmation ----------

export const carts = pgTable("carts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  status: cartStatusEnum("status").notNull().default("open"),
  // Limits the user mentioned in chat. They add to the profile, never replace it.
  extraDiet: dietEnum("extra_diet"),
  extraAllergens: text("extra_allergens").array().notNull().default([]),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("one_open_cart_per_user").on(t.userId).where(sql`${t.status} = 'open'`),
  unique("cart_and_owner").on(t.id, t.userId),
]);

export const cartItems = pgTable("cart_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  cartId: uuid("cart_id").notNull().references(() => carts.id, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
}, (t) => [
  unique("one_row_per_dish").on(t.cartId, t.dishId),
  check("quantity_1_to_20", sql`${t.quantity} between 1 and 20`),
]);

export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(), // long random string
  userId: uuid("user_id").notNull(),
  cartId: uuid("cart_id").notNull(),
  // Hash of the items, prices and address. Any change makes this id useless.
  cartFingerprint: text("cart_fingerprint").notNull(),
  totalPaise: integer("total_paise").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  // Created only after the first place_order attempt is refused for being
  // over a limit, so an agent cannot skip the second question.
  secondCode: text("second_code"),
  createdAt: createdAt(),
}, (t) => [
  // Pairing cart with owner means a confirmation can never point at someone else's cart.
  foreignKey({ columns: [t.cartId, t.userId], foreignColumns: [carts.id, carts.userId] })
    .onDelete("cascade"),
  unique("confirmation_and_owner").on(t.id, t.userId),
]);

// ---------- Orders ----------

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  // Required and unique: no order without a confirmation, and never two from one.
  confirmationId: text("confirmation_id").notNull().unique("one_order_per_confirmation"),
  totalPaise: integer("total_paise").notNull(),
  address: text("address").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  // Set when the user cancels. Planned statuses stay in the table and are ignored.
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  foreignKey({
    columns: [t.confirmationId, t.userId],
    foreignColumns: [confirmations.id, confirmations.userId],
  }),
  index("orders_by_user").on(t.userId, t.createdAt),
]);

export const orderItems = pgTable("order_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  // Copied, so a later menu change cannot rewrite an old bill.
  name: text("name").notNull(),
  pricePaise: integer("price_paise").notNull(),
  quantity: integer("quantity").notNull(),
});

/**
 * All statuses are written when the order is placed, each with the time it takes
 * effect. The current status is the latest one whose time has passed, so we need
 * no background worker.
 */
export const orderEvents = pgTable("order_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  status: orderStatusEnum("status").notNull(),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
}, (t) => [unique("one_row_per_status").on(t.orderId, t.status)]);

// ---------- Group orders ----------

/**
 * A shared link that lets friends pick dishes for the host's cart. Picks wait
 * here until the host adds them, and then go through the normal cart checks.
 * The group belongs to one cart, so the order it ends in is that cart's order.
 */
export const groups = pgTable("groups", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique("group_code"), // the secret part of the link
  hostId: uuid("host_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  cartId: uuid("cart_id").notNull().references(() => carts.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  hostName: text("host_name").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("one_group_per_cart").on(t.cartId)]);

export const groupMembers = pgTable("group_members", {
  groupId: uuid("group_id").notNull().references(() => groups.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  joinedAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.groupId, t.userId] })]);

export const groupPicks = pgTable("group_picks", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull(),
  userId: uuid("user_id").notNull(),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
  // Set when the host adds this pick to the cart. After that it cannot change.
  addedToCartAt: timestamp("added_to_cart_at", { withTimezone: true }),
}, (t) => [
  // Only a member can have picks, and leaving the group removes them.
  foreignKey({ columns: [t.groupId, t.userId], foreignColumns: [groupMembers.groupId, groupMembers.userId] })
    .onDelete("cascade"),
  unique("one_pick_per_dish").on(t.groupId, t.userId, t.dishId),
  check("pick_quantity_1_to_20", sql`${t.quantity} between 1 and 20`),
]);

// ---------- Chat ----------

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  parts: jsonb("parts").notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("messages_by_user").on(t.userId, t.createdAt),
  index("messages_by_time").on(t.createdAt), // for the daily cap across all users
]);
