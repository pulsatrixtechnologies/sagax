// Shared local-host inject — the sidecar workflow, inside the picker.
// Probe oMLX / Ollama / EXO / LM Studio / Unsloth, list whatever they
// serve under Custom on every agent, and decode a pick back into a host
// + API id the selected driver can inject.
import { chatResponseJson, MODEL_CATALOG_MAX_BYTES } from "./chat-response-body.ts";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, constants, fchmodSync, fstatSync, ftruncateSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { discoverModelCatalog, sharedModelPort, textCatalogOwner } from "../../electron/local-models.mjs";
import { localModelEffort, type ModelEffortFacts } from "../../shared/model-capabilities.ts";
import { fetchLocalModel } from "./local-model-fetch.ts";
import type { ModelCatalog } from "../contracts.ts";
import { desktopModelApiKey, desktopModelBotOwner, desktopModelCaller } from "../desktop/desktop-model-grant.ts";
import { ensureOwnerOnlyAcl } from "../owner-only-acl.ts";
import { isDesktopHostId, isOwnHostId, normalizeEndpointBase, OWN_HOST_ID } from "../../shared/desktop-local-models.ts";
import { chatCapable, isComputerRowId, localModelLabels, localModelModalities, withServerHints } from "../../shared/local-model-engines.ts";
import { LOCAL_HOSTS, type LocalHost } from "../../shared/local-model-hosts.ts";

export { LOCAL_HOSTS, type LocalHost };

export const INJECT_SEP = "::";

const HOST_BY_ID = new Map(LOCAL_HOSTS.map((host) => [host.id, host]));
/** Desktop hosts. The base URL is always this server's loopback proxy. */
const DESKTOP_HOSTS = new Map<string, LocalHost>();
/** Addresses a solo server probes itself. Distinct from the desktop proxy ids. */
const OWN_HOSTS = new Map<string, LocalHost>();
/** Whose address each one is, and this server's proxy to it for the people it
 * is shared with. The owner's own turns go to the address as it was saved. */
const OWN_HOST_PROXIES = new Map<string, { person: string; baseUrl: string }>();
const MODEL_ID = /^[\w][\w./:+-]*$/;

let desktopInjectModels: () => InjectedModel[] = () => [];

function hostById(id: string): LocalHost | undefined {
  return HOST_BY_ID.get(id) ?? DESKTOP_HOSTS.get(id) ?? OWN_HOSTS.get(id);
}

/** Rows the organization server adds for connected desktops. Empty unless that server set a loader. */
export function setDesktopInjectModels(load: () => InjectedModel[]): void {
  desktopInjectModels = load;
}

/**
 * Register a desktop inject host. The base URL must already be this server's
 * proxy (`http://127.0.0.1:<proxy>/d/<id>/v1`). A Mac address or any other
 * host is refused, so a desktop id cannot become an open redirect.
 */
export function upsertDesktopInjectHost(host: LocalHost): void {
  if (!isDesktopHostId(host.id)) throw new Error("desktop host id refused");
  let url: URL;
  try { url = new URL(host.baseUrl); } catch { throw new Error("desktop host url refused"); }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("desktop host url refused");
  if (url.username || url.password || url.search || url.hash) throw new Error("desktop host url refused");
  if (!url.port) throw new Error("desktop host url refused");
  const path = url.pathname.replace(/\/$/, "");
  if (path !== `/d/${host.id}/v1`) throw new Error("desktop host url refused");
  DESKTOP_HOSTS.set(host.id, { id: host.id, label: host.label, baseUrl: `http://127.0.0.1:${url.port}/d/${host.id}/v1` });
}

export function removeDesktopInjectHost(id: string): void {
  DESKTOP_HOSTS.delete(id);
}

export function clearDesktopInjectHosts(): void {
  DESKTOP_HOSTS.clear();
}

/** Stable inject host id for one person and one endpoint this server probes. */
export function ownInjectHostId(person: string, endpointId: string): string {
  const hash = createHash("sha256").update(`own\0${person.trim().toLowerCase()}`).digest("hex").slice(0, 6);
  const suffix = endpointId.toLowerCase().replace(/^desk/, "").replace(/[^a-z0-9]/g, "").slice(0, 15);
  const id = `own${hash}${suffix}`;
  return OWN_HOST_ID.test(id) ? id : "";
}

