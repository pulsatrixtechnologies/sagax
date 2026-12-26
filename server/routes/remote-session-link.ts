// A one-time link that opens one remote session without a browser (#9646).
//
//   POST /api/bots/:id/remote-sessions/:sid/link   the person makes it
//
// The link is the session's own address with a one-time code in the fragment,
// which no client sends to a server. The code is redeemed like a pairing code,
// POST /api/auth/pair with remoteSession: true, for a credential that opens
// this remote session only (server/auth/remote-session-access.ts).
import type { RemoteSessionView } from "../../shared/remote-session.ts";
import { remoteSessionPath, type RemoteSessionGrant } from "../auth/remote-session-access.ts";
import { requestOrigin, type RequestAuth } from "../auth/request-auth.ts";
import type { SessionRecord } from "../auth/sessions.ts";
import { linkFallbackOrigin } from "./pairing.ts";
import { remoteCallerIsAgent } from "./remote-session-files.ts";
import type { RouteContext } from "./table.ts";

export interface RemoteSessionLinkDeps {
  openPairing(input: { label: string; scopes: ["client"]; principalId: string; idp?: SessionRecord["idp"]; remoteSession: RemoteSessionGrant }): { credential: string; expiresAt: number };
  isLive(sessionId: string): boolean;
  publicUrl(): string | null;
}

const liveCaller = (auth: RequestAuth, deps: RemoteSessionLinkDeps) => auth.kind !== "session" || deps.isLive(auth.session.id);

export function answerRemoteSessionLink(
  deps: RemoteSessionLinkDeps,
  { req, res, auth, json }: Pick<RouteContext, "req" | "res" | "auth" | "json">,
  principalId: string,
  botId: string,
  view: RemoteSessionView | undefined,
): void {
  // A link acts as the person in the session, with no card: only they make one.
  if (remoteCallerIsAgent(req, auth)) return json(res, 403, { error: "Only the person makes a link to their remote session.", code: "person_required" });
  if (!liveCaller(auth, deps)) return json(res, 401, { error: "Your session ended. Sign in again before making a link." });
  const endAt = view?.state === "connected" ? Date.parse(view.endAt) : NaN;
  if (!view || !(endAt > Date.now())) return json(res, 404, { error: "That remote session is not open." });
  const base = deps.publicUrl() ?? linkFallbackOrigin(requestOrigin(req));
  if (!base) return json(res, 409, { error: "This server has no public address to put in a link: set SAGAX_PUBLIC_URL.", code: "no_public_address" });
  const grant = { botId, id: view.id, endAt };
  const idp = auth.kind === "session" ? auth.session.idp : undefined;
  const opened = deps.openPairing({
    label: view.hostname || view.code,
    scopes: ["client"],
    principalId,
    ...(idp ? { idp: { iss: idp.iss, sub: idp.sub } } : {}),
    remoteSession: grant,
  });
  res.setHeader("cache-control", "no-store");
  return json(res, 201, { link: `${base}${remoteSessionPath(grant)}#code=${opened.credential}`, expiresAt: opened.expiresAt });
}
