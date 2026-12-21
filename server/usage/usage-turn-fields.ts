// Product insights, the turn fields of the usage ledger row
// (server/usage/usage-ledger.ts). The ledger is the billing record and
// carries the person; these fields add product signals to its rows and
// nothing else: the surface a turn came through, how long its first answer
// took, whether the turn was left before its first word, how it ended, how
// many files its send carried (a count, never a file name) and the language
// its client reads in. Every value comes from a fixed catalog here: a value
// outside the catalog is refused or brought back to "other", never stored
// the way it came.
//
// Off unless explicitly enabled: the productInsights feature flag
// (server/config-features.ts), read through the same reader the insight
// event store uses. While it is off nothing is noted, nothing is stored
// and the ledger rows stay exactly the rows of today.
import { loadConfig } from "../config.ts";
import { productInsightsEnabled } from "../config-features.ts";
import { limitKindOf } from "./limit-reset-time.ts";

/** The device surfaces a row may name (an enumeration, never a device id).
 * `other` is what a value outside the catalog comes back to, never a value
 * a client may send and keep. */
export const USAGE_TURN_VIAS = ["desktop", "phone", "watch", "web", "voice", "room", "routine", "app", "other"] as const;
export type UsageTurnVia = (typeof USAGE_TURN_VIAS)[number];

/** The languages a row may name: the languages the app draws in
 * (src/locales), plus `other` as the way back for anything else. */
export const USAGE_TURN_LANGS = ["en", "fr", "de", "es", "pt-br", "hi", "ja", "uk", "zh", "zh-tw", "other"] as const;
export type UsageTurnLang = (typeof USAGE_TURN_LANGS)[number];

/** How a settled turn ended: the kind, and for a limit the short code
 * (quota or rate limit) the server already computes. Nothing else, never
 * a failure text. */
export interface UsageTurnOutcome {
  kind: "ok" | "error" | "stopped" | "limited";
  code?: "quota" | "rate_limited";
}

const VIA_CATALOG = new Set<string>(USAGE_TURN_VIAS);
const LANG_CATALOG = new Set<string>(USAGE_TURN_LANGS);
const OUTCOME_CODES = new Set(["quota", "rate_limited"]);
/** Files one send may carry before the count is refused (the composer
 * policy allows 32 pictures plus one video; a count above this did not
 * come from a composer send). */
const ATTACHMENTS_MAX = 64;
/** Threads whose send facts are kept in memory, like the turn clocks
 * (server/turns/turn-trace.ts): facts age out, they are never stored. */
const MAX_SEND_FACTS = 500;

/** A catalog word as the row stores it: the word when it is in the
 * catalog, `other` for anything else that is a string, undefined when
 * there is no value. Never the value as it came. */
function catalogWord(value: unknown, catalog: Set<string>): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return "other";
  const word = value.trim().toLowerCase();
  return catalog.has(word) ? word : "other";
}

/** The surface a client sent, sanitized. */
export function sanitizeTurnVia(value: unknown): string | undefined {
  return catalogWord(value, VIA_CATALOG);
}

/** The language a client sent, sanitized. */
export function sanitizeTurnLang(value: unknown): string | undefined {
  return catalogWord(value, LANG_CATALOG);
}

/** The attachment count of a send, sanitized: a whole number of files,
 * never a file name. Undefined when the value is not a count. */
export function sanitizeTurnAttachmentCount(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  const count = Math.trunc(value);
  return count <= ATTACHMENTS_MAX ? count : undefined;
}

/** The attachment tags of one message text (the composer stores each
 * attachment as its own <attached-image> or <attached-file> tag): the
 * number of files the send carries, counted here so no file name is read. */
export function countTurnAttachments(text: string): number {
  return text.match(/<attached-(?:image|file)[\t ]+path="/g)?.length ?? 0;
}

/** The outcome of a settled turn: a stop comes first (the person ended
 * it), then the usage limit the server computed, then the turn's own ok. */
export function usageTurnOutcome(input: { ok: boolean; stopped: boolean }, limited: "quota" | "rate_limited" | null): UsageTurnOutcome {
  if (input.stopped) return { kind: "stopped" };
  if (limited) return { kind: "limited", code: limited };
  if (input.ok !== true) return { kind: "error" };
  return { kind: "ok" };
}

/** An outcome as the row stores it, or undefined when it does not read:
 * the kind from the enumeration, the code only for a limit and only from
 * the two codes above. */
export function sanitizeTurnOutcome(value: unknown): UsageTurnOutcome | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as { kind?: unknown; code?: unknown };
  if (typeof record.kind !== "string" || !["ok", "error", "stopped", "limited"].includes(record.kind)) return undefined;
  const kind = record.kind as UsageTurnOutcome["kind"];
  if (kind === "limited") {
    return typeof record.code === "string" && OUTCOME_CODES.has(record.code) ? { kind, code: record.code as UsageTurnOutcome["code"] } : { kind };
  }
  return { kind };
}