/**
 * Register an address this server probes itself. http only, explicit port,
 * path /v1, loopback or an address on this network. A public host is refused.
 * `shared`: the person who saved it, and the port of this server's proxy.
 */
export function upsertOwnInjectHost(host: LocalHost, shared?: { person: string; port: number }): void {
  if (!isOwnHostId(host.id)) throw new Error("own host id refused");
  const baseUrl = normalizeEndpointBase(host.baseUrl, true);
  if (!baseUrl) throw new Error("own host url refused");
  OWN_HOSTS.set(host.id, {
    id: host.id,
    label: host.label,
    baseUrl: baseUrl.replace("http://localhost:", "http://127.0.0.1:"),
    ...(host.apiKey ? { apiKey: host.apiKey } : {}),
    ...(host.apiKeyEnv ? { apiKeyEnv: host.apiKeyEnv } : {}),
  });
  if (shared) OWN_HOST_PROXIES.set(host.id, { person: shared.person.trim().toLowerCase(), baseUrl: `http://127.0.0.1:${shared.port}/solo/${host.id}/v1` });
  else OWN_HOST_PROXIES.delete(host.id);
}

export function removeOwnInjectHost(id: string): void {
  OWN_HOSTS.delete(id);
  OWN_HOST_PROXIES.delete(id);
}

export function clearOwnInjectHosts(): void {
  OWN_HOSTS.clear();
  OWN_HOST_PROXIES.clear();
}

export function ownInjectHostIds(): string[] {
  return [...OWN_HOSTS.keys()];
}

/** True for a desktop inject id even when that host is not registered right now. */
export function isDesktopInjectModel(id: string | null | undefined): boolean {
  if (!id) return false;
  const sep = id.indexOf(INJECT_SEP);
  if (sep <= 0) return false;
  return isDesktopHostId(id.slice(0, sep)) && MODEL_ID.test(id.slice(sep + INJECT_SEP.length));
}

export interface InjectedModel extends ModelEffortFacts {
  id: string;
  host: string;
  model: string;
  label: string;
  /** In VRAM / running on the host right now — Custom pins these first. */
  loaded?: boolean;
  /** the host's own word on the model's context window (Ollama reports it
   * for running models in /api/ps) — sizes the model-facing rebuild instead
   * of guessing from the name */
  contextWindow?: number;
  /** Desktop rows: the desktop probed this server and /v1/messages answers. */
  anthropic?: boolean;
  /** The server's label, only when two servers of this computer expose the
   * same model name (a quiet sub-line, never a prefix). */
  server?: string;
  /** Desktop rows from another person's computer: that person's display name. */
  sharedBy?: string;
  /** False when the server says this model does not read pictures. Absent: it said nothing. */
  images?: boolean;
}

/** Ollama's /api/ps lists running models with their context_length; a
 * small model's real window matters more than a big one's — an 8k model
 * guessed at 32k gets a rebuild it cannot hold. */
export function contextWindowsFromPs(extra: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const rec = extra && typeof extra === "object" ? (extra as { models?: unknown }) : null;
  if (!rec || !Array.isArray(rec.models)) return out;
  for (const m of rec.models) {
    if (!m || typeof m !== "object") continue;
    const row = m as { name?: unknown; model?: unknown; context_length?: unknown };
    const id = typeof row.model === "string" ? row.model : typeof row.name === "string" ? row.name : null;
    const ctx = typeof row.context_length === "number" && Number.isFinite(row.context_length) && row.context_length > 0 ? row.context_length : null;
    if (id && ctx) {
      out.set(id, ctx);
      const baseId = id.split(":")[0]!;
      const current = out.get(baseId);
      out.set(baseId, current === undefined ? ctx : Math.min(current, ctx));
    }
  }
  return out;
}

export function encodeInjectId(host: string, model: string): string {
  return `${host}${INJECT_SEP}${model}`;
}

export function decodeInjectId(id: string | null | undefined): { host: string; model: string } | null {
  if (!id) return null;
  const sep = id.indexOf(INJECT_SEP);
  if (sep <= 0) return null;
  const host = id.slice(0, sep);
  const model = id.slice(sep + INJECT_SEP.length);
  if (!hostById(host) || !MODEL_ID.test(model)) return null;
  return { host, model };
}

