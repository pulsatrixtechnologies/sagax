import { once } from "node:events";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { probeLoopbackCatalog } from "../../electron/local-models.mjs";
import { normalizeEndpointBase, type LoopbackEndpoint, type LoopbackProbe } from "../../shared/desktop-local-models.ts";
import { ownInjectHostId, removeOwnInjectHost, upsertOwnInjectHost } from "../drivers/local-inject.ts";
import { fetchLocalModel } from "../drivers/local-model-fetch.ts";
import { desktopModelGrant } from "./desktop-model-grant.ts";
import { readLimited, safeType, tokenFrom } from "./desktop-proxy-request.ts";
import { chatModels, parseDetails, usableModel, type PublishedEndpoint } from "./local-model-catalog.ts";
import type { LocalModelEndpointKeys } from "./local-model-endpoint-keys.ts";

type Settings = { expose: boolean; endpoints: LoopbackEndpoint[] };
/** What an engine asks of a shared address. Images, voices and transcriptions
 * stay with the person whose address it is. */
const SHARED_PATHS = new Set(["/models", "/chat/completions", "/completions", "/responses", "/messages", "/messages/count_tokens"]);
/** A whole conversation with its pictures, kept in memory while it is sent. */
const SHARED_INPUT_BYTES = 64_000_000;
const SHARED_HEADERS = ["accept", "content-type", "anthropic-version", "anthropic-beta"] as const;
type SoloCatalog = { endpoints: PublishedEndpoint[]; probes: LoopbackProbe[] };

export function mergeCatalogs(desktop: PublishedEndpoint[], probes: LoopbackProbe[], solo?: SoloCatalog) {
  const rows = new Map<string, PublishedEndpoint>();
  for (const row of [...(solo?.endpoints ?? []), ...desktop]) {
    const models = [...new Set([...(rows.get(row.id)?.models ?? []), ...chatModels(row)])];
    rows.set(row.id, { ...row, models });
  }
  const statuses = new Map(probes.map((row) => [row.id, row]));
  for (const probe of solo?.probes ?? []) {
    if (statuses.get(probe.id)?.status !== "answered") statuses.set(probe.id, probe);
  }
  return { endpoints: [...rows.values()], probes: [...statuses.values()] };
}

export class SoloLocalModels {
  /** Each registered own host, with the person and the endpoint it stands for. */
  readonly owners = new Map<string, { person: string; endpoint: LoopbackEndpoint }>();
  private pending = new Map<string, symbol>();
  readonly catalogs = new Map<string, SoloCatalog>();

  private keys: LocalModelEndpointKeys | null;
  private send: typeof fetch;

  constructor(keys: LocalModelEndpointKeys | null, send: typeof fetch = fetch) {
    this.keys = keys;
    this.send = send;
  }

  invalidate(person: string): void {
    this.pending.delete(person);
    this.catalogs.delete(person);
  }

  close(): void {
    this.pending.clear();
    this.catalogs.clear();
    this.clearHosts();
  }

  private clearHosts(): void {
    for (const id of this.owners.keys()) removeOwnInjectHost(id);
    this.owners.clear();
  }

  /** `port`: this server's proxy, which serves these addresses to the people they are shared with. */
  sync(people: ReadonlyMap<string, Settings>, port: number): void {
    this.clearHosts();
    for (const [person, settings] of people) {
      if (!settings.expose) continue;
      for (const endpoint of settings.endpoints) {
        const id = ownInjectHostId(person, endpoint.id);
        if (!id) continue;
        const apiKey = this.keys?.get(person, endpoint.id);
        try {
          upsertOwnInjectHost({ id, label: endpoint.label || "Computer", baseUrl: endpoint.baseUrl, ...(apiKey ? { apiKey } : {}) }, { person, port });
          this.owners.set(id, { person, endpoint });
        } catch { /* a stored row that no longer normalizes is skipped */ }
      }
    }
  }

