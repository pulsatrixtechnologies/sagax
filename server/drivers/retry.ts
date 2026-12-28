// Transient-failure classification + capped backoff for turn drivers
// (plan v2 §3.4). Pure functions — no timers, no events — so the drivers
// keep owning process lifetime while sharing one policy: a provider hiccup
// (429/5xx/overloaded/reset) gets up to MAX_ATTEMPTS tries, an auth or
// request-shape problem never does.
import type { ProviderErrorCode } from "../contracts.ts";
import { isProviderReplyCut } from "../../shared/provider-reply-cut.ts";
import { isProviderSafetyBlock } from "../../shared/provider-safety.ts";

export const RETRY_MAX_ATTEMPTS = 3;

/** Backoff schedule before attempt N (N is 1-based over retries): 1s / 3s / 8s. */
export const BACKOFF_BASE_MS = [1_000, 3_000, 8_000] as const;

export type TransientReason =
  | "rate_limited"
  | "overloaded"
  | "server_error"
  | "connection_reset"
  | "timeout";

export type TerminalReason =
  | "auth"
  | "permission"
  | "quota"
  | "unknown_model"
  | "invalid_request"
  | "not_found"
  | ProviderErrorCode
  | "terminal_exit"
  | "interrupted"
  | "provider_cut"
  | "unknown";

export interface ErrorClassification {
  transient: boolean;
  reason: string;
}

const TRANSIENT_PATTERNS: Array<{ pattern: RegExp; reason: TransientReason }> = [
  { pattern: /\b(?:429|rate.?limit|too many requests)\b/i, reason: "rate_limited" },
  { pattern: /\boverloaded\b|\bcapacity\b/i, reason: "overloaded" },
  { pattern: /\b5\d{2}\b|\binternal server error\b|\binternal service failure\b|\bServiceUnavailableError\b|\bbad gateway\b|\bservice unavailable\b/i, reason: "server_error" },
  // Codex's ChatGPT workspace routing lookup (codex-cli 0.160); only its "unauthorized" variant is a sign-in problem.
  { pattern: /\bworkspace routing discovery (?:failed|timed out)\b/i, reason: "server_error" },
  {
    pattern:
      /\b(?:econnreset|econnrefused|epipe|etimedout|eai_again|unexpected_eof_while_reading|connection reset|connection refused|socket hang up|network error|fetch failed)\b/i,
    reason: "connection_reset",
  },
  { pattern: /\btimeout(ed)?\b|\btimed? out\b/i, reason: "timeout" },
];

/** A subscription's usage running out, in a provider's words. Its window
 * is hours away, so it is terminal for this engine even when the provider
 * phrases it as a rate limit. Claude Code names what ran out ("You've hit
 * your weekly limit · resets Oct 12 at 2:30pm (Asia/Calcutta)", "…your
 * session limit", "…your Opus limit", "…your team's shared budget", "You're
 * out of usage credits", "You're out of extra usage", 2.1.295); a
 * per-minute "rate limit" stays transient. */
import { USAGE_LIMIT } from "../../shared/engine-limit-words.ts";
export { USAGE_LIMIT };

/** An engine that cannot run the model it was given, whatever the turn: OpenCode 2.2.5 answers session/prompt for a
 * model it has no route to with `{code: -32603, message: "Internal error: Unsupported package for <provider>/<model>: …",
 * data: {service: "session", errorName: "provider.no-route"}}` (upstream #5460). A fresh process dies the same way,
 * so the turn goes to a backup engine instead of retrying this one. */
export const MODEL_NO_ROUTE = /\bunsupported package for\b|\bprovider\.no-route\b/i;
/** The same failure in the plain words a person is shown, which stay as final as the raw ones. */
const MODEL_NO_ROUTE_PLAIN = /\bcan't use (?:the|this bot's) model\b|\bhas shut down the model\b/i;

/** A provider or model that is not enabled for this account. Mentions of
 * billing here only say it will not be used (#1758); that is config/auth,
 * never a spent usage limit. */
