// GAP-5a (#9211): the transfer state of a local model download on the
// person's own computer. The route (desktop-bridge-routes.ts) starts a pull
// through the desktop bridge: a local_model call to the endpoint's /api/pull,
// the one allowlisted path that downloads. What the bridge answers moves the
// shared state (shared/model-download.ts): an outcome the bridge lost track
// of stays "unobserved" and the download is not claimed cancelled, a disk
// full keeps its reason, and a finished pull is only ready once the
// endpoint's next published catalog lists a usable chat entry for the model.
// The endpoint list it checks is the last catalog the route probed (the
// desktop's, or a solo server's own), not only what is stored.
import { randomUUID } from "node:crypto";
import { isOllamaEndpoint } from "../../shared/desktop-local-models.ts";
import { modelDownload, updateDownload, type DownloadEvent, type ModelDownload } from "../../shared/model-download.ts";
import { DESKTOP_BRIDGE_MESSAGES, type DesktopBridges } from "./desktop-bridge.ts";
import type { DesktopLocalModelView } from "./desktop-local-models.ts";
import { LOCAL_MODEL_PULL_PATH } from "./desktop-bridge-operation.ts";

const DISK_FULL = /disk (?:is )?full|no space left/i;
// The bridge's own words when its deadline passed without a result.
const OUTCOME_UNKNOWN = /outcome is unknown/i;
const MODEL_ID = /^[\w][\w.:+/-]{0,199}$/;
const DESKTOP_ID = /^[0-9a-f-]{36}$/;
const MAX_TRACKED = 50;

/** The one shape a bridge answer carries for a local_model call. */
type BridgeResult = { localModel?: { status?: number; body?: unknown } };
type EndpointRow = { id: string; baseUrl: string };

export interface TransferSettings { endpoints: ReadonlyArray<EndpointRow> }

/** A download the bridge is still working on (or lost track of): the state a
 * pull passes through before it is ready, failed or cancelled. */
function inFlight(phase: ModelDownload["phase"]): boolean {
  return phase === "transferring" || phase === "unobserved" || phase === "verifying";
}

/** The saved endpoints of a read view, or null when it is not a view. */
function endpointsOf(view: TransferSettings | DesktopLocalModelView | null | undefined): readonly EndpointRow[] | null {
  return view && Array.isArray(view.endpoints) ? view.endpoints : null;
}

/** The published catalog's per-model facts (a list of {id, ...} rows, the
 * shape the desktop publishes) as the map the shared state reads. */
function detailsById(value: unknown): Record<string, { ready?: boolean; capabilities?: readonly string[] }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: Record<string, { ready?: boolean; capabilities?: readonly string[] }> = {};
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { id?: unknown; ready?: unknown; capabilities?: unknown };
    if (typeof row.id !== "string") continue;
    out[row.id] = {
      ...(typeof row.ready === "boolean" ? { ready: row.ready } : {}),
      ...(Array.isArray(row.capabilities) ? { capabilities: row.capabilities.filter((entry): entry is string => typeof entry === "string") } : {}),
    };
  }
  return out;
}

/** What a bridge answer means for the tracked download. */
function outcomeEvent(key: { targetId: string; endpointId: string; operationId: string }, result: unknown): DownloadEvent {
  const row = (result && typeof result === "object" ? result : {}) as BridgeResult;
  const status = typeof row.localModel?.status === "number" ? row.localModel.status : 0;
  if (status >= 200 && status < 300) return { ...key, type: "completed" };
  const text = typeof row.localModel?.body === "string" ? row.localModel.body : "";
  return { ...key, type: "failed", reason: DISK_FULL.test(text) ? "diskFull" : "other" };
}

export class LocalModelTransfers {
  private rows = new Map<string, { person: string; state: ModelDownload }>();
  private bridges: Pick<DesktopBridges, "request" | "connected">;
  private settingsOf: (person: string) => TransferSettings | null;
  /** The last catalog probed per person (the route hands it in before a
   * start), which also covers a solo server probing its own loopback. */
  private lastViews = new Map<string, TransferSettings>();

  constructor(bridges: Pick<DesktopBridges, "request" | "connected">, settingsOf: (person: string) => TransferSettings | null) {
    this.bridges = bridges;
    this.settingsOf = settingsOf;
  }

  /** Remember a freshly probed view, so start() reads it over the stored one. */
  refresh(person: string, view: DesktopLocalModelView | null | undefined): void {
    const endpoints = endpointsOf(view);
    const key = person.trim().toLowerCase();
    if (!key || !endpoints) { this.lastViews.delete(key); return; }
    this.lastViews.set(key, { endpoints });
  }

