// GAP-5a (#9211): the local model download routes answer with the shared
// transfer state: a pull runs through the desktop bridge, a lost outcome
// stays unobserved, a disk full keeps its reason, and a finished pull is
// ready only once the endpoint's published catalog lists a usable chat entry.
// The endpoint the pull starts against is the route's last probed view, which
// also covers a solo server probing its own loopback.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SEED_ENDPOINTS } from "../../shared/desktop-local-models.ts";
import { clearDesktopInjectHosts } from "../drivers/local-inject.ts";
import { createDesktopBridgeRoutes } from "./desktop-bridge-routes.ts";
import { DesktopBridges } from "./desktop-bridge.ts";
import { DesktopLocalModels } from "./desktop-local-models.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const DESKTOP = "00000000-0000-4000-8000-000000000001";
const SECRET = "c".repeat(64);
const PULL = "/api/me/local-models/pull";

const emptyView = (endpoints: Array<{ id: string; label: string; baseUrl: string }>, transport: "desktop" | "server") => ({
  expose: true, share: false, shareWith: { people: [] as string[], teams: [] as string[] }, endpoints, published: [] as never[],
  probes: endpoints.map((row) => ({ id: row.id, status: "answered" as const })), connected: true, keyed: [] as string[], transport,
});

type ViewFixture = ReturnType<typeof emptyView>;
type Probe = ViewFixture["probes"][number];
type Overrides = { connected?: () => boolean; read?: () => ViewFixture; prepare?: () => Promise<ViewFixture> };

