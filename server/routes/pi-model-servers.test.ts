// #2983: a person's own model servers for pi over HTTP (add, test, edit,
// remove), the sealed store, the probe, and the pi provider they become.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { LOCAL_MODELS_REFRESH_FRESH_MS } from "../../shared/local-model-engines.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import {
  mergeModelServers,
  ownModelServers,
  ownServerOnThisNetwork,
  PiOwnModelServersStore,
  PI_OWN_MODEL_SERVERS_FILE,
  probeModelServer,
  type ProbeResult,
} from "../pi-own-model-servers.ts";
import { createPiModelServerRoutes } from "./pi-model-servers.ts";
import { PASS } from "./table.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function store() {
  const dir = mkdtempSync(join(tmpdir(), "pi-servers-"));
  dirs.push(dir);
  const key = randomBytes(32);
  // `open`: the same folder read by a fresh process (nothing kept in memory).
  return {
    dir,
    store: new PiOwnModelServersStore(dir, () => ({ kind: "key", key }) as never),
    open: () => new PiOwnModelServersStore(dir, () => ({ kind: "key", key }) as never),
  };
}

function harness(
  initialProbe: (url: string, key?: string) => Promise<ProbeResult> = async () => ({ ok: true, models: [{ id: "qwen", contextWindow: 32768 }] }),
) {
  const { dir, store: s } = store();
  let who: string | null = "pr_alice";
  let probe = initialProbe;
  let clock = new Date("2026-11-08T12:00:00Z");
  const probes: Array<{ url: string; key?: string }> = [];
  const route = createPiModelServerRoutes({
    scope: () => (who === null ? null : { principalId: who }),
    store: s,
    probe: async (url, key) => { probes.push({ url, key }); return probe(url, key); },
    now: () => clock,
  });
  const call = async (method: string, path: string, body?: unknown, type = "application/json") => {
    const sent: Array<{ status: number; body: any }> = [];
    const out = await route({
      req: { headers: { "content-type": type } } as never,
      res: {} as never, url: new URL(`http://localhost${path}`), path, method, auth: {} as RequestAuth,
      json: ((_: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as never,
      readBody: (async () => body) as never,
    });
    return { out, sent: sent[0]! };
  };
  return {
    call,
    dir,
    store: s,
    probes,
    as(id: string | null) { who = id; },
    /** What the person's servers answer from now on. */
    answers(next: (url: string, key?: string) => Promise<ProbeResult>) { probe = next; },
    /** Time moves: the model menu opened again a while later. */
    advance(ms: number) { clock = new Date(clock.getTime() + ms); },
  };
}

const BASE = "/api/me/pi-model-servers";

describe("pi model server routes", () => {
  it("adds and tests a server, then lists it without its key", async () => {
    const h = harness();
    const added = await h.call("POST", BASE, { name: "oMLX", url: "http://127.0.0.1:8000/v1/", key: "sk-local" });
    expect(added.sent.status).toBe(201);
    expect(added.sent.body.server).toMatchObject({ name: "oMLX", url: "http://127.0.0.1:8000/v1", configured: true, models: [{ id: "qwen", contextWindow: 32768 }] });
    expect(added.sent.body.server.provider).toBe(`px-own-${added.sent.body.server.id}`);
    expect(added.sent.body.test).toEqual({ ok: true, models: 1 });
    expect(h.probes).toEqual([{ url: "http://127.0.0.1:8000/v1", key: "sk-local" }]);
    const listed = await h.call("GET", BASE);
    expect(JSON.stringify(listed.sent.body)).not.toContain("sk-local");
    expect(listed.sent.body.servers).toHaveLength(1);
    // sealed on disk: neither the key nor the name in clear
    const raw = readFileSync(join(h.dir, "principals", "pr_alice", PI_OWN_MODEL_SERVERS_FILE), "utf8");
    expect(raw).not.toContain("sk-local");
    expect(raw).not.toContain("oMLX");
  });

  it("keeps a server whose test failed and says why", async () => {
    const h = harness(async () => ({ ok: false, error: "The server could not be reached at this address." }));
    const added = await h.call("POST", BASE, { name: "Ollama", url: "http://localhost:11434/v1" });
    expect(added.sent.status).toBe(201);
    expect(added.sent.body.test).toEqual({ ok: false, error: "The server could not be reached at this address." });
    expect(added.sent.body.server.models).toEqual([]);
    expect(ownModelServers(h.store.list({ principalId: "pr_alice" }))).toEqual([]);
  });

  it("edits, drops the key, re-tests and removes", async () => {
    const h = harness();
    const id = (await h.call("POST", BASE, { name: "Box", url: "https://llm.example.test/v1", key: "k1" })).sent.body.server.id;
    const renamed = await h.call("PATCH", `${BASE}/${id}`, { name: "Box 2" });
    expect(renamed.sent.body.server.name).toBe("Box 2");
    expect(renamed.sent.body.test).toBeUndefined();
    expect(h.probes).toHaveLength(1);
    const dropped = await h.call("PATCH", `${BASE}/${id}`, { key: "" });
    expect(dropped.sent.body.server.configured).toBe(false);
    expect(h.probes).toHaveLength(2);
    const tested = await h.call("POST", `${BASE}/${id}/test`);
    expect(tested.sent.body.test).toEqual({ ok: true, models: 1 });
    expect(tested.sent.body.server.checkedAt).toBe("2026-11-08T12:00:00.000Z");
    expect((await h.call("DELETE", `${BASE}/${id}`)).sent.status).toBe(200);
    expect((await h.call("GET", BASE)).sent.body.servers).toEqual([]);
  });

  it("refuses a public http address, a bad body and a wrong content type", async () => {
    const h = harness();
    expect((await h.call("POST", BASE, { name: "Open", url: "http://8.8.8.8/v1" })).sent.status).toBe(400);
    expect((await h.call("POST", BASE, { name: "", url: "https://a.example.test/v1" })).sent.status).toBe(400);
    expect((await h.call("POST", BASE, { name: "A", url: "https://a.example.test/v1", extra: 1 })).sent.status).toBe(400);
    expect((await h.call("POST", BASE, { name: "A", url: "https://a.example.test/v1" }, "text/plain")).sent.status).toBe(415);
    expect((await h.call("PUT", BASE)).sent.status).toBe(405);
    expect(h.probes).toHaveLength(0);
  });

  it("keeps each person's servers apart and needs a signed-in person", async () => {
    const h = harness();
    const id = (await h.call("POST", BASE, { name: "Mine", url: "https://a.example.test/v1" })).sent.body.server.id;
    h.as("pr_bob");
    expect((await h.call("GET", BASE)).sent.body.servers).toEqual([]);
    expect((await h.call("DELETE", `${BASE}/${id}`)).sent.status).toBe(404);
    h.as(null);
    expect((await h.call("GET", BASE)).sent.status).toBe(403);
  });

  it("asks the servers again when the model menu opens, not twice in one window (#5929)", async () => {
    const h = harness(async () => ({ ok: true as const, models: [{ id: "demo-fast", name: "Demo Fast", contextWindow: 262144 }] }));
    const added = await h.call("POST", BASE, { name: "Demo server", url: "http://127.0.0.1:8000/v1" });
    const id = added.sent.body.server.id as string;
    expect(h.probes).toHaveLength(1);
    // The menu opened again right away: the list is fresh, nobody is asked.
    expect((await h.call("POST", `${BASE}/refresh`)).sent.body).toMatchObject({ refreshed: 0 });
    expect(h.probes).toHaveLength(1);
    // A model added on the server shows up at the next opening.
    h.answers(async () => ({
      ok: true as const,
      models: [{ id: "demo-fast", name: "Demo Fast", contextWindow: 262144 }, { id: "demo-mini", name: "Demo Mini" }],
    }));
    h.advance(LOCAL_MODELS_REFRESH_FRESH_MS);
    const refreshed = await h.call("POST", `${BASE}/refresh`);
    expect(refreshed.sent.status).toBe(200);
    expect(refreshed.sent.body.refreshed).toBe(1);
    expect((await h.call("GET", BASE)).sent.body.servers[0].models).toEqual([
      { id: "demo-fast", name: "Demo Fast", contextWindow: 262144 },
      { id: "demo-mini", name: "Demo Mini" },
    ]);
    // A server that stopped answering keeps the list the person can see.
    h.answers(async () => ({ ok: false as const, error: "The server could not be reached at this address." }));
    h.advance(LOCAL_MODELS_REFRESH_FRESH_MS);
    expect((await h.call("POST", `${BASE}/refresh`)).sent.body).toMatchObject({ refreshed: 0 });
    expect((await h.call("GET", BASE)).sent.body.servers[0].models).toHaveLength(2);
    // The refresh takes no body, and only the refresh verb is allowed there.
    expect((await h.call("GET", `${BASE}/refresh`)).sent.status).toBe(405);
    // a server id never reads as the refresh word
    expect((await h.call("POST", `${BASE}/${id}/refresh`)).out).toBe(PASS);
  });

  it("passes other paths", async () => {
    const h = harness();
    expect((await h.call("GET", "/api/me/other")).out).toBe(PASS);
    expect((await h.call("GET", `${BASE}/refresh-me`)).out).toBe(PASS);
  });
});

describe("pi own model servers", () => {
  it("become pi providers, Perspicax's first", () => {
    const own = ownModelServers([{ id: "sx-0123456789", name: "Local", url: "http://127.0.0.1:8000/v1", models: [{ id: "m" }] }]);
    expect(own[0]).toMatchObject({ instanceId: "sx-0123456789", scope: "personal", apiKey: "", models: [{ id: "m" }] });
    const merged = mergeModelServers([{ ...own[0]!, name: "From Perspicax" }], own);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.name).toBe("From Perspicax");
  });

  it("#6571: a model on a server of this machine or network reads as local, a remote one or another provider's does not", () => {
    const servers = [
      { id: "sx-0123456789", url: "http://127.0.0.1:8000/v1" },
      { id: "sx-aaaaaaaaaa", url: "http://192.168.1.20:11434/v1" },
      { id: "sx-bbbbbbbbbb", url: "https://models.example.com/v1" },
    ];
    expect(ownServerOnThisNetwork(servers, "px-own-sx-0123456789/m")).toBe(true);
    expect(ownServerOnThisNetwork(servers, "px-own-sx-aaaaaaaaaa/m")).toBe(true);
    expect(ownServerOnThisNetwork(servers, "px-own-sx-bbbbbbbbbb/m")).toBe(false);
    expect(ownServerOnThisNetwork(servers, "px-own-sx-cccccccccc/m")).toBe(false);
    expect(ownServerOnThisNetwork(servers, "px-org-sx-0123456789/m")).toBe(false);
    expect(ownServerOnThisNetwork(servers, "anthropic/claude-sonnet-5")).toBe(false);
    expect(ownServerOnThisNetwork(servers, "m")).toBe(false);
    expect(ownServerOnThisNetwork(servers, null)).toBe(false);
  });

  it("probes only the chat models of a gateway", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ data: [
      { id: "demo-flash", capabilities: ["chat.completions"] },
      { id: "demo-image", capabilities: ["images.generations"] },
      { id: "demo-voice", capabilities: ["audio.speech"] },
      { id: "plain" },
    ] }), { status: 200 })) as unknown as typeof fetch;
    expect(await probeModelServer("http://h/v1", undefined, fetchImpl)).toEqual({ ok: true, models: [{ id: "demo-flash" }, { id: "plain" }] });
  });

  it("keeps the server's names, its window and its vision, and leaves out what cannot chat (#5929)", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ data: [
      { id: "demo-fast", name: "Demo Fast", context_length: 262144, supported_input_modalities: ["text"], supported_output_modalities: ["text"] },
      { id: "demo-vision", name: "Demo Vision", supported_input_modalities: ["text", "image"], supported_output_modalities: ["text"] },
      // The model that paints and the model that speak are not chat rows, even
      // when the server sizes them.
      { id: "demo-paint", name: "Demo Paint", context_length: 131072, supported_output_modalities: ["image"] },
      { id: "demo-voice", name: "Demo Voice", supported_output_modalities: ["audio"] },
    ] }), { status: 200 })) as unknown as typeof fetch;
    expect(await probeModelServer("http://h/v1", undefined, fetchImpl)).toEqual({ ok: true, models: [
      { id: "demo-fast", name: "Demo Fast", contextWindow: 262144 },
      { id: "demo-vision", name: "Demo Vision", input: ["text", "image"] },
    ] });
  });

  it("shows the server's own names, the window it gave and nothing else", () => {
    const [server] = ownModelServers([{
      id: "sx-0123456789",
      name: "Demo server",
      url: "http://127.0.0.1:8000/v1",
      models: [
        { id: "demo-fast", name: "Demo Fast", contextWindow: 262144 },
        { id: "demo-mini", name: "Demo Mini" },
        { id: "demo-mini-chat", name: "Demo Mini" },
        { id: "demo-vision", name: "Demo Vision", input: ["text", "image"] },
      ],
    }]);
    // the raw id never stands in for a name, and two models of one name are
    // told apart by what tells them apart
    expect(server!.models.map((model) => model.label)).toEqual(["Demo Fast", "Demo Mini", "Demo Mini Chat", "Demo Vision"]);
    // no window a server never reported: the menu shows no size either
    expect(server!.models[0]!.contextWindow).toBe(262144);
    expect(server!.models[1]!.contextWindow).toBeUndefined();
    expect(server!.models[2]!.contextWindow).toBeUndefined();
    // a vision model takes pictures in
    expect(server!.models.map((model) => model.input)).toEqual([["text"], ["text"], ["text"], ["text", "image"]]);
    // a row that cannot take text in never comes back from the sealed file
    const { store: sealed, open } = store();
    sealed.save({}, [{ id: "sx-0123456789", name: "Demo server", url: "http://127.0.0.1:8000/v1", models: [
      { id: "demo-fast", name: "Demo Fast" },
      { id: "demo-paint", name: "Demo Paint", input: ["text"], contextWindow: 131072 },
      { id: "demo-image-only", name: "Demo Paint", input: ["image"] },
    ] }]);
    const reopened = open().list({}).flatMap((row) => row.models.map((model) => ({ id: model.id, name: model.name })));
    expect(reopened).toEqual([
      { id: "demo-fast", name: "Demo Fast" },
      { id: "demo-paint", name: "Demo Paint" },
    ]);
  });

  it("probes /models and reads the context size", async () => {
    let asked = "";
    let auth = "";
    const fetchImpl = (async (url: string, init: RequestInit) => {
      asked = url;
      auth = String((init.headers as Record<string, string>).authorization ?? "");
      return new Response(JSON.stringify({ data: [{ id: "a", max_model_len: 4096 }, { id: "b" }, { id: "a" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await probeModelServer("http://h/v1/", "k", fetchImpl)).toEqual({ ok: true, models: [{ id: "a", contextWindow: 4096 }, { id: "b" }] });
    expect(asked).toBe("http://h/v1/models");
    expect(auth).toBe("Bearer k");
    const refused = (async () => new Response("", { status: 401 })) as unknown as typeof fetch;
    expect(await probeModelServer("http://h/v1", undefined, refused)).toEqual({ ok: false, error: "The server refused the key." });
    const down = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    expect((await probeModelServer("http://h/v1", undefined, down)).ok).toBe(false);
  });

  it("reads max_input_tokens as the window when no other window is published", async () => {
    // lab@chat is an id the catalog reader skips, so the probe has to read the row itself.
    const fetchImpl = (async () => new Response(JSON.stringify({ data: [
      { id: "lab@chat", max_input_tokens: 200000, max_tokens: 8192 },
      { id: "lab@info", model_info: { max_input_tokens: 128000, max_tokens: 4096 } },
      { id: "length-wins", context_length: 32768, max_input_tokens: 200000 },
      { id: "ranked", max_model_len: 4096, max_input_tokens: 200000 },
      { id: "budget", max_tokens: 8192 },
    ] }), { status: 200 })) as unknown as typeof fetch;
    expect(await probeModelServer("http://h/v1", undefined, fetchImpl)).toEqual({ ok: true, models: [
      { id: "lab@chat", contextWindow: 200000 },
      { id: "lab@info", contextWindow: 128000 },
      { id: "length-wins", contextWindow: 32768 },
      { id: "ranked", contextWindow: 4096 },
      { id: "budget" },
    ] });
  });

  it("rejects an oversized model list before keeping it, and cancels a body it will not read", async () => {
    // A server that answers with a list far past what a picker can use is
    // rejected instead of having its whole body held in memory.
    const declared = (async () => new Response(
      JSON.stringify({ data: [{ id: "a", description: "x".repeat(8 * 1024 * 1024) }] }),
      { status: 200 },
    )) as unknown as typeof fetch;
    expect(await probeModelServer("http://h/v1", undefined, declared)).toEqual({
      ok: false,
      error: "The server answered with a list too large to read.",
    });
    // With no declared size the cap holds while the body streams.
    const huge = '{"data":[{"id":"a","description":"' + "x".repeat(9 * 1024 * 1024) + '"}]}';
    let offset = 0;
    const streamed = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= huge.length) { controller.close(); return; }
        const slice = huge.slice(offset, offset + 1024 * 1024);
        offset += slice.length;
        controller.enqueue(new TextEncoder().encode(slice));
      },
    });
    const streaming = (async () => new Response(streamed, { status: 200 })) as unknown as typeof fetch;
    expect(await probeModelServer("http://h/v1", undefined, streaming)).toEqual({
      ok: false,
      error: "The server answered with a list too large to read.",
    });
    // A body the probe will not read is cancelled, not left open.
    let cancelled = 0;
    const unread = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new Uint8Array(4)),
      cancel: () => { cancelled += 1; },
    });
    const refused = (async () => new Response(unread, { status: 401 })) as unknown as typeof fetch;
    expect(await probeModelServer("http://h/v1", undefined, refused)).toEqual({ ok: false, error: "The server refused the key." });
    expect(cancelled).toBe(1);
    let failed = 0;
    const unreadError = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new Uint8Array(4)),
      cancel: () => { failed += 1; },
    });
    const errored = (async () => new Response(unreadError, { status: 500 })) as unknown as typeof fetch;
    expect((await probeModelServer("http://h/v1", undefined, errored)).ok).toBe(false);
    expect(failed).toBe(1);
  });
});

