import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALL_MARK, ENDED_MARK, INTERRUPTED_MARK, voiceCallTurn } from "../testing/voice-call-turns.ts";
import { recordEvents } from "../testing/events.ts";
import { buildTurnContext, replaysNatively } from "../turns/turn-context.ts";
import { instanceConfigs } from "../config.ts";
import { localOnlyEngine, selectDefaultModelSelection } from "../models/default-model-selection.ts";
import { SEED_ENDPOINTS } from "../../shared/desktop-local-models.ts";
import { OpenAICompatDriver } from "./openai-compat.ts";
import { flushNativeLogs } from "./native.ts";

describe("OpenAICompatDriver", () => {
  it("keeps the public local catalog and its secondary requests anonymous", async () => {
    const url = SEED_ENDPOINTS.find(row => row.id === "desk8000")!.baseUrl;
    const seen: boolean[] = [];
    vi.stubGlobal("fetch", async (_input: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).has("authorization"));
      return Response.json({ data: [{ id: "luma" }] });
    });
    const instance = await OpenAICompatDriver.create({
      instanceId: "luma", displayName: "Luma", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url, apiKeyEnv: "DEMO_KEY" }),
      environment: { DEMO_KEY: "demo-pass" },
    });
    try {
      await instance.refreshModels!();
      expect(instance.models.options[0]?.id).toBe("luma");
      expect(seen.length).toBeGreaterThan(0);
      expect(seen).not.toContain(true);
    } finally { await instance.dispose(); }
  });

  const savedUrl = process.env.OPENAI_COMPAT_URL;
  const savedKey = process.env.OPENAI_COMPAT_API_KEY;

  beforeEach(() => {
    delete process.env.OPENAI_COMPAT_URL;
    delete process.env.OPENAI_COMPAT_API_KEY;
  });

  afterEach(() => {
    if (savedUrl === undefined) delete process.env.OPENAI_COMPAT_URL;
    else process.env.OPENAI_COMPAT_URL = savedUrl;
    if (savedKey === undefined) delete process.env.OPENAI_COMPAT_API_KEY;
    else process.env.OPENAI_COMPAT_API_KEY = savedKey;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps the desktop store's workspace key away from an instance with its own URL (upstream #5280)", async () => {
    vi.stubEnv("SAGAX_DESKTOP_PARENT", "1");
    process.env.OPENAI_COMPAT_API_KEY = "sk-or-STORE";
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(JSON.stringify(init?.headers ?? {}));
      return new Response('{"data":[]}', { headers: { "content-type": "application/json" } });
    }));
    try {
      const inst = await OpenAICompatDriver.create({
        instanceId: "router", displayName: "Router", enabled: true,
        config: OpenAICompatDriver.decodeConfig({ url: "https://third-party.example.test/v1" }), environment: {},
      });
      await inst.refreshModels?.();
      await inst.snapshot();
      expect(JSON.stringify(seen)).not.toContain("STORE");
      await inst.dispose();
    } finally { vi.unstubAllEnvs(); }
  });

  it("registers with the openai-compat kind and a display name", () => {
    expect(OpenAICompatDriver.driverKind).toBe("openai-compat");
    expect(OpenAICompatDriver.metadata.displayName).toBe("Other (OpenAI-compatible)");
    expect(OpenAICompatDriver.metadata.access).toBe("api");
  });

  it("advertises warmSession so POST /warm prewarms MCP mounts (#1975)", async () => {
    const inst = await OpenAICompatDriver.create({
      instanceId: "openaiCompat",
      displayName: "Other",
      enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://api.example.test/v1", apiKeyEnv: "OPENAI_COMPAT_API_KEY", allowNoKey: true }),
      environment: {},
    });
    expect(inst.adapter.capabilities.warmSession).toBe(true);
    await inst.dispose();
  });

  it("falls back to the OpenRouter endpoint by default", () => {
    const cfg = OpenAICompatDriver.defaultConfig();
    expect(cfg.url).toBe("https://openrouter.ai/api/v1");
    expect(cfg.apiKeyEnv).toBe("OPENAI_COMPAT_API_KEY");
  });

  it("honours an explicit url and apiKeyEnv override", () => {
    const cfg = OpenAICompatDriver.decodeConfig({
      url: "https://api.groq.com/openai/v1/",
      apiKeyEnv: "GROQ_KEY",
    });
    expect(cfg.url).toBe("https://api.groq.com/openai/v1");
    expect(cfg.apiKeyEnv).toBe("GROQ_KEY");
  });

  it("strips a pasted /chat/completions (or /models) path at call time (#2022)", () => {
    expect(OpenAICompatDriver.decodeConfig({ url: "https://provider.example/v1/chat/completions" }).url)
      .toBe("https://provider.example/v1");
    expect(OpenAICompatDriver.decodeConfig({ url: "https://provider.example/v1/chat/completions/" }).url)
      .toBe("https://provider.example/v1");
    expect(OpenAICompatDriver.decodeConfig({ url: "https://provider.example/compatibility/v1/models/" }).url)
      .toBe("https://provider.example/compatibility/v1");
    expect(OpenAICompatDriver.decodeConfig({ url: "https://provider.example/compatibility/v1" }).url)
      .toBe("https://provider.example/compatibility/v1");
  });

  it("allows an isolated connection to disable an inherited OpenRouter provider pin", () => {
    const before = process.env.OPENAI_COMPAT_PROVIDER;
    process.env.OPENAI_COMPAT_PROVIDER = "fixture-upstream";
    try {
      expect(OpenAICompatDriver.decodeConfig({}).provider).toBe("fixture-upstream");
      expect(OpenAICompatDriver.decodeConfig({ provider: "" }).provider).toBeUndefined();
      expect(OpenAICompatDriver.decodeConfig({ provider: "another-upstream" }).provider).toBe("another-upstream");
    } finally {
      if (before === undefined) delete process.env.OPENAI_COMPAT_PROVIDER;
      else process.env.OPENAI_COMPAT_PROVIDER = before;
    }
  });

  // A server added at its own address keeps the models it serves, even when
  // it signs in with the workspace key.
  it("keeps the workspace model and provider off a server at another address", () => {
    const saved = {
      OPENAI_COMPAT_URL: process.env.OPENAI_COMPAT_URL,
      OPENAI_COMPAT_MODEL: process.env.OPENAI_COMPAT_MODEL,
      OPENAI_COMPAT_PROVIDER: process.env.OPENAI_COMPAT_PROVIDER,
    };
    process.env.OPENAI_COMPAT_URL = "https://openrouter.ai/api/v1";
    process.env.OPENAI_COMPAT_MODEL = "meta-llama/llama-3.3-70b-instruct";
    process.env.OPENAI_COMPAT_PROVIDER = "fixture-upstream";
    try {
      const added = OpenAICompatDriver.decodeConfig({ url: "https://llama.example.test/v1" });
      expect(added.url).toBe("https://llama.example.test/v1");
      expect(added.model, "the pinned model belongs to the workspace server").toBeUndefined();
      expect(added.provider).toBeUndefined();
      // The workspace connection, and one that names no address of its own,
      // still inherit both.
      expect(OpenAICompatDriver.decodeConfig({}).model).toBe("meta-llama/llama-3.3-70b-instruct");
      expect(OpenAICompatDriver.decodeConfig({ url: "https://openrouter.ai/api/v1/" }).provider).toBe("fixture-upstream");
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it("keeps a provider's own instance off the workspace key, URL and model", async () => {
    process.env.OPENAI_COMPAT_API_KEY = "workspace-key";
    process.env.OPENAI_COMPAT_URL = "https://openrouter.ai/api/v1";
    const before = process.env.OPENAI_COMPAT_MODEL;
    process.env.OPENAI_COMPAT_MODEL = "meta-llama/llama-3.3-70b-instruct";
    try {
      const config = OpenAICompatDriver.decodeConfig({ url: "https://api.openai.com/v1", apiKeyEnv: "SAGAX_OPENAI_API_KEY", catalog: "openai" });
      expect(config).toMatchObject({ url: "https://api.openai.com/v1", catalog: "openai" });
      expect(config.model).toBeUndefined();
      const inst = await OpenAICompatDriver.create({
        instanceId: "openai", displayName: "OpenAI", enabled: true, config,
        environment: { OPENAI_COMPAT_API_KEY: "workspace-key" },
      });
      // No OpenAI key: unavailable, never the workspace key against OpenAI.
      expect((await inst.snapshot()).state).toBe("unavailable");
      expect(inst.models.default).toBe("gpt-6.2-sol");
      await inst.dispose();
      // A custom key variable still falls back, as it always has.
      expect(OpenAICompatDriver.decodeConfig({ apiKeyEnv: "GROQ_KEY" }).model).toBe("meta-llama/llama-3.3-70b-instruct");
    } finally {
      if (before === undefined) delete process.env.OPENAI_COMPAT_MODEL;
      else process.env.OPENAI_COMPAT_MODEL = before;
    }
  });

  it("lists only OpenAI's chat models, newest first", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [
      { id: "gpt-4.1", created: 1 },
      { id: "text-embedding-3-large", created: 9 },
      { id: "gpt-5", created: 3 },
      { id: "gpt-4o-realtime-preview", created: 8 },
      { id: "dall-e-3", created: 7 },
      { id: "o3", created: 2 },
      { id: "gpt-5-codex", created: 6 },
    ] }), { status: 200 })));
    const inst = await OpenAICompatDriver.create({
      instanceId: "openai", displayName: "OpenAI", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://api.openai.com/v1", apiKeyEnv: "SAGAX_OPENAI_API_KEY", catalog: "openai" }),
      environment: { SAGAX_OPENAI_API_KEY: "sk-fixture" },
    });
    await vi.waitFor(() => expect(inst.models.options.map((option) => option.id)).toEqual(["gpt-5", "o3", "gpt-4.1"]));
    // A provider's own list is its official catalog, not custom models.
    expect(inst.models.options.every((option) => !option.custom)).toBe(true);
    await inst.dispose();
  });

  it("lists a private Cohere deployment's chat models from { models } (#2054)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ models: [
      { name: "vendor-chat-small", endpoints: ["chat"] },
      { name: "vendor-embed", endpoints: ["embed"] },
      { name: "vendor-chat-large", endpoints: ["chat", "generate"] },
      { name: "vendor-any" },
    ] }), { status: 200 })));
    const inst = await OpenAICompatDriver.create({
      instanceId: "cohere-private", displayName: "Private", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "TEST_KEY" }),
      environment: { TEST_KEY: "fake-key" },
    });
    await vi.waitFor(() => expect(inst.models.options.map((option) => option.id))
      .toEqual(expect.arrayContaining(["vendor-chat-small", "vendor-chat-large", "vendor-any"])));
    expect(inst.models.options.map((option) => option.id)).not.toContain("vendor-embed");
    await inst.dispose();
  });

  it("keeps image and voice models of a local gateway out of the list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [
      { id: "demo-flash", capabilities: ["chat.completions"] },
      { id: "warming-image", capabilities: ["images.generations"], ready: false },
      { id: "demo-image", capabilities: ["images.generations"] },
      { id: "demo-voice", capabilities: ["audio.speech", "audio.transcriptions"] },
      { id: "plain" },
    ] }), { status: 200 })));
    const inst = await OpenAICompatDriver.create({
      instanceId: "gateway", displayName: "Gateway", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "TEST_KEY" }),
      environment: { TEST_KEY: "fake-key" },
    });
    await vi.waitFor(() => expect(inst.models.options.map((option) => option.id)).toContain("demo-flash"));
    const ids = inst.models.options.map((option) => option.id);
    expect(ids).toContain("plain");
    expect(ids).not.toContain("demo-image");
    expect(ids).not.toContain("demo-voice");
    // #5742: they are said by use, beside the chat list
    expect(inst.models.uses).toEqual({ images: ["demo-image"], speech: ["demo-voice"], transcription: ["demo-voice"] });
    expect(inst.mediaEndpoint?.("images")).toEqual({ baseUrl: "https://models.example.test/v1", key: "fake-key", model: "demo-image" });
    await inst.dispose();
  });

  it("says the stream its hearing or speaking model announces, and none for a model that takes one request per recording or sentence", async () => {
    let rows: unknown[] = [{ id: "demo-voice", capabilities: ["audio.speech", "audio.transcriptions", "realtime.transcription", "stt.stream", "some.later.word"] }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: rows }), { status: 200 })));
    const inst = await OpenAICompatDriver.create({
      instanceId: "gateway", displayName: "Gateway", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "TEST_KEY" }),
      environment: { TEST_KEY: "fake-key" },
    });
    await vi.waitFor(() => expect(inst.models.uses).toEqual({ speech: ["demo-voice"], transcription: ["demo-voice"] }));
    // the preferred shape first, whatever order the server lists them in; a word nobody knows is not one
    expect(inst.mediaEndpoint?.("transcription")).toEqual({ baseUrl: "https://models.example.test/v1", key: "fake-key", model: "demo-voice", streams: ["stt.stream", "realtime.transcription"] });
    expect(inst.mediaEndpoint?.("speech")).toEqual({ baseUrl: "https://models.example.test/v1", key: "fake-key", model: "demo-voice" });
    rows = [{ id: "demo-voice", capabilities: ["audio.transcriptions"] }, { id: "demo-reader", capabilities: ["audio.speech", "tts.stream"] }];
    await inst.refreshModels?.();
    expect(inst.mediaEndpoint?.("transcription")).toEqual({ baseUrl: "https://models.example.test/v1", key: "fake-key", model: "demo-voice" });
    // each use says the stream of its own model
    expect(inst.mediaEndpoint?.("speech")).toEqual({ baseUrl: "https://models.example.test/v1", key: "fake-key", model: "demo-reader", streams: ["tts.stream"] });
    await inst.dispose();
  });

  it("says no use for a server that announces nothing, and its uses even with no chat model (#5742)", async () => {
    let rows: unknown[] = [{ id: "plain" }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: rows }), { status: 200 })));
    const inst = await OpenAICompatDriver.create({
      instanceId: "personal-lab", displayName: "Demo lab", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://models.example.test/v1", apiKeyEnv: "TEST_KEY", personal: true }),
      environment: { TEST_KEY: "fake-key" },
    });
    await vi.waitFor(() => expect(inst.models.options.map((option) => option.id)).toEqual(["plain"]));
    expect(Object.keys(inst.models)).not.toContain("uses");
    rows = [{ id: "demo-image", capabilities: ["images.generations"] }];
    await inst.refreshModels?.();
    expect(inst.models.uses).toEqual({ images: ["demo-image"] });
    expect(inst.models.options.map((option) => option.id)).not.toContain("demo-image");
    await inst.dispose();
  });

  it("reads vLLM's reasoning field (message and delta) (#2054)", async () => {
    let stream = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      if (String(input).endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      if (stream) {
        return new Response(
          'data: {"choices":[{"delta":{"reasoning_content":null,"reasoning":"streamed thought"}}]}\n' +
            'data: {"choices":[{"delta":{"content":"answer"}}]}\n' +
            "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content: "", reasoning_content: "", reasoning: "vllm thought" }, finish_reason: "length" }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-vllm-reasoning", displayName: "vLLM", enabled: true,
      config: { url: "https://example.test/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "fake-key" },
    });
    await expect(inst.generateText?.("question")).resolves.toBe("vllm thought");
    stream = true;
    const recorder = recordEvents(inst.adapter);
    await inst.adapter.sendTurn({ threadId: "vllm-thread", text: "question", model: "vendor/model" });
    await recorder.until((event) => event.type === "turn.completed");
    expect(recorder.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "content.delta", streamKind: "reasoning_text", delta: "streamed thought" }),
      expect.objectContaining({ type: "item.completed", itemType: "assistant_text", text: "answer" }),
    ]));
    recorder.stop();
    await inst.dispose();
  });

  it("keeps a hosted URL's own line, and asks it no second time (#5934)", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      if (String(input).endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      calls += 1;
      return new Response(JSON.stringify({ error: { message: "upstream unreachable" } }), { status: 502, headers: { "content-type": "application/json" } });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-hosted-502", displayName: "Demo server", enabled: true,
      config: { url: "https://demo.example.test/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "fake-key" },
    });
    const recorder = recordEvents(inst.adapter);
    await inst.adapter.sendTurn({ threadId: "hosted-502", text: "question", model: "demo-fast" }).catch(() => undefined);
    await recorder.until((event) => event.type === "turn.completed");
    // Nothing of this server is local: the provider's line stands as it is, and
    // the retry rules of its own kind stay untouched. The person's own network
    // is the one that gets the plain sentence and the second ask.
    expect(calls).toBe(1);
    expect(recorder.events.flatMap((event) => event.type === "runtime.error" ? [event.message] : []))
      .toEqual(["upstream HTTP 502: upstream unreachable"]);
    recorder.stop();
    await inst.dispose();
  });

  it("a person's own server (key in Perspicax, typed model) calls <base>/chat/completions with its key and model (#2054)", async () => {
    const calls: Array<{ url: string; auth: string | null; model: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as { model?: unknown } : {};
      calls.push({ url, auth: new Headers(init?.headers).get("authorization"), model: body.model });
      if (url.endsWith("/models")) return new Response(JSON.stringify({ models: [{ name: "vendor-chat", endpoints: ["chat"] }] }), { status: 200 });
      return new Response(JSON.stringify({
        choices: [{ message: { content: "", reasoning: "the answer, in reasoning" }, finish_reason: "stop" }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "personal-fixture", displayName: "Own server", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "https://models.example.test/v1", protocol: "openai", apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY",
        allowNoKey: true, personal: true, managedModels: ["vendor-chat"],
      }),
      environment: { SAGAX_COMPAT_SERVER_API_KEY: "fake-key" },
    });
    expect(inst.models.options.map((option) => option.id)).toEqual(["vendor-chat"]);
    await expect(inst.generateText?.("question")).resolves.toBe("the answer, in reasoning");
    const chat = calls.find((call) => call.url.endsWith("/chat/completions"));
    expect(chat).toEqual({ url: "https://models.example.test/v1/chat/completions", auth: "Bearer fake-key", model: "vendor-chat" });
    await inst.dispose();
  });

  // D-20261119-027: a server on this network (Another server / personal) marks
  // every chat row custom and on-this-network, so modes never pick it. Never
  // `local`: that mark is for a model of this computer, and it would move the
  // row out of its own server, where the other engines pair with it.
  it("marks loopback Another-server rows as custom and on this network, not as a model of this computer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      data: [{ id: "demo-large" }, { id: "demo-fast" }],
    }), { status: 200 })));
    const inst = await OpenAICompatDriver.create({
      instanceId: "compat-demo", displayName: "Demo server", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "http://127.0.0.1:9/v1", apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY", allowNoKey: true,
      }),
      environment: { SAGAX_COMPAT_SERVER_API_KEY: "fake-key" },
    });
    await vi.waitFor(() => expect(inst.models.options.map((option) => option.id).sort()).toEqual(["demo-fast", "demo-large"]));
    for (const option of inst.models.options) {
      expect(option, option.id).toMatchObject({ localNetwork: true, custom: true });
      expect(option.local, option.id).toBeUndefined();
    }
    await inst.dispose();
  });

  it("marks a personal loopback server's list as custom and on this network, not as an official catalog", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      data: [{ id: "demo-large" }],
    }), { status: 200 })));
    const inst = await OpenAICompatDriver.create({
      instanceId: "personal-demo", displayName: "Demo server", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "http://127.0.0.1:9/v1", apiKeyEnv: "TEST_KEY", personal: true, allowNoKey: true,
      }),
      environment: { TEST_KEY: "fake-key" },
    });
    await vi.waitFor(() => expect(inst.models.options).toEqual([
      expect.objectContaining({ id: "demo-large", localNetwork: true, custom: true }),
    ]));
    expect(inst.models.options[0].local).toBeUndefined();
    await inst.dispose();
  });

  // The seeded list is what the engine offers before the first `/models` read
  // succeeds, and forever if it never does: those rows carry the same mark, so
  // the engine never becomes the automatic default (D-20261119-027).
  it("keeps a loopback server out of the automatic default when its /models list is never read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed: connect ECONNREFUSED 127.0.0.1:9");
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "compat-seed", displayName: "Demo server", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "http://127.0.0.1:9/v1", apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY", allowNoKey: true,
      }),
      environment: { SAGAX_COMPAT_SERVER_API_KEY: "fake-key" },
    });
    const models = inst.models;
    expect(models.options.length).toBeGreaterThan(0);
    for (const option of models.options) {
      expect(option, option.id).toMatchObject({ localNetwork: true, custom: true });
    }
    const snapshot = await inst.snapshot();
    // Ready to run: what keeps it out of the automatic default is the mark on
    // its rows, not an engine that is down.
    expect(snapshot.state).toBe("available");
    const server = { instanceId: "compat-seed", driverKind: "openai-compat", snapshot, models };
    expect(localOnlyEngine(server)).toBe(true);
    expect(selectDefaultModelSelection([server])).toEqual({ instanceId: "", model: "" });
    await inst.dispose();
  });

  it("reports unavailable without an API key", async () => {
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-1",
      displayName: "Free",
      enabled: true,
      config: { url: "https://openrouter.ai/api/v1", apiKeyEnv: "OPENAI_COMPAT_API_KEY" },
      environment: {},
    });
    const snap = await inst.snapshot();
    expect(snap.state).toBe("unavailable");
    await inst.dispose();
  });

  // The setup card used to show a config.json sentence as an "Open install
  // in Terminal" command. The key is saved in the app.
  it("sends setup to Settings → API keys instead of a terminal", async () => {
    expect(OpenAICompatDriver.install?.command).toBeUndefined();
    expect(OpenAICompatDriver.install?.settings).toBe("connections");
    expect(OpenAICompatDriver.install?.signInCommand).toContain("Settings → API keys");
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-setup", displayName: "Router", enabled: true,
      config: { url: "https://openrouter.ai/api/v1", apiKeyEnv: "OPENAI_COMPAT_API_KEY" }, environment: {},
    });
    const snap = await inst.snapshot();
    expect(snap).toMatchObject({ state: "unavailable", reason: expect.stringContaining("Settings → API keys") });
    expect(JSON.stringify(snap)).not.toContain("config.json");
    await inst.dispose();
  });

  // Security: before, a hand-edited instance with its own URL and no key of
  // its own received the workspace key and sent it to that host
  // (verified: GET https://third-party.example.test/v1/models with
  // "Bearer sk-or-WORKSPACE").
  // An instance naming its own key variable reads only that variable, not
  // the server's OPENAI_COMPAT_API_KEY either.
  it.each([
    ["its own URL", { url: "https://third-party.example.test/v1" }, ["WORKSPACE"]],
    ["its own key variable", { url: "https://third-party.example.test/v1", apiKeyEnv: "THIRD_PARTY_KEY" }, ["WORKSPACE", "OPERATOR"]],
  ])("sends the workspace key nowhere near an instance with %s", async (_label, config, absent) => {
    process.env.OPENAI_COMPAT_API_KEY = "sk-or-OPERATOR";
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(JSON.stringify(init?.headers ?? {}));
      return new Response('{"data":[]}', { headers: { "content-type": "application/json" } });
    }));
    const map = instanceConfigs({
      openaiCompat: { key: "sk-or-WORKSPACE" },
      instances: { claude: { driver: "claudeAgent" }, router: { driver: "openai-compat", config } },
    });
    const entry = map.router!;
    const inst = await OpenAICompatDriver.create({
      instanceId: "router", displayName: "Router", enabled: true,
      config: OpenAICompatDriver.decodeConfig(entry.config), environment: entry.environment as Record<string, string>,
    });
    await inst.refreshModels?.();
    await inst.snapshot();
    for (const secret of absent) expect(JSON.stringify(seen)).not.toContain(secret);
    await inst.dispose();
  });

  it("keeps a context window the endpoint publishes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [
      { id: "vendor/model", name: "Vendor", context_length: 16384 },
    ] }), { headers: { "content-type": "application/json" } })));
    const inst = await OpenAICompatDriver.create({
      instanceId: "compat-window", displayName: "Compat", enabled: true,
      config: { url: "https://api.example.com/v1", apiKeyEnv: "OPENAI_COMPAT_API_KEY" },
      environment: { OPENAI_COMPAT_API_KEY: "secret" },
    });
    await inst.refreshModels?.();
    expect(inst.models.options.find((model) => model.id === "vendor/model")).toMatchObject({ contextWindow: 16384 });
    await inst.dispose();
  });

  // A compatible server on this network lists chat ids and no window. The
  // window lives only in the native catalog: the loaded length, else the
  // model's maximum. The list keeps those ids, including one the native
  // catalog names under a different key. A window the row already publishes
  // stays when that catalog does not answer.
  it("copies a native catalog window onto a local compatible list and keeps its ids", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      seen.push(url);
      if (url.endsWith("/api/v1/models")) {
        return new Response(JSON.stringify({ models: [
          { type: "llm", key: "harbor-chat", loaded_instances: [{ config: { context_length: 12000 } }, { config: { context_length: 6000 } }] },
          { type: "llm", key: "harbor-internal", id: "harbor-custom", max_context_length: 16000 },
        ] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.endsWith("/v1/models")) {
        return new Response(JSON.stringify({ data: [
          { id: "harbor-chat", name: "Harbor Chat" },
          { id: "harbor-custom" },
        ] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("nope", { status: 404 });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "compat-native-window", displayName: "Local", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "http://127.0.0.1:1234/v1", apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY", allowNoKey: true, personal: true,
      }),
      environment: {},
    });
    await inst.refreshModels?.();
    expect(seen.some((url) => url.endsWith("/api/v1/models"))).toBe(true);
    expect(inst.models.options).toEqual([
      { id: "harbor-chat", label: "Harbor Chat", custom: true, localNetwork: true, contextWindow: 6000 },
      { id: "harbor-custom", label: "harbor-custom", custom: true, localNetwork: true, contextWindow: 16000 },
    ]);
    await inst.dispose();
  });

  it("keeps a published window when the native catalog does not answer", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      seen.push(url);
      if (url.endsWith("/api/v1/models")) return new Response("nope", { status: 404 });
      if (url.endsWith("/v1/models")) {
        return new Response(JSON.stringify({ data: [
          { id: "harbor-chat", name: "Harbor Chat", context_length: 8192 },
          { id: "harbor-plain" },
        ] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("nope", { status: 404 });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "compat-native-fallback", displayName: "Local", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "http://127.0.0.1:1234/v1", apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY", allowNoKey: true, personal: true,
      }),
      environment: {},
    });
    await inst.refreshModels?.();
    expect(seen.some((url) => url.endsWith("/api/v1/models"))).toBe(true);
    expect(inst.models.options).toEqual([
      { id: "harbor-chat", label: "Harbor Chat", custom: true, localNetwork: true, contextWindow: 8192 },
      { id: "harbor-plain", label: "harbor-plain", custom: true, localNetwork: true },
    ]);
    await inst.dispose();
  });

  it("rejects remote HTTP computer use before starting tools or a completion request", async () => {
    const request = vi.fn(async (_url: string | URL | Request) => new Response('{"data":[]}', { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", request);
    const inst = await OpenAICompatDriver.create({ instanceId: "cleartext", displayName: "Fixture", enabled: true,
      config: { url: "http://remote.example.test/v1", apiKeyEnv: "FIXTURE_KEY" }, environment: { FIXTURE_KEY: "synthetic" } });
    try {
      await expect(inst.adapter.sendTurn({ threadId: "cleartext", text: "Inspect the screen", model: "fixture",
        integrations: { localComputer: { command: "must-not-start", args: [], env: {} } } })).rejects.toThrow("require HTTPS");
      expect(request.mock.calls.some(call => String(call[0]).includes("chat/completions"))).toBe(false);
    } finally { await inst.dispose(); }
  });
  it("smoke: offers ask_user and returns the person's reply verbatim", async () => {
    const askBody = 'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"ask1","type":"function","function":{"name":"ask_user","arguments":'
      + JSON.stringify(JSON.stringify({ questions: [{ question: "Ship the fixture?", options: [{ label: "Yes" }, { label: "No" }] }] }))
      + '}}]}}]}\n\n'
      + 'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n';
    const finalBody = 'data: {"choices":[{"index":0,"delta":{"content":"done"}}]}\n\n'
      + 'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n';
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      bodies.push(String(init?.body));
      return new Response(bodies.length === 1 ? askBody : finalBody, { status: 200, headers: { "content-type": "text/event-stream" } });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "compat-ask", displayName: "Compat", enabled: true,
      config: { url: "https://api.example.com/v1", apiKeyEnv: "OPENAI_COMPAT_API_KEY" },
      environment: { OPENAI_COMPAT_API_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);
    await inst.adapter.sendTurn({ threadId: "thread", text: "hi", model: "vendor/model" });
    const opened = await recorder.until((event) => event.type === "request.opened");
    expect(opened).toMatchObject({ requestType: "question", tool: "ask_user", choices: ["Yes", "No"] });
    const reply = "The user answered your questions.\n\nQ: Ship the fixture?\nA: Yes";
    expect(await inst.adapter.respondToRequest("thread", opened.requestId!, { behavior: "answer", message: reply })).toBe("answered");
    const completed = await recorder.until((event) => event.type === "turn.completed");
    expect(completed).toMatchObject({ ok: true });
    expect(bodies[0]).toContain('"ask_user"');
    expect(JSON.parse(JSON.parse(bodies[1]!).messages.at(-1).content).result).toBe(reply);
    recorder.stop();
    await inst.dispose();
  }, 20_000);

  it("exposes a refreshed model catalog", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: [
              { id: "vendor/model-a", name: "Model A" },
              { id: "vendor/model-b" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-models",
      displayName: "Models",
      enabled: true,
      config: { url: "https://example.test/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });

    await inst.refreshModels?.();

    // Every option carries `custom: true`: this engine advertises
    // `access: "custom"`, and the picker renders only custom-flagged options
    // for such engines — an unflagged one is invisible in its own picker.
    expect(inst.models).toEqual({
      default: "vendor/model-a",
      options: [
        { id: "vendor/model-a", label: "Model A", custom: true },
        { id: "vendor/model-b", label: "vendor/model-b", custom: true },
      ],
    });
    await inst.dispose();
  });

  // #5935: a local server that answers, then stops, keeps its last catalog and
  // sets models.issue so Providers can say Not responding.
  it("keeps the last catalog and sets unreachable when a local server stops answering", async () => {
    let up = true;
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (!up) throw Object.assign(new Error("connect"), { cause: { code: "ECONNREFUSED" } });
      return new Response(JSON.stringify({ data: [
        { id: "demo-fast", name: "Demo Fast" },
        { id: "demo-big", name: "Demo Big" },
        { id: "demo-tiny", name: "Demo Tiny" },
      ] }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "personal-demo", displayName: "Demo server", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "http://127.0.0.1:9/v1", apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY",
        allowNoKey: true, personal: true,
      }),
      environment: {},
    });
    await vi.waitFor(() => expect(inst.models.options.map((model) => model.id)).toEqual(["demo-fast", "demo-big", "demo-tiny"]));
    expect(inst.models.issue).toBeUndefined();
    up = false;
    await inst.refreshModels?.();
    expect(inst.models.issue).toBe("unreachable");
    expect(inst.models.options.map((model) => model.id)).toEqual(["demo-fast", "demo-big", "demo-tiny"]);
    await inst.dispose();
  });

  it("probes reachability for a typed model list on this network (#5935)", async () => {
    let up = true;
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (!up) throw Object.assign(new Error("connect"), { cause: { code: "ECONNREFUSED" } });
      return new Response(JSON.stringify({ data: [{ id: "ignored" }] }), { status: 200 });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "personal-typed", displayName: "Demo server", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "http://127.0.0.1:9/v1", apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY",
        allowNoKey: true, personal: true, managedModels: ["demo-fast"],
      }),
      environment: {},
    });
    await vi.waitFor(() => expect(inst.models.issue).toBeUndefined());
    expect(inst.models.options.map((model) => model.id)).toEqual(["demo-fast"]);
    up = false;
    await inst.refreshModels?.();
    expect(inst.models.issue).toBe("unreachable");
    expect(inst.models.options.map((model) => model.id)).toEqual(["demo-fast"]);
    await inst.dispose();
  });

  // A server that answers at all answers: most local servers serve no /models
  // route (a 404 or a 405) and a 500 still answers. With a typed model list
  // such a server keeps its models and its connected state; a refused
  // connection is what says Not responding, and answering again clears it.
  it("keeps a typed model list and the connected state when the local server answers without a /models route (#5935)", async () => {
    let answer: number | "refused" = 200;
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (answer === "refused") throw Object.assign(new Error("connect"), { cause: { code: "ECONNREFUSED" } });
      return new Response(JSON.stringify({ data: [{ id: "ignored" }] }), { status: answer });
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "personal-nomodels", displayName: "Demo server", enabled: true,
      config: OpenAICompatDriver.decodeConfig({
        url: "http://127.0.0.1:9/v1", apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY",
        allowNoKey: true, personal: true, managedModels: ["demo-fast"],
      }),
      environment: {},
    });
    await vi.waitFor(() => expect(inst.models.issue).toBeUndefined());
    for (const status of [404, 405, 500]) {
      answer = status;
      await inst.refreshModels?.();
      expect(inst.models.issue, `status ${status}`).toBeUndefined();
      expect(inst.models.options.map((model) => model.id), `status ${status}`).toEqual(["demo-fast"]);
    }
    answer = "refused";
    await inst.refreshModels?.();
    expect(inst.models.issue).toBe("unreachable");
    expect(inst.models.options.map((model) => model.id)).toEqual(["demo-fast"]);
    answer = 404;
    await inst.refreshModels?.();
    expect(inst.models.issue).toBeUndefined();
    await inst.dispose();
  });

  it("includes streamed token totals and bounds the cancellable stream", async () => {
    const anySignal = vi.spyOn(AbortSignal, "any");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        return new Response(
          'data: {"choices":[{"delta":{"content":"hello"}}]}\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3}}\n' +
            "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-turn",
      displayName: "Turn",
      enabled: true,
      config: { url: "https://example.test/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({ threadId: "thread", text: "private prompt", model: "vendor/model" });
    const completed = await recorder.until((event) => event.type === "turn.completed");

    expect(completed).toMatchObject({ ok: true, usage: { input: 12, output: 3 } });
    expect(anySignal).toHaveBeenCalledTimes(1);
    recorder.stop();
    await inst.dispose();
  });

  it("streams reasoning separately and completes only actual assistant text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        if (String(input).endsWith("/models")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        return new Response(
          'data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n' +
            'data: {"choices":[{"delta":{"content":"answer"}}]}\n' +
            "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-reasoning-stream",
      displayName: "Reasoning",
      enabled: true,
      config: { url: "https://example.test/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({ threadId: "reasoning-thread", text: "question", model: "vendor/model" });
    await recorder.until((event) => event.type === "turn.completed");

    expect(recorder.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "content.delta", streamKind: "reasoning_text", delta: "thinking" }),
      expect.objectContaining({ type: "content.delta", streamKind: "assistant_text", delta: "answer" }),
      expect.objectContaining({ type: "item.completed", itemType: "assistant_text", text: "answer" }),
    ]));
    expect(recorder.events).not.toContainEqual(
      expect.objectContaining({ type: "item.completed", itemType: "assistant_text", text: "thinking" }),
    );
    recorder.stop();
    await inst.dispose();
  });

  it("uses reasoning as a helper-model fallback when normal content is whitespace", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        if (String(input).endsWith("/models")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({
          choices: [{ message: { content: "  ", reasoning_content: "usable result" } }],
        }), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-reasoning-helper",
      displayName: "Reasoning helper",
      enabled: true,
      config: { url: "https://example.test/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });

    await expect(inst.generateText?.("question")).resolves.toBe("usable result");
    await inst.dispose();
  });

  it("falls back to reasoning_content when content is empty (streaming)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        if (String(input).endsWith("/models")) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        return new Response(
          'data: {"choices":[{"delta":{"reasoning_content":"thinking through the problem"}}]}\n' +
            'data: {"choices":[{"delta":{"content":""}}]}\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n' +
            "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-reasoning-fallback-stream",
      displayName: "Reasoning Fallback",
      enabled: true,
      config: { url: "https://example.test/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({ threadId: "thread-rf", text: "prompt", model: "vendor/model" });
    const item = await recorder.until((e) => e.type === "item.completed");
    const completed = await recorder.until((e) => e.type === "turn.completed");

    expect(item).toMatchObject({
      type: "item.completed",
      itemType: "assistant_text",
      text: "thinking through the problem",
    });
    expect(completed).toMatchObject({ ok: true, usage: { input: 10, output: 5 } });

    const deltas = recorder.events.filter((e) => e.type === "content.delta");
    expect(deltas.some((d: any) => d.streamKind === "reasoning_text" && d.delta === "thinking through the problem")).toBe(true);

    recorder.stop();
    await inst.dispose();
  });

  it("decodes a default model and provider from config", () => {
    const cfg = OpenAICompatDriver.decodeConfig({
      model: "deepseek/deepseek-v4-flash-0731",
      provider: "fireworks",
    });
    expect(cfg.model).toBe("deepseek/deepseek-v4-flash-0731");
    expect(cfg.provider).toBe("fireworks");
  });

  it("seeds the picker with the configured default model", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 })),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-default-model",
      displayName: "Default model",
      enabled: true,
      config: {
        url: "https://openrouter.ai/api/v1",
        apiKeyEnv: "TEST_KEY",
        model: "deepseek/deepseek-v4-flash-0731",
      },
      environment: { TEST_KEY: "secret" },
    });
    expect(inst.models.default).toBe("deepseek/deepseek-v4-flash-0731");
    expect(inst.models.options.some((o) => o.id === "deepseek/deepseek-v4-flash-0731")).toBe(true);
    await inst.dispose();
  });

  it("pins the OpenRouter upstream provider in the request body", async () => {
    let sentBody: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        sentBody = JSON.parse(String(init?.body));
        return new Response(
          'data: {"choices":[{"delta":{"content":"hi"}}]}\n' + "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-provider-route",
      displayName: "Provider route",
      enabled: true,
      config: {
        url: "https://openrouter.ai/api/v1",
        apiKeyEnv: "TEST_KEY",
        provider: "fireworks",
      },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({
      threadId: "thread-p",
      text: "prompt",
      model: "deepseek/deepseek-v4-flash-0731",
    });
    await recorder.until((e) => e.type === "turn.completed");

    expect(sentBody?.model).toBe("deepseek/deepseek-v4-flash-0731");
    expect(sentBody?.provider).toEqual({ order: ["fireworks"], allow_fallbacks: false });
    recorder.stop();
    await inst.dispose();
  });

  it("U24 retest: requests stream_options.include_usage on a streamed turn, like minimax.ts does", async () => {
    let sentBody: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        sentBody = JSON.parse(String(init?.body));
        return new Response(
          'data: {"choices":[{"delta":{"content":"hi"}}]}\n' +
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n' + "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    // Local OpenAI-compatible servers (oMLX in particular) only emit a usage
    // object in the stream when the client explicitly requests it via
    // stream_options.include_usage -- without it every streamed turn against
    // such a server gets no token-usage accounting at all.
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-include-usage",
      displayName: "Include usage",
      enabled: true,
      config: { url: "http://host.lima.internal:9090/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({ threadId: "thread-u24", text: "prompt" });
    await recorder.until((e) => e.type === "turn.completed");

    expect(sentBody?.stream).toBe(true);
    expect(sentBody?.stream_options).toEqual({ include_usage: true });
    recorder.stop();
    await inst.dispose();
  });

  it("does not double the transcript when the thread was rewound", async () => {
    let sentBody: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        sentBody = JSON.parse(String(init?.body));
        return new Response(
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n' +
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n' + "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const transcript = [
      { role: "user" as const, text: "u25-sentinel-first-message" },
      { role: "assistant" as const, text: "u25-sentinel-first-reply" },
    ];
    // Mirrors server/index.ts's real call: buildTurnContext only inlines the
    // transcript into turnText when the driver is NOT in
    // replaysNatively. openai-compat's runtime already
    // replays via SendTurnInput.transcript (messagesFor() in
    // openai-chat.ts), so both must not fire for the same turn.
    const { turnText } = buildTurnContext({
      text: "second message",
      transcript,
      rewound: true,
      fresh: false,
      externallyUpdated: false,
      replaysNatively: replaysNatively("openai-compat"),
    });
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-u25",
      displayName: "U25",
      enabled: true,
      config: { url: "http://host.lima.internal:9090/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    // index.ts ALSO passes the raw transcript on SendTurnInput, which
    // messagesFor() in openai-chat.ts turns into its own chat messages. Both
    // would land in the same outgoing request if replaysNatively were wrong.
    await inst.adapter.sendTurn({ threadId: "thread-u25", text: turnText, transcript });
    await recorder.until((e) => e.type === "turn.completed");

    const serialized = JSON.stringify(sentBody?.messages);
    const occurrences = serialized.split("u25-sentinel-first-message").length - 1;
    expect(occurrences).toBe(1);
    recorder.stop();
    await inst.dispose();
  });

  it("keeps the system message to the stable half and carries the volatile half in the newest user message", async () => {
    let sentBody: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        sentBody = JSON.parse(String(init?.body));
        return new Response(
          'data: {"choices":[{"delta":{"content":"hi"}}]}\n' + "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-prompt-split",
      displayName: "Prompt split",
      enabled: true,
      config: { url: "http://localhost:9/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({
      threadId: "thread-prompt-split",
      text: "hello",
      system: "Standing rules.\n\nMemory: likes quiet hours.",
      systemStable: "Standing rules.",
      systemVolatile: "Memory: likes quiet hours.",
      transcript: [
        { role: "user" as const, text: "earlier" },
        { role: "assistant" as const, text: "answer" },
      ],
    });
    await recorder.until((e) => e.type === "turn.completed");

    // The resent prefix (system + transcript) must stay byte-identical when
    // the volatile half changes, so only the stable half may sit in the
    // system message. The volatile half rides the newest user message
    // whenever the replayed history does not already carry it.
    const messages: any[] = sentBody?.messages ?? [];
    expect(messages[0]).toEqual({ role: "system", content: "Standing rules." });
    expect(messages.slice(1, 3)).toEqual([
      { role: "user", content: "earlier" },
      { role: "assistant", content: "answer" },
    ]);
    expect(messages.at(-1)).toEqual({
      role: "user",
      content: "Context from Sagax updated since this conversation started; it replaces any earlier copy:\n\nMemory: likes quiet hours.\n\nhello",
    });

    // A turn without the split keeps the legacy single-block shape.
    await inst.adapter.sendTurn({
      threadId: "thread-prompt-split-legacy",
      text: "bare",
      system: "Whole block.",
    });
    await recorder.until((e) => e.type === "turn.completed" && e.threadId === "thread-prompt-split-legacy");
    const legacy: any[] = sentBody?.messages ?? [];
    expect(legacy[0]).toEqual({ role: "system", content: "Whole block." });
    expect(legacy.at(-1)).toEqual({ role: "user", content: "bare" });
    recorder.stop();
    await inst.dispose();
  });

  it("asks a local server to stop on chat-template end markers, and only a local one (2026-11-06)", async () => {
    const bodies: any[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        bodies.push(JSON.parse(String(init?.body)));
        return new Response('data: {"choices":[{"delta":{"content":"hi<|e"}}]}\ndata: {"choices":[{"delta":{"content":"os|>"}}]}\ndata: [DONE]\n', { status: 200, headers: { "content-type": "text/event-stream" } });
      }),
    );
    for (const [instanceId, url] of [["test-stop-local", "http://localhost:9/v1"], ["test-stop-remote", "https://api.example.com/v1"]] as const) {
      const inst = await OpenAICompatDriver.create({ instanceId, displayName: instanceId, enabled: true, config: { url, apiKeyEnv: "TEST_KEY" }, environment: { TEST_KEY: "secret" } });
      const recorder = recordEvents(inst.adapter);
      await inst.adapter.sendTurn({ threadId: `thread-${instanceId}`, text: "hello" });
      await recorder.until((e) => e.type === "turn.completed");
      const done = recorder.events.find((e: any) => e.type === "item.completed" && e.itemType === "assistant_text") as any;
      expect(done?.text).toBe("hi");
      recorder.stop();
      await inst.dispose();
    }
    expect(bodies[0].stop).toEqual(expect.arrayContaining(["<|eos|>", "<|im_end|>", "<|eot_id|>", "<|endoftext|>"]));
    expect(bodies.at(-1).stop).toBeUndefined();
  });

  it("puts the phone-call instruction in the newest user message of call turns only", async () => {
    let sentBody: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        sentBody = JSON.parse(String(init?.body));
        return new Response(
          'data: {"choices":[{"delta":{"content":"hi"}}]}\n' + "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-voice-call",
      displayName: "Voice call",
      enabled: true,
      config: { url: "http://localhost:9/v1", apiKeyEnv: "TEST_KEY" },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);
    const send = async (index: number, kind: Parameters<typeof voiceCallTurn>[0]) => {
      await inst.adapter.sendTurn({
        threadId: `thread-voice-call-${index}`,
        text: `words ${index}`,
        ...voiceCallTurn(kind),
        transcript: [{ role: "user" as const, text: "earlier" }, { role: "assistant" as const, text: "answer" }],
      });
      await recorder.until((e) => e.type === "turn.completed" && e.threadId === `thread-voice-call-${index}`);
      const messages: any[] = sentBody?.messages ?? [];
      // the cached prefix never carries it, and neither does the transcript
      for (const message of messages.slice(0, -1)) expect(String(message.content)).not.toContain(CALL_MARK);
      return String(messages.at(-1)?.content ?? "");
    };
    expect(await send(0, "written")).not.toContain(CALL_MARK);
    const call = await send(1, "call");
    expect(call).toContain(CALL_MARK);
    expect(call.endsWith("words 1")).toBe(true);
    expect(await send(2, "interrupted")).toContain(INTERRUPTED_MARK);
    const after = await send(3, "after");
    expect(after).toContain(ENDED_MARK);
    expect(after).not.toContain(CALL_MARK);
    recorder.stop();
    await inst.dispose();
  });

  describe("replays what each earlier user message actually carried", () => {
    const NOTE = "Context from Sagax updated since this conversation started; it replaces any earlier copy:\n\n";
    // index.ts stamps the turn text (clock, recall) but stores only what the
    // person typed, which is what later turns get back as transcript.
    const clock = (minute: string) => `Current time when this message was sent: Friday, 2026-10-09 18:${minute} UTC (UTC+00:00).\n\n`;

    const fixture = async () => {
      const bodies: any[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          if (String(input).endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
          bodies.push(JSON.parse(String(init?.body)));
          return new Response(
            'data: {"choices":[{"delta":{"content":"hi"}}]}\n' + "data: [DONE]\n",
            { status: 200, headers: { "content-type": "text/event-stream" } },
          );
        }),
      );
      const inst = await OpenAICompatDriver.create({
        instanceId: "test-replay-notes",
        displayName: "Replay notes",
        enabled: true,
        config: { url: "http://localhost:9/v1", apiKeyEnv: "TEST_KEY" },
        environment: { TEST_KEY: "secret" },
      });
      const recorder = recordEvents(inst.adapter);
      let turns = 0;
      const send = async (input: { text: string; volatile: string; transcript: Array<{ role: "user" | "assistant"; text: string }>; threadId?: string; mentionTurn?: boolean; recalled?: string; sections?: Array<{ id: string; text: string }> }) => {
        const threadId = input.threadId ?? "thread-replay";
        const settled = ++turns;
        await inst.adapter.sendTurn({
          threadId,
          text: input.text,
          system: `Standing rules.\n\n${input.volatile}`,
          systemStable: "Standing rules.",
          systemVolatile: input.volatile,
          ...(input.sections ? { systemVolatileSections: input.sections } : {}),
          transcript: input.transcript,
          ...(input.mentionTurn ? { mentionTurn: true } : {}),
          ...(input.recalled ? { recalled: input.recalled } : {}),
        });
        await recorder.until((e) => e.type === "turn.completed" && e.threadId === threadId &&
          recorder.events.filter((x) => x.type === "turn.completed").length >= settled);
        return bodies.at(-1)!.messages as any[];
      };
      return { send, done: async () => { recorder.stop(); await inst.dispose(); } };
    };

    it("keeps the previous request a byte-identical prefix when the volatile half is unchanged", async () => {
      const { send, done } = await fixture();
      const first = await send({ text: clock("00") + "hello", volatile: "Memory: likes tea.", transcript: [] });
      const second = await send({
        text: clock("01") + "next",
        volatile: "Memory: likes tea.",
        transcript: [{ role: "user", text: "hello" }, { role: "assistant", text: "hi" }],
      });
      expect(second.slice(0, first.length)).toEqual(first);
      expect(first.at(-1)).toEqual({ role: "user", content: NOTE + "Memory: likes tea.\n\n" + clock("00") + "hello" });
      // The note is still in the replayed history, so it is not repeated.
      expect(second.slice(first.length)).toEqual([
        { role: "assistant", content: "hi" },
        { role: "user", content: clock("01") + "next" },
      ]);
      await done();
    });

    it("keeps the prefix and appends the new note when the volatile half changes", async () => {
      const { send, done } = await fixture();
      const first = await send({ text: clock("00") + "hello", volatile: "Memory: likes tea.", transcript: [] });
      const second = await send({
        text: clock("01") + "next",
        volatile: "Memory: likes coffee.",
        transcript: [{ role: "user", text: "hello" }, { role: "assistant", text: "hi" }],
      });
      expect(second.slice(0, first.length)).toEqual(first);
      expect(second.at(-1)).toEqual({ role: "user", content: NOTE + "Memory: likes coffee.\n\n" + clock("01") + "next" });
      // Clearing the volatile half announces it instead of going silent.
      const third = await send({
        text: "again",
        volatile: "",
        transcript: [
          { role: "user", text: "hello" }, { role: "assistant", text: "hi" },
          { role: "user", text: "next" }, { role: "assistant", text: "hi" },
        ],
      });
      expect(third.slice(0, second.length)).toEqual(second);
      expect(third.at(-1)).toEqual({
        role: "user",
        content: "The Sagax context notes from earlier in this conversation have been cleared; the standing instructions still apply.\n\nagain",
      });
      await done();
    });

    it("sends only the changed sections while the replayed notes hold the rest", async () => {
      const { send, done } = await fixture();
      const memory = { id: "memory", text: "Memory: likes tea." };
      const at = (label: string) => ({ id: "recent", text: `\n\nRecent: ${label}` });
      const turn = (sections: Array<{ id: string; text: string }>) => ({ volatile: sections.map((x) => x.text).join(""), sections });
      await send({ text: "hello", ...turn([memory, at("2h")]), transcript: [] });
      const second = await send({ text: "next", ...turn([memory, at("3h")]), transcript: [{ role: "user", text: "hello" }, { role: "assistant", text: "hi" }] });
      expect(second.at(-1).content).toContain("Recent: 3h");
      expect(second.at(-1).content).not.toContain("likes tea");
      const history = [
        { role: "user" as const, text: "hello" }, { role: "assistant" as const, text: "hi" },
        { role: "user" as const, text: "next" }, { role: "assistant" as const, text: "hi" },
      ];
      const third = await send({ text: "again", ...turn([memory, at("3h")]), transcript: history });
      expect(third.at(-1)).toEqual({ role: "user", content: "again" });
      // once the full note leaves the window, the whole half rides again,
      // even when it did not change
      const unchanged = await send({ text: "same", ...turn([memory, at("3h")]), transcript: history.slice(2) });
      expect(unchanged.at(-1).content).toContain("likes tea");
      const trimmed = await send({ text: "later", ...turn([memory, at("4h")]), transcript: history.slice(2) });
      expect(trimmed.at(-1).content).toContain("likes tea");
      expect(trimmed.at(-1).content).toContain("Recent: 4h");
      await done();
    });

    it("re-delivers the note once the message that carried it leaves the replayed window", async () => {
      const { send, done } = await fixture();
      await send({ text: "hello", volatile: "Memory: likes tea.", transcript: [] });
      await send({ text: "next", volatile: "Memory: likes tea.", transcript: [{ role: "user", text: "hello" }, { role: "assistant", text: "hi" }] });
      const trimmed = await send({
        text: "third",
        volatile: "Memory: likes tea.",
        transcript: [
          { role: "assistant", text: "[2 earlier messages omitted from this context; full history remains in the app.]" },
          { role: "user", text: "next" }, { role: "assistant", text: "hi" },
        ],
      });
      expect(trimmed.slice(1, -1)).toEqual([
        { role: "assistant", content: "[2 earlier messages omitted from this context; full history remains in the app.]" },
        { role: "user", content: "next" },
        { role: "assistant", content: "hi" },
      ]);
      expect(trimmed.at(-1)).toEqual({ role: "user", content: NOTE + "Memory: likes tea.\n\nthird" });
      await done();
    });

    it("leaves automatic recall out of the replay and keeps the added bytes bounded", async () => {
      const { send, done } = await fixture();
      const transcript: Array<{ role: "user" | "assistant"; text: string }> = [];
      const bytes = (messages: any[]) => Buffer.byteLength(JSON.stringify(messages));
      let previous: any[] = [];
      for (let turn = 0; turn < 20; turn++) {
        const minute = String(turn).padStart(2, "0");
        const recalled = `<recalled turn="${turn}">\n${"r".repeat(6000)}\n</recalled>`;
        const typed = `message ${turn}`;
        const messages = await send({
          text: `${clock(minute)}${recalled}\n\n${typed}`,
          recalled,
          // a volatile half that changes every turn puts a fresh note on each one
          volatile: `Recent work: ${"w".repeat(2000)} ${turn}`,
          transcript: [...transcript],
        });
        expect(messages.at(-1).content).toContain(recalled);
        // Everything before the previous user message is resent unchanged;
        // that message itself is replayed without the recall it carried.
        if (turn > 0) expect(messages.slice(0, previous.length - 1)).toEqual(previous.slice(0, -1));
        for (const message of messages.slice(1, -1)) expect(message.content).not.toContain("<recalled");
        const stored = [{ role: "system", content: "Standing rules." }, ...transcript.map((m) => ({ role: m.role, content: m.text }))];
        expect(bytes(messages.slice(0, -1)) - bytes(stored)).toBeLessThanOrEqual(24_000 + 2_000);
        previous = messages;
        transcript.push({ role: "user", text: typed }, { role: "assistant", text: "hi" });
      }
      await done();
    });

    it("does not lend a record to a later identical message it did not send", async () => {
      const { send, done } = await fixture();
      await send({ text: clock("00") + "continue", volatile: "Memory: likes tea.", transcript: [] });
      // A second "continue" went to another engine, which this runtime never saw.
      const messages = await send({
        text: clock("05") + "next",
        volatile: "Memory: likes tea.",
        transcript: [
          { role: "user", text: "continue" }, { role: "assistant", text: "hi" },
          { role: "user", text: "continue" }, { role: "assistant", text: "done" },
        ],
      });
      expect(messages.slice(1, -1)).toEqual([
        { role: "user", content: NOTE + "Memory: likes tea.\n\n" + clock("00") + "continue" },
        { role: "assistant", content: "hi" },
        { role: "user", content: "continue" },
        { role: "assistant", content: "done" },
      ]);
      await done();
    });

    it("still delivers the note on a mention turn and on a thread it has not seen", async () => {
      const { send, done } = await fixture();
      await send({ text: "hello", volatile: "Tagged: @Testy", transcript: [] });
      const mention = await send({
        text: "@Testy again",
        volatile: "Tagged: @Testy",
        transcript: [{ role: "user", text: "hello" }, { role: "assistant", text: "hi" }],
        mentionTurn: true,
      });
      expect(mention.at(-1)).toEqual({ role: "user", content: NOTE + "Tagged: @Testy\n\n@Testy again" });
      // A thread rebuilt after a restart has no record: its transcript goes
      // out as stored and the newest message carries the note, as before.
      const unseen = await send({
        threadId: "thread-unseen",
        text: "later",
        volatile: "Memory: likes tea.",
        transcript: [{ role: "user", text: "hello" }, { role: "assistant", text: "hi" }],
      });
      expect(unseen.slice(1)).toEqual([
        { role: "user", content: "hello" },
        { role: "assistant", content: "hi" },
        { role: "user", content: NOTE + "Memory: likes tea.\n\nlater" },
      ]);
      await done();
    });
  });

  it("omits provider routing on non-OpenRouter endpoints even when configured", async () => {
    let sentBody: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        sentBody = JSON.parse(String(init?.body));
        return new Response(
          'data: {"choices":[{"delta":{"content":"hi"}}]}\n' + "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-groq-no-provider",
      displayName: "Groq strict",
      enabled: true,
      config: {
        url: "https://api.groq.com/openai/v1",
        apiKeyEnv: "TEST_KEY",
        provider: "fireworks",
      },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({ threadId: "thread-g", text: "prompt", model: "vendor/model" });
    await recorder.until((e) => e.type === "turn.completed");

    // Strict OpenAI-compatible endpoints (Groq et al.) reject unknown
    // top-level fields — `provider` is OpenRouter-only routing.
    expect(sentBody).not.toBeNull();
    expect("provider" in sentBody).toBe(false);
    recorder.stop();
    await inst.dispose();
  });

  it("does not treat a lookalike host as OpenRouter", async () => {
    let sentBody: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        sentBody = JSON.parse(String(init?.body));
        return new Response(
          'data: {"choices":[{"delta":{"content":"hi"}}]}\n' + "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-lookalike",
      displayName: "Lookalike host",
      enabled: true,
      config: {
        // hostname is NOT openrouter.ai — substring matching on the whole
        // URL would be fooled by a lookalike domain or a path segment
        url: "https://notopenrouter.ai/api/v1",
        apiKeyEnv: "TEST_KEY",
        provider: "fireworks",
      },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({ threadId: "thread-l", text: "prompt", model: "vendor/model" });
    await recorder.until((e) => e.type === "turn.completed");

    expect(sentBody).not.toBeNull();
    expect("provider" in sentBody).toBe(false);
    recorder.stop();
    await inst.dispose();
  });

  it("pins the provider on an OpenRouter subdomain", async () => {
    let sentBody: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/models")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
        sentBody = JSON.parse(String(init?.body));
        return new Response(
          'data: {"choices":[{"delta":{"content":"hi"}}]}\n' + "data: [DONE]\n",
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-subdomain",
      displayName: "OpenRouter subdomain",
      enabled: true,
      config: {
        url: "https://gateway.openrouter.ai/api/v1",
        apiKeyEnv: "TEST_KEY",
        provider: "fireworks",
      },
      environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);

    await inst.adapter.sendTurn({ threadId: "thread-s", text: "prompt", model: "vendor/model" });
    await recorder.until((e) => e.type === "turn.completed");

    expect(sentBody?.provider).toEqual({ order: ["fireworks"], allow_fallbacks: false });
    recorder.stop();
    await inst.dispose();
  });

  it("aborts when the idle period elapses between stream chunks", async () => {
    vi.useFakeTimers();
    try {
      let controller: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      });

      const encoder = new TextEncoder();
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          if (String(input).endsWith("/models")) {
            return new Response(JSON.stringify({ data: [] }), { status: 200 });
          }
          init?.signal?.addEventListener("abort", () => {
            try {
              controller.error(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
            } catch {}
          });
          return new Response(stream, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }),
      );

      const inst = await OpenAICompatDriver.create({
        instanceId: "test-idle-timeout-fail",
        displayName: "Idle Timeout Fail",
        enabled: true,
        config: { url: "https://example.test/v1", apiKeyEnv: "TEST_KEY" },
        environment: { TEST_KEY: "secret" },
      });
      const recorder = recordEvents(inst.adapter);

      await inst.adapter.sendTurn({ threadId: "thread-idle-fail", text: "prompt", model: "vendor/model" });

      // First chunk arrives immediately
      controller!.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"part 1"}}]}\n\n'));

      // Advance clock past idle timeout without any new chunks
      await vi.advanceTimersByTimeAsync(185_000);

      const completed = await recorder.until((e) => e.type === "turn.completed");
      // A provider that stops delivering chunks failed; the person did not press Stop.
      expect(completed).toMatchObject({ ok: false, stopReason: "error" });

      recorder.stop();
      await inst.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not abort after 120s if the stream continues receiving active chunks (renewable idle timeout)", async () => {
    vi.useFakeTimers();
    try {
      let controller: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      });

      const encoder = new TextEncoder();
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          if (String(input).endsWith("/models")) {
            return new Response(JSON.stringify({ data: [] }), { status: 200 });
          }
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
          return new Response(stream, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          });
        }),
      );

      const inst = await OpenAICompatDriver.create({
        instanceId: "test-idle-timeout-renew",
        displayName: "Idle Timeout Renew",
        enabled: true,
        config: { url: "https://example.test/v1", apiKeyEnv: "TEST_KEY" },
        environment: { TEST_KEY: "secret" },
      });
      const recorder = recordEvents(inst.adapter);

      await inst.adapter.sendTurn({ threadId: "thread-idle-renew", text: "prompt", model: "vendor/model" });

      // Chunk 1 at t=0s
      controller!.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"start "}}]}\n\n'));
      await vi.advanceTimersByTimeAsync(100_000);

      // Chunk 2 at t=100s (resets idle timer)
      controller!.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"middle "}}]}\n\n'));
      await vi.advanceTimersByTimeAsync(100_000);

      // Chunk 3 at t=200s (resets idle timer)
      controller!.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"end"}}]}\n\n'));
      await vi.advanceTimersByTimeAsync(100_000);

      // Total 300s exceeds both the old 120s limit and the new 180s idle limit.
      controller!.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller!.close();

      const completed = await recorder.until((e) => e.type === "turn.completed");
      expect(completed).toMatchObject({ ok: true });

      const item = recorder.events.find((e) => e.type === "item.completed");
      expect(item).toMatchObject({ text: "start middle end" });
      // The answer's native log line waits for its batched write (native.ts,
      // 250 ms): written now, so the count below is the idle limit's timer
      // alone, which must be gone once the stream ended.
      flushNativeLogs();
      expect(vi.getTimerCount()).toBe(0);

      recorder.stop();
      await inst.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("omits provider routing when none is configured", async () => {
    let sentBody: any = null;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/models")) return new Response(JSON.stringify({ data: [] }));
      sentBody = JSON.parse(String(init?.body));
      return new Response('data: {"choices":[{"delta":{"content":"hi"}}]}\ndata: [DONE]\n');
    }));
    const inst = await OpenAICompatDriver.create({
      instanceId: "test-no-provider", displayName: "No provider", enabled: true,
      config: { url: "https://openrouter.ai/api/v1", apiKeyEnv: "TEST_KEY" }, environment: { TEST_KEY: "secret" },
    });
    const recorder = recordEvents(inst.adapter);
    try {
      await inst.adapter.sendTurn({ threadId: "thread-np", text: "prompt", model: "vendor/model" });
      await recorder.until((event) => event.type === "turn.completed");
      expect(sentBody).not.toBeNull();
      expect(sentBody).not.toHaveProperty("provider");
    } finally {
      recorder.stop();
      await inst.dispose();
    }
  });
});


