import type { UIMessage } from "ai/ui";
import { signedIn } from "@/src/http/session";
import { Shop } from "./_ui/shop";
import { Start } from "./_ui/start";

export default async function Home() {
  const person = await signedIn();
  return person ? <Shop profile={person.profile} saved={person.messages as unknown as UIMessage[]} /> : <Start />;
}
