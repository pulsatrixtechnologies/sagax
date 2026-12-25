// M-20261209-042: a closed "At its limit" notice stays closed for that account and that limit window, across usage
// refreshes, bots, conversations and restarts. One record per account (never per bot), kept on this device.
// #8516: entries are keyed per person (an account switch on this device keeps each person's own closings), and
// the checks read the record once per render instead of once per notice.
import type { EngineLimit } from "../../shared/limit-reset";

const KEY = "sagax.limitNoticeDismissed";
/** A reset time read again a little differently (a refusal's own clock, a rounded reading) is the same window. */
export const SAME_WINDOW_MS = 30 * 60_000;

/** A limit with no known reset stays closed this long. */
const UNKNOWN_RESET_MS = 6 * 3_600_000;
/** Small cap and age limit so the record never grows forever. */
const MAX_ENTRIES = 40;
const MAX_AGE_MS = 90 * 24 * 3_600_000;

interface Dismissal { window?: EngineLimit["window"]; until?: number | null; at: number }
type Dismissals = Record<string, Dismissal>;
type LimitPart = Pick<EngineLimit, "engine" | "window" | "resetsAt">;

/** #8516: the key names the person, so one person's closing never hides another's notice on this device. */
const scoped = (person: string | null | undefined, noticeKey: string) => `${person?.trim() || "self"}\u0000${noticeKey}`;

function read(): Dismissals {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Dismissals : {};
  } catch { return {}; }
}

function write(all: Dismissals, now: number): void {
  const kept = Object.entries(all)
    .filter(([, d]) => d && typeof d.at === "number" && now - d.at < MAX_AGE_MS)
    .sort((a, b) => b[1].at - a[1].at).slice(0, MAX_ENTRIES);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept))); } catch { /* shown again next start; not a gate */ }
}

/** Is this limit the one the person already closed? Same account, same kind of window (an unknown one matches any),
 * and the reset has not passed, or the reading still names that same reset. */
function sameWindow(saved: Dismissal, limit: LimitPart, now: number): boolean {
  if (saved.window !== undefined && saved.window !== null && limit.window !== null && saved.window !== limit.window) return false;
  if (saved.until === undefined || saved.until === null) return now - saved.at < UNKNOWN_RESET_MS;
  if (limit.resetsAt === null) return now < saved.until;
  return Math.abs(limit.resetsAt - saved.until) <= SAME_WINDOW_MS || (now < saved.until && limit.resetsAt < saved.until);
}

/** The checks for one render: storage is read once, then every notice asks this reader. */
export interface DismissalReader {
  limit(limit: LimitPart, now?: number): boolean;
  notice(id: string): boolean;
}
export function readDismissals(person: string | null | undefined): DismissalReader {
  const all = read();
  const saved = (noticeKey: string) => all[scoped(person, noticeKey)];
  return {
    limit: (limit, now = Date.now()) => { const hit = saved(`limit:${limit.engine}`); return Boolean(hit) && sameWindow(hit!, limit, now); },
    notice: (id) => Boolean(saved(`n:${id}`)),
  };
}

/** The person closed this account's limit notice: remembered until the window's reset. */
export function dismissLimitNotice(person: string | null | undefined, limit: LimitPart, now = Date.now()): void {
  const all = read();
  all[scoped(person, `limit:${limit.engine}`)] = { window: limit.window, until: limit.resetsAt, at: now };
  write(all, now);
}

/** A ready update the person declined (Later, or the sidebar card). The next
 * version is another id, so it is offered. Shared by the card and the dialog. */
export function declinedUpdateNoticeId(version: string | null | undefined): string {
  return `update:downloaded:${typeof version === "string" ? version.trim() : ""}`;
}

// Other notices (reconnect, routine failures, update error, a declined update):
// keyed by the notice's own stable id, which already names the occurrence
// (a different set of failed runs or a different version is a different id).
export function dismissNotice(person: string | null | undefined, id: string, now = Date.now()): void {
  const all = read();
  all[scoped(person, `n:${id}`)] = { at: now };
  write(all, now);
}
/** The situation ended (e.g. the account is connected again): a later occurrence shows anew. */
export function forgetNotice(person: string | null | undefined, id: string): void {
  const all = read();
  const key = scoped(person, `n:${id}`);
  if (!all[key]) return;
  delete all[key];
  write(all, Date.now());
}
