/** OpenCode catalog refresh and how far an account refusal reaches. */
import { MODEL_ACCESS_DISABLED_TEXT } from "../../../shared/model-access-disabled.ts";
import type { ProviderErrorCode } from "../../contracts.ts";
import { execCli } from "../../procs.ts";
import type { AccountErrorCode } from "./core.ts";

/** OpenCode 1's `models --refresh` can wait on a models.dev lock left held by
 * a short-lived listing process; give it enough time. */
const MODELS_REFRESH_TIMEOUT_MS = 75_000;
/** How long a listing OpenCode 2 runs stays open for its own catalog refresh
 * to land (2.2.5 fetched 11 MB in 4 s). */
export const SELF_REFRESH_SETTLE_MS = 10_000;

/** When each OpenCode instance last read its models past OpenCode's own cache. */
const catalogRefreshedAt = new Map<string, number>();

export function noteOpenCodeCatalogRefresh(instanceId: string, at = Date.now()): void {
  catalogRefreshedAt.set(instanceId, at);
}

export function clearOpenCodeCatalogRefreshMarks(): void {
  catalogRefreshedAt.clear();
}

/** OpenCode 1.19.4 lists models from its models.dev cache and `models --refresh`
 * refetches it. Every other process of it starts a background refetch under a
 * cross-process lock that a process ended mid-fetch leaves held, and the next
 * refetch waits until the lock is a minute old. OpenCode 2.2.5 rejects the
 * flag (exit 1): each of its processes refetches its catalog itself, in the
 * background, at start. */
export function refreshOpenCodeModelCache(cli: string, environment: Record<string, string | undefined>): Promise<boolean> {
  return new Promise((resolve) => {
    execCli(cli, ["models", "--refresh"], {
      timeout: MODELS_REFRESH_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      env: environment,
    }, (error) => resolve(!error));
  });
}

/** OpenCode 1.18 reports a provider's account refusal as a JSON-RPC internal
 * error wrapping an APIError; only the text says which. Recorded from the
 * real CLI: `{code: -32603, message: "Internal error: Invalid API key.",
 * data: {service: "session", errorName: "APIError"}}`. */
const ACCOUNT_ERROR_TEXT: ReadonlyArray<readonly [RegExp, AccountErrorCode]> = [
  // #1450: OpenCode Zen's workspace has this model turned off (seen in
  // production: "Internal error: Upstream request failed: Model access is
  // disabled (session/prompt, service: session, APIError)").
  [MODEL_ACCESS_DISABLED_TEXT, "model_access_disabled"],
  [/insufficient (?:account )?(?:funds|balance|credits?)|out of credits?|no credits? (?:left|remaining)|payment required|\b402\b/iu, "insufficient_funds"],
  // Not plain "rate limit exceeded": that is a transient 429, which OpenCode
  // retries itself and automatic recovery may still route around.
  [/\bquota\b|usage limit|\b(?:Free|Go)UsageLimitError\b|(?:hourly|daily|weekly|monthly|5-hour) limit/iu, "quota_or_region_restriction"],
  [/\bsubscription\b/iu, "inactive_subscription"],
  // "User not found." is OpenRouter's refusal of an unknown key (recorded
  // through opencode 1.18.27 after `opencode auth login` with a dummy key).
  [/invalid api key|api key (?:is )?(?:invalid|missing|revoked|expired)|incorrect api key|unauthori[sz]ed|\b401\b|authentication (?:failed|required)|(?:^|internal error: )user not found\b/iu, "invalid_credentials"],
];

/** A usage limit that only OpenCode's free models met: the paid Go and Zen
 * models on the same login still work, so the refusal holds that model only
 * (Sagax AGENTS.md: a model refusal holds that model, never the whole engine)
 * rather than the whole OpenCode account. */
const FREE_MODEL_LIMIT = /\bfree(?:UsageLimitError|\s+usage\s+limit)\b/iu;

/** A provider's own weekly/monthly window ("[1310][Weekly/Monthly Limit
 * Exhausted. Your limit will reset tomorrow]"): it holds the refused model,
 * while the engine's other providers stay eligible for the fallback. */
const PROVIDER_WINDOW_LIMIT = /\bweekly\/monthly limit exhausted\b/iu;

/** How far a usage limit OpenCode reported reaches: this model only, or the
 * whole account. Sagax emits `limitScope: "model"` for the model case. */
export function openCodeLimitFacts(text: string, _model?: string): { limit: "engine" | "model" } {
  return FREE_MODEL_LIMIT.test(text) || PROVIDER_WINDOW_LIMIT.test(text) ? { limit: "model" } : { limit: "engine" };
}

export function classifyOpenCodeError(error: unknown): ProviderErrorCode | undefined {
  const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const code = value.code;
  if (code === -32000) return "invalid_credentials";
  if (code === "AUTH_REQUIRED" || code === "INVALID_API_KEY" || code === "UNAUTHORIZED") return "invalid_credentials";
  if (code === "SUBSCRIPTION_INACTIVE") return "inactive_subscription";
  if (code === "QUOTA_EXCEEDED" || code === "REGION_RESTRICTED") return "quota_or_region_restriction";
  if (code === "UPSTREAM_UNAVAILABLE" || code === "SERVICE_UNAVAILABLE") return "upstream_outage";
  if (code === "MODEL_CATALOG_UNAVAILABLE") return "model_catalog_outage";
  const data = value.data && typeof value.data === "object" && !Array.isArray(value.data)
    ? value.data as Record<string, unknown>
    : {};
  if (code === -32603 && data.errorName === "APIError") {
    const text = [value.message, data.message, data.details].filter((part) => typeof part === "string").join(" ");
    return ACCOUNT_ERROR_TEXT.find(([pattern]) => pattern.test(text))?.[1];
  }
  return undefined;
}

export const classifyOpenCodeGoError = classifyOpenCodeError;

export const OPENCODE_MODEL_REFRESH_MS = 3 * 60 * 60_000;
const OPENCODE_REFRESH_CHECK_MS = 10 * 60_000;

/** Re-reads the instance's models past every cache once they are `everyMs`
 * old: checked once its start-up read is done and every `checkMs` after
 * (third-party model marketplace lists left out). */
export function keepOpenCodeModelsFresh(
  instance: { refreshModels?: () => Promise<unknown>; dispose: () => Promise<void>; startupModelRefresh?: Promise<void> },
  instanceId: string,
  schedule: { everyMs?: number; checkMs?: number; now?: () => number } = {},
): void {
  const now = schedule.now ?? Date.now;
  let disposed = false;
  const refreshWhenDue = () => {
    if (!disposed && now() - (catalogRefreshedAt.get(instanceId) ?? 0) >= (schedule.everyMs ?? OPENCODE_MODEL_REFRESH_MS)) {
      void instance.refreshModels?.().catch(() => {});
    }
  };
  const timer = setInterval(refreshWhenDue, schedule.checkMs ?? OPENCODE_REFRESH_CHECK_MS);
  timer.unref?.();
  void (instance.startupModelRefresh ?? Promise.resolve()).then(() => {
    // Startup already listed once: date it so the first interval check does
    // not immediately re-fetch when catalogRefreshedAt was never marked.
    if (!catalogRefreshedAt.has(instanceId)) catalogRefreshedAt.set(instanceId, now());
    refreshWhenDue();
  }, refreshWhenDue);
  const dispose = instance.dispose.bind(instance);
  instance.dispose = async () => {
    disposed = true;
    clearInterval(timer);
    await dispose();
  };
}
