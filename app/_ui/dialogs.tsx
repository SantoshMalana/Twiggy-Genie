"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { rupees } from "@/src/domain/money";
import { api, type Profile } from "./api";
import { Icon } from "./icons";

/** The browser's own dialog, which handles focus and the Escape key for us. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button className="round" aria-label="Close" onClick={() => ref.current?.close()}>
          <Icon name="cross" size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

const DIETS = [
  ["nonveg", "Everything"],
  ["veg", "Vegetarian"],
  ["eggetarian", "Veg and eggs"],
  ["jain", "Jain"],
] as const;
const ALLERGENS = [
  ["peanut", "Peanuts"],
  ["tree_nut", "Tree nuts"],
  ["dairy", "Dairy"],
  ["gluten", "Gluten"],
  ["soy", "Soy"],
  ["egg", "Egg"],
  ["shellfish", "Shellfish"],
] as const;
const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];

export function ProfileDialog({ profile, onClose, onSaved }: {
  profile: Profile;
  onClose: () => void;
  onSaved: (profile: Profile) => void;
}) {
  // Allergies are saved as the user typed them, so "peanuts" lights up the Peanuts chip.
  const saved = profile.allergy_groups;
  const [diet, setDiet] = useState(profile.diet);
  const [allergens, setAllergens] = useState(new Set<string>(saved.tracked));
  const [other, setOther] = useState(saved.untracked.join(", "));
  const [city, setCity] = useState(profile.city);
  const [address, setAddress] = useState(profile.address);
  const [budget, setBudget] = useState<number | null>(profile.budget);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const toggle = (id: string) => {
    const next = new Set(allergens);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setAllergens(next);
  };

  async function save() {
    setBusy(true);
    setProblem("");
    try {
      const all = [...allergens, ...other.split(",").map((word) => word.trim()).filter(Boolean)];
      // A new city needs a new location, so an unchanged old address is dropped with it.
      const place = city !== profile.city && address === profile.address ? {} : { address };
      onSaved(await api<Profile>("/api/profile", { method: "PUT", body: { diet, allergens: all, city, budget, ...place } }));
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog title="Your food and address" onClose={onClose}>
      <form className="profile-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
        <fieldset>
          <legend>What you eat</legend>
          <div className="segmented">
            {DIETS.map(([id, label]) => (
              <button type="button" key={id} aria-pressed={diet === id} onClick={() => setDiet(id)}>{label}</button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>Allergies</legend>
          <div className="filter-chips">
            {ALLERGENS.map(([id, label]) => (
              <button type="button" key={id} className="chip" aria-pressed={allergens.has(id)} onClick={() => toggle(id)}>
                {allergens.has(id) && <Icon name="check" size={14} />} {label}
              </button>
            ))}
          </div>
          <label className="field">
            Anything else
            <input value={other} placeholder="For example: sesame, mustard" maxLength={200} onChange={(e) => setOther(e.target.value)} />
          </label>
          <p className="quiet small">Dishes with these never reach your cart. Code checks them, not the AI.</p>
        </fieldset>

        <fieldset>
          <legend>Budget for one order</legend>
          <div className="budget-row">
            <input
              type="range"
              min={100}
              max={3000}
              step={50}
              value={budget ?? 3000}
              disabled={budget === null}
              aria-label="Budget in rupees"
              onChange={(e) => setBudget(Number(e.target.value))}
            />
            <b className="amount">{budget === null ? "No limit" : rupees(budget)}</b>
          </div>
          <label className="check-row">
            <input type="checkbox" checked={budget === null} onChange={(e) => setBudget(e.target.checked ? null : 500)} />
            No budget
          </label>
          <p className="quiet small">If an order goes over your budget, the bill says so before you say yes. Above ₹2,000, Genie asks you twice.</p>
        </fieldset>

        <fieldset>
          <legend>Deliver to</legend>
          <div className="place-row">
            <select aria-label="City" value={city} onChange={(e) => setCity(e.target.value)}>
              {CITIES.map((name) => <option key={name}>{name}</option>)}
            </select>
            <input aria-label="Address" value={address} minLength={3} maxLength={200} onChange={(e) => setAddress(e.target.value)} />
          </div>
        </fieldset>

        {problem && <p className="problem" role="alert">{problem}</p>}
        <button className="go" disabled={busy}>{busy ? "Saving" : "Save"}</button>
      </form>
    </Dialog>
  );
}

/** Copy text, and say so for a moment. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="plain copy"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1800);
      }}
    >
      <Icon name={done ? "check" : "bill"} size={16} /> {done ? "Copied" : label}
    </button>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState("");
  const [tab, setTab] = useState<"claude" | "other">("claude");
  const [problem, setProblem] = useState("");
  const url = `${window.location.origin}/mcp`;
  const claude = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          command: "npx",
          args: ["mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${token || "YOUR_TOKEN"}` },
        },
      },
    },
    null,
    2,
  );
  const inspector = `npx @modelcontextprotocol/inspector --cli ${url} --transport http --header "Authorization: Bearer ${token || "YOUR_TOKEN"}" --method tools/list`;

  return (
    <Dialog title="Order from Claude or another AI app" onClose={onClose}>
      <p>
        Twiggy is an MCP server, so any AI app that supports MCP can order for you. Your diet, allergies and budget
        apply there too, and nothing is ordered without a bill you have seen.
      </p>
      <ol className="steps-list">
        <li>
          <b>Create your personal token.</b> It works like a password for your account, so keep it private. We show it only once.
          {!token && (
            <button
              className="go"
              onClick={async () => {
                try {
                  setToken((await api<{ token: string }>("/api/tokens", { method: "POST" })).token);
                } catch (error) {
                  setProblem((error as Error).message);
                }
              }}
            >
              Create my token
            </button>
          )}
        </li>
        <li>
          <b>Add Twiggy to your app.</b>
          <div className="segmented small">
            <button aria-pressed={tab === "claude"} onClick={() => setTab("claude")}>Claude Desktop</button>
            <button aria-pressed={tab === "other"} onClick={() => setTab("other")}>Other apps</button>
          </div>
          {tab === "claude" ? (
            <>
              <p className="quiet small">Paste this into <code>claude_desktop_config.json</code>, then restart Claude Desktop.</p>
              <pre className="config">{claude}</pre>
              <CopyButton text={claude} label="Copy settings" />
            </>
          ) : (
            <>
              <p className="quiet small">Server address, using Streamable HTTP:</p>
              <pre className="config">{url}</pre>
              <p className="quiet small">Send the header <code>Authorization: Bearer {token ? "your token" : "YOUR_TOKEN"}</code>. To try it from a terminal:</p>
              <pre className="config">{inspector}</pre>
              <CopyButton text={inspector} label="Copy command" />
            </>
          )}
        </li>
        <li>
          <b>Ask for food.</b> For example: &ldquo;Order me a masala dosa from Twiggy.&rdquo;
        </li>
      </ol>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </Dialog>
  );
}
