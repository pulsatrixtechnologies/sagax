import { localModelEffort, type ModelEffortFacts } from "../../shared/model-capabilities.ts";
import { announcedModels, chatCapable, type AnnouncedModels } from "../../shared/local-model-engines.ts";

const MODEL_ID = /^[\w][\w./:+-]*$/;
export interface PublishedEndpoint {
  id: string;
  label: string;
  models: string[];
  /** The desktop's probe saw /v1/messages answer on this server (Claude Code can run it). */
  anthropic?: boolean;
  /** Display name and context window per model id, when the server reports them. */
  details?: Record<string, ModelEffortFacts & { name?: string; contextWindow?: number; capabilities?: string[]; ready?: boolean }>;
}

export function parseDetails(value: unknown, models: readonly string[]): PublishedEndpoint["details"] | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 200) return null;
  const out: NonNullable<PublishedEndpoint["details"]> = {};
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some((name) => name !== "id" && name !== "name" && name !== "contextLength" && name !== "capabilities" && name !== "ready"
      && name !== "thinking_levels" && name !== "default_thinking_level" && name !== "reasoning")) return null;
    if (typeof row.id !== "string" || !models.includes(row.id)) continue;
    const name = cleanLabel(row.name, "");
    const raw = row.contextLength;
    const contextWindow = typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 && raw <= 100_000_000 ? raw : undefined;
    const capabilities = Array.isArray(row.capabilities)
      ? [...new Set(row.capabilities.filter((item): item is string => typeof item === "string" && item.length <= 40))].slice(0, 8)
      : [];
    out[row.id] = {
      ...localModelEffort(row),
      ...(name && name !== row.id ? { name } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(capabilities.length ? { capabilities } : {}),
      ...(typeof row.ready === "boolean" ? { ready: row.ready } : {}),
    };
  }
  return out;
}

/** Models of one published server that talk (a model with no announced use
 * stays). ENG-01: a model the desktop's probe marked not ready is out too,
 * so the first offered model is one that can answer. */
export function chatModels(endpoint: PublishedEndpoint): string[] {
  return endpoint.models.filter((model) => endpoint.details?.[model]?.ready !== false && chatCapable(endpoint.details?.[model]));
}

export function readyMedia(endpoint: PublishedEndpoint): AnnouncedModels {
  const ready = endpoint.models.filter((id) => endpoint.details?.[id]?.ready !== false);
  return announcedModels(ready.map((id) => ({ id, ...endpoint.details?.[id] })));
}

/** The use a carried media path serves: what its model must announce. The
 * voice lists ask a server that speaks. */
const PATH_USES: Readonly<Record<string, keyof AnnouncedModels>> = {
  "/images/generations": "images", "/audio/transcriptions": "transcription", "/systemone": "decision",
};
export function mediaUseOfPath(path: string): keyof AnnouncedModels {
  return PATH_USES[path] ?? "speech";
}

export function usableModel(id: string, details?: unknown): boolean {
  if (!MODEL_ID.test(id)) return false;
  const low = id.toLowerCase();
  // An explicit chat capability is stronger than a guess from the name.
  if (Array.isArray(details) && details.some(row => row?.id === id &&
    Array.isArray(row.capabilities) && row.capabilities.includes("chat.completions"))) return true;
  return !low.includes("embed") && !low.includes("bge-") && !low.includes("nomic");
}

export function cleanLabel(value: unknown, fallback: string): string {
  // oxlint-disable-next-line no-control-regex -- strip control characters from a model label
  const text = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
  return text || fallback;
}

/** A server's own name, or empty when it has none: a server saved with no
 * name keeps `:port` as its label (assignEndpoints), which is a placeholder
 * for its settings row, never a name to show beside a model. */
export function ownLabel(label: string): string {
  return /^:\d*$/.test(label) ? "" : label;
}
