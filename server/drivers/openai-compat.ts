import { chatResponseJson } from "./chat-response-body.ts";
// Transcript-replay driver for OpenRouter, Groq, Together, llama.cpp, and
// other endpoints that speak the OpenAI chat-completions contract.
import type { ModelCatalog, ProviderDriver } from "../contracts.ts";
import { lmStudioV1Catalog, savedLocalHost } from "./local-inject.ts";
import { discoverModelCatalog, sharedModelPort } from "../../electron/local-models.mjs";
import { fetchLocalModel } from "./local-model-fetch.ts";
import { hostOnThisNetwork, localServerAlias, normalizeEndpointBase } from "../../shared/desktop-local-models.ts";
import { publishedContextWindow, serverPropsContextWindow } from "../pages/published-context-window.ts";
import { refusedModelsStore } from "../models/refused-models.ts";
import { createOpenAIChatRuntime } from "./openai-chat.ts";
import { openAIReplacement } from "./openai-retired-models.ts";
import { anthropicTransport } from "./anthropic-compat.ts";
import { currentEnvName, readEnvName } from "../../electron/legacy-names.mjs";
import { operatorEnvKey } from "./operator-env-key.ts";
import {
  azureDeploymentLabel,
  azureDeployments,
  azureOpenAIEndpoint,
  looksLikeAzureUrl,
  type ModelListIssue,
} from "../../shared/azure-openai.ts";
import { atWorkspaceServer, stripOpenAiEndpointSuffix } from "../../shared/openai-compat-url.ts";
import { announcedModels, chatCapable, LOCAL_MODEL_STREAMS, localModelStreams, type AnnouncedModels, type LocalModelStream } from "../../shared/local-model-engines.ts";
import { announcedAudioFacts, announcedImageInput, announcedModelEffortFacts, localModelEffort, type ModelEffortFacts } from "../../shared/model-capabilities.ts";
import { NATIVE_EFFORT_LEVELS } from "../../shared/ultracode-effort.ts";
import type { EffortLevel } from "../../shared/model-selection.ts";
import { reportBackgroundError } from "../background-error.ts";

const DRIVER_KIND = "openai-compat";
/** How long a completion may stay silent: between the chunks of a streaming
 * answer, and from the request to its first byte for a hosted API. A server on
 * this network runs its own queue and a cold prompt inside
 * DEFAULT_FIRST_BYTE_TIMEOUT_MS instead, and keeps this limit from the first
 * byte of its answer onward (#5915). */
const DEFAULT_IDLE_TIMEOUT_MS = 180_000;
/** How long a server on this network may take to send the first byte of its
 * answer: its own queue and a cold prompt run inside this bound. It is long
 * enough that a turn is never cut off while the machine works, and short enough
 * that a turn nobody is watching, on a server that took the connection and
 * stays silent, ends and gives its engine slot back (#5915). */
const DEFAULT_FIRST_BYTE_TIMEOUT_MS = 900_000;
/** A wait in milliseconds read from the environment: a whole number of at least
 * a second, else the default. */
