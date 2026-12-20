// Gemini CLI harness support — Google's `gemini` CLI over ACP stdio
// (`gemini --acp`). Rides the generic runtime in acp/core.ts.
//
// RETIRED FROM THE DEFAULT FLEET: Google stopped serving Gemini CLI requests
// for the free/Pro/Ultra tiers on 2026-06-18 and pointed everyone at the
// Antigravity CLI (see drivers/antigravity.ts), so this only reaches a model
// on an enterprise licence. Kept registered for exactly that case — add
// {"instances": {"gemini": {"driver": "geminiAgent"}}} to config.json.
//
// Auth reality since 2026-06-18 (#28): consumer "Login with Google" no
// longer serves the Gemini CLI — consumer tiers route through Antigravity,
// and the login that produced ~/.gemini/oauth_creds.json stopped working
// for them. The remaining paths are a GEMINI_API_KEY, Vertex, or an
// enterprise Code Assist licence (whose OAuth refresh still works). The
// driver cannot tell a consumer from an enterprise file locally, so the
// file check only counts a *live-looking* credential (unexpired access
// token, or a refresh token the CLI may still be able to use) and the
// login note names the three real paths instead of the retired login.
//
// Auth is intentionally lenient (authFailure "continue"): the CLI may run
// off an ambient login, so we attempt the advertised authenticate method
// but never hard-fail the turn on it, unlike Grok's subscription-bound
// cached_token.
//
// The ACP flag + auth method ids follow the published Gemini CLI ACP
// contract. The organization-server profile (withheld tools) was verified
// end to end against the real 0.62.0 CLI with scripts/verify/dev/verify-org-host-tools.ts.
import { chatResponseJson, MODEL_CATALOG_MAX_BYTES } from "../chat-response-body.ts";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { ModelCatalog, TurnAccessInput } from "../../contracts.ts";
import { userHome } from "../../env-path.ts";
import { geminiHostToolArgs, sagaxMcpServerNames, withheldWorkspace } from "../host-tools.ts";
import { createAcpDriver, type AcpSupport } from "./core.ts";

// Prefer an explicit key method, then personal OAuth, then Vertex — but fall
// back to whatever the CLI advertises so a new method id still works.
const AUTH_PREFERENCE = ["gemini-api-key", "oauth-personal", "vertex-ai"];

/** A stored oauth_creds.json only counts when it looks alive: the access
 * token has not passed its expiry_date, or a refresh token is present that
 * an enterprise licence may still redeem. A stale consumer credential —
 * the common case since 2026-06-18 — reads as not signed in, which is the
 * truthful answer for an engine that would fail its first turn anyway. */
function liveOauthCredential(env: Record<string, string | undefined>): boolean {
  try {
    const creds = JSON.parse(readFileSync(join(userHome(env), ".gemini", "oauth_creds.json"), "utf8")) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expiry_date?: unknown;
    };
    if (typeof creds.access_token !== "string" || creds.access_token.trim().length === 0) return false;
    const hasRefresh = typeof creds.refresh_token === "string" && creds.refresh_token.trim().length > 0;
    if (creds.expiry_date !== undefined) {
      if (typeof creds.expiry_date !== "number" || !Number.isFinite(creds.expiry_date)) return false;
      return Date.now() < creds.expiry_date || hasRefresh;
    }
    // no recorded expiry — treat possession of the credential as the signal
    return true;
  } catch {
    return false;
  }
}

const nonBlank = (value: string | undefined): boolean => Boolean(value?.trim());

/** Fallback only, for when the key's own list cannot be read, or the CLI
 * runs off Vertex or an enterprise login, which no key lookup reaches. */
