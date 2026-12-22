"use client";

import { useEffect, useState } from "react";
import { rupees } from "@/src/domain/money";
import { api, type Order } from "./api";

const STEPS = [
  ["PLACED", "Placed"],
  ["ACCEPTED", "Accepted"],
  ["PREPARING", "Cooking"],
  ["OUT_FOR_DELIVERY", "On its way"],
  ["DELIVERED", "Delivered"],
] as const;

/** An order that updates itself. The server pushes each new status, so nothing needs refreshing. */
export function OrderCard({ first }: { first: Order }) {
  const [order, setOrder] = useState(first);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const events = new EventSource(`/api/orders/${first.order_id}/events`);
    events.onmessage = (event) => {
      const latest = JSON.parse(event.data) as Order;
      setOrder(latest);
      if (latest.status === "DELIVERED" || latest.status === "CANCELLED") events.close();
    };
    return () => events.close();
  }, [first.order_id]);

  const reached = STEPS.findIndex(([status]) => status === order.status);
  const cancelled = order.status === "CANCELLED";

  async function cancel() {
    try {
      setOrder(await api<Order>(`/api/orders/${order.order_id}/cancel`, { method: "POST" }));
    } catch (error) {
      setProblem((error as Error).message);
    }
  }

  return (
    <article className="order" aria-live="polite">
      <h3>{order.restaurant.name}</h3>
      <p>
        {order.items.map((item) => `${item.quantity} x ${item.name}`).join(", ")}. {rupees(order.total)}.
      </p>
      {cancelled ? (
        <p className="refused">Cancelled</p>
      ) : (
        <ol>
          {STEPS.map(([status, label], i) => (
            <li key={status} className={i <= reached ? "reached" : ""} aria-current={i === reached ? "step" : undefined}>
              {label}
            </li>
          ))}
        </ol>
      )}
      {!cancelled && reached < 2 && <button className="link" onClick={cancel}>Cancel order</button>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </article>
  );
}