const envTimeoutMs = (raw: string | undefined, fallback: number): number => {
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1_000 && value <= 2_147_483_647 ? value : fallback;
};
const idleTimeoutMs = () => envTimeoutMs(process.env.SAGAX_OPENAI_COMPAT_IDLE_TIMEOUT_MS, DEFAULT_IDLE_TIMEOUT_MS);
const firstByteTimeoutMs = () => envTimeoutMs(process.env.SAGAX_OPENAI_COMPAT_FIRST_BYTE_TIMEOUT_MS, DEFAULT_FIRST_BYTE_TIMEOUT_MS);
/** Ollama, LM Studio or llama.cpp on this machine or a home or office network. */
export function onThisNetwork(url: string): boolean {
  let host: string;
  try { host = new URL(url).hostname; } catch { return false; }
  return hostOnThisNetwork(host);
}
const DEFAULT_MODELS: ModelCatalog = {
  default: "meta-llama/llama-3.3-70b-instruct",
  options: [
    { id: "meta-llama/llama-3.3-70b-instruct", label: "Llama 3.3 70B (OpenRouter)", custom: true },
    { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B (Groq)", custom: true },
  ],
};

const DEFAULT_KEY_ENV = "OPENAI_COMPAT_API_KEY";
/** A provider's own key (the built-in OpenAI and OpenRouter instances, and
 * a named OpenAI-compatible server added from the app, 2026-10-30). An
 * instance reading one of these never falls back to the workspace
 * OpenAI-compatible key, URL, model or routing. */
const OWN_KEY_ENVS = new Set(["SAGAX_OPENAI_API_KEY", "SAGAX_OPENROUTER_API_KEY", "SAGAX_COMPAT_SERVER_API_KEY"]);

/** OpenAI's own API, seeded until its live catalog loads. gpt-5 and gpt-5-mini
 * were shut down on 2026-12-11, so a bot created before that list loads, or
 * whose key cannot list models, starts on a model OpenAI still serves. */
const OPENAI_MODELS: ModelCatalog = {
  default: "gpt-6.2-sol",
  options: [
    { id: "gpt-6.2-sol", label: "gpt-6.2-sol" },
    { id: "gpt-6.1-terra", label: "gpt-6.1-terra" },
  ],
};

/** OpenAI's /models lists every model the key can reach: embeddings, speech,
 * images, moderation, completion-only and realtime models too. A bot's
 * engine needs a conversation model that takes tools, so only the chat and
 * reasoning families are kept (an allow list by family, never the raw
 * list): gpt-4 and later, and the o-series. Audio, realtime and speech
 * models belong to the voice settings, not to this picker. */
export function isOpenAIChatModel(id: string): boolean {
  if (!/^(?:gpt-(?:[4-9]|\d{2,})|o[1-9]\d*(?:-|$))/i.test(id)) return false;
  // chatgpt-* and o1-mini / o1-preview take no tools; gpt-4-32k and the
  // dated gpt-4-0314 / 0613 snapshots are retired completion-era models.
  if (/^o1-(?:mini|preview)\b|^gpt-4-(?:32k|0314|0613|vision)/i.test(id)) return false;
  return !/(audio|realtime|tts|transcribe|diarize|search|image|embedding|moderation|instruct|codex|computer-use|deep-research|-pro\b|whisper|dall-e|davinci|babbage|-oss\b)/i.test(id);
}

/** OpenAI's reasoning models: the o-series and gpt-5 on, except the
 * gpt-5-chat aliases. Only these take `reasoning.effort`. */
export function isOpenAIReasoningModel(id: string): boolean {
  if (/-chat\b/i.test(id)) return false;
  return /^(?:o[1-9]\d*(?:-|$)|gpt-(?:[5-9]|\d{2,}))/i.test(id);
}

/** Effort levels OpenAI's reasoning models take as `reasoning.effort`. */
const OPENAI_EFFORT_LEVELS = ["low", "medium", "high"] as const;

/** Why a GET of the endpoint's list failed, in the picker's words. */
function issueForStatus(status: number, azure: boolean): ModelListIssue | undefined {
  if (status === 401 || status === 403) return "key-refused";
  if (status === 404 || status === 400) return azure ? "azure-bad-url" : "bad-url";
  return undefined;
}

/** A local compatible list keeps its ids. A window only the native catalog
 * names is copied by matching the model. A window the row already published
 * stays, and a native catalog that does not answer leaves the list as it was. */
async function fillNativeCatalogWindows(
  options: ModelCatalog["options"],
  apiUrl: string,
  headers: Record<string, string>,
  getModels: (url: string, init: RequestInit) => Promise<Response>,
): Promise<void> {
  if (!options.some((option) => !option.contextWindow)) return;
  let origin: string;
  try { origin = new URL(apiUrl).origin; } catch { return; }
  try {
    const response = await getModels(`${origin}/api/v1/models`, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return discardCatalog(response);
    const native = lmStudioV1Catalog(await chatResponseJson(response));
    if (!native) return;
    for (let index = 0; index < options.length; index += 1) {
      const option = options[index]!;
      if (option.contextWindow) continue;
      const window = native.windows.get(option.id);
      if (window) options[index] = { ...option, contextWindow: window };
    }
  } catch {
    // The compatible list stands. The published window and the server properties stay the fallback.
  }
}

/** A fetch that never reached the host: a name that does not resolve is a
 * wrong address, anything else is the network. */
function issueForError(error: unknown, azure: boolean): ModelListIssue {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  if (code === "ENOTFOUND" || code === "EAI_NONAME") return azure ? "azure-bad-url" : "bad-url";
  return "unreachable";
}

export interface OpenAICompatConfig {
  tools?: boolean;
  url: string;
  /** Where the key comes from; see OWN_KEY_ENVS. */
  apiKeyEnv: string;
  /** "openai": seed and filter the catalog for OpenAI's own API. */
  catalog?: "openai";
  key?: string;
  localEndpoint?: string;
  local?: boolean;
  model?: string;
  provider?: string;
  managedModels?: string[];
  protocol?: "openai" | "anthropic";
  allowNoKey?: boolean;
  personal?: boolean;
  modelNames?: Record<string, string>;
}

function isOpenRouterUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "openrouter.ai" || host.endsWith(".openrouter.ai");
  } catch {
    return false;
  }
}

