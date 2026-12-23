import { taste } from "@/src/domain/taste";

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

/** Sweet, or the spice level in words and chillies (see src/domain/taste.ts). */
export function Taste({ level, cuisine }: { level: number; cuisine?: string }) {
  const shown = taste(level, cuisine);
  if (shown.kind === "sweet") {
    return (
      <span className="taste sweet">
        <SweetIcon /> Sweet
      </span>
    );
  }
  return (
    <span className={`taste spice-${shown.chillies}`} title={`Spice level ${level} of 5`}>
      {Array.from({ length: shown.chillies }, (_, i) => <Chilli key={i} />)}
      {shown.word}
    </span>
  );
}

function Chilli() {
  return (
    <svg className="chilli" viewBox="2.3 3.3 11.4 11.4" aria-hidden="true">
      <path d="M4.2 6.6C6.6 5.6 10.6 5.7 12.6 8.4c1.1 1.6 1 3.9.2 5.2-.5-2-1.8-3.4-3.9-3.9-1.8-.5-3.6-.3-5-.9-.8-.4-.6-1.9.3-2.2Z" fill="currentColor" />
      <path d="M4.4 7.3C3.4 6.8 2.7 5.6 3.1 4.2M3.6 6.4c.6-.5 1.5-.6 2.2-.3" fill="none" stroke="var(--leaf-light)" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** A wrapped sweet, the way a mithai shop or a toffee jar looks. */
function SweetIcon() {
  return (
    <svg className="icon-sweet" viewBox="0.4 0.4 15.2 15.2" aria-hidden="true">
      <path d="M4.3 8 .7 4.6v6.8L4.3 8Zm7.4 0 3.6-3.4v6.8L11.7 8Z" fill="#c98a00" />
      <circle cx="8" cy="8" r="4.4" fill="var(--turmeric)" />
      <path d="M5.9 6.3c.8-.9 2.3-1.1 3.4-.4" fill="none" stroke="#fff3c4" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  );
}