function setup(overrides: Overrides = {}) {
  let resolveBridge: ((result: unknown) => void) | undefined;
  let rejectBridge: ((error: Error) => void) | undefined;
  const request = vi.fn((_person: unknown, _operation: unknown, _active: unknown) =>
    new Promise((resolve, reject) => { resolveBridge = resolve; rejectBridge = reject; }));
  const read = overrides.read ?? (() => ({
    ...emptyView([
      { id: "ep-ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
      { id: "ep-other", label: "Local server", baseUrl: "http://127.0.0.1:8000/v1" },
    ], "desktop"),
    probes: [{ id: "ep-ollama", status: "empty" as const }, { id: "ep-other", status: "answered" as const }],
  }));
  const prepare = overrides.prepare ?? (async () => read());
  const localModels = { read, prepare, update: () => ({ ok: true as const, value: {} }), publish: () => ({ ok: true as const }) };
  const routes = createDesktopBridgeRoutes({
    organization: () => true,
    bridges: { request, connected: overrides.connected ?? (() => true), owns: () => true } as never,
    tunnels: { connected: () => false, selectedBridge: () => null, routedThisSession: () => 0 } as never,
    audit: { record() {}, recent: () => [] } as never,
    workplace: () => ({}),
    localModels,
  });
  const call = async (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) => {
    let answer: { status: number; body: Record<string, unknown> } | undefined;
    await routes({
      req: { headers: { "content-type": "application/json", ...headers } },
      res: { setHeader() {} },
      path, method,
      auth: { kind: "session", session: { id: "ada-1", principalId: ADA } },
      json: (_res: unknown, status: number, value: Record<string, unknown>) => { answer = { status, body: value }; },
      readBody: async () => body,
    } as never);
    return answer!;
  };
  const start = (model = "demo-chat", endpointId = "ep-ollama") => call(PULL, "POST", { model, endpointId });
  const list = () => call(PULL, "GET").then((answer) => answer.body.transfers as Array<Record<string, unknown>>);
  const publish = (endpointId: string, models: string[], details?: Array<Record<string, unknown>>) =>
    call(`/api/desktop-bridge/${DESKTOP}/local-models`, "POST", { endpoints: [{ id: endpointId, models, ...(details ? { details } : {}) }] }, { "x-sagax-bridge-secret": SECRET });
  return { request, call, start, list, publish, settle: (result: unknown) => resolveBridge?.(result), fail: (error: Error) => rejectBridge?.(error) };
}

describe("the local model download routes", () => {
  it("says so at once when no desktop is connected, instead of a pull stuck transferring", async () => {
    let connected = false;
    const { request, call, list } = setup({ connected: () => connected });
    connected = false;
    const answer = await call(PULL, "POST", { model: "demo-chat", endpointId: "ep-ollama" });
    expect(answer.status).toBe(400);
    expect(String(answer.body.error)).toMatch(/not connected/i);
    expect(request).not.toHaveBeenCalled();
    expect(await list()).toHaveLength(0);
    connected = true;
    const started = await call(PULL, "POST", { model: "demo-chat", endpointId: "ep-ollama" });
    expect(started.status).toBe(200);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("starts the pull against the endpoint the route just probed, not only the stored one", async () => {
    // The stored settings have no Ollama; the probed view (a solo server's own,
    // or the desktop's publish) does, with a /v1 base like the real ones.
    const endpoints = [{ id: "ep-other", label: "Local server", baseUrl: "http://127.0.0.1:8000/v1" }];
    const stored = () => emptyView(endpoints, "server");
    const probed: ViewFixture = { ...stored(), endpoints: [...endpoints, { id: "ep-ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" }],
      probes: [{ id: "ep-other", status: "answered" }, { id: "ep-ollama", status: "empty" }] as Probe[] };
    const { request } = setup({ read: stored, prepare: async () => probed });
    const answer = await (async () => {
      const routes = createDesktopBridgeRoutes({
        organization: () => true,
        bridges: { request, connected: () => true } as never,
        tunnels: { connected: () => false, selectedBridge: () => null, routedThisSession: () => 0 } as never,
        audit: { record() {}, recent: () => [] } as never,
        workplace: () => ({}),
        localModels: { read: stored, prepare: async () => probed, update: () => ({ ok: true as const, value: {} }), publish: () => ({ ok: true as const }) },
      });
      let answer: { status: number; body: Record<string, unknown> } | undefined;
      await routes({
        req: { headers: { "content-type": "application/json" } },
        res: { setHeader() {} },
        path: PULL, method: "POST",
        auth: { kind: "session", session: { id: "ada-1", principalId: ADA } },
        json: (_res: unknown, status: number, value: Record<string, unknown>) => { answer = { status, body: value }; },
        readBody: async () => ({ model: "demo-chat", endpointId: "ep-ollama" }),
      } as never);
      return answer!;
    })();
    expect(answer.status).toBe(200);
    expect(answer.body.transfer).toMatchObject({ endpointId: "ep-ollama", capability: "pull" });
    const operation = request.mock.calls[0]![1] as Record<string, unknown>;
    expect(operation).toMatchObject({ http_path: "/api/pull", endpoint: "ep-ollama" });
  });

  it("starts a pull on an Ollama endpoint and lists it while it runs", async () => {
    const { start, list, request } = setup();
    const answer = await start();
    expect(answer.status).toBe(200);
    expect(answer.body.transfer).toMatchObject({ model: "demo-chat", endpointId: "ep-ollama", capability: "pull", phase: "transferring" });
    expect(request).toHaveBeenCalledTimes(1);
    const operation = request.mock.calls[0]![1] as Record<string, unknown>;
    expect(operation).toMatchObject({ action: "local_model", http_method: "POST", http_path: "/api/pull", endpoint: "ep-ollama" });
    expect(JSON.parse(String(operation.json))).toEqual({ model: "demo-chat", stream: false });
    expect(await list()).toHaveLength(1);
    // A second start of the same pull is the same row, not a second job.
    const again = await start();
    expect(again.body.transfer).toEqual(answer.body.transfer);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("refuses an endpoint that cannot pull and a model that is not an id", async () => {
    const { call, start, request } = setup();
    const other = await start("demo-chat", "ep-other");
    expect(other.body.transfer).toMatchObject({ capability: "unsupported", phase: "unsupported" });
    expect(request).not.toHaveBeenCalled();
    expect((await call(PULL, "POST", { model: "bad name!", endpointId: "ep-ollama" })).status).toBe(400);
    expect((await call(PULL, "POST", { model: "demo-chat", endpointId: "nope" })).status).toBe(400);
  });

  it("verifies a finished pull against the catalog the desktop publishes", async () => {
    const { start, list, publish, settle } = setup();
    await start();
    settle({ localModel: { status: 200, body: "{\"status\":\"success\"}" } });
    await vi.waitFor(async () => { expect((await list())[0]).toMatchObject({ phase: "verifying" }); });
    // Another endpoint's catalog, a catalog without the model, and an entry
    // the endpoint marked not ready all leave the pull verifying.
    await publish("ep-somewhere-else", ["demo-chat"]);
    await publish("ep-ollama", ["other-model"]);
    await publish("ep-ollama", ["demo-chat"], [{ id: "demo-chat", ready: false }]);
    await vi.waitFor(async () => { expect((await list())[0]).toMatchObject({ phase: "verifying" }); });
    await publish("ep-ollama", ["demo-chat"], [{ id: "demo-chat" }]);
    await vi.waitFor(async () => { expect((await list())[0]).toMatchObject({ phase: "ready" }); });
  });

  it("keeps a disk full failure and a lost outcome apart", async () => {
    const { start, list, settle, fail } = setup();
    await start("full-model");
    settle({ localModel: { status: 500, body: "{\"error\":\"write /models: no space left on device\"}" } });
    await vi.waitFor(async () => { expect((await list())[0]).toMatchObject({ phase: "failed", reason: "diskFull" }); });
    await start("lost-model");
    fail(new Error("Your computer did not answer in time. The action's outcome is unknown; check before repeating it."));
    await vi.waitFor(async () => { expect((await list())[1]).toMatchObject({ phase: "unobserved" }); });
    await start("refused-model");
    fail(new Error("This local model request was refused."));
    await vi.waitFor(async () => { expect((await list())[2]).toMatchObject({ phase: "failed", reason: "other" }); });
  });
});
// GAP-5b (#9688): the whole path with the real bridge and the real model list:
// the page starts a pull, closes, the computer finishes and publishes its
// catalog, and the model can be picked.
describe("from a finished download to a model that can be picked", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    clearDesktopInjectHosts();
  });

  async function computer() {
    const dir = mkdtempSync(join(tmpdir(), "sagax-model-download-"));
    const session = "ada-1";
    const bridges = new DesktopBridges((key) => key === session ? ADA : null);
    bridges.register({ id: DESKTOP, name: "Test desktop", platform: "linux", attachmentsDir: "/tmp",
      capabilities: { shell: false, browser: false, files: false, fetch: false, computer: false, localVm: false, localModels: true } }, session, SECRET);
    const localModels = new DesktopLocalModels(dir, bridges);
    await localModels.listen();
    cleanups.push(() => { localModels.close(); rmSync(dir, { recursive: true, force: true }); });
    const routes = createDesktopBridgeRoutes({
      organization: () => true, bridges, localModels,
      tunnels: { connected: () => false, selectedBridge: () => null, routedThisSession: () => 0 } as never,
      audit: { record() {}, recent: () => [] } as never,
      workplace: () => ({}),
    });
    const call = async (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) => {
      let answer: { status: number; body: Record<string, unknown> } | undefined;
      await routes({
        req: { headers: { "content-type": "application/json", ...headers } },
        res: { setHeader() {} },
        path, method,
        auth: { kind: "session", session: { id: session, principalId: ADA } },
        json: (_res: unknown, status: number, value: Record<string, unknown>) => { answer = { status, body: value }; },
        readBody: async () => body,
      } as never);
      return answer!;
    };
    const endpoint = SEED_ENDPOINTS.find((row) => row.baseUrl.includes(":11434"))!.id;
    const publish = (models: string[]) => call(`/api/desktop-bridge/${DESKTOP}/local-models`, "POST",
      { endpoints: models.length ? [{ id: endpoint, label: "Ollama", models }] : [], probes: [{ id: endpoint, status: models.length ? "answered" : "empty" }] },
      { "x-sagax-bridge-secret": SECRET });
    return { bridges, localModels, call, publish, endpoint, session };
  }

  // A local server lists a model pulled by its bare name under the ":latest" tag.
  it.each([
    ["demo-chat", "demo-chat:latest"],
    ["demo-chat:7b", "demo-chat:7b"],
    ["registry.example:5000/team/demo-chat", "registry.example:5000/team/demo-chat:latest"],
  ])("lists a download of %s with that computer's models once it is finished, with no view open", async (asked, listed) => {
    const { bridges, localModels, call, publish, endpoint, session } = await computer();
    await publish([]);
    const started = await call(PULL, "POST", { model: asked, endpointId: endpoint });
    expect(started.body.transfer).toMatchObject({ phase: "transferring" });
    const job = await bridges.poll(DESKTOP, session, SECRET, 2000);
    expect(job?.operation).toMatchObject({ action: "local_model", http_path: "/api/pull" });
    // Nothing asks for the progress again: the computer's job is still wanted.
    expect(bridges.liveJob(DESKTOP, session, SECRET, job!.id)).toBe(true);
    expect(localModels.modelsFor(ADA)).toEqual([]);

    bridges.complete(DESKTOP, session, SECRET, job!.id, { localModel: { status: 200, body: "{\"status\":\"success\"}" } });
    await vi.waitFor(async () => {
      expect((await call(PULL, "GET")).body.transfers).toMatchObject([{ model: asked, phase: "verifying" }]);
    });
    await publish([listed]);

    expect(localModels.modelsFor(ADA).map((row) => row.model)).toEqual([listed]);
    expect((await call(PULL, "GET")).body.transfers).toMatchObject([{ model: asked, phase: "ready" }]);
  });

  it("keeps a tagged download waiting when only another tag is listed", async () => {
    const { bridges, call, publish, endpoint, session } = await computer();
    await publish([]);
    await call(PULL, "POST", { model: "demo-chat:7b", endpointId: endpoint });
    const job = await bridges.poll(DESKTOP, session, SECRET, 2000);
    bridges.complete(DESKTOP, session, SECRET, job!.id, { localModel: { status: 200, body: "{}" } });
    await vi.waitFor(async () => {
      expect((await call(PULL, "GET")).body.transfers).toMatchObject([{ phase: "verifying" }]);
    });
    await publish(["demo-chat:latest"]);
    expect((await call(PULL, "GET")).body.transfers).toMatchObject([{ phase: "verifying" }]);
  });
});