function decodeConfig(raw: unknown): OpenAICompatConfig {
  const config = { ...((raw ?? {}) as Record<string, unknown>) };
  if (config.local !== undefined && typeof config.local !== "boolean") throw new Error("local must be a boolean");
  const localEndpoint = localServerAlias(config);
  // A variable saved under its old name (OMB_OPENAI_API_KEY) reads as the new one.
  if (typeof config.apiKeyEnv === "string") config.apiKeyEnv = currentEnvName(config.apiKeyEnv);
  if (config.tools !== undefined && typeof config.tools !== "boolean") throw new Error("tools must be a boolean");
  if (config.protocol !== undefined && config.protocol !== "openai" && config.protocol !== "anthropic") throw new Error("Invalid API protocol.");
  if (config.managedModels !== undefined && (!Array.isArray(config.managedModels) || !config.managedModels.length || config.managedModels.some(model => typeof model !== "string" || !model.trim()))) throw new Error("Invalid managed models.");
  const ownKey = typeof config.apiKeyEnv === "string" && OWN_KEY_ENVS.has(config.apiKeyEnv);
  if (config.catalog !== undefined && config.catalog !== "openai") throw new Error("catalog must be \"openai\"");
  // Workspace defaults belong to the shared OpenAI-compatible connection only:
  // a server added at its own address serves its own models, not the pinned one.
  const envUrl = ownKey ? undefined : process.env.OPENAI_COMPAT_URL;
  const inherits = !ownKey && atWorkspaceServer(config.url, envUrl);
  return {
    ...(config.tools !== undefined ? { tools: config.tools as boolean } : {}),
    ...(config.protocol === "anthropic" ? { protocol: "anthropic" as const } : {}),
    ...(config.allowNoKey === true ? { allowNoKey: true } : {}),
    ...(config.personal === true ? { personal: true } : {}),
    ...(config.modelNames && typeof config.modelNames === "object" ? { modelNames: Object.fromEntries(Object.entries(config.modelNames).filter((entry): entry is [string, string] => typeof entry[1] === "string")) } : {}),
    ...(config.managedModels ? { managedModels: config.managedModels as string[] } : {}),
    // Call-time strip: a saved ".../v1/chat/completions" must not become
    // ".../chat/completions/chat/completions" (#2022).
    url: stripOpenAiEndpointSuffix(
      typeof config.url === "string" && config.url ? config.url : envUrl || "https://openrouter.ai/api/v1",
    ),
    apiKeyEnv: typeof config.apiKeyEnv === "string" && config.apiKeyEnv
      ? config.apiKeyEnv
      : DEFAULT_KEY_ENV,
    ...(config.catalog === "openai" ? { catalog: "openai" as const } : {}),
    ...(config.local === true ? { local: true } : {}),
    ...(localEndpoint ? { localEndpoint } : {}),
    key: typeof config.key === "string" && config.key ? config.key : undefined,
    model: typeof config.model === "string" && config.model
      ? config.model
      : inherits ? process.env.OPENAI_COMPAT_MODEL || undefined : undefined,
    // An explicit empty override disables inherited routing for an isolated
    // connection (CLI setup uses this). Absent still inherits the global pin,
    // at the workspace server's address only.
    provider: typeof config.provider === "string"
      ? config.provider || undefined
      : inherits ? process.env.OPENAI_COMPAT_PROVIDER || undefined : undefined,
  };
}

/** A connection saved on a model OpenAI has shut down starts on the replacement, at OpenAI's own address only. */
function withLiveModel(config: OpenAICompatConfig): OpenAICompatConfig {
  if (config.catalog !== "openai" || !config.model) return config;
  const replacement = openAIReplacement(config.url, config.model);
  return replacement ? { ...config, model: replacement } : config;
}

