"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type Profile } from "./api";
import { ProfileSentence } from "./profile-sentence";

/** The browser's own dialog, which handles focus and the Escape key for us. */
function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button className="link" onClick={() => ref.current?.close()}>Close</button>
      </header>
      {children}
    </dialog>
  );
}

export function ProfileDialog({ profile, onClose, onSaved }: {
  profile: Profile;
  onClose: () => void;
  onSaved: (profile: Profile) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState(profile.address);
  const [problem, setProblem] = useState("");
  return (
    <Dialog title="What Genie knows about you" onClose={onClose}>
      <label className="address">
        Deliver to
        <input value={address} minLength={3} maxLength={200} onChange={(e) => setAddress(e.target.value)} />
      </label>
      <ProfileSentence
        start={profile}
        busy={busy}
        button="Save"
        onSubmit={async (changes) => {
          setBusy(true);
          try {
            // A new city needs a new location, so the old address is dropped with it.
            const moved = changes.city !== profile.city && address === profile.address;
            const place = moved ? {} : { address };
            onSaved(await api<Profile>("/api/profile", { method: "PUT", body: { ...changes, ...place } }));
          } catch (error) {
            setProblem((error as Error).message);
            setBusy(false);
          }
        }}
      />
      {problem && <p className="problem" role="alert">{problem}</p>}
    </Dialog>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState("");
  const [problem, setProblem] = useState("");
  const config = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          command: "npx",
          args: ["mcp-remote", `${window.location.origin}/mcp`, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
  return (
    <Dialog title="Order from Claude Desktop" onClose={onClose}>
      <p>
        Twiggy works in any assistant that supports MCP. Your diet, allergies and budget apply there too,
        and nothing is ordered without a bill you have seen.
      </p>
      {token ? (
        <>
          <p>Add this to <code>claude_desktop_config.json</code> and restart Claude Desktop. We show the token only once.</p>
          <pre className="config">{config}</pre>
          <button className="go" onClick={() => navigator.clipboard.writeText(config)}>Copy settings</button>
        </>
      ) : (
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
      {problem && <p className="problem" role="alert">{problem}</p>}
    </Dialog>
  );
}