export const PROVIDER_NOT_CONFIGURED = /\bprovider_not_configured\b|\bbilling will not be used\b/i;

/** A provider that knows who asks and refuses this one call for that
 * person's access: a 403 or 402 whose body names why (X's
 * `client-forbidden` / `billing-scope-missing` / `required_scope`, OAuth's
 * `insufficient_scope`, GitHub's "Resource not accessible by integration").
 * Durable until the person's access changes (the bot is told, never forbidden to call it again, #4919); a bare 403
 * "Forbidden" or a 401 stays `auth`, a 429 or a 5xx stays transient (#4720). */
export const PERMISSION_REFUSAL =
  /\bclient[-_ ]forbidden\b|\bbilling[-_ ]scope[-_ ]missing\b|\brequired[-_ ]scopes?\b|\binsufficient[-_ ]scopes?\b|\bnot accessible by integration\b|\b40[23]\b[^\n]{0,200}\b(?:missing|lacks?|requires?|grant(?:s|ed)?)\b[^\n]{0,40}\b(?:scopes?|permissions?)\b/i;
const NOT_PERMISSION = /\b(?:401|429|5\d{2})\b|\bunauthorized\b|\brate.?limit/i;

/** Whether a failure's words are a durable permission refusal (PERMISSION_REFUSAL). */
export function isPermissionRefusal(text: string): boolean {
  return PERMISSION_REFUSAL.test(text) && !NOT_PERMISSION.test(text);
}

/** A reason only the person can fix by connecting again: signed out
 * (`auth`), or signed in without the access the call needs (`permission`:
 * a new sign-in can grant it). The one test every reader of a sign-in
 * refusal uses, so `permission` never drops the reconnect invitation. */
export function needsReconnect(reason: string): boolean {
  return reason === "auth" || reason === "permission";
}

const TERMINAL_PATTERNS: Array<{ pattern: RegExp; reason: TerminalReason }> = [
  {
    pattern: /\b(?:40[13]|unauthorized|forbidden|invalid api key|missing bearer|authentication required|not logged in|logged out)\b/i,
    reason: "auth",
  },
  // Claude Code's own refusal when the OAuth grant cannot be renewed
  // ("Failed to authenticate: OAuth session expired and could not be refreshed").
  // A fresh process dies the same way, so it is never a transient crash.
  {
    pattern: /\b(?:oauth session expired|oauth token (?:has )?expired|failed to authenticate:\s*oauth|authentication_failed|oauth\b[^.\n]{0,80}could not be refreshed)\b/i,
    reason: "auth",
  },
  // #4711: the account's plan or organization turned this use off ("Your
  // organization has disabled Claude subscription access for Claude Code"):
  // the engine is held for this payer like a sign-in, so the bot's backups
  // take its next turns; never a quota (no reset) and never retried.
  { pattern: /\bdisabled\b[^.\n]{0,80}\bsubscription access\b|\bsubscription access\b[^.\n]{0,40}\b(?:is )?(?:disabled|turned off|not (?:allowed|available|enabled))\b/i, reason: "auth" },
  // Config refusal before the quota words: bare "billing"/"subscription" in
  // these sentences must not block the engine for an hour (#1758).
  { pattern: PROVIDER_NOT_CONFIGURED, reason: "auth" },
  // every terminal pattern is read before the transient 429 one
  { pattern: USAGE_LIMIT, reason: "quota" },
  // 402 / quota / a real billing or subscription limit. Bare "billing" or
  // "subscription" alone is config or prose, not a spent limit (#1758).
  { pattern: /\b402\b|\bquota\b|\bbilling (?:hard )?limit\b|\b(?:subscription|billing) (?:limit|exhausted|exceeded|reached)\b/i, reason: "quota" },
  { pattern: /\bmodel not found\b|\bunknown model\b|\bdoes not exist for model\b|\bunsupported model\b|\bno[-_ ]models?[-_ ](?:is |are )?(?:currently )?loaded\b/i, reason: "unknown_model" },
  // upstream #5460: OpenCode 2.2.5 takes a typed model it cannot route, then refuses every prompt to it
  // ("Unsupported package for …", provider.no-route). Nothing a retry could change; the plain sentence a
  // person is shown reads the same way, so a second turn does not retry it either.
  { pattern: MODEL_NO_ROUTE, reason: "unknown_model" },
  { pattern: MODEL_NO_ROUTE_PLAIN, reason: "unknown_model" },
  // A 400 or 404 that names model_not_found is the model. A 429 or 503 that
  // carries the same code is only a busy gateway, and stays transient below.
  { pattern: /\bHTTP 40[04]\b[\s\S]{0,800}\bmodel_not_found\b/i, reason: "unknown_model" },
  // "unexpected status" alone is not a reason: its code decides (upstream #5273).
  { pattern: /\b400\b|\b422\b|\binvalid request\b|\bmalformed\b/i, reason: "invalid_request" },
  { pattern: /\b404\b|\bno such thread\b|\bthread gone\b/i, reason: "not_found" },
  // interrupt/cancel vocabulary from the drivers' own stop paths — a turn the
  // user stopped must never come back as an auto-retry
  { pattern: /\b(?:interrupted|cancelled by user)\b/i, reason: "interrupted" },
  // Certificate verification failures are permanent until the machine trust store changes.
  { pattern: /\bcertificate[ _]verify[ _]failed\b/i, reason: "unknown" },
];

