import { decodeInjectId } from "../local-inject.ts";
import { readAtRest } from "../../encryption/content-at-rest.ts";
import type { TurnImageInput } from "../../contracts.ts";

export { acpModelOption, acpVariantOption, offeredModels } from "./config-options.ts";

/** A tool call without a status is pending (ACP's default); a `tool_call_update` without
 * one leaves the call as it was. */
export function trackRunningTool(
  current: { runningTools: Set<string> },
  update: { toolCallId?: unknown; status?: unknown },
  defaultStatus?: "pending",
): void {
  if (typeof update.toolCallId !== "string" || !update.toolCallId) return;
  const status = update.status ?? defaultStatus;
  if (status === "completed" || status === "failed") current.runningTools.delete(update.toolCallId);
  else if (status === "pending" || status === "in_progress") current.runningTools.add(update.toolCallId);
}

let unkeyedToolSeq = 0;

/** Stamp an unkeyed `tool_call` with a synthetic id and queue it for the
 * call's first terminal update, which carries no id of its own to match.
 * FIFO is the best available pairing when the agent omits `toolCallId`:
 * the ids exist to pair start with completion, not to order concurrent
 * unkeyed calls, and the synthetic id deliberately stays out of
 * `runningTools` so turn-settle semantics are unchanged. */
export function nextUnkeyedToolId(current: { unkeyedToolIds: string[] }): string {
  const id = `acp-tool-unkeyed-${++unkeyedToolSeq}`;
  current.unkeyedToolIds.push(id);
  return id;
}

/** Test-only: reset the synthetic unkeyed tool id counter. */
export function resetUnkeyedToolSeqForTests(): void {
  unkeyedToolSeq = 0;
}

/** Advance the module-level unkeyed tool sequence (session stream path). */
export function allocUnkeyedToolSeq(): number {
  return ++unkeyedToolSeq;
}

const TOOL_LOG_TEXT_LIMIT = 64_000;

export async function readAcpImageBlocks(images: readonly TurnImageInput[]) {
  return Promise.all(images.map(async (image) => ({
    type: "image" as const,
    data: (await readAtRest(image.path)).toString("base64"),
    mimeType: image.mime,
  })));
}

function sanitizeToolLogValue(value: unknown, budget: { nodes: number; text: number }, depth = 0): unknown {
  if (depth > 12 || budget.nodes-- <= 0) return undefined;
  if (typeof value === "string") {
    if (/^data:image\//iu.test(value) || budget.text <= 0) return undefined;
    const limit = Math.min(TOOL_LOG_TEXT_LIMIT, budget.text);
    const text = value.length <= limit ? value : `[Earlier output truncated]\n\n${value.slice(-limit)}`;
    budget.text -= text.length;
    return text;
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry) => {
      const sanitized = sanitizeToolLogValue(entry, budget, depth + 1);
      return sanitized === undefined ? [] : [sanitized];
    });
  }
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(Object.entries(record).flatMap(([key, entry]) => {
    if ((record.type === "image" && (key === "data" || key === "blob")) ||
      (key === "blob" && typeof record.mimeType === "string" && record.mimeType.startsWith("image/"))) return [];
    const sanitized = sanitizeToolLogValue(entry, budget, depth + 1);
    return sanitized === undefined ? [] : [[key, sanitized]];
  }));
}

export function sanitizeAcpToolMessage(message: any): unknown {
  const isToolUpdate = message?.method === "session/update"
    && ["tool_call", "tool_call_update"].includes(message?.params?.update?.sessionUpdate);
  const isPermission = message?.method === "session/request_permission";
  if (!isToolUpdate && !isPermission) return message;
  return sanitizeToolLogValue(message, { nodes: 512, text: TOOL_LOG_TEXT_LIMIT });
}

/** What "the same operation" means for a remembered session allow: the
 * tool call's shape with keys sorted, so two identical requests key alike
 * however the agent ordered its JSON. null when nothing identifies it. */
export function sessionOperationKey(toolCall: any): string | null {
  const rawInput = toolCall?.rawInput;
  const command = typeof rawInput?.command === "string" ? rawInput.command : undefined;
  const hasInput = rawInput && typeof rawInput === "object" && Object.keys(rawInput).length > 0;
  if (!command && !hasInput) return null;
  const stable = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(stable)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, stable((value as Record<string, unknown>)[key])]))
        : value;
  return JSON.stringify(stable({
    kind: toolCall?.kind,
    title: toolCall?.title,
    command,
    input: rawInput,
    locations: toolCall?.locations,
  }));
}

