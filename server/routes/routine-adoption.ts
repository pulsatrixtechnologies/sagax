/**
 * Adopting a routine (server/routines/routine-origin.ts): the bot's owner
 * takes a routine someone or something else wrote, or changed, as their
 * own, so the turn its trigger starts keeps the bot's saved secrets.
 *
 *   GET  /api/routines/:id/adoption   what the owner is shown: the routine,
 *                                     whether it is already theirs as they
 *                                     left it, and the print of this view
 *   POST /api/routines/:id/adoption   { seen }: adopt it as it was shown
 *
 * Both answer the bot's owner only, on their own sign-in in the app: never
 * an act-as session (the organization console, an AI client that acts for
 * them), never a bot's copy of a session, never a server with no accounts.
 * The POST adopts nothing when the routine is no longer what the GET
 * showed. No screen calls these yet, so the route is closed
 * (ROUTINE_ADOPTION_OPEN): it answers as an unknown route does.
 */
import type { RequestAuth } from "../auth/request-auth.ts";
import { ROUTINE_ADOPTION_OPEN } from "../routines/routine-origin.ts";

export interface RoutineAdoptionDeps<R extends { id: string; botId: string }> {
  /** Whether the route answers at all. Absent: the server's switch. */
  open?(): boolean;
  /** The routine, when the caller may see it. */
  routine(id: string): R | undefined;
  /** The bot's owner now. */
  botOwner(botId: string): string | undefined;
  /** The signed-in person, and how their session wrote when it is not their own sign-in. */
  routineActor(auth: RequestAuth): { actorPrincipalId: string; through?: string } | undefined;
  onWire(routine: R): object;
  view(id: string, owner: string): { adopted: boolean; seen: string } | null;
  adopt(id: string, owner: string, seen: string): "adopted" | "stale" | null;
}

export const ROUTINE_ADOPTION_REFUSALS = {
  closed: { status: 404, body: { error: "not found" } },
  missing: { status: 404, body: { error: "no such routine" } },
  session: { status: 403, body: { error: "Only the bot's owner, signed in to the app themselves, can adopt a routine.", code: "adoption_own_sign_in" } },
  owner: { status: 403, body: { error: "Only the bot's owner can adopt a routine.", code: "adoption_owner_only" } },
  unseen: { status: 400, body: { error: "Read the routine first, then adopt it as it was shown.", code: "adoption_unseen" } },
  stale: { status: 409, body: { error: "The routine changed since it was shown. Read it again.", code: "adoption_stale" } },
} as const;

export function routineAdoptionAnswer<R extends { id: string; botId: string }>(
  deps: RoutineAdoptionDeps<R>,
  auth: RequestAuth,
  method: "GET" | "POST",
  id: string,
  body: unknown,
): { status: number; body: unknown } {
  if (!(deps.open ? deps.open() : ROUTINE_ADOPTION_OPEN)) return ROUTINE_ADOPTION_REFUSALS.closed;
  const routine = deps.routine(id);
  if (!routine) return ROUTINE_ADOPTION_REFUSALS.missing;
  const actor = auth.kind === "session" ? deps.routineActor(auth) : undefined;
  if (!actor?.actorPrincipalId || actor.through) return ROUTINE_ADOPTION_REFUSALS.session;
  const owner = deps.botOwner(routine.botId)?.trim().toLowerCase();
  if (!owner || owner !== actor.actorPrincipalId.trim().toLowerCase()) return ROUTINE_ADOPTION_REFUSALS.owner;
  if (method === "GET") {
    const view = deps.view(id, owner);
    return view ? { status: 200, body: { routine: deps.onWire(routine), ...view } } : ROUTINE_ADOPTION_REFUSALS.missing;
  }
  const seen = body && typeof body === "object" ? (body as { seen?: unknown }).seen : undefined;
  if (typeof seen !== "string" || !seen) return ROUTINE_ADOPTION_REFUSALS.unseen;
  const outcome = deps.adopt(id, owner, seen);
  if (outcome === "stale") return ROUTINE_ADOPTION_REFUSALS.stale;
  return outcome === "adopted" ? { status: 200, body: { adopted: true } } : ROUTINE_ADOPTION_REFUSALS.missing;
}
