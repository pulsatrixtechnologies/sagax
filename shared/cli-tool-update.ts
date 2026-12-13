/** An update offered for a command-line tool the person installed.
 * A click starts it. Nothing here starts an update on its own, and an engine
 * Sagax already updates stays hidden so that path is unchanged. */

export interface CliToolFacts {
  driverKind: string;
  /** The person installed this copy. A copy Sagax installed is not this. */
  selfInstalled: boolean;
  /** Sagax already updates this engine on its existing path. */
  managedBySagax: boolean;
  pinned: boolean;
  current: string | null;
  latest: string | null;
  /** A click has a declared update it can run. */
  canRun: boolean;
}

export type CliToolOffer =
  | { state: "hidden" }
  | { state: "offered"; current: string; latest: string };

function versionNumbers(value: string): number[] | null {
  const match = /(\d+(?:\.\d+)+)/.exec(value.trim());
  if (!match) return null;
  return match[1]!.split(".").map((part) => Number(part));
}

/** True when `latest` is a newer dotted version than `current`. */
export function cliToolVersionIsNewer(latest: string, current: string): boolean {
  const next = versionNumbers(latest);
  const have = versionNumbers(current);
  if (!next || !have) return false;
  const length = Math.max(next.length, have.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (next[index] ?? 0) - (have[index] ?? 0);
    if (diff > 0) return true;
    if (diff < 0) return false;
  }
  return false;
}

export function cliUpdateOffer(facts: CliToolFacts): CliToolOffer {
  if (!facts.selfInstalled || facts.managedBySagax || facts.pinned || !facts.canRun) return { state: "hidden" };
  // Claude keeps the Update Claude button. This offer never replaces it.
  if (facts.driverKind === "claudeAgent") return { state: "hidden" };
  if (!facts.current || !facts.latest) return { state: "hidden" };
  if (!cliToolVersionIsNewer(facts.latest, facts.current)) return { state: "hidden" };
  return { state: "offered", current: facts.current, latest: facts.latest };
}

/** `start` only when the person clicked an offer. A list, a scan, or a
 * failed attempt does not start another update. */
export function cliUpdateOnClick(offer: CliToolOffer, clicked: boolean): "start" | "hold" {
  if (clicked === true && offer.state === "offered") return "start";
  return "hold";
}
