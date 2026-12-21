// Where one turn's tools run. Split out of desktop-bridge.ts so that file
// stays within its size limit. The behavior is unchanged.

export type WorkplaceTarget = "user-desktop" | "user-sandbox" | "host" | "none";
export type WorkplaceReason =
  | "solo"                    // a solo server: its own machine, unchanged
  | "desktop"                 // the person's connected desktop
  | "pinned-desktop"          // Works on (or the pin) is their computer, not connected
  | "server-default"          // Auto or Cloud: their server environment
  | "no-person"               // nobody asked: a room follow-up, ...
  | "unknown";                // nobody known at all

export interface WorkplaceDecision {
  target: WorkplaceTarget;
  /** Whose computer or environment, fixed for the whole turn. */
  principal: string | null;
  reason: WorkplaceReason;
  /** The person wanted their computer and gets their server environment
   * instead: the UI and the bot say so. */
  fallback: boolean;
}

/** Where one turn's shell, file and browser tools run on an organization
 * server, and for whom. Pure: tested on its own (desktop-bridge.test.ts).
 *
 * The bot's Works on (or the conversation's pin) decides, never a
 * per-person switch (2026-10-02):
 * - Auto and Cloud: the person's server environment, unless the turn's start
 *   is their computer (M-20261207-063: an Auto turn starts there when it is
 *   connected, autoStartTarget, and arrives here as `desktopTargeted`).
 * - Local VM and This computer (`desktopTargeted`): the person's own
 *   computer through their Sagax desktop app, when it is connected; else
 *   nothing runs there and the bot is told why (reason "pinned-desktop").
 * - Conversation (1:1, private thread, a teammate's bot): the SPEAKER's.
 * - Room: the person whose message triggered the turn; a follow-up no
 *   person asked for never reaches anyone's computer.
 * - Routine (runs as the bot owner, unattended): the owner's server
 *   environment, unless the bot works on their computer, and its execution access permits it. */
export function resolveBotWorkplace(input: {
  organization: boolean;
  sandboxConfigured: boolean;
  /** Works on (or the conversation's pin) is the person's own computer:
   * Local VM or This computer. */
  desktopTargeted: boolean;
  /** The turn belongs to a routine (directly or through hops). */
  routine: boolean;
  /** sandboxPrincipalForTurn: speaker, routine owner or room creator. */
  principal: string | null;
  /** A person's own message (or a hop carrying it) started this turn. */
  personAsked: boolean;
  /** The principal's desktop app is connected and signed in right now. */
  desktopConnected: boolean;
}): WorkplaceDecision {
  const principal = input.principal?.trim().toLowerCase() || null;
  // Solo local stays on the host. A paired desktop on a solo hosted workspace
  // uses the desktop bridge when This computer is chosen and the app is online (#4856).
  if (!input.organization) {
    if (principal && input.desktopTargeted && input.desktopConnected) {
      return { target: "user-desktop", principal, reason: "desktop", fallback: false };
    }
    return { target: "host", principal: null, reason: "solo", fallback: false };
  }
  const server = (reason: WorkplaceReason, fallback = false): WorkplaceDecision =>
    ({ target: input.sandboxConfigured && principal ? "user-sandbox" : "none", principal, reason, fallback });
  if (!principal) return { target: "none", principal: null, reason: "unknown", fallback: false };
  if (input.routine) {
    if (input.desktopTargeted && input.desktopConnected) {
      return { target: "user-desktop", principal, reason: "desktop", fallback: false };
    }
    return server("server-default");
  }
  if (!input.personAsked) return server("no-person");
  if (input.desktopTargeted) return { target: "user-desktop", principal, reason: input.desktopConnected ? "desktop" : "pinned-desktop", fallback: false };
  return server("server-default");
}
