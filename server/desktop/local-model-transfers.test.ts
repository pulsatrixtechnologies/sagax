// GAP-5a (#9211): the local model download routes answer with the shared
// transfer state: a pull runs through the desktop bridge, a lost outcome
// stays unobserved, a disk full keeps its reason, and a finished pull is
// ready only once the endpoint's published catalog lists a usable chat entry.
import { describe, expect, it, vi } from "vitest";

import { createDesktopBridgeRoutes } from "./desktop-bridge-routes.ts";
import { LocalModelTransfers } from "./local-model-transfers.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const DESKTOP = "00000000-0000-4000-8000-000000000001";
const SECRET = "c".repeat(64);
const PULL = "/api/me/local-models/pull";

function setup() {
  let resolveBridge: ((result: unknown) => void) | undefined;
  let rejectBridge: ((error: Error) => void) | undefined;
  const request = vi.fn((_person: unknown, _operation: unknown, _active: unknown) =>
    new Promise((resolve, reject) => { resolveBridge = resolve; rejectBridge = reject; }));
  const transfers = new LocalModelTransfers(
    { request } as never,
    () => ({ endpoints: [
      { id: "ep-ollama", baseUrl: "http://127.0.0.1:11434" },
      { id: "ep-other", baseUrl: "http://127.0.0.1:8000" },
    ] }),
  );
  const routes = createDesktopBridgeRoutes({
    organization: () => true,
    bridges: { owns: () => true } as never,
    tunnels: { connected: () => false, selectedBridge: () => null, routedThisSession: () => 0 } as never,
    audit: { record() {}, recent: () => [] } as never,
    workplace: () => ({}),
    localModels: { read: () => ({}), update: () => ({ ok: true as const, value: {} }), publish: () => ({ ok: true as const }) },
    localModelTransfers: transfers,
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
  return { request, transfers, call, start, list, publish, settle: (result: unknown) => resolveBridge?.(result), fail: (error: Error) => rejectBridge?.(error) };
}

describe("the local model download routes", () => {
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