/** A model served by a local or computer-shared server (`host::model`),
 * whether or not that host is registered right now: a computer that went
 * offline drops its host, and its failures are still a local model's.
 * The same naming isComputerModel reads. */
export function isLocalModelId(id: string | null | undefined): boolean {
  return isComputerRowId(id);
}

/** The address behind `id` as this person saved it: their own row, or the row
 * they keep for the same address (the list shows one row for both). The second
 * uses their own key, so it does not count when the address needs one they
 * have not saved. */
export function ownLocalHost(id: string, person: string): LocalHost | undefined {
  const host = OWN_HOSTS.get(id);
  if (!host || OWN_HOST_PROXIES.get(id)?.person === person) return host;
  for (const [other, proxy] of OWN_HOST_PROXIES) {
    const saved = proxy.person === person ? OWN_HOSTS.get(other) : undefined;
    if (saved?.baseUrl === host.baseUrl && (saved.apiKey || !host.apiKey)) return { ...saved, id: host.id };
  }
  return undefined;
}

/** The host as the running turn reaches it. The bot of a person who saved the
 * address reaches it whoever writes to that bot, as does that person's own
 * turn. Any other turn goes through this server's proxy, which applies the
 * share at each request. */
export function localHost(id: string): LocalHost | undefined {
  const host = hostById(id);
  const proxy = OWN_HOST_PROXIES.get(id);
  const caller = desktopModelCaller();
  if (!host || !proxy || !caller) return host;
  const saved = ownLocalHost(id, desktopModelBotOwner() ?? caller) ?? ownLocalHost(id, caller);
  return saved ?? { id: host.id, label: host.label, baseUrl: proxy.baseUrl };
}

/** An address this server probes, as it was saved, whoever asks. */
export function savedLocalHost(id: string): LocalHost | undefined {
  return hostById(id);
}

export function injectedApiModel(id: string | null | undefined): string | null {
  return decodeInjectId(id)?.model ?? null;
}

/**
 * Map a picker / leftover API id onto a live `host::model` inject id.
 * Claude Code's settings.model is the last slug it used (e.g.
 * `orcarouter/Qwen3.8-27B-Uncensored-GGUF`) and is not host-encoded, so a
 * Custom pick of that leftover would otherwise skip inject and demand /login.
 */
export function resolveInjectId(
  modelId: string | null | undefined,
  extras: readonly InjectedModel[],
): string | null | undefined {
  if (!modelId) return modelId;
  if (decodeInjectId(modelId)) return modelId;
  const matches = extras.filter((row) => row.id === modelId || row.model === modelId);
  const match = matches.find((row) => row.loaded) ?? matches[0];
  return match?.id ?? modelId;
}

/** Anthropic-compatible base (Claude Code wants this without a trailing /v1). */
export function anthropicBaseUrl(host: LocalHost): string {
  return host.baseUrl.replace(/\/v1\/?$/, "");
}

export function hostApiKey(host: LocalHost, env: Record<string, string | undefined> = process.env): string {
  if (isDesktopHostId(host.id) || OWN_HOST_PROXIES.get(host.id)?.baseUrl === host.baseUrl) return desktopModelApiKey();
  // A saved key applies to all fixed aliases for this address, including
  // selections persisted before the endpoint was added in Settings.
  if (HOST_BY_ID.has(host.id)) {
    for (const saved of OWN_HOSTS.values()) {
      if (saved.apiKey && saved.baseUrl === host.baseUrl) return saved.apiKey;
    }
  }
  if (host.apiKeyEnv && env[host.apiKeyEnv]) return env[host.apiKeyEnv]!;
  if (host.apiKey) return host.apiKey;
  if (host.id === "unsloth" || host.id === "unsloth_api") {
    const fromFile = readUnslothKey(env);
    if (fromFile) return fromFile;
  }
  return "local";
}

const failureCode = (error: unknown): string =>
  typeof error === "object" && error !== null && "code" in error && (error as { code: unknown }).code != null
    ? String((error as { code: unknown }).code)
    : "failed";

/** Windows reports 0666 for every writable file, so the owner-only ACL is the protection there (#5258); the call
 *  is a no-op on POSIX. An icacls the host refuses (a network share) is no failure: log it and continue. */
function applyOwnerOnlyAcl(path: string): void {
  try {
    ensureOwnerOnlyAcl(path);
  } catch (error) {
    console.error(`[local-inject] owner-only ACL was not applied (${failureCode(error)}); the engine still starts`);
  }
}

