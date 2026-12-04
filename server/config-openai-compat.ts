import { workspaceDefaultEntries } from "../shared/openai-compat-url.ts";
import type { AppConfig } from "./config.ts";

export function mergeOpenAiCompatDefaults(
  raw: unknown,
  workspace: NonNullable<AppConfig["openaiCompat"]>,
): unknown {
  const defaults: Record<string, string> = {};
  if (workspace.url) defaults.url = workspace.url;
  if (workspace.model) defaults.model = workspace.model;
  if (workspace.provider) defaults.provider = workspace.provider;
  if (!Object.keys(defaults).length) return raw;

  const current =
    typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const merged = { ...current };
  // A missing URL falls back to the workspace address. Only connections to
  // that address inherit the workspace model and provider.
  for (const [key, value] of workspaceDefaultEntries(defaults, current.url, workspace.url || process.env.OPENAI_COMPAT_URL)) {
    // An explicit empty provider disables provider pinning.
    if (key === "provider" && typeof merged[key] === "string") continue;
    if (typeof merged[key] !== "string" || !merged[key].trim()) merged[key] = value;
  }
  return merged;
}