/** Grok/xAI (and any ACP engine that mirrors it) reporting that the model
 * spent the turn on reasoning and committed no content or tool call: a
 * JSON-RPC -32603 whose text carries the `reasoning_only` finish reason
 * ("empty response from model (reasoning_only)"). Specific on purpose, so a
 * genuine internal error still surfaces untouched. */
export function isReasoningOnlyEmpty(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { code?: unknown; message?: unknown; data?: any };
  if (value.code !== -32603) return false;
  const text = [value.message, value.data?.details, value.data?.message, value.data?.error?.message]
    .filter((part): part is string => typeof part === "string")
    .join(" ");
  return /\breasoning_only\b/i.test(text);
}

/** How many times a reasoning-only empty response is nudged before the turn
 * ends gracefully. One by default; SAGAX_ACP_REASONING_CONTINUE_MAX overrides
 * it (0 turns the continuation nudge off). A reasoning_only failure still
 * settles soft with stopReason reasoning_only either way: never the raw
 * Internal error (session/prompt). */
export function reasoningContinueMax(): number {
  const raw = Number(process.env.SAGAX_ACP_REASONING_CONTINUE_MAX);
  return Number.isInteger(raw) && raw >= 0 ? raw : 1;
}

import type { ProviderErrorCode } from "../../contracts.ts";
import type { AccountErrorCode } from "./types.ts";
import { redactSecretsInText } from "../../redact.ts";

const ACCOUNT_ERROR_CODES: ReadonlySet<ProviderErrorCode> = new Set<AccountErrorCode>([
  "invalid_credentials", "inactive_subscription", "insufficient_funds", "quota_or_region_restriction", "model_access_disabled",
]);
export const isAccountError = (code: ProviderErrorCode | undefined): code is AccountErrorCode =>
  code !== undefined && ACCOUNT_ERROR_CODES.has(code);

/** ACP vendors put the actionable cause in error.data while keeping the
 * JSON-RPC message generic. Only surface known text fields, never a response
 * body/config dump, and redact before bounding the displayed diagnostic. */
/** The vendor's own message and the method called, kept before redaction. */
const resumeRefusal = new WeakMap<object, { message: string; method: string }>();

/** Cursor's refusal of a resume id: words around the id in any case, the id as written. */
const MISSING_SESSION_MESSAGE = /^\s*(?:invalid params:\s*)?session\s+"([^"]+)"\s+not found\b(?:\s*\(session\/(?:load|resume)\))?[\s.]*$/i;

export function acpRpcError(value: any, method: string): Error {
  const message = typeof value?.message === "string" ? value.message : "ACP request failed";
  const data = value?.data;
  const detail = typeof data === "string" ? data
    : typeof data?.details === "string" ? data.details
    : typeof data?.message === "string" ? data.message
    : typeof data?.error?.message === "string" ? data.error.message
    : "";
  const context = [
    method,
    typeof data?.service === "string" ? `service: ${data.service}` : "",
    typeof data?.errorName === "string" ? data.errorName : "",
  ].filter(Boolean).join(", ");
  const diagnostic = `${detail && detail !== message ? `${message}: ${detail}` : message} (${context})`;
  const error = new Error(redactSecretsInText(diagnostic).slice(0, 1500));
  resumeRefusal.set(error, { message, method });
  return Object.assign(error, { code: value?.code, data,
    // -32603 is JSON-RPC's internal error. Invalid params, unsupported
    // methods and auth refusals are user/configuration issues, not evidence
    // of a broken process. Preserve their session instead of retrying them.
    acpSessionFailure: value?.code === -32603,
  });
}

/** Whether the provider refused this resume id because the session no
 * longer exists (upstream #5063). OpenCode sends invalidParams with only the
 * rejected sessionId; Cursor names it in the message of session/load:
 * Invalid params: Session "<id>" not found. A bare invalidParams (a bad model
 * or config) is not this, and must not erase history. */
export function acpMissingSession(error: unknown, cursor: string): boolean {
  const record = error && typeof error === "object" ? error as { data?: unknown } : undefined;
  const data = record?.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const fields = data as Record<string, unknown>;
    if (fields.sessionId === cursor && Object.keys(fields).length === 1) return true;
  }
  const refusal = record ? resumeRefusal.get(record) : undefined;
  if (!refusal || (refusal.method !== "session/load" && refusal.method !== "session/resume")) return false;
  return refusal.message.match(MISSING_SESSION_MESSAGE)?.[1] === cursor;
}

/** A continuation nudge sent after a reasoning-only empty response: the live
 * session kept its reasoning but committed no content, so ask it to finish. */
export const REASONING_CONTINUE_NUDGE =
  "You returned your reasoning but no answer. Give your final answer now, or make your next tool call." +
  " Keep it short, and do not redo the steps you already ran.";