/** Take an engine config file that holds a provider key back to the server
 *  user's alone, without touching its content. Drivers rewrite only what
 *  changed, so a file this release found already written with a looser mode
 *  needs this on its own. A chmod that a platform without modes cannot do is
 *  no failure, and so is an icacls the host refuses (a network share): log
 *  it and continue. Nothing is written here: the key is in the file either
 *  way. */
export function makeEngineConfigPrivate(path: string): void {
  try {
    chmodSync(path, 0o600);
  } catch { /* no modes here (Windows) */ }
  applyOwnerOnlyAcl(path);
}

/** Write an engine config file that now holds a provider key.
 *  A custom model row carries its `apiKey`, so the file is taken to the
 *  server user's alone BEFORE the key reaches it when the system allows it.
 *  The file is opened without being emptied (through a link, which stays a
 *  link), taken to 0600 on that same descriptor, and read back. A volume that
 *  ignores chmod, or a chmod this account cannot do, leaves the file readable
 *  by others: the key is written anyway and one line says so, naming the file
 *  and the reason, never the key or the folder. Refusing the write stopped a
 *  new local model before the prompt. Windows has no modes: its owner-only
 *  ACL is set before the write. */
export function writePrivateEngineConfig(path: string, text: string): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT, 0o600);
  try {
    if (process.platform !== "win32") {
      let refusal = "";
      try {
        fchmodSync(fd, 0o600);
      } catch (error) {
        refusal = ` (${failureCode(error)})`;
      }
      // The descriptor's own answer, not the path's: nothing can swap the file between this check and the write.
      if ((fstatSync(fd).mode & 0o077) !== 0) {
        console.warn(
          `[local-inject] ${basename(path)} stayed readable by others${refusal}; writing the model's key anyway`,
        );
      }
    }
    applyOwnerOnlyAcl(path);
    ftruncateSync(fd, 0);
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

const CODEX_RESERVED_PROVIDERS = new Set(["openai", "ollama", "lmstudio"]);

/**
 * Configure the custom local providers on the Codex app-server without
 * rewriting the user's config.toml. Provider secrets ride in the child
 * environment; argv only contains the corresponding environment key name.
 */
export function codexLocalProviderArgs(
  env: Record<string, string | undefined>,
  modelId: string | null | undefined,
): string[] {
  const inject = decodeInjectId(modelId);
  if (!inject || CODEX_RESERVED_PROVIDERS.has(inject.host)) return [];
  const host = localHost(inject.host);
  if (!host) return [];
  const envKey = `SAGAX_LOCAL_${host.id.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
  env[envKey] = hostApiKey(host, env);
  return [
    "-c",
    `model_providers.${host.id}.name=${JSON.stringify(host.label)}`,
    "-c",
    `model_providers.${host.id}.base_url=${JSON.stringify(host.baseUrl)}`,
    "-c",
    `model_providers.${host.id}.env_key=${JSON.stringify(envKey)}`,
  ];
}

function firstUnslothToken(row: unknown): string | null {
  if (!row || typeof row !== "object") return null;
  const rec = row as { minted?: unknown; saved?: unknown; api_key?: unknown };
  for (const bucket of [rec.minted, rec.saved]) {
    if (typeof bucket === "string" && bucket) return bucket;
    if (Array.isArray(bucket)) {
      const token = bucket.find((value) => typeof value === "string" && value);
      if (typeof token === "string") return token;
    }
  }
  if (typeof rec.api_key === "string" && rec.api_key) return rec.api_key;
  return null;
}

function readUnslothKey(env: Record<string, string | undefined>): string | null {
  const home = env.HOME || env.USERPROFILE || homedir();
  try {
    const raw = JSON.parse(readFileSync(join(home, ".unsloth", "studio", "auth", "agent_api_key.json"), "utf8")) as {
      api_key?: unknown;
      servers?: unknown;
    };
    // Older Studio wrote `{ api_key }`. Current Studio writes
    // `{ servers: { "http://127.0.0.1:8888": { minted: ["sk-unsloth-…"] } } }`.
    // Prefer the localhost minted token so a stale mixed-format file cannot
    // win; keep the top-level key as fallback.
    if (raw.servers && typeof raw.servers === "object") {
      const servers = raw.servers as Record<string, unknown>;
      for (const url of ["http://127.0.0.1:8888", "http://localhost:8888"]) {
        const token = firstUnslothToken(servers[url]);
        if (token) return token;
      }
      for (const row of Object.values(servers)) {
        const token = firstUnslothToken(row);
        if (token) return token;
      }
    }
    if (typeof raw.api_key === "string" && raw.api_key) return raw.api_key;
    return null;
  } catch {
    return null;
  }
}

/** `name` and the context window a server adds to its /v1/models rows
 * (OpenRouter-style catalogs, or max_input_tokens when that is the only
 * window), keyed by model id. */
export function modelFactsFromPayload(payload: unknown): Map<string, ModelEffortFacts & { name?: string; contextWindow?: number; images?: boolean }> {
  const out = new Map<string, ModelEffortFacts & { name?: string; contextWindow?: number; images?: boolean }>();
  const records = payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data)
    ? (payload as { data: unknown[] }).data
    : Array.isArray(payload) ? payload : [];
  for (const record of records) {
    if (!record || typeof record !== "object") continue;
    const row = record as { id?: unknown; name?: unknown; context_length?: unknown; top_provider?: { context_length?: unknown } };
    if (typeof row.id !== "string" || !MODEL_ID.test(row.id)) continue;
    // oxlint-disable-next-line no-control-regex -- strip control characters from a model name
    const name = typeof row.name === "string" ? row.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
    const raw = row.context_length ?? row.top_provider?.context_length;
    const listed = countedContext(raw);
    // max_input_tokens counts only when the row publishes no other window.
    // max_model_len, context_window and max_context_length stay out of this
    // map: the model-server probe reads them after it, and prefers them.
    // max_tokens is an output budget and stays ignored.
    const fields = record as {
      max_model_len?: unknown;
      context_window?: unknown;
      max_context_length?: unknown;
      max_input_tokens?: unknown;
      model_info?: unknown;
    };
    const keptByProbe = countedContext(fields.max_model_len) ?? countedContext(fields.context_window) ?? countedContext(fields.max_context_length);
    const info = fields.model_info;
    const inputTokens = countedContext(fields.max_input_tokens)
      ?? (info && typeof info === "object" && !Array.isArray(info) ? countedContext((info as { max_input_tokens?: unknown }).max_input_tokens) : undefined);
    const contextWindow = listed ?? (keptByProbe ? undefined : inputTokens);
    const modalities = localModelModalities(record);
    out.set(row.id, { ...localModelEffort(record), ...(name && name !== row.id ? { name } : {}), ...(contextWindow ? { contextWindow } : {}), ...(modalities ? { images: modalities.images } : {}) });
  }
  return out;
}

function idsFromModelsPayload(payload: unknown): string[] {
  const records = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data)
      ? (payload as { data: unknown[] }).data
      : payload && typeof payload === "object" && Array.isArray((payload as { models?: unknown }).models)
        ? (payload as { models: unknown[] }).models
        : [];
  const owner = textCatalogOwner(records);
  return records.flatMap((record) => {
    if (owner) {
      const row = record as { owned_by?: unknown; capabilities?: unknown; id?: unknown } | null;
      return row?.owned_by === owner && Array.isArray(row.capabilities) && row.capabilities.includes("text")
        && typeof row.id === "string" && MODEL_ID.test(row.id) ? [row.id] : [];
    }
    if (typeof record === "string") return MODEL_ID.test(record) ? [record] : [];
    if (!record || typeof record !== "object") return [];
    if (!chatCapable(record)) return [];
    const id = (record as { id?: unknown; name?: unknown }).id ?? (record as { name?: unknown }).name;
    if (typeof id !== "string" || !MODEL_ID.test(id)) return [];
    const low = id.toLowerCase();
    if (low.includes("embed") || low.includes("bge-") || low.includes("nomic")) return [];
    return [id];
  });
}

async function timedJson(
  url: string,
  env: Record<string, string | undefined>,
  host: LocalHost,
  fetchImpl: typeof fetch,
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  timer.unref?.();
  try {
    const key = hostApiKey(host, env);
    const shared = sharedModelPort(host.baseUrl);
    const placeholder = key === "local" || (HOST_BY_ID.has(host.id) && key === host.apiKey);
    const init: RequestInit = {
      signal: controller.signal,
      ...(!shared || !placeholder ? { headers: { Authorization: `Bearer ${key}` } } : {}),
    };
    const response = shared
      ? (await discoverModelCatalog(host.baseUrl, (input, options) => fetchLocalModel(String(input), options ?? {}, fetchImpl), init)).response
      : await fetchLocalModel(url, init, fetchImpl);
    if (!response.ok) return null;
    return await chatResponseJson(response, MODEL_CATALOG_MAX_BYTES);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Which of this host's models are actually in memory / running. */
export function loadedIdsFromPayloads(_host: LocalHost, catalog: unknown, extra: unknown): Set<string> {
  const loaded = new Set<string>();
  const catalogIds = new Set(idsFromModelsPayload(catalog));
  const records = (catalog as { data?: unknown } | null)?.data;
  const explicit = Array.isArray(records) && textCatalogOwner(records) !== undefined;
  const add = (id: string) => {
    if (explicit && !catalogIds.has(id)) return;
    const base = id.split(":")[0]!;
    if (catalogIds.size && !catalogIds.has(id) && !catalogIds.has(base)) return;
    if (!MODEL_ID.test(id)) return;
    loaded.add(id);
    if (catalogIds.has(base)) loaded.add(base);
  };

  if (extra && typeof extra === "object") {
    const rec = extra as {
      default_model?: unknown;
      models?: unknown;
      data?: unknown;
    };
    const running = Array.isArray(rec.models)
      ? rec.models
      : Array.isArray(rec.data)
        ? rec.data
        : [];
    // oMLX /v1/models/status lists every model with loaded:true/false.
    // /health only has default_model, which is the configured default — not
    // necessarily what is in memory. Prefer explicit flags when present.
    const hasLoadedFlags = running.some(
      (row) => row && typeof row === "object" && ("loaded" in row || "state" in row),
    );
    if (!hasLoadedFlags && typeof rec.default_model === "string") add(rec.default_model);
    for (const row of running) {
      if (typeof row === "string") {
        if (!hasLoadedFlags) add(row);
        continue;
      }
      if (!row || typeof row !== "object") continue;
      const item = row as { name?: unknown; model?: unknown; id?: unknown; state?: unknown; loaded?: unknown };
      const id =
        (typeof item.name === "string" && item.name) ||
        (typeof item.model === "string" && item.model) ||
        (typeof item.id === "string" && item.id) ||
        "";
      if (!id) continue;
      const state = typeof item.state === "string" ? item.state.toLowerCase() : "";
      if (item.loaded === false || state === "not-loaded" || state === "unloaded") continue;
      if (item.loaded === true || state === "loaded" || state === "idle" || !hasLoadedFlags) {
        add(id);
      }
    }
  }

  if (!loaded.size && catalog && typeof catalog === "object") {
    const rec = catalog as { default_model?: unknown; data?: unknown };
    if (typeof rec.default_model === "string") add(rec.default_model);
    const records = Array.isArray(rec.data) ? rec.data : [];
    for (const row of records) {
      if (!row || typeof row !== "object") continue;
      const item = row as { id?: unknown; state?: unknown; loaded?: unknown };
      if (typeof item.id !== "string") continue;
      const state = typeof item.state === "string" ? item.state.toLowerCase() : "";
      if (item.loaded === true || state === "loaded") add(item.id);
    }
  }

  return loaded;
}

function countedContext(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : undefined;
}

/** LM Studio 0.4 lists downloaded models at GET /api/v1/models. The chat id is `key`, not the compatible catalog's
 * id. A loaded copy's context length wins, the smallest when several are loaded, otherwise the model's maximum.
 * A length that is not a whole number is left out. The window is also stored under the row's own id when that
 * id differs, so a compatible list can match the model and keep its id. */
export function lmStudioV1Catalog(
  payload: unknown,
): { ids: string[]; loaded: Set<string>; windows: Map<string, number> } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const models = (payload as { models?: unknown }).models;
  if (!Array.isArray(models)) return null;
  const ids: string[] = [];
  const loaded = new Set<string>();
  const windows = new Map<string, number>();
  for (const row of models) {
    if (!row || typeof row !== "object") continue;
    const item = row as { type?: unknown; key?: unknown; id?: unknown; loaded_instances?: unknown; max_context_length?: unknown };
    if (item.type !== "llm" || typeof item.key !== "string" || !MODEL_ID.test(item.key)) continue;
    const alias = typeof item.id === "string" && item.id !== item.key && MODEL_ID.test(item.id) ? item.id : "";
    const instances = Array.isArray(item.loaded_instances) ? item.loaded_instances : [];
    let contextWindow: number | undefined;
    for (const instance of instances) {
      if (!instance || typeof instance !== "object") continue;
      const config = (instance as { config?: unknown }).config;
      const length = config && typeof config === "object" ? countedContext((config as { context_length?: unknown }).context_length) : undefined;
      if (length !== undefined) contextWindow = contextWindow === undefined ? length : Math.min(contextWindow, length);
    }
    if (contextWindow === undefined) contextWindow = countedContext(item.max_context_length);
    ids.push(item.key);
    if (instances.length > 0) {
      loaded.add(item.key);
      if (alias) loaded.add(alias);
    }
    if (contextWindow !== undefined) {
      windows.set(item.key, contextWindow);
      if (alias) windows.set(alias, contextWindow);
    }
  }
  return { ids, loaded, windows };
}

function loadedProbeUrl(host: LocalHost): string | null {
  const origin = anthropicBaseUrl(host);
  if (host.id === "omlx" || host.id === "omlx8000") return `${origin}/v1/models/status`;
  if (host.id === "ollama" || host.id === "local_ollama") return `${origin}/api/ps`;
  if (host.id === "lmstudio") return `${origin}/api/v0/models`;
  return null;
}

/** Live models from the same local hosts the sidecar probed. */
export async function probeLocalInjects(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<InjectedModel[]> {
  const seenHosts = new Set<string>();
  // Fixed hosts first, so an added address that repeats one of them is not a second row.
  const hosts = [...LOCAL_HOSTS, ...OWN_HOSTS.values()].filter((host) => {
    const key = host.baseUrl.replace(/\/$/, "");
    if (seenHosts.has(key)) return false;
    seenHosts.add(key);
    return true;
  });
  const found: Array<InjectedModel & { serverLabel: string }> = [];
  const pages = await Promise.all(
    hosts.map(async (host) => {
      const catalogUrl = `${host.baseUrl.replace(/\/$/, "")}/models`;
      const shared = sharedModelPort(host.baseUrl);
      const extraUrl = shared ? null : loadedProbeUrl(host);
      const nativeUrl = `${anthropicBaseUrl(host)}/api/v1/models`;
      const [catalog, extra, nativePayload] = await Promise.all([
        timedJson(catalogUrl, env, host, fetchImpl),
        extraUrl ? timedJson(extraUrl, env, host, fetchImpl) : Promise.resolve(null),
        !shared && host.id === "lmstudio" ? timedJson(nativeUrl, env, host, fetchImpl) : Promise.resolve(null),
      ]);
      const facts = modelFactsFromPayload(catalog);
      const native = host.id === "lmstudio" ? lmStudioV1Catalog(nativePayload) : null;
      // The built-in studio host chats by the native key. Every other compatible
      // list keeps its own ids and only borrows a window the native catalog knows.
      if (native && host.id === "lmstudio") return { host, ids: native.ids, loaded: native.loaded, windows: native.windows, facts };
      const catalogIds = catalog ? idsFromModelsPayload(catalog) : [];
      const extraIds = extra ? idsFromModelsPayload(extra) : [];
      const loaded = loadedIdsFromPayloads(host, catalog ?? extra, extra);
      const ids = [...new Set([...catalogIds, ...extraIds, ...loaded])];
      const windows = contextWindowsFromPs(extra);
      const known = (id: string) => windows.has(id) || facts.get(id)?.contextWindow !== undefined;
      const matched = native ?? (!shared && host.id !== "lmstudio" && ids.some((id) => !known(id))
        ? lmStudioV1Catalog(await timedJson(nativeUrl, env, host, fetchImpl))
        : null);
      if (matched) {
        for (const id of ids) {
          const window = matched.windows.get(id);
          if (window !== undefined && !windows.has(id)) windows.set(id, window);
          if (matched.loaded.has(id)) loaded.add(id);
        }
      }
      return { host, ids, loaded, windows, facts };
    }),
  );
  for (const { host, ids, loaded, windows, facts } of pages) {
    const labels = localModelLabels(ids.map((id) => ({ id, ...(facts.get(id)?.name ? { name: facts.get(id)!.name } : {}) })));
    for (const model of ids) {
      const fact = facts.get(model);
      const contextWindow = windows.get(model) ?? fact?.contextWindow;
      found.push({
        effortLevels: facts.get(model)?.effortLevels,
        defaultEffort: facts.get(model)?.defaultEffort,
        id: encodeInjectId(host.id, model),
        host: host.id,
        model,
        label: labels.get(model) ?? model,
        serverLabel: host.label,
        loaded: loaded.has(model),
        ...(contextWindow ? { contextWindow } : {}),
        ...(fact?.images === undefined ? {} : { images: fact.images }),
      });
    }
  }
  return withServerHints(found);
}

/** Append live local models as custom rows. Official rows stay first. */
export async function mergeLocalInject(
  catalog: ModelCatalog,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelCatalog> {
  const vitest = env.VITEST ?? process.env.VITEST;
  const probe = env.SAGAX_PROBE_LOCAL_INJECT ?? process.env.SAGAX_PROBE_LOCAL_INJECT;
  const probed = vitest === "true" && probe !== "1" ? [] : await probeLocalInjects(env, fetchImpl);
  const extras = [...probed, ...desktopInjectModels()];
  if (!extras.length) return catalog;
  const liveApiIds = new Set(extras.map((extra) => extra.model));
  // A settings leftover that is just the API id of a live inject is not a
  // second model — Custom should only offer the host:: row.
  const options = catalog.options
    .filter((option) => decodeInjectId(option.id) || !option.custom || !liveApiIds.has(option.id))
    .map((option) => ({ ...option }));
  const seen = new Set(options.map((option) => option.id));
  for (const extra of extras) {
    const effort = {
      ...(extra.effortLevels ? { effortLevels: [...extra.effortLevels] } : {}),
      ...(extra.defaultEffort ? { defaultEffort: extra.defaultEffort } : {}),
    };
    const existing = options.find((option) => option.id === extra.id);
    if (existing) {
      Object.assign(existing, effort);
      existing.local = true;
      if (extra.anthropic) existing.anthropic = true;
      if (extra.loaded) existing.loaded = true;
      if (extra.contextWindow) existing.contextWindow = extra.contextWindow;
      if (extra.images !== undefined) existing.images = extra.images;
      continue;
    }
    seen.add(extra.id);
    options.push({
      ...effort,
      id: extra.id,
      label: extra.label,
      custom: true,
      local: true,
      ...(extra.anthropic ? { anthropic: true } : {}),
      ...(extra.loaded ? { loaded: true } : {}),
      ...(extra.contextWindow ? { contextWindow: extra.contextWindow } : {}),
      ...(extra.images === undefined ? {} : { images: extra.images }),
      ...(extra.server ? { server: extra.server } : {}),
      ...(extra.sharedBy ? { sharedBy: extra.sharedBy } : {}),
    });
  }
  return { default: catalog.default, options };
}

/** Point an OpenAI-compatible CLI at the injected host. */
export function applyOpenAIInject(
  env: Record<string, string | undefined>,
  modelId: string | null | undefined,
): { model: string | null; injected: boolean } {
  const inject = decodeInjectId(modelId);
  if (!inject) return { model: modelId ?? null, injected: false };
  const host = localHost(inject.host);
  if (!host) return { model: modelId ?? null, injected: false };
  const key = hostApiKey(host, env);
  env.OPENAI_BASE_URL = host.baseUrl;
  env.OPENAI_API_KEY = key;
  return { model: inject.model, injected: true };
}

/** Point Claude Code at the injected host instead of Anthropic cloud. */
export function applyClaudeInject(
  env: Record<string, string | undefined>,
  modelId: string | null | undefined,
): { model: string | null; injected: boolean } {
  const inject = decodeInjectId(modelId);
  if (!inject) return { model: modelId ?? null, injected: false };
  const host = localHost(inject.host);
  if (!host) return { model: modelId ?? null, injected: false };
  const key = hostApiKey(host, env);
  env.ANTHROPIC_BASE_URL = anthropicBaseUrl(host);
  env.ANTHROPIC_AUTH_TOKEN = key;
  env.ANTHROPIC_API_KEY = key;
  env.ANTHROPIC_MODEL = inject.model;
  return { model: inject.model, injected: true };
}
