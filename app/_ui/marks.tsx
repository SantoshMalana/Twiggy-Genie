const NAMES = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" } as const;

/** The square mark printed on every food packet in India: a green dot or a brown triangle. */
export function FoodMark({ type }: { type: keyof typeof NAMES }) {
  return (
    <svg className={`mark mark-${type}`} viewBox="0 0 16 16" role="img" aria-label={NAMES[type]}>
      <rect x="1" y="1" width="14" height="14" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      {type === "nonveg" ? (
        <path d="M8 4.2 12 11.4H4z" fill="currentColor" />
      ) : (
        <circle cx="8" cy="8" r="3.4" fill="currentColor" />
      )}
    </svg>
  );
}

export function Spice({ level }: { level: number }) {
  if (level === 0) return <span className="quiet">Not spicy</span>;
  return (
    <span className="spice" role="img" aria-label={`Spice level ${level} of 5`}>
      {[1, 2, 3, 4, 5].map((step) => (
        <i key={step} className={step <= level ? "on" : ""} />
      ))}
    </span>
  );
}