export const STATIC_GEMINI_MODELS: ModelCatalog = {
  default: "gemini-2.5-pro",
  options: [
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
    { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
  ],
};

const GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models";
/** generateContent models that cannot hold a coding conversation. */
const NON_CHAT_GEMINI = /embedding|image|tts|audio|live|aqa|robotics|computer-use/i;

/** #4416: the Gemini models the key the CLI runs with really offers
 * (Google's model list, no model turn), under the name Google gives each.
 * No key: the written list. A failed or empty lookup throws, so the
 * runtime keeps its last usable catalog. */
/** The key whose account Google's model list answers for. */
export function geminiModelKey(env: Record<string, string | undefined>): string {
  return (env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY ?? "").trim();
}

export async function geminiModelCatalog(env: Record<string, string | undefined>): Promise<ModelCatalog> {
  const key = geminiModelKey(env);
  if (!key) return STATIC_GEMINI_MODELS;
  const options: ModelCatalog["options"] = [];
  const seen = new Set<string>();
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const response = await fetch(`${GEMINI_MODELS_URL}?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`, {
      headers: { "x-goog-api-key": key }, redirect: "error", signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`Gemini model list answered HTTP ${response.status}`);
    const body = await chatResponseJson(response, MODEL_CATALOG_MAX_BYTES) as { models?: unknown; nextPageToken?: unknown };
    for (const entry of Array.isArray(body.models) ? body.models : []) {
      const row = entry as { name?: unknown; displayName?: unknown; inputTokenLimit?: unknown; supportedGenerationMethods?: unknown } | null;
      const id = typeof row?.name === "string" ? row.name.replace(/^models\//, "") : "";
      const methods = Array.isArray(row?.supportedGenerationMethods) ? row.supportedGenerationMethods : [];
      if (!id.startsWith("gemini-") || NON_CHAT_GEMINI.test(id) || !methods.includes("generateContent") || seen.has(id)) continue;
      seen.add(id);
      const written = STATIC_GEMINI_MODELS.options.find((option) => option.id === id);
      const label = typeof row?.displayName === "string" && row.displayName.trim() ? row.displayName.trim() : written?.label ?? id;
      const contextWindow = typeof row?.inputTokenLimit === "number" && row.inputTokenLimit > 0 ? row.inputTokenLimit : undefined;
      options.push({ id, label, ...(contextWindow ? { contextWindow } : {}) });
    }
    pageToken = typeof body.nextPageToken === "string" ? body.nextPageToken : "";
    if (!pageToken) break;
  }
  if (!options.length) throw new Error("Gemini model list is empty");
  return { default: seen.has(STATIC_GEMINI_MODELS.default) ? STATIC_GEMINI_MODELS.default : options[0].id, options };
}

/** The credential check as a named function, so the support entry and the
 * exported test surface are the same implementation, not a self-call.
 * Config is unused — kept to match the AcpSupport signature. */
export function geminiIsAuthenticated(env: Record<string, string | undefined>): boolean {
  return (
    nonBlank(env.GEMINI_API_KEY) ||
    nonBlank(env.GOOGLE_API_KEY) ||
    (existsSync(join(userHome(env), ".gemini", "oauth_creds.json")) && liveOauthCredential(env))
  );
}

/** Gemini CLI's approval modes, passed through: `--approval-mode auto_edit`
 * approves file edits, `--yolo` approves everything; Gemini has no
 * automatic reviewer, so Auto stays Ask. Ask sends nothing. */
export function geminiApprovalArgs(fullAuto: boolean, approvalMode: string | undefined): string[] {
  if (fullAuto) return ["--yolo"];
  if (approvalMode === "edits") return ["--approval-mode", "auto_edit"];
  return [];
}

/** Organization server: one turn's credentials (SendTurnInput.access). The
 * payer's own Google key (Perspicax provider `google`) in an empty
 * GEMINI_CLI_HOME of theirs, so the server's own ~/.gemini login and any
 * server key never serve them. */
export function geminiApplyAccess(env: Record<string, string | undefined>, access: TurnAccessInput): void {
  delete env.GEMINI_API_KEY;
  delete env.GOOGLE_API_KEY;
  if (access.engineHome) {
    mkdirSync(access.engineHome, { recursive: true, mode: 0o700 });
    env.GEMINI_CLI_HOME = access.engineHome;
  }
  const key = access.environment?.GEMINI_API_KEY;
  if (key) env.GEMINI_API_KEY = key;
}

const support: AcpSupport = {
  driverKind: "geminiAgent",
  displayName: "Gemini",
  models: STATIC_GEMINI_MODELS,
  resolveModels: (env) => geminiModelCatalog(env),
  accountModelKey: geminiModelKey,
  defaultCli: "gemini",
  nativeSource: "gemini.acp",
  loginNote:
    "Gemini CLI needs a GEMINI_API_KEY, a Vertex AI setup, or an enterprise Code Assist login — consumer Google logins stopped working on 2026-06-18 (use the Antigravity engine for those accounts)",
  install: { apiKey: true },

  // --acp is the stable Gemini CLI surface. --experimental-acp remains an
  // alias for older releases, but using it now emits a deprecation warning.
  spawnArgs: (config, turn) => [
    "--acp", ...geminiApprovalArgs(config.fullAuto, turn.approvalMode), ...(turn.model ? ["-m", turn.model] : []),
    ...geminiHostToolArgs(turn.withholdHostTools === true, sagaxMcpServerNames(turn.integrations)),
  ],
  // Organization server: no shell, file, web, subagent or skill tool of
  // Gemini's own (server/drivers/host-tools.ts; verified on 0.62.0 with
  // scripts/verify/dev/verify-org-host-tools.ts).
  withholdsHostTools: true,
  withheldWorkspace,
  credentialEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  applyAccess: (env, access) => geminiApplyAccess(env, access),

  pickAuthMethod: (methods) => {
    const ids = methods.map((m) => m.id).filter((id): id is string => typeof id === "string");
    for (const pref of AUTH_PREFERENCE) if (ids.includes(pref)) return pref;
    return ids[0] ?? null;
  },
  authFailure: "continue",

  isAuthenticated: geminiIsAuthenticated,

  buildPromptText: (turn) => (turn.system ? `${turn.system}\n\n${turn.text}` : turn.text),
};

export const GeminiAgentDriver = createAcpDriver(support);