export const OpenAICompatDriver: ProviderDriver<OpenAICompatConfig> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "Other (OpenAI-compatible)",
    supportsMultipleInstances: true,
    access: "api",
  },
  models: DEFAULT_MODELS,
  // Nothing to install: the key and base URL are saved in the app. The old
  // descriptor offered a config.json sentence as an "Open install in
  // Terminal" command.
  install: {
    docsUrl: "https://openrouter.ai/keys",
    settings: "connections",
    signInCommand: "Save an OpenAI-compatible API key in Settings → API keys, or set OPENAI_COMPAT_API_KEY on the server.",
  },
  decodeConfig,
  defaultConfig: () => decodeConfig({}),

  async create(input) {
    const config = withLiveModel(input.config);
    // An instance that names its own key variable reads only that one: the
    // workspace key (OPENAI_COMPAT_API_KEY) belongs to the workspace's
    // endpoint and must not reach this instance's host.
    const encoded = config.personal && !config.localEndpoint && input.environment.SAGAX_COMPAT_HEADERS;
    const extra: Record<string, string> = encoded ? JSON.parse(encoded) : {};
    const ownKeyVariable = config.apiKeyEnv !== DEFAULT_KEY_ENV;
    const aliasKey = () => {
      const host = config.localEndpoint && savedLocalHost(config.localEndpoint);
      if (!host || host.baseUrl !== normalizeEndpointBase(config.url, true)?.replace("http://localhost:", "http://127.0.0.1:")) return "";
      return host.apiKey || "local";
    };
    const apiKey = config.localEndpoint ? "" :
      config.key ??
      readEnvName(config.apiKeyEnv, input.environment) ??
      (ownKeyVariable ? undefined : input.environment[DEFAULT_KEY_ENV]) ??
      operatorEnvKey(config.apiKeyEnv) ??
      (ownKeyVariable ? undefined : operatorEnvKey(DEFAULT_KEY_ENV)) ??
      "";
    // The default key and the built-in providers' keys are saved in
    // Settings → API keys; any other variable is configured where it was written.
    const missingKey = !ownKeyVariable || OWN_KEY_ENVS.has(config.apiKeyEnv)
      ? "No API key — open Settings → API keys."
      : `no API key — set ${config.apiKeyEnv} or add it to the instance config`;
    const openai = config.catalog === "openai";
    // Azure AI Foundry / Azure OpenAI, whether picked as such or pasted in
    // "Other (OpenAI-compatible)": its v1 base, its `api-key` header, its
    // deployments as the list (shared/azure-openai.ts).
    const azure = openai || config.protocol === "anthropic" ? null : azureOpenAIEndpoint(config.url);
    const azureWrongUrl = !openai && !azure && looksLikeAzureUrl(config.url);
    const apiUrl = azure ? azure.v1 : config.url;
    /** Deployment name → the model under it, when Azure names it. */
    const deployedModel = new Map<string, string>();
    const underlying = (id: string) => deployedModel.get(id) ?? id;
    let issue: ModelListIssue | undefined = azureWrongUrl ? "azure-bad-url" : undefined;
    /** #5742: what the server's own list announces besides chat (its image
     * and voice models), kept apart from the chat list. */
    let announced: AnnouncedModels = {};
    /** The sockets its hearing and its speaking model announce, by use
     * (shared/local-model-engines.ts LOCAL_MODEL_STREAMS). */
    let streams: Partial<Record<keyof typeof LOCAL_MODEL_STREAMS, LocalModelStream[]>> = {};
    /** The reasoning efforts the server's own list announces per model (its
     * row's `reasoning.efforts`): what Effort offers for that model, and the
     * only case where a request names an effort to this server, since a
     * strict server refuses a field it does not know. OpenAI and Azure keep
     * their own table; the Anthropic transport carries no such field. */
    const announcedEfforts = new Map<string, ModelEffortFacts & { effortLevels: readonly EffortLevel[] }>();
    /** What each listed model's row says about pictures; a model it says nothing about is absent. */
    let imageInputs = new Map<string, boolean>();
    let audioInputs = new Map<string, boolean>();
    const readsAnnouncedEfforts = !openai && !azure && config.protocol !== "anthropic";
    let syncEffortLevels = (): void => {};
    /** Models OpenAI refused for a conversation (openai-chat.ts): they leave
     * the catalog, so neither the picker nor Auto offers them again. Loaded
     * from the durable store (#1696) so a restart does not retry them. */
    const refused = new Set(refusedModelsStore().refused(input.instanceId));
    const withEffort = (option: ModelCatalog["options"][number]) => openai || azure
      ? { ...option, effortLevels: isOpenAIReasoningModel(underlying(option.id)) ? [...OPENAI_EFFORT_LEVELS] : [] }
      : option;
    // D-20261119-027: a server on this network is local. Modes and the default
    // engine pick never choose its rows; they stay in All models for a hand pick.
    const localNetwork = config.local === true || onThisNetwork(config.url);
    // An address-based server owns its rows even on loopback. The picker
    // reserves `local` for models routed through an inject host or desktop bridge.
    const localRow = localNetwork ? { localNetwork: true as const, custom: true as const } : {};
    /** The seeded rows carry the mark too: until the first `/models` read
     * succeeds, and forever if it never does, a server on this network must not
     * become the automatic default nor heal a bot onto itself. */
    const withNetworkMark = (seed: ModelCatalog): ModelCatalog => localNetwork
      ? { ...seed, options: seed.options.map((option) => ({ ...option, ...localRow })) }
      : seed;
    // An Azure resource runs only its own deployments: nothing is seeded,
    // the deployment typed by hand (config.model) aside.
    const seeded = withNetworkMark(config.personal ? { default: "", options: [] } : openai ? { ...OPENAI_MODELS, options: OPENAI_MODELS.options.map(withEffort) }
      : azure || azureWrongUrl ? { default: "", options: [] }
      : DEFAULT_MODELS);
    let catalog: ModelCatalog = config.managedModels
      ? { default: config.managedModels[0], options: config.managedModels.map(id => ({ id, label: id, ...localRow })) }
      : config.model
      ? {
          default: config.model,
          options: seeded.options.some((model) => model.id === config.model)
            ? seeded.options
            // A deployment typed by hand is the resource's own, not a
            // custom model: an organization server lists it to its members.
            // On this network it carries the same mark (D-20261119-027).
            : [{ id: config.model, label: config.model, ...(azure ? {} : { custom: true }), ...localRow }, ...seeded.options],
        }
      : seeded;

    const azureHeaders = (key: string) => ({ "api-key": key });
    const fetchDeployments = async () => {
      if (!azure) return;
      try {
        const response = await fetch(azure.deployments, {
          headers: { ...extra, ...azureHeaders(apiKey) },
          signal: AbortSignal.timeout(8_000),
          redirect: "manual",
        });
        if (!response.ok) {
          discardCatalog(response);
          issue = issueForStatus(response.status, true) ?? "unreachable";
          return;
        }
        const deployments = azureDeployments(await chatResponseJson(response));
        if (!deployments.length) {
          issue = "azure-no-deployments";
          return;
        }
        issue = undefined;
        deployedModel.clear();
        for (const deployment of deployments) if (deployment.model) deployedModel.set(deployment.id, deployment.model);
        // The resource's own list: not custom, so an organization server
        // offers it to its members and Auto can pick from it.
        const options: ModelCatalog["options"] = deployments.map((deployment) => withEffort({
          id: deployment.id,
          label: azureDeploymentLabel(deployment),
        }));
        if (config.model && !options.some((model) => model.id === config.model)) {
          options.unshift(withEffort({ id: config.model, label: config.model }));
        }
        catalog = { default: config.model ?? options[0]!.id, options };
      } catch (error) {
        issue = issueForError(error, true);
      }
    };

    const currentKey = config.localEndpoint ? aliasKey : () => apiKey;
    const sharedPort = localNetwork && sharedModelPort(config.url);
    const getModels = async (url: string, init: RequestInit) => {
      const send: typeof fetch = config.localEndpoint ? (input, options) => fetchLocalModel(String(input), options ?? {}) : fetch;
      if (sharedPort) return (await discoverModelCatalog(config.url, send, init)).response;
      return send(url, init);
    };
    const modelsHeaders = (): Record<string, string> => {
      const apiKey = currentKey();
      return config.protocol === "anthropic"
        ? { ...extra, ...(apiKey ? { "x-api-key": apiKey } : {}), "anthropic-version": "2023-06-01" }
        : { ...extra, ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) };
    };
    /** #5935: a server on this network with a typed model list still probes
     * /models so Providers can say Not responding; the typed list stays.
     * A server that answers at all answers: most local servers serve no
     * /models route (a 404 or 405) and a 500 still answers, so only 401 and
     * 403 say anything here, and they say the key is refused. Nothing but a
     * fetch that never reached the host (below) is Not responding. */
    const probeReachability = async () => {
      try {
        const response = await getModels(`${config.url}/models`, {
          headers: modelsHeaders(),
          redirect: "error",
          signal: AbortSignal.timeout(8_000),
        });
        discardCatalog(response);
        issue = response.status === 401 || response.status === 403 ? "key-refused" : undefined;
      } catch (error) {
        issue = issueForError(error, false);
      }
    };
    const fetchModels = async () => {
      if (config.managedModels) {
        if (localNetwork && (currentKey() || config.allowNoKey)) await probeReachability();
        return;
      }
      if (!currentKey() && !config.allowNoKey) return;
      if (azureWrongUrl) return;
      if (azure) return fetchDeployments();
      try {
        const response = await getModels(`${config.url}/models`, {
          headers: modelsHeaders(),
          redirect: "error",
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) {
          discardCatalog(response);
          // #5935: any answer means the host is up, so this read never says
          // Not responding: 401 and 403 the key, 404 and 400 the URL, and
          // every other status leaves the last catalog and its state alone.
          issue = issueForStatus(response.status, false);
          return;
        }
        type Row = { id?: unknown; name?: unknown; created?: unknown; endpoints?: unknown; ready?: unknown; owned_by?: unknown; input_modalities?: unknown };
        const json = await chatResponseJson(response) as { data?: Row[]; models?: Row[] } | Row[];
        let rows = Array.isArray(json) ? json : Array.isArray(json.data) ? json.data : [];
        // A private Cohere deployment lists `{ models: [{ name, endpoints }] }`
        // on /v1/models (#2054): the name is the id, chat rows only.
        if (!Array.isArray(json) && !Array.isArray(json.data) && Array.isArray(json.models)) {
          rows = json.models
            .filter((row) => !Array.isArray(row.endpoints) || row.endpoints.includes("chat"))
            .map((row) => (typeof row.id === "string" ? row : { ...row, id: row.name }));
        }
        // A local gateway also lists image and voice models, tagged by
        // `capabilities`: they are said by use (#5742), the chat list keeps
        // chat models only (a row that announces nothing stays).
        const ready = rows.filter((row) => row.ready !== false);
        announced = announcedModels(ready);
        streams = {};
        for (const use of Object.keys(LOCAL_MODEL_STREAMS) as (keyof typeof LOCAL_MODEL_STREAMS)[]) streams[use] = localModelStreams(ready.find((row) => row.id === announced[use]?.[0]), use);
        rows = rows.filter((row) => chatCapable(row));
        // OpenAI lists its catalog unordered and mixed with non-chat models:
        // keep chat models, newest first.
        if (config.catalog === "openai") {
          rows = rows
            .filter((row) => typeof row.id === "string" && isOpenAIChatModel(row.id))
            .sort((a, b) => (typeof b.created === "number" ? b.created : 0) - (typeof a.created === "number" ? a.created : 0));
        }
        const seen = new Set<string>();
        const options: ModelCatalog["options"] = [];
        announcedEfforts.clear();
        const listedImageInputs = new Map<string, boolean>();
        const listedAudioInputs = new Map<string, boolean>();
        for (const row of rows) {
          const id = typeof row.id === "string" ? row.id : "";
          if (!id || seen.has(id)) continue;
          seen.add(id);
          // some servers list the input kinds on the row itself, outside `architecture`.
          // An empty list there announces nothing, as announcedAudioFacts reads an empty
          // list: the model keeps the picture it was sent before the root was read.
          const rootInputs = Array.isArray(row.input_modalities) ? row.input_modalities : undefined;
          const sees = announcedImageInput(row) ?? (rootInputs?.length ? announcedImageInput({ architecture: row }) : undefined);
          if (sees !== undefined) listedImageInputs.set(id, sees);
          const audio = announcedAudioFacts(row);
          if (audio.listens !== undefined) listedAudioInputs.set(id, audio.listens);
          const published = publishedContextWindow(row);
          const efforts = readsAnnouncedEfforts ? (localNetwork ? localModelEffort(row) : announcedModelEffortFacts(row)) : {};
          if (efforts.effortLevels?.length) announcedEfforts.set(id, { ...efforts, effortLevels: efforts.effortLevels });
          options.push(withEffort({
            id,
            label: typeof row.name === "string" && row.name.trim() ? row.name : id,
            // #10557: a listed text-only model is never offered nor kept as the photo model
            ...(sees === false ? { images: false } : {}),
            // The endpoint's own window wins over the hardcoded table.
            ...(published ? { contextWindow: published } : {}),
            ...(announcedEfforts.has(id) ? { effortLevels: [...efforts.effortLevels!], ...(efforts.defaultEffort ? { defaultEffort: efforts.defaultEffort } : {}) } : {}),
            // A server on this network is marked for what it is (custom, never
            // a mode's pick). A provider's own cloud catalog stays official.
            ...(localNetwork ? localRow : config.catalog === "openai" || config.personal ? {} : { custom: true }),
          }));
        }
        if (localNetwork && !sharedPort && !openai && !azure && config.protocol !== "anthropic") {
          await fillNativeCatalogWindows(options, config.url, modelsHeaders(), getModels);
        }
        // #6574: a llama.cpp build that lists no window for its one model says it in its properties.
        if (!config.localEndpoint && localNetwork && options.length === 1 && !options[0]!.contextWindow) {
          const window = await serverPropsContextWindow(config.url, sharedPort ? {} : modelsHeaders());
          if (window) options[0] = { ...options[0]!, contextWindow: window };
        }
        // A successful image-only or speech-only catalog also recovers from an outage.
        issue = undefined;
        syncEffortLevels();
        if (!options.length) return;
        imageInputs = listedImageInputs;
        audioInputs = listedAudioInputs;
        if (config.model && !options.some((model) => model.id === config.model)) {
          // upstream #8241: a llama.cpp server that runs one model answers any name with it, at that model's window.
          const window = rows.length === 1 && rows[0]!.owned_by === "llamacpp" ? options[0]!.contextWindow : undefined;
          options.unshift({ id: config.model, label: config.model, ...(window ? { contextWindow: window } : {}), custom: true, ...localRow });
        }
        catalog = { default: config.model ?? options[0].id, options };
      } catch (error) {
        // Catalog refresh is opportunistic; keep the seeded options.
        issue = issueForError(error, false);
      }
    };
    if (currentKey() || config.allowNoKey) void fetchModels().catch(reportBackgroundError);
    const listed = (): ModelCatalog => {
      if (!refused.size) return catalog;
      // Empty is fine: Auto and the host move to another engine (#1696).
      const options = catalog.options.filter((option) => !refused.has(option.id));
      return {
        ...catalog,
        default: options.some((option) => option.id === catalog.default) ? catalog.default : options[0]?.id ?? catalog.default,
        options,
      };
    };
    const models = (): ModelCatalog => {
      const current = listed();
      return {
        ...current, ...(issue ? { issue } : {}), ...(Object.keys(announced).length ? { uses: announced } : {}),
        options: current.options.map((option) => ({
          ...option, label: config.modelNames?.[option.id] || option.label,
          // Once one model announces its efforts, a model that announces none takes none.
          ...(announcedEfforts.size && !option.effortLevels ? { effortLevels: [] } : {}),
        })),
      };
    };

    const runtime = createOpenAIChatRuntime({
      input,
      driverKind: DRIVER_KIND,
      apiKey: config.localEndpoint ? aliasKey : apiKey,
      apiUrl,
      ...(sharedPort ? { fetchCatalog: getModels } : {}),
      allowNoKey: config.allowNoKey,
      ...(config.allowNoKey ? { authHeaders: (key: string): Record<string, string> => key ? (azure ? azureHeaders(key) : { authorization: `Bearer ${key}` }) : {} } : {}),
      ...(config.protocol === "anthropic" ? { chatRequest: anthropicTransport(apiUrl, fetch, extra) } : {}),
      ...(azure ? { authHeaders: azureHeaders } : {}),
      ...(encoded ? { requestHeaders: extra } : {}),
      tools: config.tools,
      nudgeAnnouncedAction: true,
      computerUse: true,
      // #1975: honour warmOnly so POST /api/bots/:id/warm mounts MCP ahead
      // of the first HTTP turn (same path CLI engines already use).
      warmSession: true,
      models,
      refreshModels: fetchModels,
      // upstream #8158: a model its listing says reads text only gets the
      // picture as a note; one the listing says nothing about still gets it.
      imageInput: (model: string) => imageInputs.get(model) ?? true,
      // ENG-07: only a model whose listing says it listens receives the
      // recording; one that says nothing keeps the transcript it had.
      ...(config.protocol === "anthropic" ? {} : { audioInput: (model: string) => audioInputs.get(model) ?? false }),
      // OpenAI's own API: /responses, where its newer models take tools
      // with reasoning, and a model it refuses gives way to another one.
      ...(openai ? {
        responsesApi: () => true,
        reasoningModel: isOpenAIReasoningModel,
        effortLevels: OPENAI_EFFORT_LEVELS,
        modelFallback: true,
        onModelUnsupported: (model: string) => {
          refused.add(model);
          refusedModelsStore().remember(input.instanceId, model);
        },
      } : {}),
      // Azure serves /responses for the OpenAI models it deploys (#1688);
      // any other deployment, or one /responses refuses, uses chat
      // completions. The deployment's model decides, not its free name.
      ...(azure ? {
        responsesApi: (model: string) => isOpenAIChatModel(underlying(model)),
        reasoningModel: (model: string) => isOpenAIReasoningModel(underlying(model)),
        effortLevels: OPENAI_EFFORT_LEVELS,
      } : {}),
      ...(readsAnnouncedEfforts ? {
        chatEffortBody: (model: string, effort: EffortLevel | undefined) =>
          effort && announcedEfforts.get(model)?.effortLevels.includes(effort) ? { reasoning_effort: effort } : {},
        modelEffort: (model: string) => announcedEfforts.get(model),
      } : {}),
      requestBody: (model, messages, stream) => ({
        model,
        messages,
        stream,
        stream_options: stream ? { include_usage: true } : undefined,
        ...(!azure && config.provider && isOpenRouterUrl(config.url)
          ? { provider: { order: [config.provider], allow_fallbacks: false } }
          : {}),
      }),
      httpErrorLabel: "upstream",
      missingKeyError: missingKey,
      unavailableReason: missingKey,
      timeoutMs: idleTimeoutMs(),
      // 2026-11-06: a local server whose chat template does not match the
      // model writes its end marker ("<|eos|>") as text; a local model's
      // reply ends on it (`stop`, at most four on the wire, #5932:
      // openai-chat-completion.ts).
      ...(localNetwork ? { localModel: true, localFirstByteTimeoutMs: firstByteTimeoutMs() } : {}),
      reasoning: true,
      billing: "metered",
      includeUsageInCompleted: true,
      nativeLog: {
        source: "openai-compat.chat.completions",
        // Tool names are the answer to "did the harness send them?" — the
        // LiteLLM/proxy hop after this point is what drops tools silently,
        // and until now the tee held no record either side could compare.
        outgoing: (_turn, messages, model, tools) => ({
          model,
          messageCount: messages.length,
          tools: tools.map(tool => tool.function.name),
        }),
        incoming: ({ text, reasoning, usage }) => ({
          textLength: text.length,
          reasoningLength: reasoning.length,
          usage,
        }),
      },
    });
    // The Effort menu and a turn's effort read the engine's levels: here they
    // are the ones the server's models announce, and none until one does.
    syncEffortLevels = () => {
      const levels = NATIVE_EFFORT_LEVELS.filter((level) => [...announcedEfforts.values()].some((facts) => facts.effortLevels.includes(level)));
      if (levels.length) runtime.adapter.capabilities.effortLevels = levels;
      else if (readsAnnouncedEfforts) delete runtime.adapter.capabilities.effortLevels;
    };
    syncEffortLevels();
    if (!config.localEndpoint && !openai && !azure && config.protocol !== "anthropic") {
      runtime.mediaEndpoint = (use) => {
        const model = announced[use]?.[0];
        if (!model || issue) return undefined;
        const words = use === "speech" || use === "transcription" ? streams[use] : undefined;
        return { baseUrl: apiUrl, model, ...(apiKey ? { key: apiKey } : {}), ...(words?.length ? { streams: words } : {}) };
      };
      // D-20261207-027: a call's brain asks a server on this network directly
      if (localNetwork) runtime.localChatEndpoint = () => (issue ? undefined : { baseUrl: apiUrl, ...(apiKey ? { key: apiKey } : {}) });
    }
    return runtime;
  },
};

function discardCatalog(response: Response): void {
  void response.body?.cancel().catch(() => {});
}