it("keeps the local mark on the person's own provider until they clear it", async () => {
  const h = harness();
  const added = await h.call("POST", BASE, { name: "Luma", url: "https://luma.example/v1", local: true });
  const { id, provider } = added.sent.body.server;
  const list = async () => (await h.call("GET", BASE)).sent.body.servers;
  expect(ownServerOnThisNetwork(await list(), provider + "/story")).toBe(true);
  await h.call("PATCH", BASE + "/" + id, { local: false });
  expect(ownServerOnThisNetwork(await list(), provider + "/story")).toBe(false);
});

it("keeps the announced Effort after loading a saved model server", async () => {
  const url = "https://luma.example/v1";
  const probe = await probeModelServer(url, undefined, async () => Response.json({ data: [
    { id: "luma", reasoning: { efforts: ["low", "high"], default: "high" } }, { id: "plain" },
  ] }));
  if (!probe.ok) throw new Error(probe.error);
  const saved = store();
  saved.store.save({}, [{ id: "sx-0123456789", name: "Luma", url, models: probe.models }]);
  const models = ownModelServers(saved.open().list({}))[0]!.models;
  expect(models[0]?.thinkingLevelMap).toEqual({ low: "low", high: "high" });
  expect(models[0]?.defaultThinkingLevel).toBe("high");
  expect(models[1]?.thinkingLevelMap).toBeUndefined();
});
