import { createHash } from "node:crypto";
import type { ProviderAccountsView } from "../../shared/provider-accounts.ts";
import type { InstanceConfigMap } from "../contracts.ts";
import type { ModelProvider } from "../perspicax/perspicax-link.ts";
import { accountOwnedBy } from "./account-owner.ts";

export interface PersonalProviderInstance { owner: string; serverId: string; provider: ModelProvider }
interface PersonalProviderInstancesDeps {
  load(configs: InstanceConfigMap): Promise<void>;
  inUse?(id: string): boolean;
  remove(id: string): Promise<void>;
  /** #4435: the person an added account of the server's configuration belongs to. */
  accountOwner?(id: string): string | undefined;
}
/** Names and endpoints belong to one person even if two people choose the
 * same server id. Only that owner's registry entries are reconciled. */
export class PersonalProviderInstances {
  private entries = new Map<string, PersonalProviderInstance & { fingerprint: string; models: string }>();
  private queues = new Map<string, Promise<void>>();
  private readonly deps: PersonalProviderInstancesDeps;
  constructor(deps: PersonalProviderInstancesDeps) { this.deps = deps; }
  get(id: string): PersonalProviderInstance | undefined { return this.entries.get(id); }
  /** The person a personal server or an added account (#4435) belongs to;
   * undefined for the organization's. */
  ownerOf(id: string): string | undefined { return this.entries.get(id)?.owner ?? this.deps.accountOwner?.(id); }
  /** Whether `owner` sees and may use this instance: everyone the
   * organization's, a person their own personal server and added accounts. */
  visible(id: string, owner: string): boolean {
    const personal = this.entries.get(id);
    if (personal) return personal.owner === owner;
    return accountOwnedBy(this.deps.accountOwner?.(id), owner);
  }
  sync(owner: string, view: ProviderAccountsView, key: (provider: string) => Promise<string | undefined>,
    headers?: (server: ProviderAccountsView["servers"][number]) => Record<string, string>): Promise<void> {
    const before = this.queues.get(owner) ?? Promise.resolve();
    const next = before.catch(() => {}).then(async () => {
      const wanted = new Set<string>();
      for (const server of view.servers) {
        const id = `personal-${createHash("sha256").update(JSON.stringify([owner, server.instanceId])).digest("hex").slice(0, 24)}`;
        wanted.add(id);
        const provider = `compat:${server.instanceId}` as const;
        const value = await key(provider);
        const extra = headers?.(server);
        const config = { driver: "openai-compat", displayName: server.name, access: "api",
          environment: {
            ...(value ? { SAGAX_COMPAT_SERVER_API_KEY: value } : {}),
            ...(extra && Object.keys(extra).length ? { SAGAX_COMPAT_HEADERS: JSON.stringify(extra) } : {}),
          },
          config: { url: server.url, ...(server.local ? { local: true } : {}), protocol: server.protocol, apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY", allowNoKey: true, personal: true } } satisfies InstanceConfigMap[string];
        const fingerprint = createHash("sha256").update(JSON.stringify(config)).digest("hex");
        const models = JSON.stringify(server.models);
        const current = this.entries.get(id);
        // Loading replaces the live adapter. Leave a catalog-only change pending
        // until an idle sync, which will read the latest list for this owner.
        if (current?.fingerprint === fingerprint && (current.models === models || this.deps.inUse?.(id))) continue;
        if (server.models.length) Object.assign(config.config, {
          managedModels: server.models.map((model) => model.id),
          modelNames: Object.fromEntries(server.models.map((model) => [model.id, model.label])),
        });
        await this.deps.load({ [id]: config });
        this.entries.set(id, { owner, provider, serverId: server.instanceId, fingerprint, models });
      }
      for (const [id, entry] of this.entries) {
        if (entry.owner !== owner || wanted.has(id)) continue;
        await this.deps.remove(id); this.entries.delete(id);
      }
    });
    this.queues.set(owner, next);
    return next.finally(() => { if (this.queues.get(owner) === next) this.queues.delete(owner); });
  }
}