export const REASONING_ONLY_SOFT_MESSAGE =
  "kept returning its reasoning without a final answer. Nothing was changed. Send the message again, or lower this bot's reasoning effort.";

/** What a reasoning-only turn that Sagax could not recover tells the person:
 * whether Sagax already asked again (and with lower effort), and whether
 * anything in the turn ran. "Nothing was changed" is only true when no tool
 * ran (prod 2026-11-02: the turn had already reacted to a message). */
export function reasoningOnlySoftMessage(input: { retried: boolean; loweredEffort: boolean; stepsRan: boolean }): string {
  if (!input.retried && !input.stepsRan) return REASONING_ONLY_SOFT_MESSAGE;
  // "even after Sagax asked it once more" is what empty-response-retry.ts
  // reads to skip resending the whole message on top of this retry.
  const asked = input.retried
    ? `, even after Sagax asked it once more${input.loweredEffort ? " with lower reasoning effort" : ""}`
    : "";
  return input.stepsRan
    ? `kept returning its reasoning without a final answer${asked}. The steps it already ran in this turn stand; only its final answer is missing. Ask it for a short summary, or lower this bot's reasoning effort.`
    : `kept returning its reasoning without a final answer${asked}. Nothing was changed. Send the message again, or lower this bot's reasoning effort.`;
}

const EFFORT_RANK = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/** The effort a reasoning-only nudge runs at: `low` when the session offers
 * it below the current level, else the highest level below the current one
 * (never `none`). Null when the current level is unknown or already lowest,
 * so there is nothing to lower and nothing to restore. */
export function lowerReasoningEffort(option: { options: ReadonlyArray<{ id: string }>; currentValue?: string } | undefined): string | null {
  if (!option?.currentValue) return null;
  const current = EFFORT_RANK.indexOf(option.currentValue);
  if (current < 0) return null;
  const below = option.options
    .map((entry) => entry.id)
    .filter((id) => id !== "none" && EFFORT_RANK.indexOf(id) >= 0 && EFFORT_RANK.indexOf(id) < current);
  if (!below.length) return null;
  if (below.includes("low")) return "low";
  return below.reduce((best, id) => (EFFORT_RANK.indexOf(id) > EFFORT_RANK.indexOf(best) ? id : best));
}



/** A `host::model` pick talks to a loopback server with its own key.
 * Subscription ACP login (grok.com cached_token) must not fail that turn. */
export function skipSubscriptionAuthForLocalInject(model: string | undefined): boolean {
  return Boolean(decodeInjectId(model));
}

/** A catalog can contain credential-bearing native configuration, including late replies. */
export function acpNativeIncomingLogMessage(message: any, privateResponses: ReadonlySet<number>): unknown {
  if (!privateResponses.has(message?.id)) return message;
  return { jsonrpc: message.jsonrpc, id: message.id, ...(message.error !== undefined ? { error: "[MCP catalog error omitted]" } : { result: "[MCP catalog omitted]" }) };
}

/** The banner an ACP CLI prints for `--version`. Hermes writes its whole banner
 *  to stderr with an empty stdout, so an stdout-only read reports a perfectly
 *  good install as "CLI not found". Prefer stdout; fall back to the first
 *  stderr line; null when both are empty. */
export function versionFromProbe(stdout: string | undefined, stderr: string | undefined): string | null {
  const out = (stdout ?? "").trim();
  if (out) return out;
  const err = (stderr ?? "").trim().split(/\r\n|\n|\r/, 1)[0]?.trim() ?? "";
  return err || null;
}

/** A parsed dotted version triple — the shape every harness's version gate
 * compares, whatever its banner looks like. */
export type VersionTriple = readonly [number, number, number];

/** The first dotted numeric triple in a version banner, or null when there is
 * none. A wrapper that prints its own banner first still parses: the triple
 * is the version wherever it appears. */
export function parseVersionTriple(value: string): VersionTriple | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Whether `installed` compares at or above `floor`, componentwise. Every
 * version floor in the tree is a dotted triple. */
export function versionAtLeast(installed: VersionTriple, floor: VersionTriple): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (installed[i] !== floor[i]) return installed[i] > floor[i];
  }
  return true;
}


/** Match complete stderr lines without retaining or surfacing sign-in URLs. */
export function acpSignInStderr(matches: (line: string) => boolean, required: () => void) {
  let partial = "";
  let found = false;
  return (chunk: string) => {
    if (found) return;
    const lines = (partial + chunk).split("\n");
    partial = lines.pop() ?? "";
    if (partial.length > 64 * 1024) partial = "";
    if (lines.some((line) => matches(line.trimEnd()))) {
      found = true;
      partial = "";
      required();
    }
  };
}
