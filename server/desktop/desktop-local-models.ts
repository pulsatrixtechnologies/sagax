// Desktop publications stay on the bridge. A solo installation also probes
// saved endpoints itself. Both transports use the same model capabilities.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { join } from "node:path";

import { COMPUTER_REFUSED_KEY, isDesktopHostId, isOllamaEndpoint, LOOPBACK_PROBE_STATUSES, normalizeEndpointBase, normalizeLoopbackBase, SEED_ENDPOINTS, type LoopbackEndpoint, type LoopbackProbe, type LoopbackProbeStatus, type OllamaProbe } from "../../shared/desktop-local-models.ts";
import { localModelLabels, localModelModalities, localModelUnavailable, withServerHints, type AnnouncedModels } from "../../shared/local-model-engines.ts";
import { writeFileAtomic } from "../atomic.ts";
import { desktopModelGrant, deviceAskContext } from "./desktop-model-grant.ts";
import { jsonObject, readLimited, requestedModel, safeType, tokenFrom } from "./desktop-proxy-request.ts";
import { DesktopChatStream } from "./desktop-chat-stream.ts";
import { LOCAL_MEDIA_HTTP_PATHS, LOCAL_MODEL_CHAT_PATHS, type DesktopBridgeOperation, type DesktopChatUpdates, type DeviceAskContext } from "./desktop-bridge.ts";
import type { LocalReach } from "../../shared/send-state.ts";
import {
  decodeInjectId,
  encodeInjectId,
  isDesktopInjectModel,
  ownInjectHostId,
  removeDesktopInjectHost,
  upsertDesktopInjectHost,
  type InjectedModel,
} from "../drivers/local-inject.ts";
import { reportBackgroundError } from "../background-error.ts";
import { LOCAL_MODEL_JSON_BYTES, isLocalModelChat } from "../../electron/local-models.mjs";
import { chatModels, cleanLabel, parseDetails, readyMedia, usableModel, type PublishedEndpoint } from "./local-model-catalog.ts";
import { mergeCatalogs, SoloLocalModels } from "./solo-local-models.ts";
import type { LocalModelEndpointKeys } from "./local-model-endpoint-keys.ts";
import { DESKTOP_CHAT_INPUT_BYTES, DESKTOP_MODEL_TOO_LARGE, fitDesktopChatBody } from "./desktop-chat-body.ts";
import { personWord, type PersonLanguage } from "../people/person-words.ts";

export { DESKTOP_MODEL_TOO_LARGE };

export const DESKTOP_MODEL_UNAVAILABLE = "This local model is unavailable. The computer is offline, or it is not shared with you.";
export const DESKTOP_MODEL_WRONG_ENGINE = "This engine cannot run a model from your computer. Pick it on pi, Codex, Grok or another engine that takes an OpenAI-compatible endpoint.";
export const DESKTOP_MODEL_NO_ANTHROPIC = "This local server did not answer the Anthropic protocol (/v1/messages) at its last check, so Claude Code cannot use it. If it is busy, try again in a moment; otherwise pick this model on an engine that takes an OpenAI-compatible endpoint.";
/** The proxy's answer to a request outside its allowlist. The engine shows it
 * as is ("API Error: 400 ..."), so it says what happened and what to do. */
/** M-20261123-040: the computer's own server did not finish its answer in the
 * time the bridge gives one request. Said only once that time really ran out
 * (COMPLETION_SECONDS): a request stopped earlier gives the computer's own words. */
export const DESKTOP_MODEL_TIMED_OUT = "The local model on your computer did not finish its answer in 10 minutes, so this request was stopped. Ask for a shorter answer, lower the reasoning effort, or try again.";
/** One chat completion's time on the person's computer: the desktop bridge's own ceiling (electron/local-models.mjs). */
const COMPLETION_SECONDS = 600;
const MAX_RECIPIENTS = 200;
const RECIPIENT_ID = /^[^\s\p{Cc}]{1,120}$/u;
export const DESKTOP_MODEL_REFUSED = "Sagax did not forward this request to the local model on your computer: the engine asked for an address Sagax does not allow. Update Sagax on your computer and on the organization server, then try again.";
const INVALID_BASE = "Use http://127.0.0.1 or http://localhost, and a path ending in /v1.";
const INVALID_SOLO = "Use http://127.0.0.1, http://localhost, or an address on this network, and a path ending in /v1.";
const RESPONSE_CAP = 1_500_000;
/** A transcription's audio, sent whole: the desktop's own cap for that body
 * (MULTIPART_CAP in electron/local-models.mjs), which is what the bridge
 * protocol lets through in base64 (3 MB of audio, 4 MB of base64). */
const MULTIPART_REQUEST_CAP = 3_000_000;
/** A multipart body's type, its boundary included (the same RFC 2046 shape
 * the desktop accepts before it opens the request). */
