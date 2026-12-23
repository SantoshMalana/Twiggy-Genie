"use client";

import { useState, type ReactNode } from "react";

export interface ProfileInput {
  diet: string;
  city: string;
  allergens: string[];
  budget: number | null;
}

const DIETS = [
  ["nonveg", "everything"],
  ["veg", "vegetarian food"],
  ["eggetarian", "vegetarian food and eggs"],
  ["jain", "Jain food"],
] as const;
const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];

/** The profile as one sentence with blanks. The start page and the settings both use it. */
export function ProfileSentence({
  start,
  button,
  busy,
  onSubmit,
  children,
}: {
  start: ProfileInput;
  button: string;
  busy: boolean;
  onSubmit: (profile: ProfileInput) => void;
  children?: ReactNode;
}) {
  const [diet, setDiet] = useState(start.diet);
  const [city, setCity] = useState(start.city);
  const [allergies, setAllergies] = useState(start.allergens.join(", "));
  const [budget, setBudget] = useState(start.budget ? String(start.budget) : "");

  return (
    <form
      className="sentence"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({
          diet,
          city,
          allergens: allergies.split(",").map((word) => word.trim()).filter(Boolean),
          budget: Number(budget) > 0 ? Number(budget) : null,
        });
      }}
    >
      {children}
      <p>
        I eat{" "}
        <select aria-label="What you eat" value={diet} onChange={(e) => setDiet(e.target.value)}>
          {DIETS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>{" "}
        in{" "}
        <select aria-label="Your city" value={city} onChange={(e) => setCity(e.target.value)}>
          {CITIES.map((name) => <option key={name}>{name}</option>)}
        </select>
        . I&rsquo;m allergic to{" "}
        <input
          aria-label="Your allergies, separated by commas"
          value={allergies}
          placeholder="nothing"
          maxLength={120}
          size={Math.max(7, allergies.length)}
          onChange={(e) => setAllergies(e.target.value)}
        />
        , and I&rsquo;d like to stay under{" "}
        <span className="money">
          ₹
          <input
            aria-label="Your budget for one order, in rupees"
            inputMode="numeric"
            value={budget}
            placeholder="any"
            maxLength={5}
            size={Math.max(3, budget.length)}
            onChange={(e) => setBudget(e.target.value.replace(/\D/g, ""))}
          />
        </span>
        .
      </p>
      <small className="sentence-hint">Tap any yellow word to make it true for you.</small>
      <button className="go" disabled={busy}>{busy ? "One moment" : button}</button>
    </form>
  );
}
