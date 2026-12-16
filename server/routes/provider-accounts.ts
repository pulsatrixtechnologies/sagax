import type { PersonalProviderServer } from "../../shared/provider-accounts.ts";
import { isPersonalVoiceKeyProvider } from "../../shared/person-voice-keys.ts";
import { ProviderAccountsError, type ProviderAccountOwner, type ProviderAccounts } from "../engines/provider-accounts.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { providerCatalog, vendorsForKeyUse, type CatalogBotsLink, type CatalogInstance, type ProviderCatalog } from "../../shared/provider-catalog.ts";
import type { AnnouncedModels } from "../../shared/local-model-engines.ts";
import type { OllamaProbe } from "../../shared/desktop-local-models.ts";
import { azureOpenAIEndpoint } from "../../shared/azure-openai.ts";
import { PASS, type RouteHandler } from "./table.ts";

export function createProviderAccountsRoutes(deps: {
  accounts: ProviderAccounts;
  /** Undefined is solo; null is a session without a personal identity. */
  owner(auth: RequestAuth): ProviderAccountOwner | null | undefined;
  beforeChange?(): unknown;
  changed?(before: unknown, owner: ProviderAccountOwner | undefined): Promise<void>;
  listed?(view: import("../../shared/provider-accounts.ts").ProviderAccountsView, owner: ProviderAccountOwner | undefined): Promise<void>;
  /** GET /api/me/providers/catalog (#4329): the engines this caller sees
   * (the same list as GET /api/instances) and their link to their bots in
   * the xAI group's bot app. */
  catalog?: ProviderCatalogDeps;
}): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    const legacyVoice = path === "/api/me/voice-keys" || path.startsWith("/api/me/voice-keys/");
    if (!legacyVoice && path !== "/api/me/providers" && !path.startsWith("/api/me/providers/")) return PASS;
    res.setHeader("cache-control", "no-store");
    const owner = deps.owner(auth);
    if (owner === null) return json(res, 403, { error: "Sign in to manage your provider accounts." });
    const before = method === "PUT" || method === "DELETE" ? deps.beforeChange?.() : undefined;
    const changed = async <T>(work: Promise<T>): Promise<T> => {
      const value = await work;
      await deps.changed?.(before, owner);
      return value;
    };
    try {
      if (legacyVoice) {
        if (!owner) return json(res, 404, { error: "Your voice keys are managed with Providers." });
        const provider = path.slice("/api/me/voice-keys/".length);
        let view;
        if (path === "/api/me/voice-keys" && method === "GET") view = await deps.accounts.list(owner);
        else if (isPersonalVoiceKeyProvider(provider) && (method === "PUT" || method === "DELETE")) {
          const body = method === "DELETE" ? null : await readBody(req).catch(() => undefined);
          const value = method === "DELETE" ? null : (body as { key?: unknown } | undefined)?.key;
          if (value !== null && typeof value !== "string") return json(res, 400, { error: "Send { key }." });
          view = await changed(deps.accounts.setKey(owner, provider, value === null ? null : value.trim()));
        } else return PASS;
        return json(res, 200, Object.fromEntries(vendorsForKeyUse("speech").map((name) => {
          const key = view.keys.find((entry) => entry.provider === name);
          return [name, { configured: Boolean(key), last4: key?.last4 ?? null }];
        })));
      }
      if (path === "/api/me/providers/catalog" && method === "GET") {
        if (!deps.catalog) return PASS;
        return json(res, 200, await providerCatalogFor(deps.catalog, deps.accounts, owner, auth));
      }
      if (path === "/api/me/providers" && method === "GET") {
        const view = await deps.accounts.list(owner);
        await deps.listed?.(view, owner);
        return json(res, 200, view);
      }
      const key = path.match(/^\/api\/me\/providers\/keys\/([^/]+)$/);
      const server = path.match(/^\/api\/me\/providers\/servers\/([^/]+)$/);
      const id = key?.[1] ?? server?.[1];
      if (!id || (method !== "PUT" && method !== "DELETE")) return PASS;
      let decoded: string;
      try { decoded = decodeURIComponent(id); } catch { return json(res, 400, { error: "Invalid provider identifier." }); }
      const body = method === "DELETE" ? null : await readBody(req).catch(() => undefined);
      if (method === "PUT" && (!body || typeof body !== "object" || Array.isArray(body))) return json(res, 400, { error: "Send the provider account details." });
      if (key) {
        const value = method === "DELETE" ? null : (body as { key?: unknown }).key;
        if (value !== null && typeof value !== "string") return json(res, 400, { error: "Send { key }." });
        return json(res, 200, await changed(deps.accounts.setKey(owner, decoded, value === null ? null : value.trim())));
      }
      return json(res, 200, await changed(deps.accounts.setServer(owner, decoded, body as PersonalProviderServer | null)));
    } catch (error) {
      if (error instanceof ProviderAccountsError) return json(res, error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) });
      return json(res, 503, { error: "Your provider accounts are unavailable. Try again." });
    }
  };
}

