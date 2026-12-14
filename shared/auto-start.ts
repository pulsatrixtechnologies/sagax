// Where a turn starts (2026-10-15; M-20261207-063; D-20261207-056). Moved
// from server/computer/auto-computer.ts, unchanged, so the server's turn
// start and the routine pages read one rule (#7933). Pure.
import type { SelectedComputer } from "./execution-target.ts";
import type { WorkspaceFallbackReason } from "./workspace-line.ts";

type AutoComputerTarget = SelectedComputer;

/** The fixed Works on of a turn, when it is not Auto. */
export type FixedWorksOn = "cloud" | "vm" | "local" | "browser" | "off";

/** Where one Auto turn starts. */
export interface AutoStart {
  /** The place it starts on; null when nothing at all is available. */
  target: AutoComputerTarget | null;
  /** The place it wanted (the thread's workspace, else the default). */
  wanted: AutoComputerTarget;
  /** Why it could not start where it wanted, or null when it did. */
  fallback: WorkspaceFallbackReason | null;
}

/** Where an Auto turn starts (2026-10-15; M-20261207-063). Pure: tested on
 * its own.
 * - Default: the person's own computer when their Sagax app is connected
 *   (for a routine: and it may work there unattended, Always allow), else
 *   their server environment (the cloud). With no saved order, a turn nobody
 *   asked for never starts on their computer. With a saved order, that turn
 *   can start on the first computer set to Always allow.
 * - When the person's computer is offline before the first turn, the turn
 *   never tries it: the default is already the cloud.
 * - A thread opened with a workspace (start_thread or create_agent with
 *   `workspace`) wants that place instead.
 * - A place that is not allowed or not available is never used: the turn
 *   falls back (this computer, then the Local VM, the cloud, the browser)
 *   and the reason is kept for the thread line. */
export function autoStartTarget(input: {
  wanted?: AutoComputerTarget | null;
  routine: boolean;
  /** A person's own message started the turn. */
  personAsked: boolean;
  desktopConnected: boolean;
  /** The connected computer may be used with nobody there to answer a card
   * (its access is Always allow): what a routine needs to start on it.
   * Absent: true. */
  desktopUnattended?: boolean;
  sandboxConfigured: boolean;
  browserAvailable: boolean;
  /** A saved order. Absent: today's computer, then the cloud.
   * `only`: a bot selection. Nothing usable does not fall through to the browser. */
  order?: { first: "this_computer" | "local_vm" | "cloud" | null; only?: boolean } | null;
}): AutoStart {
  const desktopUsable = input.desktopConnected && (input.routine || input.personAsked);
  const usable = (target: AutoComputerTarget): boolean =>
    target === "cloud" ? input.sandboxConfigured
      : target === "browser" ? input.browserAvailable
      : desktopUsable;
  // M-20261207-063: the person's own computer first, the cloud only when it is
  // not available; an offline computer is never the default, so a turn does
  // not try it. A routine starts on it only when it may work there unattended
  // (a card at night would hold the run); a turn nobody asked for never does.
  const computerFirst = input.desktopConnected && (input.personAsked || (input.routine && input.desktopUnattended !== false));
  const defaultTarget: AutoComputerTarget = computerFirst ? "this_computer" : input.routine || input.sandboxConfigured ? "cloud" : "this_computer";
  // A saved order (D-20261207-056) names the first usable entry. A place the
  // thread already wanted still wins when that place can be used. No record:
  // the rule above, unchanged. With a saved order, a turn nobody asked for
  // can start on the first computer set to Always allow (unattended work).
  // That does not happen when no order is stored.
  if (input.order) {
    const wanted = input.wanted ?? null;
    if (wanted && usable(wanted)) return { target: wanted, wanted, fallback: null };
    const first = input.order.first;
    if (first === "this_computer" || first === "local_vm" || first === "cloud") {
      if (!wanted || wanted === first) return { target: first, wanted: wanted ?? first, fallback: null };
      const fallback: WorkspaceFallbackReason = (wanted === "this_computer" || wanted === "local_vm") && !input.desktopConnected ? "offline" : "unavailable";
      return { target: first, wanted, fallback };
    }
    if (input.order.only) return { target: null, wanted: wanted ?? defaultTarget, fallback: wanted ? "unavailable" : null };
  }
  const wanted = input.wanted ?? defaultTarget;
  if (usable(wanted)) return { target: wanted, wanted, fallback: null };
  const order: AutoComputerTarget[] = ["this_computer", "local_vm", "cloud", "browser"];
  const target = order.find((candidate) => candidate !== wanted && usable(candidate)) ?? null;
  let fallback: WorkspaceFallbackReason = "unavailable";
  if (wanted === "this_computer" || wanted === "local_vm") {
    if (!input.desktopConnected) fallback = "offline";
  }
  return { target, wanted, fallback };
}

/** Organization server (#2576): a place the person pinned from the
 * composer's Computer menu is where Auto starts, not a lock. The person is
 * autonomous in their own environment, so their explicit words in a message
 * ("dans ton sandbox", "sur mon Mac") still win through computer_select.
 * Only a place forced by the bot or the turn (a cloud-only bot, a cloud
 * routine, a team computer) stays fixed, and so do Off and Browser (no
 * computer chosen). Pure: tested on its own. */
export function pinnedWorkspaceStart(worksOn: { auto: boolean; fixed?: FixedWorksOn }, forced: boolean): AutoComputerTarget | null {
  if (forced || worksOn.auto) return null;
  if (worksOn.fixed === "local") return "this_computer";
  if (worksOn.fixed === "vm") return "local_vm";
  if (worksOn.fixed === "cloud") return "cloud";
  return null;
}

/** Where a turn's Works on makes it start, when that is a starting place and
 * not a lock (null: Auto, or a place that stays fixed). A place the person
 * pinned from the Computer menu (#2576), and the bot's own Cloud
 * (M-20261119-034): the person's bots see their computer when its execution
 * access is Always allow (or Ask every time, with its card), so a Cloud bot
 * starts in the cloud and moves to their computer when a step needs it,
 * routines included. A place forced by the bot or the turn (a cloud-only
 * bot, a cloud routine) stays fixed, and so do the bot's own Local VM, This
 * computer, Browser and Off. Pure: tested on its own. */
export function workspaceStart(worksOn: { auto: boolean; fixed?: FixedWorksOn }, input: { forced: boolean; pinned: boolean }): AutoComputerTarget | null {
  if (input.pinned) return pinnedWorkspaceStart(worksOn, input.forced);
  if (input.forced || worksOn.auto) return null;
  return worksOn.fixed === "cloud" ? "cloud" : null;
}