/** A CLI exit report, as drivers assemble it from a child process's close
 * event: the numeric exit code plus whatever stderr survived. */
interface CliExit {
  exitCode: number | null;
  stderr?: string;
}

/** A bare failure message, wrapped so the classifier's inputs stay named
 * domain values rather than unparsed primitives. */
interface FailureText {
  text: string;
}

/** The failure shapes drivers actually hand the classifier. */
type FailureInput = Error | CliExit | FailureText | null;

/** The HTTP status a driver puts in front of a refusal ("upstream HTTP 502: ...",
 * "503 Bad Gateway", "API Error: 504"). */
const LEADING_STATUS = /\bHTTP[\s:]+(\d{3})\b|^\s*(\d{3})\b|\bAPI Error:?\s*(\d{3})\b/i;

/** A gateway with nothing behind it (502), a queue that gave up waiting (503), a
 * gateway whose answer came too late (504): the machine in front of a model server on
 * the person's own network, which clears in the seconds a backoff waits. Asked again
 * the same request usually goes through (2026-12-01, #5934). A 500 or a 429 is that
 * server's own answer, and stays something a person reads. */
const GATEWAY_STATUSES = new Set([502, 503, 504]);

/** Whether `err` is that gateway or queue wait, and nothing else. */
export function isGatewayWait(err: FailureInput): boolean {
  const text = messageOf(err);
  const match = LEADING_STATUS.exec(text);
  const status = Number(match?.[1] ?? match?.[2] ?? match?.[3]);
  return GATEWAY_STATUSES.has(status);
}

const messageOf = (err: FailureInput): string => {
  if (!err) return "";
  if (err instanceof Error) return `${err.message}${err.cause ? ` ${String(err.cause)}` : ""}`;
  if ("text" in err) return err.text;
  return [err.stderr ?? "", ""].join(" ").trim();
};

