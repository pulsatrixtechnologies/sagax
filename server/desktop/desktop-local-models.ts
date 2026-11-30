// Mac local models for organization bots. The desktop probes its own loopback
// servers and publishes endpoint ids. This process binds a proxy on 127.0.0.1
// and injects that proxy through the existing local-host table. It never
// fetches the Mac address, and a client cannot supply the proxy URL.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { join } from "node:path";

import { isDesktopHostId, LOOPBACK_PROBE_STATUSES, normalizeLoopbackBase, SEED_ENDPOINTS, type LoopbackEndpoint, type LoopbackProbe, type LoopbackProbeStatus } from "../../shared/desktop-local-models.ts";
import { chatCapable, localModelLabels, localModelUnavailable, localModelUses, withServerHints } from "../../shared/local-model-engines.ts";
import { announcedUses, type ProviderUse } from "../../shared/model-provider.ts";
import { writeFileAtomic } from "../atomic.ts";
import { personForDesktopGrant } from "./desktop-model-grant.ts";
import type { DesktopBridgeOperation } from "./desktop-bridge.ts";
import type { LocalReach } from "../../shared/send-state.ts";
import {
  decodeInjectId,
  encodeInjectId,
  isDesktopInjectModel,
  removeDesktopInjectHost,
  upsertDesktopInjectHost,
  type InjectedModel,
} from "../drivers/local-inject.ts";
import { reportBackgroundError } from "../background-error.ts";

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
export const DESKTOP_MODEL_TOO_LARGE = "This request is too large to send to the local model on your computer (1 MB at most). Start a new conversation or compact this one, then try again.";
export const DESKTOP_MODEL_REFUSED = "Sagax did not forward this request to the local model on your computer: the engine asked for an address Sagax does not allow. Update Sagax on your computer and on the organization server, then try again.";
const INVALID_BASE = "Use http://127.0.0.1 or http://localhost, and a path ending in /v1.";
const REQUEST_CAP = 1_000_000;
const RESPONSE_CAP = 1_500_000;
const MODEL_ID = /^[\w][\w./:+-]*$/;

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

interface PublishedEndpoint {
  id: string;
  label: string;
  models: string[];
  /** The desktop's probe saw /v1/messages answer on this server (Claude Code can run it). */
  anthropic?: boolean;
  /** Display name and context window per model id, when the server reports them. */
  details?: Record<string, { name?: string; contextWindow?: number; capabilities?: string[]; ready?: boolean }>;
}

interface BridgeClient {
  connected(person: string | null): boolean;
  current(person: string | null): { name: string } | null;
  request(person: string | null, operation: DesktopBridgeOperation, active: () => boolean): Promise<unknown>;
}

export interface DesktopLocalModelView {
  expose: boolean;
  share: boolean;
  shareWith: LocalModelRecipients;
  endpoints: LoopbackEndpoint[];
  /** `models`: its chat models; `uses` (#5742): what it announces, an older
   * client ignores it. */
  published: Array<PublishedEndpoint & { uses: ProviderUse[] }>;
  /** The desktop's last probe outcome per endpoint (Settings panel only). */
  probes: LoopbackProbe[];
  connected: boolean;
}

type ModelOption = { id: string; label: string; custom?: boolean; local?: boolean; anthropic?: boolean; contextWindow?: number; server?: string; sharedBy?: string };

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

function parseDetails(value: unknown, models: readonly string[]): PublishedEndpoint["details"] | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 200) return null;
  const out: NonNullable<PublishedEndpoint["details"]> = {};
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some((name) => name !== "id" && name !== "name" && name !== "contextLength" && name !== "capabilities" && name !== "ready")) return null;
    if (typeof row.id !== "string" || !models.includes(row.id)) continue;
    const name = cleanLabel(row.name, "");
    const raw = row.contextLength;
    const contextWindow = typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 && raw <= 100_000_000 ? raw : undefined;
    const capabilities = Array.isArray(row.capabilities)
      ? [...new Set(row.capabilities.filter((item): item is string => typeof item === "string" && item.length <= 40))].slice(0, 8)
      : [];
    out[row.id] = {
      ...(name && name !== row.id ? { name } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(capabilities.length ? { capabilities } : {}),
      ...(typeof row.ready === "boolean" ? { ready: row.ready } : {}),
    };
  }
  return out;
}