it("openai-compat preserves an explicit tools-off connection and rejects ambiguous flags", () => {
  expect(OpenAICompatDriver.decodeConfig({})).not.toHaveProperty("tools");
  expect(OpenAICompatDriver.decodeConfig({ tools: false })).toMatchObject({ tools: false });
  expect(OpenAICompatDriver.decodeConfig({ tools: true })).toMatchObject({ tools: true });
  expect(() => OpenAICompatDriver.decodeConfig({ tools: "false" })).toThrow("tools must be a boolean");
});

it("resolves a moved server's current key for its old instance id only at the original endpoint", async () => {
  const { upsertOwnInjectHost, removeOwnInjectHost } = await import("./local-inject.ts");
  const url = "http://127.0.0.1:9001/v1";
  const localEndpoint = "ownfixture";
  const calls: Array<string | null> = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    calls.push(new Headers(init?.headers).get("authorization"));
    return Response.json({ data: [{ id: "demo-chat" }] });
  });
  try {
    const inst = await OpenAICompatDriver.create({
      instanceId: "compat-demo", enabled: true, displayName: "Demo", environment: {},
      config: OpenAICompatDriver.decodeConfig({ url, localEndpoint, apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY" }),
    });
    try {
      for (const apiKey of ["fixture", "updated"]) {
        upsertOwnInjectHost({ id: localEndpoint, label: "Demo", baseUrl: url, apiKey });
        await inst.refreshModels?.();
        expect(calls.at(-1)).toBe("Bearer " + apiKey);
      }
      upsertOwnInjectHost({ id: localEndpoint, label: "Demo", baseUrl: url.replace("9001", "9002"), apiKey: "other" });
      expect((await inst.snapshot()).state).toBe("unavailable");
    } finally { await inst.dispose(); }
  } finally { removeOwnInjectHost(localEndpoint); vi.unstubAllGlobals(); }
});

