// The session token of an insight event row (server/insights CAPTURE-PLAN
// P2): random per client session, drawn by the server, kept in memory only,
// never written to disk and never stored beside an identity; a restart draws
// new ones, so nothing is linkable across restarts. The token rides in the
// event row (`x`) as the session's anonymous handle and nothing else: it is
// never sent back to the client, never logged, and two sessions of the same
// person are not linkable through it.
//
// A server-side moment with no client session (an approval expiring on its
// timer) carries a per-launch token instead: one random value for the life
// of the process, again never an identity and new at every restart.
import { randomBytes } from "node:crypto";

/** Sessions remembered before the oldest token is dropped (memory bound;
 * a token drawn again later is a new session handle, which is the point). */
const MAX_SESSION_TOKENS = 10_000;
/** 128 bits, url-safe: a random handle, never derived from anything about
 * the session, the person or the machine. */
const TOKEN_BYTES = 16;

const tokensBySession = new Map<string, string>();
let launchToken: string | null = null;

const draw = (): string => randomBytes(TOKEN_BYTES).toString("base64url");

/** The token of one client session, drawn on first use. */
export function sessionTokenFor(sessionId: string): string {
  const known = tokensBySession.get(sessionId);
  if (known !== undefined) return known;
  const token = draw();
  tokensBySession.set(sessionId, token);
  while (tokensBySession.size > MAX_SESSION_TOKENS) {
    const oldest = tokensBySession.keys().next().value;
    if (oldest === undefined) break;
    tokensBySession.delete(oldest);
  }
  return token;
}

/** The per-launch token of a server-side moment with no session. */
export function launchInsightsToken(): string {
  launchToken ??= draw();
  return launchToken;
}

/** The token a request's events carry: its session's, or the per-launch one
 * for a loopback request with no session. Structurally typed so this module
 * never imports the auth resolver. */
export function tokenForInsightsAuth(auth: { kind: string; session?: { id?: unknown } } | null | undefined): string {
  if (auth?.kind === "session" && typeof auth.session?.id === "string" && auth.session.id) {
    return sessionTokenFor(auth.session.id);
  }
  return launchInsightsToken();
}

/** Test helper: forget every token, as a restart would. */
export function clearInsightsTokens(): void {
  tokensBySession.clear();
  launchToken = null;
}

/** The token already drawn for `sessionId`, or undefined. Never draws one. */
export function drawnSessionInsightsToken(sessionId: string): string | undefined {
  return tokensBySession.get(sessionId);
}

/** The per-launch token if one was drawn, otherwise null. Never draws one. */
export function drawnLaunchInsightsToken(): string | null {
  return launchToken;
}