/** What GET /api/me/providers/catalog reads (#4329), for its route and for
 * the "Runs with" resolver (lot 5). */
export interface ProviderCatalogDeps {
  /** GET /api/instances rows (InstanceInfo), read as CatalogInstance. */
  instances(auth: RequestAuth): Promise<readonly unknown[]>;
  botsLink?(auth: RequestAuth): CatalogBotsLink | null;
  /** The server's engine instance map (server/config.ts instanceConfigs,
   * workspace address defaults merged), to tell an Azure resource. */
  instanceConfigs?(): Readonly<Record<string, { driver: string; config?: unknown }>>;
  /** M-20261119-015: on an organization server, whether this caller's own
   * sign-in of an account is connected (the instance's own state is the
   * server's). Undefined: the instances' own state. */
  accountConnected?(auth: RequestAuth): ((instanceId: string) => boolean | undefined) | undefined;
  /** #5742: what this caller's own computer announces besides chat, null
   * while it is not connected (DesktopLocalModels.announced). */
  computer?(auth: RequestAuth): AnnouncedModels | null;
  /** D-20261215-026, LOT A: what the same existing computer model probes say
   * of Ollama on the caller's computer (DesktopLocalModels.ollama). Null: no
   * Ollama address, and no Ollama entry in the list. */
  ollama?(auth: RequestAuth): OllamaProbe | null;
  /** #5742: the voice's grant (VoiceModeDeps.orgMeansForMembers): the
   * organization's means serve a member beyond chat. */
  orgMeansForMembers?(): boolean;
  /** #5742 review 2: the voice providers no engine reads whose installation
   * key serves this caller's voice (installationVoiceKeys, the voice's own
   * per-person gate on an organization server). */
  installationKeys?(auth: RequestAuth): readonly string[];
  /** #5742 review 2: on an organization server, what pays for this caller's
   * turns on each engine (myEngineAccess `myTurns`). Undefined: solo. */
  turns?(auth: RequestAuth): ((instanceId: string) => string | undefined) | undefined;
}

/** One list by provider for this caller, for the phone, for bots and for
 * the "Runs with" resolver (#4329 lot 5): the servers' protocols come from
 * the person's accounts, never an address. `owner` undefined is solo. */
export async function providerCatalogFor(catalog: ProviderCatalogDeps, accounts: ProviderAccounts, owner: ProviderAccountOwner | undefined, auth: RequestAuth): Promise<ProviderCatalog> {
  const [instances, view] = await Promise.all([catalog.instances(auth), accounts.list(owner).catch(() => null)]);
  return providerCatalog({
    instances: instances as readonly CatalogInstance[], place: owner ? "organization" : "solo",
    servers: view?.servers.map((server) => ({
      instanceId: server.instanceId, protocol: server.protocol,
      azure: server.protocol === "openai" && azureOpenAIEndpoint(server.url) !== null,
    })) ?? [],
    azureInstances: azureAddressInstances(catalog.instanceConfigs?.() ?? {}),
    botsLink: catalog.botsLink?.(auth) ?? null,
    accountConnected: catalog.accountConnected?.(auth),
    // #5742: what the person's keys, the installation's and the computer do, and who pays
    keys: view?.keys.map((key) => key.provider) ?? [],
    installationKeys: catalog.installationKeys?.(auth) ?? [],
    computer: catalog.computer?.(auth) ?? null,
    ollama: catalog.ollama?.(auth) ?? null,
    orgMeansForMembers: catalog.orgMeansForMembers?.() === true,
    turns: catalog.turns?.(auth),
  });
}

/** The address instances whose address is an Azure resource, read as the
 * OpenAI protocol driver reads it (server/drivers/openai-compat.ts): not the
 * OpenAI catalogue instance, not an Anthropic protocol address. */
export function azureAddressInstances(configs: Readonly<Record<string, { driver: string; config?: unknown }>>): string[] {
  return Object.entries(configs).filter(([, entry]) => {
    if (entry.driver !== "openai-compat") return false;
    const config = (entry.config && typeof entry.config === "object" ? entry.config : {}) as { url?: unknown; catalog?: unknown; protocol?: unknown };
    if (config.catalog === "openai" || config.protocol === "anthropic") return false;
    return typeof config.url === "string" && azureOpenAIEndpoint(config.url) !== null;
  }).map(([id]) => id);
}