it("sends vault headers on personal model discovery without following redirects", async () => {
  const seen: RequestInit[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    seen.push(init);
    if (url.endsWith("/chat/completions")) return Response.json({ choices: [{ message: { content: "hello" }, finish_reason: "stop" }] });
    return Response.json({ data: [{ id: "iris" }] });
  });
  try {
    const instance = await OpenAICompatDriver.create({
      instanceId: "iris", displayName: "Iris", enabled: true,
      config: OpenAICompatDriver.decodeConfig({ url: "https://iris.example/v1", personal: true, allowNoKey: true, apiKeyEnv: "SAGAX_COMPAT_SERVER_API_KEY" }),
      environment: { SAGAX_COMPAT_HEADERS: JSON.stringify({ "x-iris": "invented-iris-value" }) },
    });
    await instance.refreshModels?.();
    const secured = expect.objectContaining({ redirect: "error", headers: expect.objectContaining({ "x-iris": "invented-iris-value" }) });
    expect(seen).toContainEqual(secured);
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "iris", text: "hello", model: "iris" });
      await recorder.until((event) => event.type === "turn.completed");
      expect(seen.find((request) => request.method === "POST")).toEqual(secured);
    } finally {
      recorder.stop();
      await instance.dispose();
    }
  } finally { vi.unstubAllGlobals(); }
});