  async probe(person: string, settings: Settings): Promise<void> {
    this.pending.delete(person);
    if (!settings.expose) return this.invalidate(person);
    const ticket = Symbol();
    this.pending.set(person, ticket);
    const checked: typeof fetch = (url, init) => fetchLocalModel(String(url), init ?? {}, this.send);
    const normalize = (value: unknown) => normalizeEndpointBase(value, true);
    const rows = await Promise.all(settings.endpoints.map(async (endpoint) => {
      const apiKey = this.keys?.get(person, endpoint.id);
      const probed = await probeLoopbackCatalog(endpoint.baseUrl, checked, apiKey, normalize);
      return { endpoint, probed };
    }));
    const endpoints: PublishedEndpoint[] = [];
    const probes: LoopbackProbe[] = [];
    for (const { endpoint, probed } of rows) {
      if (!probed) {
        probes.push({ id: endpoint.id, status: "offline" });
        continue;
      }
      probes.push({ id: endpoint.id, status: probed.status });
      const models = Array.isArray(probed.models)
        ? probed.models.filter((id: unknown): id is string => typeof id === "string" && usableModel(id, probed.details))
        : [];
      if (!models.length) continue;
      const details = parseDetails(probed.details, models);
      endpoints.push({
        id: endpoint.id,
        label: endpoint.label,
        models,
        ...(probed.anthropic === true ? { anthropic: true } : {}),
        ...(details ? { details } : {}),
      });
    }
    if (this.pending.get(person) === ticket) {
      this.catalogs.set(person, { endpoints, probes });
      this.pending.delete(person);
    }
  }

  /** One request of a person this address is shared with, as their engine
   * wrote it: the server's own status, error and stream come back whole. The
   * share is read at each request (`reaches`), and the saved key stays here.
   * `path`: the part after /v1, with its query. */
  async serveShared(req: IncomingMessage, res: ServerResponse, hostId: string, path: string, reaches: (owner: string, who: string) => boolean): Promise<void> {
    const text = (status: number, words: string) => { res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(words); };
    const route = path.split("?", 1)[0]!;
    if (!SHARED_PATHS.has(route)) return text(404, "This shared model does not serve that address.");
    if (req.method !== (route === "/models" ? "GET" : "POST")) return text(405, "This shared model does not serve that request.");
    const grant = desktopModelGrant(tokenFrom(req));
    const own = this.owners.get(hostId);
    const allowed = () => Boolean(grant && !grant.desktopId && own && this.owners.get(hostId)?.endpoint.baseUrl === own.endpoint.baseUrl && reaches(own.person, grant.person));
    if (!own || !allowed()) return text(403, "This local model is not shared with you.");
    const body = req.method === "POST" ? await readLimited(req, SHARED_INPUT_BYTES) : undefined;
    if (body === null) return text(413, "This request is too large for the shared model.");
    if (!allowed()) return text(403, "This local model is not shared with you.");
    const key = this.keys?.get(own.person, own.endpoint.id) ?? "local";
    const headers: Record<string, string | number> = { authorization: `Bearer ${key}`, "x-api-key": key, ...(body ? { "content-length": body.length } : {}) };
    for (const name of SHARED_HEADERS) if (typeof req.headers[name] === "string") headers[name] = req.headers[name];
    // node:http and not fetch: a local model may take minutes before its first
    // word, and fetch gives up after five.
    await fetchLocalModel(own.endpoint.baseUrl + path, {}, (address) => new Promise<Response>((resolve, reject) => {
      const out = request(String(address), { method: req.method, headers }, (answer) => {
        const wait = answer.headers["retry-after"];
        res.writeHead(answer.statusCode ?? 502, { "content-type": safeType(answer.headers["content-type"]), "cache-control": "no-store", ...(wait ? { "retry-after": wait } : {}) });
        res.flushHeaders();
        pipeline(answer, res).then(() => resolve(new Response(null)), reject);
      });
      out.once("error", reject);
      res.once("close", () => out.destroy());
      out.end(body);
    }));
  }

  async forward(person: string, endpoint: LoopbackEndpoint, path: string, raw: Buffer | null,
    contentType: string | undefined, cap: number, res: ServerResponse): Promise<void> {
    const key = this.keys?.get(person, endpoint.id) ?? "local";
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600_000)]);
    const response = await fetchLocalModel(endpoint.baseUrl + path, {
      method: raw ? "POST" : "GET", signal,
      headers: { Authorization: `Bearer ${key}`, "content-type": contentType ?? "application/json" },
      body: raw ? new Uint8Array(raw) : undefined,
    }, this.send);
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      res.writeHead(502).end();
      return;
    }
    res.setHeader("content-type", safeType(response.headers.get("content-type")));
    res.setHeader("cache-control", "no-store");
    const reader = response.body.getReader();
    let bytes = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > cap) throw new Error("Local model response too large");
        if (!res.write(chunk.value)) await once(res, "drain", { signal });
      }
      res.end();
    } finally {
      await reader.cancel();
    }
  }
}
