import { signedIn } from "@/src/http/session";
import { GroupPage } from "../../_ui/group";
import { Start } from "../../_ui/start";

/**
 * The link a host shares for a group order. A friend who is not logged in
 * first says what they eat on the start page, then lands back here.
 */
export default async function GroupLink({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const person = await signedIn();
  return person ? <GroupPage code={code} /> : <Start invite={code} />;
}