/** Only marked HTTP statuses can veto a retry when the reply also contains counts or IDs. */
function terminalPatternText(text: string): string {
  const statusOffsets = new Set<number>();
  for (const match of text.matchAll(/\(status (\d{3})\b|\bHTTP (\d{3})\b|\bAPI Error:? (\d{3})\b/gi)) {
    statusOffsets.add(match.index + match[0].search(/\d{3}/));
  }
  if (!statusOffsets.size) return text;
  return text.replace(/\b(?:40[0-4]|422)\b/g, (status, offset: number) => statusOffsets.has(offset) ? status : "?");
}

/** Classify a thrown error or a CLI exit into retry-worthy vs terminal.
 *
 * Exit-report shape: a nonzero exit with no error text is treated as
 * terminal (`terminal_exit`) — drivers only reach it after the CLI already
 * reported its own protocol-level failure. A signal kill (negative code) is
 * never retried either.
 */
export function classifyError(err: FailureInput): ErrorClassification {
  const text = messageOf(err);
  const terminalText = terminalPatternText(text);
  // A surrounding HTTP 5xx/429 must not replay a provider safety block.
  if (isProviderSafetyBlock(text)) return { transient: false, reason: "provider_safety" };
  // A content-filter or length cut: retrying the same prompt hits the same wall.
  if (isProviderReplyCut(text)) return { transient: false, reason: "provider_cut" };
  if (err && "exitCode" in err) {
    const { exitCode: code } = err;
    if (code !== null && code < 0) return { transient: false, reason: "interrupted" };
    for (const { pattern, reason } of TERMINAL_PATTERNS) {
      if (pattern.test(terminalText)) return { transient: false, reason };
    }
    for (const { pattern, reason } of TRANSIENT_PATTERNS) {
      if (pattern.test(text)) return { transient: true, reason };
    }
    return { transient: false, reason: "terminal_exit" };
  }
  if (isPermissionRefusal(text)) return { transient: false, reason: "permission" };
  for (const { pattern, reason } of TERMINAL_PATTERNS) {
    if (pattern.test(terminalText)) return { transient: false, reason };
  }
  for (const { pattern, reason } of TRANSIENT_PATTERNS) {
    if (pattern.test(text)) return { transient: true, reason };
  }
  return { transient: false, reason: "unknown" };
}

/** Whether a turn whose CLI exited before its result may be sent again. Only work the provider never did is resent:
 * one launch that ended before taking the prompt (the same `attempt` counter; a second death before init is not free),
 * or a transient failure before any model call answered or any text streamed. A refused sign-in is never resent.
 * Once a call answered, the subscription has paid for it and the CLI already retried its own API calls. */
export function mayResendTurn(turn: { endedBeforeTurn: boolean; exitCode: number | null; transient: boolean; streamed: boolean;
  answered: boolean; attempt: number; auth?: boolean }): boolean {
  if (turn.auth) return false;
  // a warm process that ended cleanly between turns (exit 0) resumes too
  if (turn.endedBeforeTurn && turn.attempt < 1) return true;
  return turn.exitCode !== 0 && turn.transient && !turn.streamed && !turn.answered && turn.attempt < RETRY_MAX_ATTEMPTS - 1;
}

/** Capped exponential delay with jitter, in milliseconds. Attempt 0 (the
 * first retry) waits ~1s, then ~3s, then ~8s; beyond that the cap holds.
 * Jitter stays within ±25% so tests can bound it and a thundering herd of
 * bots doesn't re-sync on the same tick. */
export function computeBackoff(attempt: number, random: () => number = Math.random): number {
  const base = BACKOFF_BASE_MS[Math.min(Math.max(attempt, 0), BACKOFF_BASE_MS.length - 1)];
  const jitter = base * 0.25;
  return Math.round(base - jitter + random() * jitter * 2);
}

/** A cancellable backoff sleep. An interrupt during the wait resolves at
 * once with "cancelled" — the caller settles the turn as interrupted
 * instead of relaunching, so no zombie process outlives the user's stop. */
export interface BackoffWait {
  promise: Promise<"elapsed" | "cancelled">;
  cancel: () => void;
}

export function interruptibleDelay(ms: number, signal?: AbortSignal): BackoffWait {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onCancel: (() => void) | null = null;
  const promise = new Promise<"elapsed" | "cancelled">((resolve) => {
    const settle = (result: "elapsed" | "cancelled") => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (onCancel) signal?.removeEventListener("abort", onCancel);
      onCancel = null;
      resolve(result);
    };
    onCancel = () => settle("cancelled");
    if (signal?.aborted) return settle("cancelled");
    timer = setTimeout(() => settle("elapsed"), Math.max(1, ms));
    timer.unref?.();
    signal?.addEventListener("abort", onCancel, { once: true });
  });
  return {
    promise,
    cancel: () => onCancel?.(),
  };
}
