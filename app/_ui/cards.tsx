"use client";

import { rupees } from "@/src/domain/money";
import type { Preview } from "./api";
import { Icon } from "./icons";
import { dishPhoto, Photo } from "./photos";

const DIETS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Vegetarian with eggs", nonveg: "" } as const;

/** The bill Genie shows before asking for a yes, with every check that code ran. */
export function BillCard({ preview, current }: { preview: Preview; current: boolean }) {
  const { diet, allergens } = preview.limits_in_force;
  const checks: { ok: boolean; text: string }[] = [
    ...(DIETS[diet] ? [{ ok: true, text: DIETS[diet] }] : []),
    ...allergens.map((name) => ({ ok: true, text: `No ${name.replace("_", " ")}` })),
    ...(preview.budget
      ? [{
          ok: !preview.over_budget,
          text: preview.over_budget
            ? `${rupees(preview.total - preview.budget)} over your ${rupees(preview.budget)} budget`
            : `Within ${rupees(preview.budget)}`,
        }]
      : []),
    { ok: true, text: "Open now" },
  ];
  return (
    <article className={`bill-card ${current ? "" : "old"}`} aria-label="Your bill">
      <header>
        <h3>{preview.restaurant?.name}</h3>
        <p className="quiet"><Icon name="clock" size={14} /> About {preview.eta_minutes} min <Icon name="pin" size={14} /> {preview.deliver_to}</p>
      </header>
      <ul>
        {preview.items.map((item) => (
          <li key={item.dish_id}>
            <Photo src={dishPhoto(item.name)} label={item.name} className="thumb" />
            <span>{item.quantity} × {item.name}</span>
            <span className="amount">{rupees(item.line_total)}</span>
          </li>
        ))}
      </ul>
      <p className="total"><span>Total</span><span>{rupees(preview.total)}</span></p>
      <ul className="checks" aria-label="Checked by code before this bill was shown">
        {checks.map((check) => (
          <li key={check.text} className={check.ok ? "" : "warn"}>
            <Icon name={check.ok ? "check" : "stop"} size={14} /> {check.text}
          </li>
        ))}
      </ul>
      {preview.needs_second_yes.length > 0 && (
        <p className="second">I will ask you twice: {preview.needs_second_yes.join(" ")}</p>
      )}
      {!current && <p className="quiet stale">This bill is no longer current.</p>}
    </article>
  );
}

/** When code says no. Shown in red so the safety rule is visible. */
export function RefusalCard({ code, message }: { code: string; message: string }) {
  const food = code === "ALLERGEN_BLOCKED" || code === "DIET_BLOCKED" || code === "ALLERGEN_UNVERIFIED";
  return (
    <article className={`refusal ${food ? "food" : ""}`} role="note">
      <Icon name="stop" size={18} />
      <div>
        <p>{message}</p>
        {food && <p className="quiet">Blocked by code, not by the AI. Your limits are checked again when the order is placed.</p>}
      </div>
    </article>
  );
}

/** Above ₹2,000: the first yes is not enough. */
export function SecondYesCard({ message }: { message: string }) {
  return (
    <article className="second-yes" role="note">
      <Icon name="bill" size={18} />
      <p>{message}</p>
    </article>
  );
}
