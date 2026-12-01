// Plain words for an engine's failure, shared by every driver: an account out of credits, a usage or rate limit, an
// overloaded or failing service, or any other HTTP refusal names the provider and keeps its own short reason. Each
// sentence keeps the words classifyError (retry.ts) reads, so retries, account switching and health codes are unchanged.
import { redactSecretsInText } from "../redact.ts";
import { hostTimeZone } from "../turns/turn-clock.ts";
import { MODEL_NO_ROUTE, USAGE_LIMIT } from "./retry.ts";
import { contextFullMessage, isContextFullText } from "../context/context-renewal.ts";
import { usageLimitWait } from "./acp/quiet-status.ts";
import { LOCAL_MODEL_FAILURE_EN, localModelFailureWords, type LocalModelFailureKind } from "../../shared/local-model-failure-words.ts";

export type EngineFailureKind = "credits" | "usage_limit" | "context_full" | "rate_limit" | "overloaded" | "server" | "tool_schema" | "access" | "model_no_route" | "refused";

/** #4711: an account whose plan or organization does not allow this use of the engine (Claude Code: "Your organization
 * has disabled Claude subscription access for Claude Code · Use an Anthropic API key instead"). No retry, wait or
 * reconnect fixes it: another way to connect the engine, or another engine, does. */
const PLAN_ACCESS = /\bdisabled\b[^.\n]{0,80}\bsubscription access\b|\bsubscription access\b[^.\n]{0,40}\b(?:is )?(?:disabled|turned off|not (?:allowed|available|enabled))\b/i;

/** Whether an engine refused because the account's plan or organization does not allow this use (PLAN_ACCESS). */
export function isPlanAccessRefusal(text: string | undefined): boolean {
  return typeof text === "string" && PLAN_ACCESS.test(text);
}

/** A provider refusing for want of credit or payment, in its own words (402 is read from the status). */
const OUT_OF_CREDITS = /\bpayment required\b|\binsufficient (?:account )?(?:funds|balance|credits?)\b|\b(?:credit|account) balance is too low\b|\bout of credits?\b|\bno credits? (?:left|remaining)\b|\bused all (?:available |of (?:your|its) )?credits\b/i;

/** A provider refusing a tool's parameters schema: Moonshot's "tools.function.parameters is not a valid moonshot flavored
 * json schema, details: <At path 'root': schema exceeds maximum allowed size>", OpenAI's "Invalid schema for function
 * 'x'", Anthropic's "tools.3.custom.input_schema: …", Gemini's "function_declarations[3].parameters", Bedrock's
 * "toolSpec.inputSchema". */
const TOOL_SCHEMA = /moonshot flavou?red json schema|schema exceeds maximum allowed size|invalid schema for function\b|\btools\.\d+\.custom\.input_schema\b|function_declarations\[\d+\]\.parameters|\btoolSpec\.inputSchema\b/i;
const SCHEMA_TOOL_NAME = /\b(?:function|tool) ['"`]([\w.:-]{1,128})['"`]/i;
const SCHEMA_TOO_LARGE = /exceeds maximum allowed size|\btoo (?:large|long|big)\b/i;
/** The model OpenCode 2.2.5 names in a no-route refusal ("Unsupported package for <id>: <package>", "Model unavailable:
 * <id>", "Cannot initialize <id>: …", upstream #5460); an id may hold a colon ("ollama-cloud/deepseek-v4.1-flash:1017"). */
const NO_ROUTE_MODEL = /\b(?:Unsupported package for|Variant unavailable for|Cannot initialize|Model unavailable:) (\S+?)[:.]?(?=\s|$)/i;

/** Grok Build's "API error (status 402 Payment Required): …" (inside ACP's "Internal error: …"), the chat-completions
 * drivers' "xAI HTTP 402: …", and Claude Code's "API Error: 529 …". */
const STATUS = /\(status (\d{3})\b[^)]*\)|\bHTTP (\d{3})\b|^API Error:? (\d{3})\b/i;

const WRAPPERS = [
  /^provider returned a(?: streaming)? completion error:\s*/i,
  /^internal error:\s*/i,
  /^API error \(status \d{3}[^)]*\):?\s*/i,
  /^API Error:?\s*(?:\d{3}\b:?\s*)?/i,
  /^[\w.-]+ HTTP \d{3}:?\s*/i,
];
/** acpRpcError's method context: "(session/prompt, service: session, APIError)". */
const ACP_CONTEXT = /\s*\([a-z_]+\/[\w/.-]+(?:, [^()]*)?\)$/i;
const REASON_CHARS = 160;

