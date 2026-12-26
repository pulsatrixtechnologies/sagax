// What a one-time link to a remote session opens (#9646).
//
// The link is a pairing window for one remote session (server/auth/sessions.ts):
// single use, five minutes. Redeeming it gives a session of the person who made
// it, narrowed to that remote session. The request gate (request-auth.ts)
// refuses it every other route, whatever the person may do there themselves.
import { z } from "zod";

export const remoteSessionGrantSchema = z.object({
  botId: z.string().regex(/^[\w-]{1,80}$/),
  id: z.string().regex(/^[a-f0-9]{12}$/),
  /** When the remote session ends: the credential ends with it, never renewed. */
  endAt: z.number(),
});
export type RemoteSessionGrant = z.infer<typeof remoteSessionGrantSchema>;

/** What the link opens in its session: its state, its live control (a
 * WebSocket), its screen, its files and its end. Not a new link, a new session
 * (resume) or a gesture in the person's own app (shell, focus). */
const ACTIONS: ReadonlySet<string> = new Set([
  "GET", "GET /control", "GET /screen", "POST /ls", "POST /upload", "POST /download", "POST /close",
]);

export const remoteSessionPath = (grant: Pick<RemoteSessionGrant, "botId" | "id">): string =>
  `/api/bots/${grant.botId}/remote-sessions/${grant.id}`;

/** Whether this grant opens this request at all. */
export function remoteSessionAllows(grant: RemoteSessionGrant, method: string, path: string): boolean {
  const base = remoteSessionPath(grant);
  if (path !== base && !path.startsWith(`${base}/`)) return false;
  const action = path.slice(base.length);
  return ACTIONS.has(action ? `${method.toUpperCase()} ${action}` : method.toUpperCase());
}
