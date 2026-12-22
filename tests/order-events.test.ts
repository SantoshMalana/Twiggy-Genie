import { beforeAll, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { orderEvents } from "../src/http/order-events";
import { cancelOrder, placeOrder, previewOrder } from "../src/services/orders";
import { add } from "./actions";
import { later, memoryDb, newUser, refusal } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await memoryDb();
}, 60_000);

async function newOrder() {
  const ctx = await newUser(db);
  await add(ctx, { dish_id: "D0001" });
  const { confirmation_id } = await previewOrder(ctx);
  return { ctx, order: await placeOrder(ctx, { confirmation_id }) };
}
const open = new AbortController().signal;

test("a delivered order is sent once and the stream ends", async () => {
  const { ctx, order } = await newOrder();
  const response = await orderEvents(later(ctx, 300), order.order_id, open);
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  const lines = (await response.text()).trim().split("\n\n");
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0]!.replace("data: ", "")).status).toBe("DELIVERED");
});

test("cancelling shows up without asking again", async () => {
  const { ctx, order } = await newOrder();
  const text = (await orderEvents(ctx, order.order_id, open)).text();
  await cancelOrder(ctx, { order_id: order.order_id });
  const statuses = (await text).trim().split("\n\n").map((line) => JSON.parse(line.replace("data: ", "")).status);
  expect(statuses).toEqual(["PLACED", "CANCELLED"]);
});

test("nobody can watch someone else's order", async () => {
  const { order } = await newOrder();
  const stranger = await newUser(db);
  expect((await refusal(orderEvents(stranger, order.order_id, open))).code).toBe("ORDER_NOT_FOUND");
});
