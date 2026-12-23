import { publicRoute } from "@/src/http/handle";
import { groupCode, invitePreview } from "@/src/services/groups";

/** Anyone with the link may see who invited them and from which restaurant, before logging in. */
export const GET = publicRoute("group_invite", (db, _request, params) => invitePreview(db, groupCode.parse(params.code)));
