"use client";

import { useCallback, useEffect, useState } from "react";
import { rupees } from "@/src/domain/money";
import { api, type Group, type GroupAdded, type Invite } from "./api";
import { CopyButton, Dialog } from "./dialogs";
import { DishCard } from "./dish-card";
import { Icon, Leaf } from "./icons";
import { OrderCard } from "./order-card";
import { dishPhoto, Photo } from "./photos";
import { Toasts, useToasts } from "./toasts";

/*
 * Group orders on the page. The host shares a link from their bill; friends
 * open it, give a name and pick dishes. Everything is checked on the server;
 * these screens only show what it says.
 */

const POLL_MS = 4000;

/** Reloads a group every few seconds while it is open, so everyone sees new picks. */
function useGroup(path: string | null, initial: Group | null = null) {
  const [group, setGroup] = useState<Group | null>(initial);
  const [problem, setProblem] = useState("");
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setGroup(await api<Group>(path));
      setProblem("");
    } catch (error) {
      setProblem((error as Error).message);
    }
  }, [path]);
  useEffect(() => {
    load();
  }, [load]);
  const open = !group || group.status === "open" || (group.status === "ordered" && group.order?.status !== "DELIVERED");
  useEffect(() => {
    if (!path || !open) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [path, open, load]);
  return { group, setGroup, problem, reload: load };
}

export const groupLink = (code: string) => `${window.location.origin}/g/${code}`;

// ---------- The host ----------