  /** The person's endpoints: the last probed view when there is one, else
   * the stored settings (an install whose local models were never read). */
  private endpointsOf(person: string): readonly EndpointRow[] | null {
    const key = person.trim().toLowerCase();
    return this.lastViews.get(key)?.endpoints ?? endpointsOf(this.settingsOf(key));
  }

  /** Start one download on the person's own computer, or say why not. An
   * endpoint that cannot pull (not Ollama) records "unsupported" and sends
   * nothing; a pull already running for the same model stays that row; with
   * no connected desktop nothing is recorded and the offline error says so. */
  start(person: string, body: unknown): { state: ModelDownload } | { error: string } {
    const key = person.trim().toLowerCase();
    const input = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const model = typeof input.model === "string" ? input.model.trim() : "";
    if (!MODEL_ID.test(model)) return { error: "model must be a model id" };
    const endpointId = typeof input.endpointId === "string" ? input.endpointId : "";
    const endpoints = this.endpointsOf(key);
    const endpoint = endpoints?.find((row) => row.id === endpointId);
    if (!endpoint) return { error: "endpointId must be one of your local servers" };
    const desktopId = typeof input.desktopId === "string" && DESKTOP_ID.test(input.desktopId) ? input.desktopId : undefined;
    // With no connected desktop the pull would sit "transferring" with
    // nothing ever running it: say so now, before the row exists.
    if (this.bridges.connected && !this.bridges.connected(key)) return { error: DESKTOP_BRIDGE_MESSAGES.offline };
    for (const row of this.rows.values()) {
      if (row.person === key && row.state.endpointId === endpointId && row.state.model === model && inFlight(row.state.phase)) return { state: row.state };
    }
    const ids = { targetId: desktopId ?? "", endpointId, operationId: randomUUID() };
    const state = modelDownload(ids, model, isOllamaEndpoint(endpoint.baseUrl) ? "pull" : "unsupported");
    this.remember(key, state);
    if (state.phase === "transferring") this.follow(key, state, desktopId);
    return { state };
  }

  /** The person's downloads, oldest first: what the settings page shows. */
  view(person: string): ModelDownload[] {
    const key = person.trim().toLowerCase();
    return [...this.rows.values()].filter((row) => row.person === key).map((row) => row.state);
  }

  /** A catalog the desktop published (the bridge's publish route): a pull
   * waiting to verify moves to ready when that catalog lists the model with
   * a usable chat entry, and stays verifying otherwise. */
  published(person: string, body: unknown): void {
    const key = person.trim().toLowerCase();
    const endpoints = (body && typeof body === "object" ? (body as { endpoints?: unknown }).endpoints : undefined);
    if (!Array.isArray(endpoints)) return;
    for (const item of endpoints) {
      if (!item || typeof item !== "object") continue;
      const row = item as { id?: unknown; models?: unknown; details?: unknown };
      if (typeof row.id !== "string" || !Array.isArray(row.models)) continue;
      const details = detailsById(row.details);
      for (const tracked of this.rows.values()) {
        if (tracked.person !== key || tracked.state.phase !== "verifying" || tracked.state.endpointId !== row.id) continue;
        tracked.state = updateDownload(tracked.state, {
          targetId: tracked.state.targetId, endpointId: row.id, operationId: tracked.state.operationId,
          type: "catalog", catalog: { id: row.id, models: row.models as string[], ...(details ? { details } : {}) },
        });
      }
    }
  }

  private remember(person: string, state: ModelDownload): void {
    if (this.rows.size >= MAX_TRACKED) {
      const oldest = this.rows.keys().next();
      if (!oldest.done) this.rows.delete(oldest.value);
    }
    this.rows.set(state.operationId, { person, state });
  }

  private follow(person: string, state: ModelDownload, desktopId: string | undefined): void {
    const ids = { targetId: state.targetId, endpointId: state.endpointId, operationId: state.operationId };
    const active = () => this.rows.has(state.operationId);
    void this.bridges.request(person, {
      action: "local_model", http_method: "POST", http_path: LOCAL_MODEL_PULL_PATH,
      endpoint: ids.endpointId, json: JSON.stringify({ model: state.model, stream: false }), timeout_seconds: 600,
    }, active, undefined, desktopId).then(
      (result) => this.apply(state.operationId, outcomeEvent(ids, result)),
      (error: unknown) => this.apply(state.operationId, OUTCOME_UNKNOWN.test(String((error as Error)?.message ?? ""))
        ? { ...ids, type: "stopWatching" }
        : { ...ids, type: "failed", reason: "other" }),
    );
  }

  private apply(operationId: string, event: DownloadEvent): void {
    const row = this.rows.get(operationId);
    if (!row) return;
    row.state = updateDownload(row.state, event);
  }
}