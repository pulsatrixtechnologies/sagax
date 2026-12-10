// M-20261209-042: a closed "At its limit" notice stays closed for that account and that limit window, across usage
// refreshes, bots, conversations and restarts. One record per account (never per bot), kept on this device.
import type { EngineLimit } from "../../shared/limit-reset";

const KEY = "sagax.limitNoticeDismissed";
/** A reset time read again a little differently (a refusal's own clock, a rounded reading) is the same window. */
export const SAME_WINDOW_MS = 30 * 60_000;

/** A limit with no known reset stays closed this long. */
const UNKNOWN_RESET_MS = 6 * 3_600_000;

interface Dismissal { window: EngineLimit["window"]; until: number | null; at: number }
type Dismissals = Record<string, Dismissal>;

function read(): Dismissals {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Dismissals : {};
  } catch { return {}; }
}

/** The person closed this account's limit notice: remembered until the window's reset. */
export function dismissLimitNotice(limit: Pick<EngineLimit, "engine" | "window" | "resetsAt">, now = Date.now()): void {
  const all = read();
  all[limit.engine] = { window: limit.window, until: limit.resetsAt, at: now };
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* shown again next start; not a gate */ }
}

/** Is this limit the one the person already closed? Same account, same kind of window (an unknown one matches any),
 * and the reset has not passed, or the reading still names that same reset. */
export function limitNoticeDismissed(limit: Pick<EngineLimit, "engine" | "window" | "resetsAt">, now = Date.now()): boolean {
  const saved = read()[limit.engine];
  if (!saved) return false;
  if (saved.window !== null && limit.window !== null && saved.window !== limit.window) return false;
  if (saved.until === null) return now - saved.at < UNKNOWN_RESET_MS;
  if (limit.resetsAt === null) return now < saved.until;
  return Math.abs(limit.resetsAt - saved.until) <= SAME_WINDOW_MS || (now < saved.until && limit.resetsAt < saved.until);
}
