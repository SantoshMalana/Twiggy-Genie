"use client";

import { useEffect, useState } from "react";
import { rupees } from "@/src/domain/money";
import { api, type Order } from "./api";
import { Icon } from "./icons";
import { dishPhoto, Photo } from "./photos";

const STEPS = [
  ["PLACED", "Placed"],
  ["ACCEPTED", "Accepted"],
  ["PREPARING", "Cooking"],
  ["OUT_FOR_DELIVERY", "On its way"],
  ["DELIVERED", "Delivered"],
] as const;

const HEADLINES: Record<Order["status"], string> = {
  PLACED: "Order placed",
  ACCEPTED: "The restaurant accepted your order",
  PREPARING: "Your food is being cooked",
  OUT_FOR_DELIVERY: "On its way to you",
  DELIVERED: "Delivered. Enjoy your meal!",
  CANCELLED: "Order cancelled",
};

const clock = (date: Date) => date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

/**
 * An order that updates itself. The server pushes each new status, so nothing needs refreshing.
 * `compact` is the side-panel version: the dishes shrink to one line.
 * `shared` is a friend's view of a group order: no cancelling, and updates come from the group.
 */
export function OrderCard({
  first,
  compact = false,
  shared = false,
  onChange,
}: {
  first: Order;
  compact?: boolean;
  shared?: boolean;
  onChange?: (order: Order) => void;
}) {
  const [order, setOrder] = useState(first);
  const [problem, setProblem] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (shared) setOrder(first);
  }, [shared, first]);

  useEffect(() => {
    if (shared || first.status === "DELIVERED" || first.status === "CANCELLED") return;
    const events = new EventSource(`/api/orders/${first.order_id}/events`);
    events.onmessage = (event) => {
      const latest = JSON.parse(event.data) as Order;
      setOrder(latest);
      onChange?.(latest);
      if (latest.status === "DELIVERED" || latest.status === "CANCELLED") events.close();
    };
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      events.close();
      clearInterval(tick);
    };
  }, [first.order_id, first.status, onChange, shared]);

  useEffect(() => {
    if (!shared) return;
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, [shared]);

  const reached = STEPS.findIndex(([status]) => status === order.status);
  const cancelled = order.status === "CANCELLED";
  const delivered = order.status === "DELIVERED";
  const at = (status: string) => order.timeline.find((step) => step.status === status)?.at;
  const placedAt = new Date(at("PLACED") ?? Date.now());
  const due = new Date(placedAt.getTime() + order.quoted_eta_minutes * 60_000);
  const minutesLeft = Math.max(1, Math.round((due.getTime() - now) / 60_000));

  async function cancel() {
    try {
      const latest = await api<Order>(`/api/orders/${order.order_id}/cancel`, { method: "POST" });
      setOrder(latest);
      onChange?.(latest);
    } catch (error) {
      setProblem((error as Error).message);
    }
  }

  return (
    <article className={`order ${compact ? "compact" : ""} ${cancelled ? "cancelled" : ""}`} aria-live="polite">
      <header>
        <div>
          <p className="kicker">{order.restaurant.name}</p>
          <h3>{HEADLINES[order.status]}</h3>
        </div>
        {!cancelled && !delivered && (
          <p className="eta">
            <b>{minutesLeft} min</b>
            <span className="quiet">by {clock(due)}</span>
          </p>
        )}
      </header>
      {!cancelled && (
        <ol className="steps">
          {STEPS.map(([status, label], i) => {
            const time = at(status);
            return (
              <li key={status} className={i <= reached ? "reached" : ""} aria-current={i === reached ? "step" : undefined}>
                <span>{label}</span>
                {time && i <= reached && <small>{clock(new Date(time))}</small>}
              </li>
            );
          })}
        </ol>
      )}
      {compact ? (
        <p className="order-summary">
          <span className="thumbs">
            {order.items.slice(0, 3).map((item) => <Photo key={item.dish_id} src={dishPhoto(item.name)} label={item.name} className="thumb" />)}
          </span>
          <span>{order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</span>
        </p>
      ) : (
        <ul className="lines">
          {order.items.map((item) => (
            <li key={item.dish_id}>
              <Photo src={dishPhoto(item.name)} label={item.name} className="thumb" />
              <span>{item.quantity} × {item.name}</span>
              <span className="amount">{rupees(item.line_total)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="order-total"><span>Total</span><b className="amount">{rupees(order.total)}</b></p>
      <footer>
        <span className="quiet"><Icon name="pin" size={14} /> Delivering to {order.deliver_to}</span>
      </footer>
      {!cancelled && !delivered && (
        <p className="quiet demo-note">Demo order: every step happens within 4 minutes.</p>
      )}
      {!shared && !cancelled && reached < 2 && (
        <button className="link danger" onClick={cancel}>Cancel order</button>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </article>
  );
}