/** The host's view: start a group, share the link, see picks, add them to the cart. */
export function GroupDialog({ onClose, onCartChanged }: { onClose: () => void; onCartChanged: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [result, setResult] = useState<GroupAdded | null>(null);
  const { group, setGroup } = useGroup(code ? `/api/groups/${code}` : null);

  useEffect(() => {
    api<{ group: Group | null }>("/api/groups").then(
      ({ group: mine }) => {
        if (mine) {
          setGroup(mine);
          setCode(mine.code);
        }
        setChecked(true);
      },
      () => setChecked(true),
    );
  }, [setGroup]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setProblem("");
    try {
      await action();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const start = () =>
    run(async () => {
      const started = await api<Group>("/api/groups", { body: { host_name: name } });
      setGroup(started);
      setCode(started.code);
    });

  const addPicks = () =>
    run(async () => {
      const added = await api<GroupAdded>(`/api/groups/${code}/add-to-cart`, { method: "POST" });
      setResult(added);
      setGroup(added.group);
      onCartChanged();
    });

  const end = () =>
    run(async () => {
      setGroup(await api<Group>(`/api/groups/${code}/close`, { method: "POST" }));
    });

  return (
    <Dialog title="Order with friends" onClose={onClose}>
      {!checked ? (
        <p className="quiet">One moment</p>
      ) : !group ? (
        <form
          className="group-start"
          onSubmit={(event) => {
            event.preventDefault();
            start();
          }}
        >
          <p>
            Share a link. Friends pick what they want from the same restaurant, and you place one order for everyone.
          </p>
          <ul className="group-promises">
            <li><Icon name="check" size={16} /> Friends only see dishes that suit their diet and allergies, and yours.</li>
            <li><Icon name="check" size={16} /> Their picks wait until you add them. Then you see the bill and say yes, as usual.</li>
          </ul>
          <label className="field">
            Your name, so friends know who invited them
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} placeholder="For example, Santosh" required />
          </label>
          <button className="go" disabled={busy || !name.trim()}>{busy ? "One moment" : "Start group order"}</button>
        </form>
      ) : (
        <HostView group={group} busy={busy} result={result} onAdd={addPicks} onEnd={end} />
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </Dialog>
  );
}

function HostView({
  group,
  busy,
  result,
  onAdd,
  onEnd,
}: {
  group: Group;
  busy: boolean;
  result: GroupAdded | null;
  onAdd: () => void;
  onEnd: () => void;
}) {
  const link = groupLink(group.code);
  const message = `Ordering from ${group.restaurant.name}. Pick what you'd like here: ${link}`;
  const open = group.status === "open";

  return (
    <div className="group-host">
      <p className="quiet">
        From <b>{group.restaurant.name}</b>
        {open && <> · link works until {new Date(group.expires_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</>}
      </p>

      {open ? (
        <div className="share">
          <code>{link}</code>
          <div className="share-buttons">
            <CopyButton text={link} label="Copy link" />
            <a className="plain copy" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
              <Icon name="send" size={16} /> WhatsApp
            </a>
          </div>
        </div>
      ) : (
        <p className="group-state">{STATE_TEXT[group.status]}</p>
      )}

      <section aria-label="Friends and their picks">
        {group.members.length === 0 ? (
          <p className="quiet">No one has joined yet. Send the link to your friends.</p>
        ) : (
          <ul className="members">
            {group.members.map((member) => (
              <li key={member.name}>
                <p className="member-head">
                  <b>{member.name}</b>
                  <span className="amount">{member.picks.length ? rupees(member.subtotal) : "No picks yet"}</span>
                </p>
                {member.picks.map((pick) => (
                  <p key={pick.dish_id} className="pick">
                    <Photo src={dishPhoto(pick.name)} label={pick.name} className="thumb" />
                    <span>{pick.quantity} × {pick.name}</span>
                    {pick.in_cart ? <span className="tag done"><Icon name="check" size={13} /> In your cart</span> : <span className="tag">Waiting</span>}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>

      {result && (result.added > 0 || result.refused.length > 0) && (
        <div className="group-result" role="status">
          {result.added > 0 && <p><Icon name="check" size={15} /> Added {result.added} {result.added === 1 ? "dish" : "dishes"} to your cart. Review the bill when everyone is done.</p>}
          {result.refused.map((no) => (
            <p key={no.name + no.dish} className="refused"><Icon name="stop" size={15} /> Not added: {no.name}&rsquo;s {no.dish}. {no.reason}</p>
          ))}
        </div>
      )}

      {open && (
        <div className="group-actions">
          <button className="go" disabled={busy || group.waiting_picks === 0} onClick={onAdd}>
            {group.waiting_picks === 0
              ? "No picks waiting"
              : `Add ${group.waiting_picks} ${group.waiting_picks === 1 ? "pick" : "picks"} to my cart`}
          </button>
          <button className="link" disabled={busy} onClick={onEnd}>End the group</button>
        </div>
      )}
    </div>
  );
}

const STATE_TEXT: Record<Group["status"], string> = {
  open: "",
  ordered: "You placed the order. Your friends can follow it from the link.",
  closed: "You ended this group. Start it again from your bill to reopen the link.",
  expired: "The link has expired. Start the group again from your bill.",
};

// ---------- A friend ----------

/** The page a friend opens from the link. */
export function GroupPage({ code }: { code: string }) {
  const { group, setGroup, problem } = useGroup(`/api/groups/${code}`);
  const toasts = useToasts();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function join() {
    setBusy(true);
    try {
      setGroup(await api<Group>(`/api/groups/${code}/join`, { body: { name } }));
    } catch (error) {
      toasts.show((error as Error).message, "problem");
    } finally {
      setBusy(false);
    }
  }

  async function pick(dish_id: string, quantity: number) {
    setBusy(true);
    try {
      setGroup(await api<Group>(`/api/groups/${code}/picks`, { body: { dish_id, quantity } }));
    } catch (error) {
      toasts.show((error as Error).message, "problem");
    } finally {
      setBusy(false);
    }
  }

  const me = group?.members.find((member) => member.you);
  const mine = (dishId: string) => me?.picks.find((p) => p.dish_id === dishId)?.quantity ?? 0;

  return (
    <div className="group-page">
      <header className="bar">
        <a className="brand" href="/"><Leaf /> <span>Twiggy Genie</span></a>
        <p className="bar-title">Group order</p>
      </header>

      <main>
        {!group ? (
          <p className={problem ? "problem" : "quiet"} role={problem ? "alert" : undefined}>{problem || "Opening the group"}</p>
        ) : (
          <>
            <section className="invite">
              <p className="kicker">{group.host_name} is ordering from</p>
              <h1>{group.restaurant.name}</h1>
              <p className="quiet">
                {group.restaurant.cuisine} · {group.host_name} places one order for everyone and receives it.
              </p>
            </section>

            {group.role === "host" && (
              <p className="group-state">This is your group. Manage it from the bill on <a href="/">your Twiggy page</a>.</p>
            )}

            {group.role === "visitor" && group.status === "open" && (
              <form
                className="join"
                onSubmit={(event) => {
                  event.preventDefault();
                  join();
                }}
              >
                <label className="field">
                  Your name, so {group.host_name} knows whose dish is whose
                  <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} required placeholder="For example, Priya" />
                </label>
                <button className="go" disabled={busy || !name.trim()}>Join and pick dishes</button>
              </form>
            )}

            {group.status !== "open" && group.status !== "ordered" && <p className="group-state">{FRIEND_STATE[group.status]}</p>}

            {group.status === "ordered" && group.order && (
              <section className="group-order">
                <OrderCard first={group.order} shared />
                {me && me.subtotal > 0 && (
                  <p className="share-line">Your share: <b>{rupees(me.picks.filter((p) => p.in_cart).reduce((sum, p) => sum + p.line_total, 0))}</b></p>
                )}
              </section>
            )}

            {group.role === "member" && group.status === "open" && group.menu && (
              <div className="group-body">
                <section aria-label="Menu">
                  <h2>Pick your dishes</h2>
                  <div className="grid">
                    {group.menu.dishes.map((dish) => (
                      <DishCard
                        key={dish.dish_id}
                        dish={dish}
                        cuisine={group.restaurant.cuisine}
                        inCart={mine(dish.dish_id)}
                        busy={busy}
                        onQuantity={pick}
                      />
                    ))}
                  </div>
                  {group.menu.hidden > 0 && (
                    <p className="quiet hidden-note">
                      {group.menu.hidden} {group.menu.hidden === 1 ? "dish is" : "dishes are"} hidden because {group.menu.hidden === 1 ? "it does" : "they do"} not suit your diet or allergies, or {group.host_name}&rsquo;s.
                    </p>
                  )}
                </section>
                <MyPicks group={group} />
              </div>
            )}
          </>
        )}
      </main>
      <Toasts toasts={toasts.list} />
    </div>
  );
}

const FRIEND_STATE: Record<Group["status"], string> = {
  open: "",
  ordered: "",
  closed: "The host has ended this group order.",
  expired: "This group link has expired. Ask the host for a new one.",
};

/** A friend's own picks as a small bill, and who else is in the group. */
function MyPicks({ group }: { group: Group }) {
  const me = group.members.find((member) => member.you)!;
  const others = group.members.filter((member) => !member.you);
  return (
    <aside className="my-picks bill-body" aria-label="Your picks">
      <p className="kicker">Your picks, as {me.name}</p>
      {me.picks.length === 0 ? (
        <p className="quiet">Nothing yet. Add a dish from the menu.</p>
      ) : (
        <>
          <ul>
            {me.picks.map((pick) => (
              <li key={pick.dish_id} className="pick">
                <Photo src={dishPhoto(pick.name)} label={pick.name} className="thumb" />
                <span>{pick.quantity} × {pick.name}</span>
                <span className="amount">{rupees(pick.line_total)}</span>
              </li>
            ))}
          </ul>
          <p className="total"><span>Your share</span><span>{rupees(me.subtotal)}</span></p>
          <p className="quiet small">
            {me.picks.every((p) => p.in_cart)
              ? `${group.host_name} has added your picks to the order.`
              : `${group.host_name} adds everyone's picks, checks the bill and places the order.`}
          </p>
        </>
      )}
      {others.length > 0 && (
        <p className="quiet small">Also picking: {others.map((m) => `${m.name} (${m.picks.reduce((n, p) => n + p.quantity, 0)})`).join(", ")}</p>
      )}
    </aside>
  );
}

// ---------- Before logging in ----------

/** Shown above the start page when someone arrives from a group link. */
export function InviteBanner({ code }: { code: string }) {
  const [invite, setInvite] = useState<Invite | null>(null);
  useEffect(() => {
    api<Invite>(`/api/groups/${code}/invite`).then(setInvite, () => setInvite(null));
  }, [code]);
  return (
    <div className="invite-banner" role="note">
      <Icon name="bill" size={18} />
      <p>
        {invite ? <><b>{invite.host_name}</b> invited you to a group order from <b>{invite.restaurant_name}</b>.</> : "You were invited to a group order."}{" "}
        Tell us what you eat, and you will see only dishes that suit you.
      </p>
    </div>
  );
}