export function httpStatusOf(text: string): number | null {
  const match = STATUS.exec(text.trim());
  const status = Number(match?.[1] ?? match?.[2] ?? match?.[3]);
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : null;
}

function jsonMessage(body: string): string | null {
  try {
    const value = JSON.parse(body);
    const message = value?.error?.message ?? value?.message ?? (typeof value?.error === "string" ? value.error : undefined);
    return typeof message === "string" ? message : null;
  } catch {
    return null;
  }
}

/** A status line's own phrase ("Payment Required", "Overloaded"): it says nothing the sentence does not. */
const STATUS_PHRASE = /^(?:[A-Z][a-z]+ ?){1,4}$|^\S+$/;

/** The provider's own short reason inside a raw error, without the RPC wrapper, status line or method context: its
 * first sentence, redacted, and null for a bare status phrase, a raw body or nothing at all. */
export function providerReason(text: string): string | null {
  let reason = text.replace(/\s+/g, " ").trim();
  for (const wrapper of WRAPPERS) reason = reason.replace(wrapper, "");
  reason = reason.replace(ACP_CONTEXT, "").trim();
  if (/^[{[]/.test(reason)) reason = jsonMessage(reason)?.replace(/\s+/g, " ").trim() ?? "";
  if (!reason || reason.startsWith("<")) return null;
  const first = /^(.{20,}?[.!?])\s/.exec(reason)?.[1];
  if (first) {
    // A later sentence naming the reset ("Your plan resets at ...") is what a limit's backup reads, so it stays.
    const reset = /(?:^|[.!?]\s+)([^.!?]*\bresets?\b[^\s]*(?:\s[^\s]+){0,8})\s*$/i.exec(reason.slice(first.length))?.[1];
    reason = reset ? `${first} ${reset.trim()}` : first;
  }
  if (reason.length > REASON_CHARS) reason = `${reason.slice(0, REASON_CHARS - 1).replace(/\s+\S*$/, "")}…`;
  reason = redactSecretsInText(reason).replaceAll('"', "'").replace(/[.\s]+$/, "");
  return reason && !STATUS_PHRASE.test(reason) ? reason : null;
}

/** What a raw engine failure is, from its HTTP status or its words; null when it is none of these. */
export function engineFailureKind(text: string, status = httpStatusOf(text)): EngineFailureKind | null {
  if (PLAN_ACCESS.test(text)) return "access";
  if (status === 402 || OUT_OF_CREDITS.test(text)) return "credits";
  if (USAGE_LIMIT.test(text)) return "usage_limit";
  // The engine's context filled up (Claude Code's compaction breaker, an API's 400 for a prompt past the window):
  // a fresh session continues, so the person never reads the engine's own advice to type /clear.
  if (isContextFullText(text)) return "context_full";
  if (status === 529 || /\boverloaded\b/i.test(text)) return "overloaded";
  if (status === 429) return "rate_limit";
  if (TOOL_SCHEMA.test(text)) return "tool_schema";
  // upstream #5460: the engine has no route to the model it was given (OpenCode 2.2.5 with a typed id). Its own
  // words name a package nobody reads, so this is its own kind, with one plain sentence and no retry.
  if (MODEL_NO_ROUTE.test(text)) return "model_no_route";
  if (status !== null) return status >= 500 ? "server" : "refused";
  return null;
}

/** `text` in plain words naming `provider`, or null when it is no failure this knows (the caller keeps the text). */
export function engineFailureMessage(
  provider: string,
  text: string,
  { kind, status, resetsAt, timeZone }: { kind?: EngineFailureKind | null; status?: number | null; resetsAt?: number; timeZone?: string } = {},
): string | null {
  const http = status === undefined ? httpStatusOf(text) : status;
  const what = kind ?? engineFailureKind(text, http);
  if (!what) return null;
  const reason = providerReason(text);
  const says = reason ? `${provider} says: "${reason}"` : null;
  const detail = (...parts: Array<string | null>) => parts.some(Boolean) ? ` (${parts.filter(Boolean).join("; ")})` : "";
  const code = http ? `HTTP ${http}` : null;
  switch (what) {
    case "credits": return `Your ${provider} account is out of credits${detail(says)}. Add credits with ${provider}, then run it again.`;
    case "context_full": return contextFullMessage(provider);
    case "usage_limit": return resetsAt
      ? `This ${provider} account has reached its usage limit${detail(says)}, which resets ${limitResetTime(resetsAt, timeZone)}. Until then, switch this bot to another engine.`
      : `This ${provider} account has reached its usage limit${detail(says)}. Wait for it to reset, or switch this bot to another engine.`;
    case "rate_limit": return `${provider} hit a rate limit${detail(code, says)}. Wait a minute, then run it again.`;
    case "overloaded": return `${provider} is overloaded right now${detail(code, says)}. This is usually temporary, so try again in a few minutes.`;
    case "server": return `${provider} had a temporary server problem${detail(code, says)}. Try again in a few minutes.`;
    case "tool_schema": {
      const tool = SCHEMA_TOOL_NAME.exec(text)?.[1];
      const problem = SCHEMA_TOO_LARGE.test(text) ? "is too large" : `uses a form ${provider} does not accept`;
      return `${provider} refused this turn as an invalid request because the input schema of ${tool ? `the "${tool}" tool` : "one of this bot's tools"} `
        + `${problem}, so nothing ran. Turn off the MCP server or app that tool comes from for this bot, or switch the bot to another AI.`;
    }
    // #4711: which engine refused and what to do, in one sentence; the HTTP status stays (the sign-in hold reads it).
    case "access": return `${provider} refused to run this bot: this ${provider} account does not allow it here${detail(code, says)}. `
      + `Connect ${provider} with an API key in Settings, or switch this bot to another engine. Until then, this bot's backup engine answers when it has one.`;
    // upstream #5460: one plain sentence, and the words it keeps are the ones classifyError reads as final, so a
    // second turn does not retry the same model either.
    case "model_no_route": {
      const model = NO_ROUTE_MODEL.exec(text)?.[1];
      return model ? `${provider} can't use the model ${model} here, so choose another model for this bot.`
        : `${provider} can't use this bot's model here, so choose another model for this bot.`;
    }
    case "refused": return `${provider} stopped with an error${detail(code, says)}.`;
  }
}

/** When a usage limit resets, in `timeZone` with its name, or in UTC when the zone is unknown. */
export function limitResetTime(epochMs: number, timeZone = hostTimeZone()): string {
  try {
    return `${new Date(epochMs).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone })} (${timeZone})`;
  } catch {
    return `${new Date(epochMs).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  }
}

/** A provider's HTTP error an engine posted as its whole reply instead of failing the turn (omp 18.12's ACP mode sends
 * it as message text and ends with end_turn): the status, an Anthropic `{"type":"error",…}` or OpenAI `{"error":{…}}`
 * body, and omp's ` retry-after-ms=<n>` when the provider named a wait. */
const ERROR_REPLY = /^([45]\d\d) (\{[\s\S]*\})(?: retry-after-ms=(\d+))?$/;

function isErrorBody(body: string): boolean {
  try {
    const value = JSON.parse(body);
    return value?.type === "error" || (typeof value?.error === "object" && value.error !== null);
  } catch {
    return false;
  }
}

export interface ErrorReplyFailure {
  message: string;
  stopReason: "quota" | "auth_required" | "rpc_error";
  setup?: true;
  limit?: "engine";
  limitResetsAt?: number;
}

/** A reply that is only a provider's error body, as the failed turn it is; null for any other text. It reads by its
 * words, as the same failure thrown would, and an account out of credits needs the person's setup. A 429 whose wait is
 * longer than an engine retries on its own is a usage limit too, and the wait names its reset. */
export function errorReplyFailure(provider: string, text: string, now = Date.now(), timeZone?: string): ErrorReplyFailure | null {
  const match = ERROR_REPLY.exec(text.trim());
  const body = match?.[2];
  if (!match || !body || !isErrorBody(body)) return null;
  const status = Number(match[1]);
  const waitMs = Number(match[3] ?? 0);
  const said = engineFailureKind(body, status);
  const kind = said !== "credits" && usageLimitWait(status, waitMs) ? "usage_limit" : said;
  const resetsAt = kind === "usage_limit" && waitMs > 0 ? now + waitMs : undefined;
  const message = engineFailureMessage(provider, body, { kind, status, resetsAt, timeZone })!;
  if (kind === "credits") return { message, stopReason: "auth_required", setup: true };
  if (kind !== "usage_limit") return { message, stopReason: "rpc_error" };
  return { message, stopReason: "quota", limit: "engine", ...(resetsAt ? { limitResetsAt: resetsAt } : {}) };
}

/** Only an out-of-credits failure in plain words; any other text stays as it is. */
export function outOfCreditsMessage(provider: string, text: string): string {
  return engineFailureKind(text) === "credits" ? engineFailureMessage(provider, text, { kind: "credits" })! : text;
}

/** Only an out-of-credits failure or a refused tool schema in plain words; any other text stays as it is. */
export function plainFailureMessage(provider: string, text: string): string {
  const kind = engineFailureKind(text);
  return kind === "credits" || kind === "tool_schema" ? engineFailureMessage(provider, text, { kind })! : text;
}

/** Known stop tokens with plain words. Person cancel, engine empty and harness
 * cut stay distinct: never "stopped by user" unless the person cancelled. */
const STOP_CAUSE_LABELS: Record<string, string> = {
  interrupted: "The person stopped this turn.",
  cancelled: "The person stopped this turn.",
  reasoning_only: "The model returned only its reasoning and no final answer.",
  empty_turn: "The engine ended the turn with no reply, image, or tool result.",
  // Quiet / idle cut: the harness ended the turn, not the person.
  stuck: "The harness ended the turn after the engine went quiet with no tool running.",
};

/** A failed turn's stop reason as its cause: a bare provider token ("stop_sequence", "rpc_error") is never the whole
 * message, and the token stays in it so its class still reads. Known tokens get a plain label. */
export function stopCause(stopReason: string | null | undefined): string | undefined {
  const reason = stopReason?.trim();
  if (!reason) return undefined;
  const labeled = STOP_CAUSE_LABELS[reason];
  if (labeled) return labeled;
  return /^[a-z][a-z0-9_]*$/i.test(reason) ? `The engine stopped without saying why (stop reason: ${reason}).` : reason;
}

/** Which local-model failure `text` is (the sentences and their keys live in
 * shared/local-model-failure-words.ts), or null when it is none of these. */
export function localModelFailureKind(text: string): LocalModelFailureKind | null {
  const raw = text.replace(/\s+/g, " ").trim();
  if (!raw) return null;
  const leading = Number(/^(\d{3})\b/.exec(raw)?.[1]);
  const status = httpStatusOf(raw) ?? (Number.isInteger(leading) ? leading : null);
  if (/\btoo large to send to the local model\b/i.test(raw)) return null; // already says what to do
  if (/\bcontext (?:length|window)\b|\bmaximum context\b|\btoo many tokens\b|\bprompt is too long\b|\bexceeds? (?:the )?(?:model'?s? )?context\b/i.test(raw)) {
    return "context";
  }
  if (status === 401 || (status === 403 && !/\blocal model is unavailable\b/i.test(raw)) || /\bapi key (?:required|invalid|missing)\b|\binvalid api key\b|\bunauthorized\b/i.test(raw)) {
    return "key";
  }
  if (/\bmodel (?:not found|not loaded|is not loaded)\b|\bno model (?:is )?loaded\b|\bunknown model\b/i.test(raw) || status === 404) {
    return "not_loaded";
  }
  if (status === 429 || /\btoo many requests\b|\bserver is busy\b/i.test(raw)) {
    return "busy";
  }
  if (/\blocal model is unavailable\b|\bcomputer is offline\b|\blocal model request failed\b|\bconnection (?:error|refused|reset)\b|\bECONN(?:REFUSED|RESET)\b|\bETIMEDOUT\b|\bfetch failed\b|\bsocket hang up\b|\btimed? ?out\b|\binjoignable\b/i.test(raw) || (status !== null && status >= 500)) {
    return "down";
  }
  return null;
}

/** A local or computer-shared model failing, in plain words with what to do
 * (2026-10-27): it has no usage limit, so its errors never read as one. Null
 * when the text is none of these (the caller keeps it). */
export function localModelFailureMessage(text: string): string | null {
  const kind = localModelFailureKind(text);
  return kind ? LOCAL_MODEL_FAILURE_EN[kind] : null;
}

/** The same failure as the line a failed turn stores on a model served on the
 * person's own network: the plain sentence with the server's own reason behind
 * it. Every driver of such a turn says it the same way (pi-send-rpc.ts,
 * openai-chat-turn.ts), and a reader gets it back in their language from the
 * catalog, never these words. */
export function localModelFailureLine(text: string): string | null {
  const kind = localModelFailureKind(text);
  if (!kind) return null;
  return localModelFailureWords(kind, providerReason(text.replace(/^\d{3}\s+/, "")) ?? undefined);
}
