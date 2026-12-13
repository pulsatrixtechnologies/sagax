import { providerCatalog, providersFor, type CatalogInstance, type ConnectionPayer } from "../../shared/provider-catalog.ts";
import type { AnnouncedModels, LocalModelStream } from "../../shared/local-model-engines.ts";
import { desktopModelApiKey, withDesktopModelPerson } from "../desktop/desktop-model-grant.ts";
import type { DeviceAskContext } from "../desktop/desktop-bridge.ts";
import type { ProviderInstance } from "../contracts.ts";
import type { OwnModelServer } from "../pi-own-model-servers.ts";
import { readLocalSpeech } from "../tts/local-speech-catalog.ts";

export type MediaUse = keyof AnnouncedModels;
export interface MediaProviderSource {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  /** A computer's key is a grant issued when the key is first read, which is
   * when the source is tried: resolving sources issues none. */
  key?: string;
  payer: ConnectionPayer;
  /** The source says it retouches an image. Absent: generation only. */
  edits?: boolean;
  /** The sockets the source's hearing or speaking model announces (the
   * words while a person speaks, the voice while the text is written), the
   * preferred first. Absent: one recording, or one sentence, per request. */
  streams?: readonly LocalModelStream[];
}

/** Holders whose key is a grant not issued yet. */
const unissued = new WeakSet<object>();

function lazyKey<T extends object>(target: T, issue: () => string | undefined): T & { key?: string } {
  let key: string | undefined;
  unissued.add(target);
  return Object.defineProperty(target, "key", {
    enumerable: true, configurable: true,
    get: () => {
      if (unissued.delete(target)) key = issue();
      return key;
    },
  }) as T & { key?: string };
}

/** Give `target` the key of `source` without reading it: a computer's key
 * stays unissued until whoever holds `target` tries it. */
export function carryKey<T extends object>(target: T, source: { key?: string }): T & { key?: string } {
  if (unissued.has(source)) return lazyKey(target, () => source.key);
  if (source.key) (target as { key?: string }).key = source.key;
  return target;
}

/** The key of `holder` if it was issued, never issuing one: what an error
 * message may have to hide. */
export function issuedKey(holder: { key?: string }): string {
  return unissued.has(holder) ? "" : holder.key ?? "";
}

export interface MediaSourceOptions {
  list?: boolean;
  /** The person's selection, when serving a request instead of listing all sources. */
  provider?: string;
  /** When it aborts, a declared speech server that has not answered yet is
   * left out; every other source is kept. */
  signal?: AbortSignal;
}

interface MediaSourceDeps {
  organization: boolean;
  instances(person: string | null, use: MediaUse): readonly CatalogInstance[];
  computer(person: string | null): Array<{ baseUrl: string; uses: AnnouncedModels; desktopId?: string }>;
  server(id: string): Pick<ProviderInstance, "mediaEndpoint"> | null;
  orgMeansForMembers(): boolean;
  ownSpeechServers?(person: string | null): readonly OwnModelServer[];
}

/** A computer's media grant is issued when its source is tried and lives an
 * hour past its last use (a call's voice keeps it alive), not a turn's six
 * hours, so it never crowds out a long local chat turn's grant. */
const MEDIA_GRANT_MS = 60 * 60 * 1000;

/** Resolve private transports only for the connections the person's provider
 * catalog offers. The returned bearer is for the requester even when somebody
 * else shared the computer. No transport or credential is sent to a client.
 * A computer's grant is issued when its source is tried, one per source
 * tried, never one per reachable computer. `list`: a status read that only
 * names the sources without issuing a computer grant. */
export function createMediaSourcesFor(deps: MediaSourceDeps) {
  async function ownSpeechSources(person: string | null, options: MediaSourceOptions): Promise<MediaProviderSource[]> {
    const servers = deps.ownSpeechServers?.(person) ?? [];
    const matching = options.provider ? servers.filter((server) => options.provider === `server:${server.id}`) : servers;
    const sources = await Promise.all(matching.map(async ({ id, name, url, key }): Promise<MediaProviderSource | undefined> => {
      const baseUrl = url.replace(/\/+$/, "");
      const speech = await readLocalSpeech(baseUrl, key, undefined, options.signal).catch(() => undefined);
      if (speech) return { id: `server:${id}`, label: name, baseUrl, ...speech, payer: "me", ...(key && !options.list ? { key } : {}) };
    }));
    return sources.filter((source) => source !== undefined);
  }

  return async (person: string | null, use: MediaUse, context?: DeviceAskContext, options: MediaSourceOptions = {}): Promise<MediaProviderSource[]> => {
    if (deps.organization && !person) return [];
    const instances = deps.instances(person, use);
    const computers = deps.computer(person).filter((endpoint) => endpoint.uses[use]?.length);
    const catalog = providerCatalog({
      instances, place: deps.organization ? "organization" : "solo",
      orgMeansForMembers: deps.orgMeansForMembers(),
      computer: computers.length ? { [use]: computers.flatMap((endpoint) => endpoint.uses[use]!) } : null,
    });
    const sources: MediaProviderSource[] = [];
    for (const provider of providersFor(catalog, use)) {
      if (provider.kind === "computer" && computers.length) {
        for (const endpoint of computers) {
          const source: MediaProviderSource = { id: provider.id, label: provider.label, baseUrl: endpoint.baseUrl, model: endpoint.uses[use]![0]!, payer: "computer" };
          sources.push(options.list ? source : lazyKey(source, () => withDesktopModelPerson(person, desktopModelApiKey, endpoint.desktopId, context, MEDIA_GRANT_MS)));
        }
      } else if (provider.kind === "server") {
        for (const connection of provider.connections) {
          if (connection.state !== "connected" || !connection.uses?.includes(use) || !connection.instanceId || !connection.payer) continue;
          const endpoint = deps.server(connection.instanceId)?.mediaEndpoint?.(use);
          if (endpoint) sources.push({ ...endpoint, id: provider.id, label: provider.label, payer: connection.payer });
        }
      }
    }
    if (use === "speech") sources.push(...await ownSpeechSources(person, options));
    return sources;
  };
}
