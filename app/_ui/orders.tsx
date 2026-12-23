"use client";

import { useEffect, useState } from "react";
import { rupees } from "@/src/domain/money";
import { api, type Order } from "./api";
import { OrderCard } from "./order-card";
import { dishPhoto, Photo } from "./photos";

const LABELS: Record<Order["status"], string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Cooking",
  OUT_FOR_DELIVERY: "On its way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";

/** Every order, newest first. Live ones keep updating; old ones can be ordered again in one tap. */
export function Orders({ onReorder, onStart }: { onReorder: () => void; onStart: () => void }) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ orders: Order[] }>("/api/orders").then((answer) => setOrders(answer.orders), (error: Error) => setProblem(error.message));
  }, []);

  async function again(order: Order) {
    setBusy(true);
    setProblem("");
    try {
      // The user asked for exactly this order again, so it replaces whatever is in the cart.
      for (const [i, item] of order.items.entries()) {
        await api("/api/cart", { body: { dish_id: item.dish_id, quantity: item.quantity, mode: "set", start_new_cart: i === 0 } });
      }
      onReorder();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const live = orders?.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED") ?? [];
  const past = orders?.filter((o) => o.status === "DELIVERED" || o.status === "CANCELLED") ?? [];

  return (
    <section className="orders-view">
      <h2>Your orders</h2>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {!orders && !problem && <div className="skeleton short" aria-hidden="true" />}
      {orders?.length === 0 && (
        <div className="nothing">
          <p>No orders yet.</p>
          <button className="go" onClick={onStart}>Ask Genie for something</button>
        </div>
      )}
      {live.map((order) => <OrderCard key={order.order_id} first={order} />)}
      {past.length > 0 && (
        <ul className="past">
          {past.map((order) => (
            <li key={order.order_id}>
              <div className="thumbs">
                {order.items.slice(0, 3).map((item) => <Photo key={item.dish_id} src={dishPhoto(item.name)} label={item.name} className="thumb" />)}
              </div>
              <div className="what">
                <b>{order.restaurant.name}</b>
                <span className="quiet">{order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</span>
                <span className="quiet small">
                  {when(order.timeline[0]?.at)} <span className={`badge ${order.status.toLowerCase()}`}>{LABELS[order.status]}</span>
                </span>
              </div>
              <div className="right">
                <b className="amount">{rupees(order.total)}</b>
                <button className="add" disabled={busy} onClick={() => again(order)}>Order again</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