/** Models of one published server that talk (a model with no announced use stays). */
function chatModels(endpoint: PublishedEndpoint): string[] {
  return endpoint.models.filter((model) => chatCapable(endpoint.details?.[model]));
}

/** What one published server announces (#5742), from the details already
 * kept: it chats when one of its models talks. */
function serverUses(endpoint: PublishedEndpoint): ProviderUse[] {
  return announcedUses(endpoint.models.flatMap((model) => localModelUses(endpoint.details?.[model])), chatModels(endpoint).length > 0);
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

function usableModel(id: string): boolean {
  if (!MODEL_ID.test(id)) return false;
  const low = id.toLowerCase();
  return !low.includes("embed") && !low.includes("bge-") && !low.includes("nomic");
}

function cleanLabel(value: unknown, fallback: string): string {
  // oxlint-disable-next-line no-control-regex -- strip control characters from a model label
  const text = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
  return text || fallback;
}

/** Stable inject host id for one person and one desktop endpoint. The proxy port is not in the id. */
export function injectHostId(person: string, endpointId: string): string {
  const hash = createHash("sha256").update(person.trim().toLowerCase()).digest("hex").slice(0, 6);
  const suffix = (endpointId.startsWith("desk") ? endpointId.slice(4) : endpointId).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 18);
  const id = `desk${hash}${suffix}`;
  return isDesktopHostId(id) ? id : "";
}

function assignEndpoints(items: unknown): { ok: true; endpoints: LoopbackEndpoint[] } | { ok: false; error: string } {
  if (!Array.isArray(items)) return { ok: false, error: INVALID_BASE };
  if (items.length > 20) return { ok: false, error: "At most 20 loopback servers." };
  const endpoints: LoopbackEndpoint[] = [];
  const seenUrl = new Set<string>();
  const usedId = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, error: INVALID_BASE };
    const record = item as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "id" && key !== "label" && key !== "baseUrl") return { ok: false, error: INVALID_BASE };
    }
    const baseUrl = normalizeLoopbackBase(record.baseUrl);
    if (!baseUrl) return { ok: false, error: INVALID_BASE };
    if (seenUrl.has(baseUrl)) continue;
    seenUrl.add(baseUrl);
    let id = typeof record.id === "string" ? record.id.trim().toLowerCase() : "";
    if (!isDesktopHostId(id) || usedId.has(id)) id = `desku${randomBytes(4).toString("hex")}`;
    usedId.add(id);
    endpoints.push({ id, label: cleanLabel(record.label, `:${new URL(baseUrl).port}`), baseUrl });
  }
  return { ok: true, endpoints };
}

function tokenFrom(req: IncomingMessage): string | undefined {
  const authorization = req.headers.authorization;
  if (typeof authorization === "string") {
    const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
    if (match) return match[1];
  }
  const key = req.headers["x-api-key"];
  return typeof key === "string" ? key.trim() : undefined;
}

function safeType(value: unknown): string {
  if (typeof value !== "string" || value.length > 100 || /[\r\n]/.test(value)) return "application/json";
  if (!/^(application|text)\/[\w.+-]+/.test(value)) return "application/json";
  return value;
}

function readLimited(req: IncomingMessage, cap: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > cap) {
        finish(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => finish(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => finish(null));
  });
}

const textHeaders = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };

export class DesktopLocalModels {
  private file: string;
  private bridges: BridgeClient;
  private ownerName: (person: string) => string;
  private teamsOf: (person: string) => readonly string[];
  private now: () => number;
  private people = new Map<string, PersonSettings>();
  private published = new Map<string, { endpoints: PublishedEndpoint[] }>();
  // Per-endpoint probe outcomes for the Settings panel. In memory only, like
  // `published`; never fed to the picker (modelsFor/overlay ignore it).
  private probes = new Map<string, LoopbackProbe[]>();
  private hostMeta = new Map<string, { person: string; endpointId: string }>();
  private server: Server | null = null;
  private port = 0;
  private loaded = false;

  constructor(dataDir: string, bridges: BridgeClient, ownerName: (person: string) => string = () => "", teamsOf: (person: string) => readonly string[] = () => [], now: () => number = Date.now) {
    this.ownerName = ownerName;
    this.teamsOf = teamsOf;
    this.now = now;
    this.file = join(dataDir, "desktop-local-models.json");
    this.bridges = bridges;
  }