const MULTIPART_TYPE = /^multipart\/form-data;[ \t]*boundary=(?:"[0-9A-Za-z'()+_,\-./:=? ]{1,70}"|[0-9A-Za-z'()+_,\-./:=?]{1,70})$/i;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

type CarriedPath = (typeof LOCAL_MODEL_CHAT_PATHS)[number] | (typeof LOCAL_MEDIA_HTTP_PATHS)[number];
const CARRY = {
  "/models": { method: null, cap: RESPONSE_CAP },
  "/chat/completions": { method: null, cap: RESPONSE_CAP },
  "/messages": { method: "POST", cap: RESPONSE_CAP },
  "/images/generations": { method: "POST", cap: 12_000_000 },
  "/audio/speech": { method: "POST", cap: 8_000_000 },
  "/audio/transcriptions": { method: "POST", cap: 1_000_000 },
  "/voices": { method: "GET", cap: 1_000_000 },
  "/audio/voices": { method: "GET", cap: 1_000_000 },
} satisfies Record<CarriedPath, { method: string | null; cap: number }>;
const isCarriedPath = (path: string): path is CarriedPath => Object.hasOwn(CARRY, path);

/** D-20261123-023: the people and teams a person shares their computer's
 * models with, beside (or instead of) the whole organization (`share`). */
export interface LocalModelRecipients {
  people: string[];
  teams: string[];
}

interface PersonSettings {
  expose: boolean;
  /** Shared with the whole organization. */
  share: boolean;
  shareWith: LocalModelRecipients;
  endpoints: LoopbackEndpoint[];
}

interface Publication {
  desktopId?: string;
  endpoints: PublishedEndpoint[];
  probes?: LoopbackProbe[];
}
interface MediaDesktop { id?: string; capabilities?: { localMedia?: boolean; localModels?: boolean; localChatStream?: boolean } }
interface BridgeClient {
  connected(person: string | null): boolean;
  current(person: string | null): ({ name: string } & MediaDesktop) | null;
  status?(person: string | null): Array<MediaDesktop & { online: boolean; access?: string }>;
  request(person: string | null, operation: DesktopBridgeOperation, active: () => boolean, updates?: DesktopChatUpdates, desktopId?: string, context?: DeviceAskContext): Promise<unknown>;
}

export interface DesktopLocalModelView {
  expose: boolean;
  share: boolean;
  shareWith: LocalModelRecipients;
  endpoints: LoopbackEndpoint[];
  published: PublishedEndpoint[];
  /** The desktop's last probe outcome per endpoint (Settings panel only). */
  probes: LoopbackProbe[];
  connected: boolean;
  /** Endpoint ids that have a sealed key. Never the secret. */
  keyed: string[];
  transport: "server" | "desktop";
}

type ModelOption = { id: string; label: string; custom?: boolean; local?: boolean; anthropic?: boolean; contextWindow?: number; server?: string; sharedBy?: string; images?: boolean };

/** Own bots may use this computer's models until the person turns that off.
 * Other people never do until the person turns sharing on. */
function defaultSettings(): PersonSettings {
  return { expose: true, share: false, shareWith: { people: [], teams: [] }, endpoints: SEED_ENDPOINTS.map((row) => ({ ...row })) };
}

/** A list of person or team ids, lower-cased, without doubles. Null when malformed. */
function parseRecipientIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_RECIPIENTS) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !RECIPIENT_ID.test(item.trim())) return null;
    const id = item.trim().toLowerCase();
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function parseRecipients(value: unknown): LocalModelRecipients | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((name) => name !== "people" && name !== "teams")) return null;
  const people = parseRecipientIds(record.people ?? []);
  const teams = parseRecipientIds(record.teams ?? []);
  return people && teams ? { people, teams } : null;
}

/** Validate the optional per-endpoint probe list a desktop publishes for the
 * Settings panel. `undefined` means an older desktop that sends none (leave
 * the stored probes untouched elsewhere). Only ids the person still keeps are
 * kept; an unknown status fails the whole catalog. */
function parseProbes(value: unknown, endpoints: readonly LoopbackEndpoint[]): LoopbackProbe[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) return null;
  const allowed = new Set(endpoints.map((row) => row.id));
  const seen = new Set<string>();
  const out: LoopbackProbe[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some((name) => name !== "id" && name !== "status")) return null;
    if (typeof row.id !== "string" || typeof row.status !== "string") return null;
    if (!LOOPBACK_PROBE_STATUSES.includes(row.status as LoopbackProbeStatus)) return null;
    if (!allowed.has(row.id) || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push({ id: row.id, status: row.status as LoopbackProbeStatus });
  }
  return out;
}

/** Stable inject host id for one person and one desktop endpoint. The proxy port is not in the id. */
export function injectHostId(person: string, endpointId: string): string {
  const hash = createHash("sha256").update(person.trim().toLowerCase()).digest("hex").slice(0, 6);
  const suffix = (endpointId.startsWith("desk") ? endpointId.slice(4) : endpointId).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 18);
  const id = `desk${hash}${suffix}`;
  return isDesktopHostId(id) ? id : "";
}

function assignEndpoints(items: unknown, lan = false): { ok: true; endpoints: LoopbackEndpoint[] } | { ok: false; error: string } {
  const refused = lan ? INVALID_SOLO : INVALID_BASE;
  if (!Array.isArray(items)) return { ok: false, error: refused };
  if (items.length > 20) return { ok: false, error: "At most 20 loopback servers." };
  const endpoints: LoopbackEndpoint[] = [];
  const seenUrl = new Set<string>();
  const usedId = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, error: refused };
    const record = item as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "id" && key !== "label" && key !== "baseUrl") return { ok: false, error: refused };
    }
    const baseUrl = lan ? normalizeEndpointBase(record.baseUrl, true) : normalizeLoopbackBase(record.baseUrl);
    if (!baseUrl) return { ok: false, error: refused };
    if (seenUrl.has(baseUrl)) continue;
    seenUrl.add(baseUrl);
    let id = typeof record.id === "string" ? record.id.trim().toLowerCase() : "";
    if (!isDesktopHostId(id) || usedId.has(id)) id = `desku${randomBytes(4).toString("hex")}`;
    usedId.add(id);
    endpoints.push({ id, label: cleanLabel(record.label, `:${new URL(baseUrl).port}`), baseUrl });
  }
  return { ok: true, endpoints };
}

/** Write-only keys for endpoints in the saved list. null deletes. The secret is not returned. */
function parseEndpointKeys(value: unknown, endpoints: readonly LoopbackEndpoint[]): Array<[string, string | null]> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 20) return null;
  const allowed = new Set(endpoints.map((row) => row.id));
  const out: Array<[string, string | null]> = [];
  for (const [id, item] of entries) {
    if (!allowed.has(id)) return null;
    if (item === null) { out.push([id, null]); continue; }
    if (typeof item !== "string" || item.length < 1 || item.length > 500 || /[\r\n]/.test(item)) return null;
    out.push([id, item]);
  }
  return out;
}

const textHeaders = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
const unavailableHeaders = { ...textHeaders, "x-sagax-computer-unavailable": "1" };

export class DesktopLocalModels {
  private file: string;
  private bridges: BridgeClient;
  private ownerName: (person: string) => string;
  private teamsOf: (person: string) => readonly string[];
  private now: () => number;
  private languageOf: (person: string) => PersonLanguage;
  private people = new Map<string, PersonSettings>();
  private published = new Map<string, Publication[]>();
  // Per-endpoint probe outcomes for the Settings panel. In memory only, like
  // `published`; never fed to the picker (modelsFor/overlay ignore it).
  private probes = new Map<string, LoopbackProbe[]>();
  private hostMeta = new Map<string, { person: string; endpointId: string }>();
  private server: Server | null = null;
  private port = 0;
  private loaded = false;
  private moving = false;
  /** A solo server probes saved addresses itself. An organization server does not. */
  private solo?: SoloLocalModels;
  private keys: LocalModelEndpointKeys | null = null;
  /** `languageOf`: the language a person reads the proxy's own sentences in.
   * `options.solo`: this server is not an organization, so it may probe loopback and LAN addresses. */
  constructor(dataDir: string, bridges: BridgeClient, ownerName: (person: string) => string = () => "", teamsOf: (person: string) => readonly string[] = () => [], now: () => number = Date.now, languageOf: (person: string) => PersonLanguage = () => "en", options?: { solo?: boolean; keys?: LocalModelEndpointKeys; fetchImpl?: typeof fetch }) {
    this.ownerName = ownerName;
    this.teamsOf = teamsOf;
    this.now = now;
    this.languageOf = languageOf;
    this.file = join(dataDir, "desktop-local-models.json");
    this.bridges = bridges;
    this.keys = options?.keys ?? null;
    if (options?.solo) this.solo = new SoloLocalModels(this.keys, options.fetchImpl);
  }

