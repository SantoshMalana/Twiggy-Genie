"use client";

import { useState } from "react";
import { api } from "./api";
import { InviteBanner } from "./group";
import { Icon, Leaf } from "./icons";
import { Photo } from "./photos";
import { ProfileSentence, type ProfileInput } from "./profile-sentence";

const FIRST: ProfileInput = { diet: "veg", city: "Bengaluru", allergens: [], budget: 500 };

/** One click to try Genie as someone with real limits. Each one sets a trap worth testing. */
const DEMOS: { label: string; profile: ProfileInput }[] = [
  { label: "Peanut allergy, Bengaluru, ₹300", profile: { diet: "veg", city: "Bengaluru", allergens: ["peanut"], budget: 300 } },
  { label: "Jain in Mumbai", profile: { diet: "jain", city: "Mumbai", allergens: [], budget: 500 } },
  { label: "Non-veg, no shellfish, Hyderabad", profile: { diet: "nonveg", city: "Hyderabad", allergens: ["shellfish"], budget: 800 } },
];

/** What a new visitor sees: fill in one sentence and start ordering. From a group link, `invite` is its code. */
export function Start({ invite }: { invite?: string }) {
  const [mode, setMode] = useState<"guest" | "signup" | "login">("guest");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function enter(path: string, body: object) {
    setBusy(true);
    setProblem("");
    try {
      await api(path, { body });
      window.location.reload(); // the server now knows who this is
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  }

  const account = mode !== "guest" && (
    <div className="account">
      <label>
        Email
        <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label>
        Password
        <input
          type="password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          minLength={8}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
    </div>
  );

  return (
    <main className="start">
      <header>
        <h1 className="brand"><Leaf /> Twiggy Genie</h1>
        <nav>
          {mode !== "login" && <button className="link" onClick={() => setMode("login")}>Log in</button>}
          {mode !== "signup" && <button className="link" onClick={() => setMode("signup")}>Sign up</button>}
          {mode !== "guest" && <button className="link" onClick={() => setMode("guest")}>Try without an account</button>}
        </nav>
      </header>

      <section className="hero">
        <div className="pitch">
          {invite && <InviteBanner code={invite} />}
          {mode === "login" ? (
            <form
              className="sentence"
              onSubmit={(event) => {
                event.preventDefault();
                enter("/api/auth/login", { email, password });
              }}
            >
              <p>Welcome back. Your diet, allergies and usual dishes are saved.</p>
              {account}
              <button className="go" disabled={busy}>{busy ? "One moment" : "Log in"}</button>
            </form>
          ) : (
            <ProfileSentence
              start={FIRST}
              busy={busy}
              button={mode === "signup" ? "Sign up" : "Start ordering"}
              onSubmit={(profile) =>
                mode === "signup"
                  ? enter("/api/auth/signup", { ...profile, email, password })
                  : enter("/api/auth/guest", profile)
              }
            >
              {account}
            </ProfileSentence>
          )}
          {problem && <p className="problem" role="alert">{problem}</p>}
          {mode === "guest" && (
            <div className="demos">
              <p>Or try as</p>
              {DEMOS.map((demo) => (
                <button key={demo.label} className="demo" disabled={busy} onClick={() => enter("/api/auth/guest", demo.profile)}>
                  {demo.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <figure className="spread">
          <Photo src="/food/hero.webp" label="Indian food" />
          <figcaption>Photo: Takashi Yamada on Unsplash</figcaption>
        </figure>
      </section>

      <footer>
        <ul>
          <li><Icon name="check" /> A dish with an allergen on your list can&rsquo;t enter your cart, even if the AI gets it wrong.</li>
          <li><Icon name="bill" /> Nothing is ordered until you see the bill and say yes. Above ₹2,000, Genie asks twice.</li>
          <li><Icon name="plug" /> The same safe ordering works from Claude and other AI apps that support MCP.</li>
        </ul>
      </footer>
    </main>
  );
}
