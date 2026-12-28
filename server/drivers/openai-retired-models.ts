// Models OpenAI has shut down, and the replacement it names for each. The dates
// are the day the shutdown took effect. A row is used only once that day has
// passed, and only for a connection at OpenAI's own address: another server
// may keep serving a model of the same name. The list is OpenAI's shutdown
// table (https://developers.openai.com/api/docs/deprecations).
import { httpStatusOf, providerReason } from "./engine-errors.ts";

export interface RetiredModelRow {
  on: string;
  models: readonly string[];
  replacement: string;
}

export const OPENAI_RETIRED_MODELS: readonly RetiredModelRow[] = [
  { on: "2026-07-23", models: ["gpt-5-chat-latest", "gpt-5.1-chat-latest", "gpt-5-codex", "gpt-5.1-codex", "gpt-5.1-codex-max", "gpt-5.2-codex"], replacement: "gpt-5.6-sol" },
  { on: "2026-07-23", models: ["gpt-5.1-codex-mini"], replacement: "gpt-5.6-terra" },
  { on: "2026-08-10", models: ["gpt-5.2-chat-latest", "gpt-5.3-chat-latest"], replacement: "gpt-5.6-sol" },
  { on: "2026-09-28", models: ["gpt-3.5-turbo-1106"], replacement: "gpt-5.6-terra" },
  { on: "2026-10-23", models: ["gpt-3.5-turbo", "gpt-3.5-turbo-0125", "o4-mini", "o4-mini-2025-04-16"], replacement: "gpt-5.6-terra" },
  {
    on: "2026-10-23",
    models: ["gpt-4", "gpt-4-0613", "gpt-4-1106-preview", "gpt-4-turbo", "gpt-4-turbo-2024-04-09", "gpt-4o-2024-05-13", "o1", "o1-2024-12-17", "o1-pro", "o1-pro-2025-03-19", "o3-mini", "o3-mini-2025-01-31"],
    replacement: "gpt-5.6-sol",
  },
  { on: "2026-10-23", models: ["gpt-4.1-nano", "gpt-4.1-nano-2025-04-14"], replacement: "gpt-5.6-luna" },
  { on: "2026-12-11", models: ["gpt-5", "gpt-5-2025-08-07", "gpt-5-pro", "gpt-5-pro-2025-10-06", "o3", "o3-2025-04-16", "o3-pro", "o3-pro-2025-06-10"], replacement: "gpt-6.2-sol" },
  { on: "2026-12-11", models: ["gpt-5-mini", "gpt-5-mini-2025-08-07"], replacement: "gpt-6.1-terra" },
  { on: "2026-12-11", models: ["gpt-5-nano", "gpt-5-nano-2025-08-07"], replacement: "gpt-6-luna" },
];

const dayOf = (at: Date) => at.toISOString().slice(0, 10);

/** The model OpenAI names in place of one it has shut down, or null. */
export function replacementForRetired(model: string, at: Date = new Date()): string | null {
  const id = model.trim().toLowerCase();
  const today = dayOf(at);
  const row = OPENAI_RETIRED_MODELS.find((entry) => entry.models.includes(id));
  return row && row.on <= today ? row.replacement : null;
}

/** OpenAI's own API base, not another gateway that happens to speak the same protocol. */
export function isOpenAIApiAddress(apiUrl: string): boolean {
  let url: URL;
  try { url = new URL(apiUrl); } catch { return false; }
  const own = url.hostname === "api.openai.com" || url.hostname.endsWith(".api.openai.com");
  return own && url.protocol === "https:" && url.pathname.replace(/\/+$/, "") === "/v1";
}

/** The replacement for `model`, only when `apiUrl` is OpenAI's own address. */
export function openAIReplacement(apiUrl: unknown, model: string, at: Date = new Date()): string | null {
  return typeof apiUrl === "string" && isOpenAIApiAddress(apiUrl) ? replacementForRetired(model, at) : null;
}

const NOT_FOUND = " (model_not_found)";

/** What a person reads when OpenAI shut this model down and this connection offers the replacement.
 * Null for a model that never existed, a key that cannot use the replacement, another address, or a day
 * before the shutdown. `said` is the error line, secrets already masked. */
export function retiredModelMessage(
  said: string,
  at: { apiUrl: string; model: string; catalogIds: readonly string[] },
  now: Date = new Date(),
): string | null {
  if (!said.endsWith(NOT_FOUND)) return null;
  const replacement = openAIReplacement(at.apiUrl, at.model, now);
  if (!replacement || !at.catalogIds.includes(replacement)) return null;
  const says = providerReason(said.slice(0, -NOT_FOUND.length));
  const status = httpStatusOf(said);
  const bits = [status ? `HTTP ${status}` : null, says ? `OpenAI says: "${says}"` : null].filter(Boolean);
  const detail = bits.length ? ` (${bits.join("; ")})` : "";
  return `OpenAI has shut down the model ${at.model}, so this bot can't answer with it. OpenAI names ${replacement} as its replacement. Choose that or another model for this bot.${detail}`;
}

/** The Events-lens line when the same turn continues on the replacement. The chat itself stays on the answer. */
export function retiredFallbackNotice(
  said: string,
  at: { apiUrl: string; model: string; catalogIds: readonly string[] },
  next: string,
  now: Date = new Date(),
): string | null {
  const words = retiredModelMessage(said, at, now);
  return words ? `${words} The same turn continues on ${next}.` : null;
}