/** The productInsights flag for the ledger turn fields, read through the
 * same reader as the insight event store (server/config-features.ts) from
 * the stored config on every call. Off unless explicitly enabled. */
let turnFieldsEnabled: () => boolean = () => {
  try {
    return productInsightsEnabled(loadConfig());
  } catch {
    return false;
  }
};

/** Test seam: the ledger never has to read a real config file. */
export function bindUsageTurnFieldsEnabled(check: () => boolean): void {
  turnFieldsEnabled = check;
}

/** Whether the ledger turn fields are written at all. */
export function usageTurnFieldsOn(): boolean {
  try {
    return turnFieldsEnabled();
  } catch {
    return false;
  }
}

/** What one send told the server about itself, kept in memory for its
 * turn only: never stored, never a person, never a file name. */
interface TurnSendFacts {
  via?: string;
  attachments?: number;
  lang?: string;
}

const sendFacts = new Map<string, TurnSendFacts>();

/** Note what a send carries for its turn's ledger row (the send route
 * calls this once the thread is known). The client's surface and language
 * are sanitized here; the server that knows better (a voice call) passes
 * its own value. While the flag is off nothing is noted. */
export function noteTurnSendFacts(threadId: string, input: { via?: unknown; text?: string; lang?: unknown }): void {
  if (!usageTurnFieldsOn() || !threadId) return;
  sendFacts.set(threadId, {
    via: sanitizeTurnVia(input.via),
    attachments: sanitizeTurnAttachmentCount(countTurnAttachments(input.text ?? "")),
    lang: sanitizeTurnLang(input.lang),
  });
  while (sendFacts.size > MAX_SEND_FACTS) {
    const oldest = sendFacts.keys().next().value;
    if (oldest === undefined) break;
    sendFacts.delete(oldest);
  }
}

/** The send facts of a thread, once: read and forgotten, like the turn
 * clocks, so a queued send that never runs cannot leak its facts. */
export function takeTurnSendFacts(threadId: string): TurnSendFacts | undefined {
  const facts = sendFacts.get(threadId);
  sendFacts.delete(threadId);
  return facts;
}

/** Test helper: forget every noted send fact. */
export function clearTurnSendFacts(): void {
  sendFacts.clear();
}

/** The turn fields of one settled turn, for the ledger row to spread.
 * Consumes the thread's send facts even while the flag is off (a noted
 * fact is never left behind), and returns nothing while it is off: the
 * row is then exactly the row of today.
 *
 * `leftBeforeFirstWord` is the assumed approximation the plan carries:
 * the turn settled without any first answer text measured and a stop
 * ended it, so no word reached the person before the turn went away.
 * Never message text, never a file name, never a person. */
export function settledTurnUsageFields(input: {
  threadId: string;
  ok: boolean;
  stopped: boolean;
  failureCause?: unknown;
  stopReason?: unknown;
  /** The turn's first answer time from the turn counters
   * (server/turns/turn-trace.ts): ms, or null when no text arrived. */
  firstResponseMs?: number | null;
  /** The turn ran in a room (the server knows the surface). */
  room?: boolean;
  /** The turn was a routine run (the server knows the surface). */
  routine?: boolean;
}): Record<string, unknown> {
  const facts = takeTurnSendFacts(input.threadId);
  if (!usageTurnFieldsOn()) return {};
  const out: Record<string, unknown> = {};
  const limited = limitKindOf(typeof input.failureCause === "string" ? input.failureCause : undefined, typeof input.stopReason === "string" ? input.stopReason : null);
  out.outcome = usageTurnOutcome({ ok: input.ok, stopped: input.stopped }, limited);
  const first = input.firstResponseMs;
  if (typeof first === "number" && Number.isFinite(first) && first >= 0) out.ttfwMs = Math.round(first);
  if (first === null && input.stopped) out.leftBeforeFirstWord = true;
  const via = input.room ? "room" : input.routine ? "routine" : facts?.via;
  if (via !== undefined) out.via = via;
  if (facts?.attachments !== undefined && facts.attachments > 0) out.attachments = facts.attachments;
  if (facts?.lang !== undefined) out.lang = facts.lang;
  return out;
}
