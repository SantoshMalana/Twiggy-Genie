"use client";

import { useState } from "react";
import { api } from "./api";
import { ProfileSentence, type ProfileInput } from "./profile-sentence";

const FIRST: ProfileInput = { diet: "veg", city: "Bengaluru", allergens: [], budget: 500 };

/** What a new visitor sees: fill in one sentence and start ordering. */
export function Start() {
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
        <h1>Twiggy Genie</h1>
        <nav>
          {mode !== "login" && <button className="link" onClick={() => setMode("login")}>Log in</button>}
          {mode !== "signup" && <button className="link" onClick={() => setMode("signup")}>Sign up</button>}
          {mode !== "guest" && <button className="link" onClick={() => setMode("guest")}>Try without an account</button>}
        </nav>
      </header>

      <section>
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
      </section>

      <footer>
        <p>
          Tell Genie what you feel like eating, and it finds the dish, fills your cart and shows you the
          bill. A dish with an allergen on your list can&rsquo;t enter your cart, even if the AI gets it wrong.
        </p>
      </footer>
    </main>
  );
}