  /** Bind 127.0.0.1 only. The port is chosen by the OS. */
  listen(): Promise<void> {
    if (this.server) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handle(req, res).catch(reportBackgroundError);
      });
      // Chat completions wait on the bridge job (up to its own timeout). A
      // desktop with `localChatStream` relays the answer in blocks as it comes
      // (#5922); an older one returns one body. Either way this socket stays
      // open that long.
      server.requestTimeout = 700_000;
      server.headersTimeout = 700_000;
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string" || address.address !== "127.0.0.1") {
          server.close();
          reject(new Error("desktop model proxy must bind 127.0.0.1"));
          return;
        }
        this.server = server;
        this.port = address.port;
        this.load();
        for (const person of this.people.keys()) this.syncPerson(person);
        resolve();
      });
    });
  }

  portNumber(): number {
    return this.port;
  }

  close(): void {
    this.server?.close();
    this.server = null;
    this.port = 0;
    for (const id of this.hostMeta.keys()) removeDesktopInjectHost(id);
    this.hostMeta.clear();
    this.solo?.close();
  }

  /** Whether `who` may use the models of `owner`'s computer: the owner, the
   * whole organization when it is shared with it, a chosen person, or a
   * member of a chosen team (D-20261123-023). */
  private reaches(owner: string, settings: PersonSettings, who: string): boolean {
    if (who === owner || settings.share) return true;
    if (!who) return false;
    if (settings.shareWith.people.includes(who)) return true;
    if (!settings.shareWith.teams.length) return false;
    const teams = this.teamsOf(who).map((team) => team.trim().toLowerCase());
    return settings.shareWith.teams.some((team) => teams.includes(team));
  }

  read(person: string): DesktopLocalModelView {
    this.load();
    const key = person.trim().toLowerCase();
    const stored = key ? this.people.get(key) : undefined;
    const settings = stored ?? defaultSettings();
    const pub = key && settings.expose ? this.published.get(key)?.[0] : undefined;
    const { endpoints, probes } = mergeCatalogs(pub?.endpoints ?? [], this.probes.get(key) ?? [], this.solo?.catalogs.get(key));
    return {
      expose: settings.expose,
      share: settings.share,
      shareWith: { people: [...settings.shareWith.people], teams: [...settings.shareWith.teams] },
      endpoints: settings.endpoints.map((row) => ({ ...row })),
      published: endpoints.filter((row) => settings.endpoints.some((endpoint) => endpoint.id === row.id)).map((row) => ({ ...row })),
      probes: probes.filter((row) => settings.endpoints.some((endpoint) => endpoint.id === row.id)).map((row) => ({ ...row })),
      // A solo server probes the addresses itself, so the card is not "offline" while the bridge is down.
      connected: this.solo ? Boolean(key) : (key ? this.bridges.connected(key) : false),
      transport: this.solo ? "server" : "desktop",
      keyed: this.solo && key ? (this.keys?.ids(key) ?? []).filter((id) => settings.endpoints.some((row) => row.id === id)) : [],
    };
  }

  /** The owner's publications whose computer is online and not set to
   * Never, newest first, with that computer. A sleeping or refused computer
   * gives way to another online computer of theirs. */
  private livePublications(owner: string): Array<{ publication: Publication; desktop: MediaDesktop }> {
    const current = this.bridges.current(owner);
    const online = this.bridges.status?.(owner).filter((desktop) => desktop.online && desktop.access !== "never");
    return (this.published.get(owner) ?? []).flatMap((publication) => {
      const desktop = publication.desktopId ? online?.find((row) => row.id === publication.desktopId) : current;
      return desktop ? [{ publication, desktop }] : [];
    });
  }

  private mediaPublications(owner: string): Publication[] {
    return this.livePublications(owner)
      .filter(({ desktop }) => desktop.capabilities?.localMedia === true && desktop.capabilities.localModels === true)
      .map(({ publication }) => publication);
  }

  /** The catalog the owner's chat models come from: their newest online
   * computer's, else the newest one published (a closed computer). */
  private chatCatalog(owner: string): Publication | undefined {
    return this.livePublications(owner)[0]?.publication ?? this.published.get(owner)?.[0];
  }

  /** Reachable computers' ready media, own first. An image-only model is
   * absent from the chat picker but participates in its computer's catalog. */
  mediaEndpoints(person: string | null) {
    const who = person?.trim().toLowerCase();
    const out: Array<{ baseUrl: string; uses: AnnouncedModels; desktopId?: string }> = [];
    if (!who || !this.port) return out;
    this.load();
    for (const owner of new Set([who, ...this.people.keys()])) {
      const settings = this.people.get(owner);
      if (!settings?.expose || !this.reaches(owner, settings, who)) continue;
      const own = owner === who ? this.solo?.catalogs.get(owner) : undefined;
      const sources = this.mediaPublications(owner).map((publication) => ({ publication, route: "d" }));
      if (own) sources.unshift({ publication: own, route: "solo" });
      for (const { publication, route } of sources) {
        for (const endpoint of publication.endpoints) {
          const hostId = injectHostId(owner, endpoint.id);
          if (!hostId || !this.hostMeta.has(hostId) || publication.probes?.some((probe) => probe.id === endpoint.id && probe.status === "offline")) continue;
          const uses = readyMedia(endpoint);
          if (Object.keys(uses).length) out.push({ baseUrl: `http://127.0.0.1:${this.port}/${route}/${hostId}/v1`, uses, desktopId: publication.desktopId });
        }
      }
    }
    return out;
  }

  /** D-20261215-026, LOT A: Ollama as its own entry in the provider list
   * (shared/provider-catalog.ts). What the same existing computer model
   * probes say, of the Ollama usual port: the computers the person reaches,
   * their published catalogs, a solo server's own probes. No second probe,
   * ever. Null when no address of theirs is on that port. */
  ollama(person: string | null): OllamaProbe | null {
    this.load();
    const who = person?.trim().toLowerCase();
    if (!who) return null;
    let hostIds: string[] | null = null;
    let responded = false;
    const uses: AnnouncedModels = {};
    for (const owner of new Set([who, ...this.people.keys()])) {
      const settings = this.people.get(owner);
      if (!settings?.expose || !this.reaches(owner, settings, who)) continue;
      const ollama = settings.endpoints.filter((row) => isOllamaEndpoint(row.baseUrl));
      if (!ollama.length) continue;
      hostIds ??= [];
      const own = owner === who ? this.solo?.catalogs.get(owner) : undefined;
      const sources = [...(own ? [own] : []), ...this.mediaPublications(owner)];
      for (const endpoint of ollama) {
        hostIds.push(endpoint.id);
        for (const publication of sources) {
          const row = publication.endpoints.find((entry) => entry.id === endpoint.id);
          if (!row) continue;
          responded = true;
          const ready = readyMedia(row);
          for (const use of Object.keys(ready) as (keyof AnnouncedModels)[]) {
            uses[use] = [...new Set([...(uses[use] ?? []), ...ready[use]!])];
          }
        }
      }
    }
    if (!hostIds?.length) return null;
    return { hostIds: [...new Set(hostIds)], responded, ...(Object.keys(uses).length ? { uses } : {}) };
  }

  /** The catalog advertises the same media this person can actually reach. */
  announced(person: string): AnnouncedModels | null {
    const all: AnnouncedModels = {};
    const add = (uses: AnnouncedModels) => {
      for (const use of Object.keys(uses) as (keyof AnnouncedModels)[]) {
        all[use] = [...new Set([...(all[use] ?? []), ...uses[use]!])];
      }
    };
    for (const { uses } of this.mediaEndpoints(person)) add(uses);
    return Object.keys(all).length ? all : null;
  }

  update(person: string, body: unknown): { ok: true; value: DesktopLocalModelView } | { ok: false; error: string } {
    this.load();
    const key = person.trim().toLowerCase();
    if (this.moving) return { ok: false, error: "Provider settings are already being updated." };
    if (!key) return { ok: false, error: "Sign in first." };
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: INVALID_BASE };
    const record = body as Record<string, unknown>;
    const allowedNames = this.solo
      ? ["expose", "share", "shareWith", "endpoints", "keys"]
      : ["expose", "share", "shareWith", "endpoints"];
    for (const name of Object.keys(record)) {
      if (!allowedNames.includes(name)) return { ok: false, error: this.solo ? INVALID_SOLO : INVALID_BASE };
    }
    const current = this.people.get(key) ?? defaultSettings();
    let expose = current.expose;
    let share = current.share;
    let endpoints = current.endpoints.map((row) => ({ ...row }));
    if (record.expose !== undefined) {
      if (typeof record.expose !== "boolean") return { ok: false, error: INVALID_BASE };
      expose = record.expose;
    }
    if (record.share !== undefined) {
      if (typeof record.share !== "boolean") return { ok: false, error: INVALID_BASE };
      share = record.share;
    }
    let shareWith = current.shareWith;
    if (record.shareWith !== undefined) {
      const parsed = parseRecipients(record.shareWith);
      if (!parsed) return { ok: false, error: "Choose people and teams of your organization." };
      // sharing with oneself says nothing
      shareWith = { people: parsed.people.filter((id) => id !== key), teams: parsed.teams };
    }
    if (record.endpoints !== undefined) {
      const assigned = assignEndpoints(record.endpoints, !!this.solo);
      if (!assigned.ok) return assigned;
      endpoints = assigned.endpoints;
    }
    let keyChanges: Array<[string, string | null]> | null = null;
    if (record.keys !== undefined) {
      const parsed = parseEndpointKeys(record.keys, endpoints);
      if (!parsed) return { ok: false, error: INVALID_SOLO };
      keyChanges = parsed;
    }
    // A removed or repointed endpoint must never pass its key to a new address.
    const changes = new Map(keyChanges);
    if (this.solo && record.endpoints !== undefined) {
      for (const id of this.keys?.ids(key) ?? []) {
        const old = current.endpoints.find((row) => row.id === id);
        if (!changes.has(id) && !endpoints.some((row) => row.id === id && row.baseUrl === old?.baseUrl)) changes.set(id, null);
      }
    }
    const previous = this.people.get(key);
    try {
      if (changes.size && !this.keys) throw new Error("No key store");
      const undo = changes.size ? this.keys?.apply(key, [...changes]) : undefined;
      this.people.set(key, { expose, share, shareWith, endpoints });
      try { this.save(); } catch (error) {
        if (previous) this.people.set(key, previous);
        else this.people.delete(key);
        undo?.();
        throw error;
      }
    } catch { return { ok: false, error: "Could not save these settings." }; }
    this.solo?.invalidate(key);
    if (!expose) { this.published.delete(key); this.probes.delete(key); }
    this.syncPerson(key);
    this.solo?.sync(this.people);
    return { ok: true, value: this.read(key) };
  }

  /** The provider lock protects its instance. Keep concurrent local edits
   * out until the provider write or its rollback has finished too. */
  async takeOver(person: string, url: string, label: string, secret: string | undefined, persist: (host: string) => Promise<void>) {
    const baseUrl = normalizeEndpointBase(url, true);
    if (!this.solo || !baseUrl || this.moving) return null;
    const { expose, endpoints } = this.read(person);
    const catalog = this.solo.catalogs.get(person);
    const existing = endpoints.find((row) => row.baseUrl === baseUrl);
    const id = existing?.id ?? `desku${randomBytes(4).toString("hex")}`;
    const prior = this.keys?.get(person, id);
    const updated = this.update(person, {
      expose: true, endpoints: existing ? endpoints : [...endpoints, { id, label, baseUrl }],
      ...(secret ? { keys: { [id]: secret } } : {}),
    });
    if (!updated.ok) return null;
    this.moving = true;
    try { await persist(ownInjectHostId(person, id)); }
    catch (error) {
      this.moving = false;
      const restored = this.update(person, { expose, endpoints, ...(existing && secret ? { keys: { [id]: prior ?? null } } : {}) });
      if (!restored.ok) throw new Error("Local model rollback failed");
      if (catalog) this.solo.catalogs.set(person, catalog);
      throw error;
    } finally { this.moving = false; }
    return this.prepare(person);
  }

  /** Settings GET and the PUT that follows a save. A solo server probes then. */
  async prepare(person: string): Promise<DesktopLocalModelView> {
    this.load();
    const key = person.trim().toLowerCase();
    if (this.solo && key) {
      if (!this.people.has(key)) { this.people.set(key, defaultSettings()); this.syncPerson(key); }
      await this.solo.probe(key, this.people.get(key)!);
    }
    return this.read(person);
  }

  /** Load saved addresses and register them even when the proxy did not bind. */
  wakeSolo(): void {
    if (!this.solo) return;
    this.load();
    this.solo.sync(this.people);
    for (const person of this.people.keys()) void this.prepare(person).catch(reportBackgroundError);
  }

  /** Catalog from the owning desktop: ids, labels, and model ids. No URLs. */
  publish(person: string, body: unknown, desktopId?: string): { ok: true } | { ok: false; error: string } {
    this.load();
    const key = person.trim().toLowerCase();
    // Someone who never changed the switches publishes under the defaults.
    // Held in memory only: the file keeps what the person chose.
    if (key && !this.people.has(key)) {
      this.people.set(key, defaultSettings());
      this.syncPerson(key);
    }
    const settings = key ? this.people.get(key) : undefined;
    if (!settings?.expose) {
      if (key) { this.published.delete(key); this.probes.delete(key); }
      return { ok: true };
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Invalid local model catalog." };
    const record = body as Record<string, unknown>;
    if (Object.keys(record).some((name) => name !== "endpoints" && name !== "probes")) return { ok: false, error: "Invalid local model catalog." };
    if (!Array.isArray(record.endpoints) || record.endpoints.length > 20) return { ok: false, error: "Invalid local model catalog." };
    const allowed = new Set(settings.endpoints.map((row) => row.id));
    const endpoints: PublishedEndpoint[] = [];
    for (const item of record.endpoints) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, error: "Invalid local model catalog." };
      const row = item as Record<string, unknown>;
      if (Object.keys(row).some((name) => name !== "id" && name !== "label" && name !== "models" && name !== "details" && name !== "anthropic")) return { ok: false, error: "Invalid local model catalog." };
      if (row.anthropic !== undefined && typeof row.anthropic !== "boolean") return { ok: false, error: "Invalid local model catalog." };
      if (typeof row.id !== "string" || !allowed.has(row.id) || !Array.isArray(row.models)) continue;
      const models: string[] = [];
      for (const model of row.models) {
        if (typeof model !== "string" || !usableModel(model, row.details) || models.includes(model)) continue;
        models.push(model);
        if (models.length >= 200) break;
      }
      if (!models.length) continue;
      const details = parseDetails(row.details, models);
      if (details === null) return { ok: false, error: "Invalid local model catalog." };
      const saved = settings.endpoints.find((endpoint) => endpoint.id === row.id);
      endpoints.push({ id: row.id, label: cleanLabel(row.label, saved?.label ?? ""), models, ...(row.anthropic === true ? { anthropic: true } : {}), ...(details ? { details } : {}) });
    }
    const allowedProbes = parseProbes(record.probes, settings.endpoints);
    if (allowedProbes === null) return { ok: false, error: "Invalid local model catalog." };
    // Each bridge connection publishes independently. Keep the latest view for
    // chat as before, and discard disconnected registrations on the next publish.
    const online = new Set(this.bridges.status?.(key).filter((desktop) => desktop.online).map((desktop) => desktop.id));
    const older = (this.published.get(key) ?? []).filter((row) => row.desktopId !== desktopId && online.has(row.desktopId));
    this.published.set(key, [{ endpoints, desktopId, probes: allowedProbes ?? undefined }, ...older]);
    if (allowedProbes) this.probes.set(key, allowedProbes);
    return { ok: true };
  }

  /** Picker rows for this person. Shared rows are included. Offline desktops are omitted. */
  modelsFor(viewer: string | null): InjectedModel[] {
    if (!this.port) return [];
    this.load();
    const who = viewer?.trim().toLowerCase() || "";
    const out: InjectedModel[] = [];
    for (const [owner, settings] of this.people) {
      if (!settings.expose || !this.bridges.connected(owner)) continue;
      if (!this.reaches(owner, settings, who)) continue;
      const pub = this.chatCatalog(owner);
      if (!pub) continue;
      // The model name alone (2026-10-26). Another person's shared model adds
      // that person's display name; two servers of one computer exposing the
      // same name add the server's label as a sub-line.
      const sharedBy = who && who !== owner ? this.ownerName(owner).trim() || "" : "";
      const computer = this.bridges.current(owner)?.name?.trim() || "Computer";
      const mine: Array<InjectedModel & { serverLabel: string }> = [];
      for (const endpoint of pub.endpoints) {
        if (!settings.endpoints.some((row) => row.id === endpoint.id)) continue;
        const hostId = injectHostId(owner, endpoint.id);
        if (!hostId || !this.hostMeta.has(hostId)) continue;
        const chat = chatModels(endpoint);
        const labels = localModelLabels(chat.map((model) => ({ id: model, ...(endpoint.details?.[model]?.name ? { name: endpoint.details[model]!.name } : {}) })));
        for (const model of chat) {
          const detail = endpoint.details?.[model];
          const { contextWindow, effortLevels, defaultEffort } = detail ?? {};
          const modalities = localModelModalities(detail);
          mine.push({ ...(effortLevels ? { effortLevels } : {}), ...(defaultEffort ? { defaultEffort } : {}), id: encodeInjectId(hostId, model), host: hostId, model, label: labels.get(model) ?? model, serverLabel: endpoint.label || computer, ...(sharedBy ? { sharedBy } : {}), ...(endpoint.anthropic ? { anthropic: true } : {}), ...(contextWindow ? { contextWindow } : {}), ...(modalities ? { images: modalities.images } : {}) });
        }
      }
      out.push(...withServerHints(mine));
    }
    return out;
  }

  /** A desk inject id that this person may not run, or that this engine
   * cannot run (Claude Code needs a server the desktop probed as speaking
   * the Anthropic protocol), fails the turn before any CLI starts. */
  assertAvailable(person: string | null, model: string | null | undefined, driverKind?: string): void {
    if (!isDesktopInjectModel(model)) return;
    if (driverKind !== undefined) {
      const reason = localModelUnavailable(driverKind, "desktop", this.speaksAnthropic(model ?? ""));
      if (reason === "anthropic") throw new Error(DESKTOP_MODEL_NO_ANTHROPIC);
      if (reason) throw new Error(DESKTOP_MODEL_WRONG_ENGINE);
    }
    if (!this.available(person, model ?? "")) throw new Error(DESKTOP_MODEL_UNAVAILABLE);
  }

  /** True when the desktop's last probe saw this row's server answer /v1/messages. */
  private speaksAnthropic(modelId: string): boolean {
    const decoded = decodeInjectId(modelId);
    const meta = decoded ? this.hostMeta.get(decoded.host) : undefined;
    if (!meta) return false;
    return this.chatCatalog(meta.person)?.endpoints.find((row) => row.id === meta.endpointId)?.anthropic === true;
  }

  /** The person whose computer serves this desk model (lowercase), or null
   * for any other model. Known while that computer is offline too. */
  personOfModel(modelId: string | null | undefined): string | null {
    if (!isDesktopInjectModel(modelId)) return null;
    this.load();
    const decoded = decodeInjectId(modelId ?? "");
    if (!decoded || !isDesktopHostId(decoded.host)) return null;
    return this.hostMeta.get(decoded.host)?.person ?? null;
  }

  /** #1137: the owner pays for a turn on their own computer's model, and
   * that computer is not connected now (the turn says so by name). */
  ownerComputerOffline(owner: string | null | undefined, modelId: string | null | undefined): boolean {
    const person = this.personOfModel(modelId);
    const who = owner?.trim().toLowerCase() || "";
    if (!person || !who || person !== who) return false;
    return !this.bridges.connected(person);
  }

  /** How the computer-shared server behind this model is doing, as its
   * computer last said: offline (not connected), its server down (no longer
   * published, or probed offline), or fine. "unknown" for any other model,
   * or a host this server does not know. */
  reach(modelId: string | null | undefined): LocalReach {
    if (!isDesktopInjectModel(modelId)) return "unknown";
    this.load();
    const decoded = decodeInjectId(modelId ?? "");
    const meta = decoded && isDesktopHostId(decoded.host) ? this.hostMeta.get(decoded.host) : undefined;
    if (!meta) return "unknown";
    if (!this.bridges.connected(meta.person)) return "computer_offline";
    if (this.probes.get(meta.person)?.find((row) => row.id === meta.endpointId)?.status === "offline") return "server_offline";
    const published = this.chatCatalog(meta.person);
    if (!published) return "unknown";
    return published.endpoints.some((row) => row.id === meta.endpointId) ? "ok" : "server_offline";
  }

  available(person: string | null, modelId: string): boolean {
    const decoded = decodeInjectId(modelId);
    if (!decoded || !isDesktopHostId(decoded.host)) return false;
    const meta = this.hostMeta.get(decoded.host);
    if (!meta) return false;
    const settings = this.people.get(meta.person);
    if (!settings?.expose) return false;
    const who = person?.trim().toLowerCase() || "";
    if (!this.reaches(meta.person, settings, who)) return false;
    if (!this.bridges.connected(meta.person)) return false;
    const endpoint = this.chatCatalog(meta.person)?.endpoints.find((row) => row.id === meta.endpointId);
    return Boolean(endpoint?.models.includes(decoded.model));
  }

  /** The person's computer models on each engine that can run them
   * (2026-10-30: never on one that cannot, such as an OpenAI-compatible
   * server, where they were only greyed out: shared/local-model-engines.ts).
   * An instance that does not name its driver keeps them all. */
  overlay<T extends { driverKind?: string; models: { default: string; options: ModelOption[] } }>(instances: T[], person: string | null): T[] {
    const rows = this.modelsFor(person);
    return instances.map((instance) => {
      const options = instance.models.options.filter((option) => !isDesktopInjectModel(option.id));
      const runs = (row: InjectedModel) => typeof instance.driverKind !== "string" || localModelUnavailable(instance.driverKind, "desktop", row.anthropic === true) === null;
      for (const row of rows.filter(runs)) options.push({ id: row.id, label: row.label, custom: true, local: true, ...(row.anthropic ? { anthropic: true } : {}), ...(row.contextWindow ? { contextWindow: row.contextWindow } : {}), ...(row.images === undefined ? {} : { images: row.images }), ...(row.server ? { server: row.server } : {}), ...(row.sharedBy ? { sharedBy: row.sharedBy } : {}) });
      return { ...instance, models: { ...instance.models, options } };
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      await this.route(req, res);
    } catch {
      if (!res.headersSent) {
        res.writeHead(503, textHeaders);
        res.end(DESKTOP_MODEL_UNAVAILABLE);
      } else res.destroy();
    }
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const remote = req.socket.remoteAddress;
    if (remote !== "127.0.0.1" && remote !== "::ffff:127.0.0.1") {
      res.writeHead(403, textHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "POST") {
      res.writeHead(405, textHeaders);
      res.end(DESKTOP_MODEL_REFUSED);
      return;
    }
    let url: URL;
    try { url = new URL(req.url ?? "/", "http://127.0.0.1"); } catch {
      res.writeHead(400, textHeaders);
      res.end(DESKTOP_MODEL_REFUSED);
      return;
    }
    const soloRequest = url.pathname.startsWith("/solo/");
    const match = /^\/(?:d|solo)\/(desk[a-z0-9]{3,24})\/v1(\/.*)$/.exec(url.pathname);
    // A path outside the allowlist is 404 whatever its query, so an SDK call
    // the proxy does not carry (count_tokens?beta=true, HEAD /api/hello, an
    // edit the computer never announced) gets the "not here" an engine or a
    // caller falls back on, not a refusal.
    if (!match || !isCarriedPath(match[2]!)) {
      res.writeHead(404, textHeaders);
      res.end(DESKTOP_MODEL_REFUSED);
      return;
    }
    // Claude Code (the Anthropic SDK beta client) always posts to
    // /v1/messages?beta=true. That exact query is accepted on /messages and
    // dropped (the bridge forwards the bare allowlisted path); any other query
    // is refused.
    if (url.search && !(match[2] === "/messages" && url.search === "?beta=true")) {
      res.writeHead(400, textHeaders);
      res.end(DESKTOP_MODEL_REFUSED);
      return;
    }
    const hostId = match[1]!;
    const httpPath = match[2]!;
    const carried = CARRY[httpPath];
    // One method where the desktop takes one: /messages (and only for a
    // server it probed as speaking it), an image or a spoken generation, a
    // voice list.
    if (carried.method && method !== carried.method) {
      res.writeHead(405, textHeaders);
      res.end(DESKTOP_MODEL_REFUSED);
      return;
    }
    const meta = this.hostMeta.get(hostId);
    const grant = desktopModelGrant(tokenFrom(req));
    const caller = grant?.person;
    // A grant issued for one computer serves only on the endpoints its owner
    // publishes: presented on another person's computer, it is refused.
    const foreign = meta && grant?.desktopId !== undefined && !this.published.get(meta.person)?.some((row) => row.desktopId === grant.desktopId);
    if (!meta || !caller || foreign) {
      res.writeHead(403, unavailableHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    const reaches = () => {
      const settings = this.people.get(meta.person);
      return Boolean(settings?.expose && this.reaches(meta.person, settings, caller));
    };
    const say = (key: string) => personWord(this.languageOf(caller), key);
    if (!reaches()) {
      res.writeHead(403, unavailableHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    const media = (LOCAL_MEDIA_HTTP_PATHS as readonly string[]).includes(httpPath);
    const use = httpPath === "/images/generations" ? "images" : httpPath === "/audio/transcriptions" ? "transcription" : "speech";
    const multipart = httpPath === "/audio/transcriptions";
    const chat = isLocalModelChat({ action: "local_model", http_method: method, http_path: httpPath });
    const inputLimit = multipart ? MULTIPART_REQUEST_CAP : chat ? DESKTOP_CHAT_INPUT_BYTES : LOCAL_MODEL_JSON_BYTES;
    const raw = method === "POST" ? await readLimited(req, inputLimit) : null;
    if (method === "POST" && raw === null) {
      res.writeHead(413, textHeaders);
      res.end(say(multipart ? "localModels.proxy.audioTooLarge" : chat ? "chat.error.localModelTooLarge" : "localModels.proxy.jsonTooLarge"));
      return;
    }
    // A transcription goes as the multipart body it is (the audio of a
    // dictation, a clipped audio recording): base64 with its own type, never
    // read as text. Everything else is JSON, as before.
    const contentType = raw && multipart && typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : undefined;
    if (raw && multipart && !MULTIPART_TYPE.test(contentType ?? "")) {
      res.writeHead(415, textHeaders);
      res.end(DESKTOP_MODEL_REFUSED);
      return;
    }
    const body = raw && !multipart ? jsonObject(raw) : undefined;
    const model = raw ? requestedModel(body, multipart ? { raw, contentType: contentType! } : undefined) : undefined;
    // Which of the owner's computers may take this request: one that
    // publishes, for this server, the model it names. An image, a spoken
    // answer or a transcription names a model published for that use and no
    // other; the voice list asks a server that publishes a voice model. A
    // chat model one of their computers published is served by a computer
    // that lists it, never by another that only has the same server.
    const chatModelKnown = !media && model !== undefined && Boolean(this.published.get(meta.person)
      ?.some((row) => row.endpoints.some((candidate) => candidate.id === meta.endpointId && candidate.models.includes(model))));
    const lists = (row: Publication) => {
      const endpoint = row.endpoints.find((candidate) => candidate.id === meta.endpointId);
      if (!endpoint) return false;
      if (!media) return !chatModelKnown || endpoint.models.includes(model!);
      if (row.probes?.some((probe) => probe.id === meta.endpointId && probe.status === "offline")) return false;
      const published = readyMedia(endpoint)[use] ?? [];
      const voiceList = httpPath === "/voices" || httpPath === "/audio/voices";
      return voiceList ? published.length > 0 : model !== undefined && published.includes(model);
    };
    if (soloRequest) {
      const catalog = this.solo?.catalogs.get(caller);
      const endpoint = this.people.get(caller)?.endpoints.find((row) => row.id === meta.endpointId);
      if (!media || caller !== meta.person || grant.desktopId || !this.solo || !catalog || !endpoint || !lists(catalog)) {
        res.writeHead(403, unavailableHeaders).end(DESKTOP_MODEL_UNAVAILABLE);
        return;
      }
      return this.solo.forward(caller, endpoint, httpPath, raw, contentType, carried.cap, res);
    }
    // The computer the grant named, or the person's chat computer; when it
    // sleeps or is set to Never, another online computer of theirs that
    // publishes the same model takes the request.
    const servers = (media ? this.mediaPublications(meta.person) : this.livePublications(meta.person).map(({ publication }) => publication)).filter(lists);
    const pinned = media ? grant.desktopId : undefined;
    const chosen = servers.find((row) => pinned !== undefined && row.desktopId === pinned) ?? servers[0];
    const desktopId = chosen ? chosen.desktopId : media ? pinned : this.published.get(meta.person)?.[0]?.desktopId;
    const publishedEndpoint = () => (media ? this.mediaPublications(meta.person) : this.published.get(meta.person))
      ?.find((row) => row.desktopId === desktopId && lists(row))?.endpoints.find((row) => row.id === meta.endpointId);
    const access = () => {
      if (!reaches()) return 403;
      if (!this.hostMeta.has(hostId) || !this.bridges.connected(meta.person) || !publishedEndpoint()) return 503;
      return 200;
    };
    // Sharing is the owner's agreement for a colleague's requests. An owner
    // grant uses the turn's answer or the owner's agreement to pay for it.
    // The bridge still enforces Never allow for everyone.
    const askContext = caller === meta.person ? deviceAskContext(grant.context, caller) : undefined;
    const allowed = access();
    if (allowed !== 200) {
      res.writeHead(allowed, unavailableHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    if (httpPath === "/messages" && publishedEndpoint()?.anthropic !== true) {
      res.writeHead(404, textHeaders);
      res.end(DESKTOP_MODEL_NO_ANTHROPIC);
      return;
    }
    let json = "";
    let bodyBase64: string | undefined;
    if (raw && multipart) bodyBase64 = raw.toString("base64");
    else if (raw && chat) {
      const fitted = await fitDesktopChatBody(raw, (named) => publishedEndpoint()?.details?.[named]?.contextWindow, this.languageOf(caller), body);
      if ("error" in fitted) {
        res.writeHead(fitted.status, textHeaders);
        res.end(fitted.error);
        return;
      }
      json = fitted.json;
    } else if (raw) json = raw.toString("utf8");
    // A chat's answer, and a spoken one (a call's voice, M-20261207-025), come
    // back in blocks as the computer makes them; an older desktop answers in one body.
    const stream = chat || httpPath === "/audio/speech" ? new DesktopChatStream(res, carried.cap, !chat) : null;
    let result: unknown;
    const ceiling = httpPath === "/models" ? 30 : COMPLETION_SECONDS;
    const started = this.now();
    try {
      result = await this.bridges.request(meta.person, {
        action: "local_model",
        endpoint: meta.endpointId,
        http_method: method,
        http_path: httpPath,
        ...(bodyBase64 === undefined
          ? (method === "POST" ? { json } : {})
          : { body_base64: bodyBase64, ...(contentType ? { content_type: contentType } : {}) }),
        ...(stream ? { arguments: { streamResponse: true } } : {}),
        timeout_seconds: ceiling,
      }, () => !res.destroyed && access() === 200, stream ? { chunk: (value) => stream.append(value) } : undefined, desktopId, askContext);
    } catch (error) {
      if (stream?.bytes) { stream.end(null); return; }
      if (res.destroyed) return;
      // #5922: a desktop from before the large local chat takes 1 MB of it.
      if (error && typeof error === "object" && "code" in error && error.code === "chat_too_large") {
        res.writeHead(413, textHeaders);
        res.end(say("chat.error.localModelTooLargeForApp"));
        return;
      }
      if (error && typeof error === "object" && "code" in error && (error.code === "access_denied" || error.code === "access_never")) {
        res.writeHead(403, { ...textHeaders, "x-sagax-computer-denied": "1" });
        res.end(say(error.code === "access_never" ? "localModels.proxy.computerNever" : COMPUTER_REFUSED_KEY));
        return;
      }
      const stillAllowed = access();
      if (stillAllowed !== 200) {
        res.writeHead(stillAllowed, unavailableHeaders);
        res.end(DESKTOP_MODEL_UNAVAILABLE);
        return;
      }
      res.writeHead(503, unavailableHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    if (res.destroyed) return;
    if (stream?.bytes) { stream.end(result); return; }
    const record = result && typeof result === "object"
      ? result as { isError?: boolean; content?: unknown; localModel?: { status?: unknown; contentType?: unknown; body?: unknown; bodyBase64?: unknown } }
      : null;
    if (!record || record.isError
      || (typeof record.localModel?.body !== "string" && typeof record.localModel?.bodyBase64 !== "string")) {
      // M-20261123-040: the person reads why, in the computer's own words: an
      // answer that ran out of time is not "the request failed".
      const first = Array.isArray(record?.content) ? record.content[0] as { text?: unknown } | undefined : undefined;
      const why = typeof first?.text === "string" ? first.text.replace(/[\p{Cc}]+/gu, " ").trim().slice(0, 300) : "";
      // "10 minutes" is true only when the request ran its whole time; an
      // earlier stop falls through to the computer's own words
      const ranOut = ceiling === COMPLETION_SECONDS && this.now() - started >= COMPLETION_SECONDS * 1000;
      if (ranOut && /\baborted\b|\btimed? ?out\b/i.test(why)) {
        res.writeHead(504, unavailableHeaders);
        res.end(DESKTOP_MODEL_TIMED_OUT);
        return;
      }
      res.writeHead(502, unavailableHeaders);
      res.end(why ? `The local model request failed on your computer: ${why}` : "The local model request failed.");
      return;
    }
    const encoded = record.localModel.bodyBase64;
    const plain = record.localModel.body;
    const binary = typeof encoded === "string";
    if (binary && (!media || typeof plain === "string" || encoded.length % 4 !== 0 || !BASE64.test(encoded))) {
      res.writeHead(502, textHeaders);
      res.end(say("localModels.proxy.unreadable"));
      return;
    }
    if (binary ? encoded.length > Math.ceil(carried.cap / 3) * 4 : Buffer.byteLength(plain as string) > carried.cap) {
      res.writeHead(502, textHeaders);
      res.end("The local model response is too large.");
      return;
    }
    const payload = binary ? Buffer.from(encoded, "base64") : plain as string;
    if (binary && payload.length > carried.cap) {
      res.writeHead(502, textHeaders);
      res.end("The local model response is too large.");
      return;
    }
    const status = typeof record.localModel.status === "number" && Number.isInteger(record.localModel.status) && record.localModel.status >= 200 && record.localModel.status <= 599
      ? record.localModel.status
      : 502;
    res.writeHead(status, { "content-type": safeType(record.localModel.contentType), "cache-control": "no-store" });
    res.end(payload);
  }

  private syncPerson(person: string): void {
    for (const [id, meta] of this.hostMeta) {
      if (meta.person !== person) continue;
      this.hostMeta.delete(id);
      removeDesktopInjectHost(id);
    }
    const settings = this.people.get(person);
    if (!settings?.expose || !this.port) return;
    for (const endpoint of settings.endpoints) {
      const id = injectHostId(person, endpoint.id);
      if (!id) continue;
      const baseUrl = `http://127.0.0.1:${this.port}/d/${id}/v1`;
      try {
        upsertDesktopInjectHost({ id, label: endpoint.label || "Computer", baseUrl });
      } catch {
        continue;
      }
      this.hostMeta.set(id, { person, endpointId: endpoint.id });
    }
  }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as { people?: unknown };
      if (!raw || typeof raw !== "object" || !raw.people || typeof raw.people !== "object") return;
      for (const [person, value] of Object.entries(raw.people as Record<string, unknown>)) {
        const parsed = parseStored(value, !!this.solo);
        const key = person.trim().toLowerCase();
        if (parsed && key) this.people.set(key, parsed);
      }
      this.solo?.sync(this.people);
    } catch { /* missing or unreadable: both switches stay off */ }
  }

  private save(): void {
    const people: Record<string, PersonSettings> = {};
    for (const [person, settings] of this.people) people[person] = settings;
    writeFileAtomic(this.file, JSON.stringify({ people }), { mode: 0o600 });
  }
}

function parseStored(value: unknown, lan = false): PersonSettings | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.expose !== "boolean" || typeof record.share !== "boolean" || !Array.isArray(record.endpoints)) return null;
  const assigned = assignEndpoints(record.endpoints, lan);
  // a share saved before the recipients existed is the whole organization's, as it was
  const shareWith = parseRecipients(record.shareWith ?? {}) ?? { people: [], teams: [] };
  if (!assigned.ok) return { expose: record.expose, share: record.share, shareWith, endpoints: [] };
  return { expose: record.expose, share: record.share, shareWith, endpoints: assigned.endpoints };
}
