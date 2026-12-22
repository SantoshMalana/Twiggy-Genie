import { cookies } from "next/headers";
import { database } from "../db/client";
import { getProfile, showProfile, verifyToken } from "../services/accounts";
import { loadChat } from "../services/chat";
import { LOGIN_COOKIE } from "./handle";

export type ShownProfile = ReturnType<typeof showProfile>;

/** Whoever is logged in, with their chat so far, so the page is complete when it arrives. */
export async function signedIn() {
  const token = (await cookies()).get(LOGIN_COOKIE)?.value;
  if (!token) return null;
  const db = database();
  const owner = await verifyToken(db, token);
  if (!owner) return null;
  const ctx = { db, userId: owner.userId, now: new Date() };
  return {
    profile: showProfile(await getProfile(db, owner.userId)),
    messages: await loadChat(ctx, 50),
  };
}