  /** Bind 127.0.0.1 only. The port is chosen by the OS. */
  listen(): Promise<void> {
    if (this.server) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handle(req, res).catch(reportBackgroundError);
      });
      // Chat completions wait on the bridge job (up to its own timeout).
      // The bridge returns one body, so this socket has to stay open that long.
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
    const pub = key && settings.expose ? this.published.get(key) : undefined;
    const probes = key && settings.expose ? this.probes.get(key) : undefined;
    return {
      expose: settings.expose,
      share: settings.share,
      shareWith: { people: [...settings.shareWith.people], teams: [...settings.shareWith.teams] },
      endpoints: settings.endpoints.map((row) => ({ ...row })),
      published: (pub?.endpoints ?? []).filter((row) => settings.endpoints.some((endpoint) => endpoint.id === row.id)).map((row) => ({ ...row, models: chatModels(row), uses: serverUses(row) })),
      probes: (probes ?? []).filter((row) => settings.endpoints.some((endpoint) => endpoint.id === row.id)).map((row) => ({ ...row })),
      connected: key ? this.bridges.connected(key) : false,
    };
  }

  update(person: string, body: unknown): { ok: true; value: DesktopLocalModelView } | { ok: false; error: string } {
    this.load();
    const key = person.trim().toLowerCase();
    if (!key) return { ok: false, error: "Sign in first." };
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: INVALID_BASE };
    const record = body as Record<string, unknown>;
    for (const name of Object.keys(record)) {
      if (name !== "expose" && name !== "share" && name !== "shareWith" && name !== "endpoints") return { ok: false, error: INVALID_BASE };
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
      const assigned = assignEndpoints(record.endpoints);
      if (!assigned.ok) return assigned;
      endpoints = assigned.endpoints;
    }
    this.people.set(key, { expose, share, shareWith, endpoints });
    if (!expose) { this.published.delete(key); this.probes.delete(key); }
    this.save();
    this.syncPerson(key);
    return { ok: true, value: this.read(key) };
  }

  /** Catalog from the owning desktop: ids, labels, and model ids. No URLs. */
  publish(person: string, body: unknown): { ok: true } | { ok: false; error: string } {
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
        if (typeof model !== "string" || !usableModel(model) || models.includes(model)) continue;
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
    this.published.set(key, { endpoints });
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
      const pub = this.published.get(owner);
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
          const contextWindow = endpoint.details?.[model]?.contextWindow;
          mine.push({ id: encodeInjectId(hostId, model), host: hostId, model, label: labels.get(model) ?? model, serverLabel: endpoint.label || computer, ...(sharedBy ? { sharedBy } : {}), ...(endpoint.anthropic ? { anthropic: true } : {}), ...(contextWindow ? { contextWindow } : {}) });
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
    return this.published.get(meta.person)?.endpoints.find((row) => row.id === meta.endpointId)?.anthropic === true;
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
    const published = this.published.get(meta.person);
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
    const endpoint = this.published.get(meta.person)?.endpoints.find((row) => row.id === meta.endpointId);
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
      for (const row of rows.filter(runs)) options.push({ id: row.id, label: row.label, custom: true, local: true, ...(row.anthropic ? { anthropic: true } : {}), ...(row.contextWindow ? { contextWindow: row.contextWindow } : {}), ...(row.server ? { server: row.server } : {}), ...(row.sharedBy ? { sharedBy: row.sharedBy } : {}) });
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
      }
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
    const match = /^\/d\/(desk[a-z0-9]{3,24})\/v1(\/models|\/chat\/completions|\/messages)$/.exec(url.pathname);
    // A path outside the allowlist is 404 whatever its query, so an SDK call
    // the proxy does not carry (count_tokens?beta=true, HEAD /api/hello) gets
    // the "not here" an engine falls back on, not a refusal.
    if (!match) {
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
    const httpPath = match[2] as "/models" | "/chat/completions" | "/messages";
    // /messages is POST only, and only for a server the desktop probed as speaking it.
    if (httpPath === "/messages" && method !== "POST") {
      res.writeHead(405, textHeaders);
      res.end(DESKTOP_MODEL_REFUSED);
      return;
    }
    const meta = this.hostMeta.get(hostId);
    const caller = personForDesktopGrant(tokenFrom(req));
    if (!meta || !caller) {
      res.writeHead(403, textHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    const settings = this.people.get(meta.person);
    if (!settings?.expose || !this.reaches(meta.person, settings, caller.trim().toLowerCase())) {
      res.writeHead(403, textHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    if (!this.bridges.connected(meta.person)) {
      res.writeHead(503, textHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    const stillPublished = this.published.get(meta.person)?.endpoints.some((row) => row.id === meta.endpointId);
    if (!stillPublished) {
      res.writeHead(503, textHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    if (httpPath === "/messages" && this.published.get(meta.person)?.endpoints.find((row) => row.id === meta.endpointId)?.anthropic !== true) {
      res.writeHead(404, textHeaders);
      res.end(DESKTOP_MODEL_NO_ANTHROPIC);
      return;
    }
    const json = method === "POST" ? await readLimited(req, REQUEST_CAP) : "";
    if (json === null) {
      res.writeHead(413, textHeaders);
      res.end(DESKTOP_MODEL_TOO_LARGE);
      return;
    }
    // The bridge returns one complete() result, so a chat completion (or a
    // Claude Code /v1/messages stream, which arrives as one SSE body) is
    // buffered up to the body cap and the bridge job timeout. There is no
    // second channel.
    let result: unknown;
    const ceiling = httpPath === "/models" ? 30 : COMPLETION_SECONDS;
    const started = this.now();
    try {
      result = await this.bridges.request(meta.person, {
        action: "local_model",
        endpoint: meta.endpointId,
        http_method: method,
        http_path: httpPath,
        ...(method === "POST" ? { json } : {}),
        timeout_seconds: ceiling,
      }, () => true);
    } catch {
      res.writeHead(503, textHeaders);
      res.end(DESKTOP_MODEL_UNAVAILABLE);
      return;
    }
    const record = result && typeof result === "object"
      ? result as { isError?: boolean; content?: unknown; localModel?: { status?: unknown; contentType?: unknown; body?: unknown } }
      : null;
    if (!record || record.isError || typeof record.localModel?.body !== "string") {
      // M-20261123-040: the person reads why, in the computer's own words: an
      // answer that ran out of time is not "the request failed".
      const first = Array.isArray(record?.content) ? record.content[0] as { text?: unknown } | undefined : undefined;
      const why = typeof first?.text === "string" ? first.text.replace(/[\p{Cc}]+/gu, " ").trim().slice(0, 300) : "";
      // "10 minutes" is true only when the request ran its whole time; an
      // earlier stop falls through to the computer's own words
      const ranOut = ceiling === COMPLETION_SECONDS && this.now() - started >= COMPLETION_SECONDS * 1000;
      if (ranOut && /\baborted\b|\btimed? ?out\b/i.test(why)) {
        res.writeHead(504, textHeaders);
        res.end(DESKTOP_MODEL_TIMED_OUT);
        return;
      }
      res.writeHead(502, textHeaders);
      res.end(why ? `The local model request failed on your computer: ${why}` : "The local model request failed.");
      return;
    }
    if (record.localModel.body.length > RESPONSE_CAP) {
      res.writeHead(502, textHeaders);
      res.end("The local model response is too large.");
      return;
    }
    const status = typeof record.localModel.status === "number" && record.localModel.status >= 100 && record.localModel.status <= 599
      ? record.localModel.status
      : 502;
    res.writeHead(status, { "content-type": safeType(record.localModel.contentType), "cache-control": "no-store" });
    res.end(record.localModel.body);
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
        const parsed = parseStored(value);
        const key = person.trim().toLowerCase();
        if (parsed && key) this.people.set(key, parsed);
      }
    } catch { /* missing or unreadable: both switches stay off */ }
  }

  private save(): void {
    const people: Record<string, PersonSettings> = {};
    for (const [person, settings] of this.people) people[person] = settings;
    writeFileAtomic(this.file, JSON.stringify({ people }), { mode: 0o600 });
  }
}

function parseStored(value: unknown): PersonSettings | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.expose !== "boolean" || typeof record.share !== "boolean" || !Array.isArray(record.endpoints)) return null;
  const assigned = assignEndpoints(record.endpoints);
  // a share saved before the recipients existed is the whole organization's, as it was
  const shareWith = parseRecipients(record.shareWith ?? {}) ?? { people: [], teams: [] };
  if (!assigned.ok) return { expose: record.expose, share: record.share, shareWith, endpoints: [] };
  return { expose: record.expose, share: record.share, shareWith, endpoints: assigned.endpoints };
}
