import { once } from "node:events";
import type { ServerResponse } from "node:http";
import { probeLoopbackCatalog } from "../../electron/local-models.mjs";
import { normalizeEndpointBase, type LoopbackEndpoint, type LoopbackProbe } from "../../shared/desktop-local-models.ts";
import { ownInjectHostId, removeOwnInjectHost, upsertOwnInjectHost } from "../drivers/local-inject.ts";
import { fetchLocalModel } from "../drivers/local-model-fetch.ts";
import { safeType } from "./desktop-proxy-request.ts";
import { chatModels, parseDetails, usableModel, type PublishedEndpoint } from "./local-model-catalog.ts";
import type { LocalModelEndpointKeys } from "./local-model-endpoint-keys.ts";

type Settings = { expose: boolean; endpoints: LoopbackEndpoint[] };

/** The catalog another person may see when this server shares its own
 * addresses with them: what the server last found there. */
export function soloSharedCatalog(solo: SoloLocalModels | undefined, owner: string, viewer: string): SoloCatalog | undefined {
  return solo && viewer && viewer !== owner ? solo.catalogs.get(owner) : undefined;
}

/** The person a solo own host id belongs to, or null: the id hashes the
 * person, so only the endpoints they saved list it. */
export function soloHostOwner(people: ReadonlyMap<string, Settings>, hostId: string): { person: string; endpointId: string } | null {
  for (const [person, settings] of people) {
    const endpoint = settings.endpoints.find((row) => ownInjectHostId(person, row.id) === hostId);
    if (endpoint) return { person, endpointId: endpoint.id };
  }
  return null;
}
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
  private ownHostIds = new Set<string>();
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
    for (const id of this.ownHostIds) removeOwnInjectHost(id);
    this.ownHostIds.clear();
  }

  sync(people: ReadonlyMap<string, Settings>): void {
    this.clearHosts();
    for (const [person, settings] of people) {
      if (!settings.expose) continue;
      for (const endpoint of settings.endpoints) {
        const id = ownInjectHostId(person, endpoint.id);
        if (!id) continue;
        const apiKey = this.keys?.get(person, endpoint.id);
        try {
          upsertOwnInjectHost({ id, label: endpoint.label || "Computer", baseUrl: endpoint.baseUrl, ...(apiKey ? { apiKey } : {}) });
          this.ownHostIds.add(id);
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
