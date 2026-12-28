import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { isComputerRowId } from "../../shared/local-model-engines.ts";
import { applyDroidLocalAuthEnv, DroidAgentDriver, ensureDroidInjectModel } from "./acp/droid.ts";
import { ensureGrokInjectSlug, GrokAgentDriver } from "./acp/grok.ts";
import { applyKimiLocalModelEnv, ensureKimiInjectAlias, KimiAgentDriver } from "./acp/kimi.ts";
import { ensureOpenCodeInjectModel } from "./acp/opencode-go.ts";

const FAKE_ACP = join(dirname(fileURLToPath(import.meta.url)), "..", "testing", "fake-acp-cli.ts");
import { SEED_ENDPOINTS } from "../../shared/desktop-local-models.ts";
import { SEED_ENDPOINTS as ELECTRON_SEED } from "../../electron/local-models.mjs";
import { localModelFailureKind } from "./engine-errors.ts";
import { recordEvents } from "../testing/events.ts";
import { ensureHermesInjectProvider } from "./acp/hermes.ts";
import { isOwnerOnlyProtected, setOwnerOnlyAclTestHooks } from "../owner-only-acl.ts";
import { ensureQwenInjectModel } from "./acp/qwen.ts";
import {
  applyClaudeInject,
  applyOpenAIInject,
  clearOwnInjectHosts,
  codexLocalProviderArgs,
  decodeInjectId,
  encodeInjectId,
  makeEngineConfigPrivate,
  contextWindowsFromPs,
  loadedIdsFromPayloads,
  isLocalModelId,
  LOCAL_HOSTS,
  mergeLocalInject,
  upsertOwnInjectHost,
  modelFactsFromPayload,
  resolveInjectId,
} from "./local-inject.ts";

const scratchDirs: string[] = [];

afterEach(() => {
  clearOwnInjectHosts();
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("inject ids", () => {
  it("round-trips a host and API id", () => {
    expect(decodeInjectId(encodeInjectId("omlx", "GLM-5.2-fp8"))).toEqual({
      host: "omlx",
      model: "GLM-5.2-fp8",
    });
  });

  it("rejects official cloud slugs", () => {
    expect(decodeInjectId("claude-sonnet-5")).toBeNull();
    expect(decodeInjectId("gpt-5.6-sol")).toBeNull();
  });
});

describe("isLocalModelId", () => {
  it("knows a local or computer-shared model, registered or not", () => {
    expect(isLocalModelId("omlx::Qwen3.8-27B")).toBe(true);
    expect(isLocalModelId("deskab12cd::Qwen3.8-27B")).toBe(true);
    expect(isLocalModelId("claude-opus-4-7")).toBe(false);
    expect(isLocalModelId("anthropic/claude-opus")).toBe(false);
    expect(isLocalModelId("nothere::model")).toBe(false);
    expect(isLocalModelId(undefined)).toBe(false);
  });

  // #7202: exercise classification for each registered host now that both sides use one table.
  it("uses the same host names the hold uses, so a cloud provider row is not a computer", () => {
    for (const host of LOCAL_HOSTS) {
      expect(isLocalModelId(`${host.id}::demo-model`)).toBe(true);
    }
    expect(isLocalModelId("azure::demo-cloud")).toBe(false);
    expect(isComputerRowId("azure::demo-cloud")).toBe(false);
  });
});

describe("contextWindowsFromPs", () => {
  it("reads Ollama's per-model context_length from /api/ps, keyed by full and base id", () => {
    const windows = contextWindowsFromPs({
      models: [
        { name: "qwen3:8b", model: "qwen3:8b", context_length: 40960 },
        { name: "llama3.2:1b", model: "llama3.2:1b", context_length: 8192 },
        { name: "llama3.2:70b", model: "llama3.2:70b", context_length: 131072 },
        { name: "no-ctx:1b", model: "no-ctx:1b" },
        { name: "bad:1b", model: "bad:1b", context_length: -1 },
      ],
    });
    expect(windows.get("qwen3:8b")).toBe(40960);
    expect(windows.get("qwen3")).toBe(40960);
    expect(windows.get("llama3.2:1b")).toBe(8192);
    expect(windows.get("llama3.2:70b")).toBe(131072);
    expect(windows.get("llama3.2")).toBe(8192);
    expect(windows.has("no-ctx:1b")).toBe(false);
    expect(windows.has("bad:1b")).toBe(false);
  });
  it("tolerates payloads that are not a ps listing", () => {
    expect(contextWindowsFromPs(null).size).toBe(0);
    expect(contextWindowsFromPs({ data: [] }).size).toBe(0);
  });
});

describe("resolveInjectId", () => {
  it("keeps an already-encoded inject id", () => {
    expect(resolveInjectId("unsloth::orcarouter/Qwen3.8-27B-Uncensored-GGUF", [])).toBe(
      "unsloth::orcarouter/Qwen3.8-27B-Uncensored-GGUF",
    );
  });

  it("maps a leftover API id onto the live host:: row", () => {
    expect(
      resolveInjectId("orcarouter/Qwen3.8-27B-Uncensored-GGUF", [
        {
          id: "unsloth::orcarouter/Qwen3.8-27B-Uncensored-GGUF",
          host: "unsloth",
          model: "orcarouter/Qwen3.8-27B-Uncensored-GGUF",
          label: "orcarouter/Qwen3.8-27B-Uncensored-GGUF (Unsloth)",
        },
      ]),
    ).toBe("unsloth::orcarouter/Qwen3.8-27B-Uncensored-GGUF");
  });

  it("prefers a loaded host when several serve the same API id", () => {
    expect(
      resolveInjectId("GLM-5.2-fp8", [
        { id: "omlx::GLM-5.2-fp8", host: "omlx", model: "GLM-5.2-fp8", label: "GLM-5.2-fp8 (oMLX)" },
        { id: "lmstudio::GLM-5.2-fp8", host: "lmstudio", model: "GLM-5.2-fp8", label: "GLM-5.2-fp8 (LM Studio)", loaded: true },
      ]),
    ).toBe("lmstudio::GLM-5.2-fp8");
  });
});

describe("loadedIdsFromPayloads", () => {
  const omlx = LOCAL_HOSTS.find((host) => host.id === "omlx")!;
  const ollama = LOCAL_HOSTS.find((host) => host.id === "ollama")!;
  const lmstudio = LOCAL_HOSTS.find((host) => host.id === "lmstudio")!;

  it("uses oMLX /health default_model when no per-model loaded flags exist", () => {
    const loaded = loadedIdsFromPayloads(
      omlx,
      { data: [{ id: "gemma-4-31b-it-bf16" }, { id: "GLM-5.2-fp8" }] },
      { default_model: "gemma-4-31b-it-bf16", engine_pool: { loaded_count: 1 } },
    );
    expect([...loaded]).toEqual(["gemma-4-31b-it-bf16"]);
  });

  it("pins every oMLX /v1/models/status loaded row, not the default_model", () => {
    const loaded = loadedIdsFromPayloads(
      omlx,
      {
        data: [
          { id: "Qwen3.8-27B-Abliterated-MLX-BF16" },
          { id: "gemma-4-31b-it-bf16" },
          { id: "GLM-5.2-fp8" },
        ],
      },
      {
        default_model: "Qwen3.8-27B-Abliterated-MLX-BF16",
        loaded_count: 2,
        models: [
          { id: "Qwen3.8-27B-Abliterated-MLX-BF16", loaded: false },
          { id: "gemma-4-31b-it-bf16", loaded: true },
          { id: "GLM-5.2-fp8", loaded: true },
        ],
      },
    );
    expect([...loaded].sort()).toEqual(["GLM-5.2-fp8", "gemma-4-31b-it-bf16"]);
  });

  it("uses Ollama /api/ps running models", () => {
    const loaded = loadedIdsFromPayloads(
      ollama,
      { data: [{ id: "llama3.2:latest" }, { id: "mistral:latest" }] },
      { models: [{ name: "llama3.2:latest", size: 1 }] },
    );
    expect([...loaded]).toEqual(["llama3.2:latest"]);
  });

  it("pins the catalog id when /api/ps reports a tagged name", () => {
    const loaded = loadedIdsFromPayloads(
      ollama,
      { data: [{ id: "llama3.2" }, { id: "mistral" }] },
      { models: [{ name: "llama3.2:latest", size: 1 }] },
    );
    expect(loaded.has("llama3.2")).toBe(true);
    expect(loaded.has("llama3.2:latest")).toBe(true);
  });

  it("uses LM Studio state=loaded and skips not-loaded", () => {
    const loaded = loadedIdsFromPayloads(
      lmstudio,
      { data: [{ id: "demo-chat" }, { id: "other" }] },
      { data: [{ id: "demo-chat", state: "loaded" }, { id: "other", state: "not-loaded" }] },
    );
    expect([...loaded]).toEqual(["demo-chat"]);
  });

  it("does not pin a default_model that is not in the catalog", () => {
    const loaded = loadedIdsFromPayloads(
      omlx,
      { data: [{ id: "gemma-4-31b-it-bf16" }] },
      { default_model: "someone-elses-model" },
    );
    expect(loaded.size).toBe(0);
  });
});

describe("mergeLocalInject", () => {
  it("keeps the native catalog window and chat id, and the old loaded flags when that catalog is absent", async () => {
    const native = await mergeLocalInject(
      { default: "", options: [] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        const href = String(url);
        if (href.endsWith(":1234/api/v1/models")) {
          return new Response(JSON.stringify({ models: [
            { type: "llm", key: "harbor-chat", id: "harbor-chat-variant", max_context_length: 32000, loaded_instances: [
              { config: { context_length: 12000 } }, { config: { context_length: 6000 } },
            ] },
            { type: "llm", key: "harbor-shelf", max_context_length: 16000, loaded_instances: [] },
            { type: "llm", key: "harbor-odd", max_context_length: 3.2 },
            { type: "llm", key: "harbor-quiet" },
            { type: "embedding", key: "harbor-embed", max_context_length: 2048 },
          ] }), { status: 200 });
        }
        if (href.endsWith(":1234/v1/models")) {
          return new Response(JSON.stringify({ data: [{ id: "harbor-chat-variant" }, { id: "old-only" }] }), { status: 200 });
        }
        if (href.endsWith(":1234/api/v0/models")) {
          return new Response(JSON.stringify({ data: [{ id: "old-only", state: "loaded" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    const rows = native.options.filter((option) => option.id.startsWith("lmstudio::")).map((option) => ({
      id: option.id,
      ...(option.contextWindow ? { contextWindow: option.contextWindow } : {}),
      ...(option.loaded ? { loaded: true as const } : {}),
    }));
    expect(rows).toEqual([
      { id: "lmstudio::harbor-chat", contextWindow: 6000, loaded: true },
      { id: "lmstudio::harbor-shelf", contextWindow: 16000 },
      { id: "lmstudio::harbor-odd" },
      { id: "lmstudio::harbor-quiet" },
    ]);

    const old = await mergeLocalInject(
      { default: "", options: [] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        const href = String(url);
        if (href.endsWith(":1234/v1/models")) {
          return new Response(JSON.stringify({ data: [{ id: "demo-chat" }, { id: "other" }] }), { status: 200 });
        }
        if (href.endsWith(":1234/api/v0/models")) {
          return new Response(JSON.stringify({ data: [{ id: "demo-chat", state: "loaded" }, { id: "other", state: "not-loaded" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(old.options.find((option) => option.id === "lmstudio::demo-chat")?.loaded).toBe(true);
    expect(old.options.find((option) => option.id === "lmstudio::other")?.loaded).toBeUndefined();
  });

  it("copies a native catalog window onto a compatible local list and keeps that list's ids", async () => {
    upsertOwnInjectHost({ id: "ownfixture", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1", apiKey: "local" });
    const seen: string[] = [];
    const catalog = await mergeLocalInject(
      { default: "", options: [] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        const href = String(url);
        seen.push(href);
        if (href === "http://127.0.0.1:9001/v1/models") {
          return new Response(JSON.stringify({ data: [{ id: "harbor-chat" }, { id: "harbor-custom" }] }), { status: 200 });
        }
        if (href === "http://127.0.0.1:9001/api/v1/models") {
          return new Response(JSON.stringify({ models: [
            { type: "llm", key: "harbor-chat", loaded_instances: [{ config: { context_length: 6000 } }] },
            { type: "llm", key: "harbor-internal", id: "harbor-custom", max_context_length: 16000 },
          ] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(seen).toContain("http://127.0.0.1:9001/api/v1/models");
    expect(catalog.options.filter((option) => option.id.startsWith("ownfixture::"))).toEqual([
      { id: "ownfixture::harbor-chat", label: "harbor-chat", custom: true, local: true, loaded: true, contextWindow: 6000 },
      { id: "ownfixture::harbor-custom", label: "harbor-custom", custom: true, local: true, contextWindow: 16000 },
    ]);
  });

  it("marks oMLX /v1/models/status loaded rows, not the default_model", async () => {
    const catalog = await mergeLocalInject(
      { default: "keep", options: [{ id: "keep", label: "Keep" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        const href = String(url);
        // Keep the fixture on the original omlx host so the seed cannot duplicate its models.
        if (href.includes(":8080/v1/models/status")) {
          return new Response(
            JSON.stringify({
              default_model: "Qwen3.8-27B-Abliterated-MLX-BF16",
              models: [
                { id: "Qwen3.8-27B-Abliterated-MLX-BF16", loaded: false },
                { id: "gemma-4-31b-it-bf16", loaded: true },
                { id: "GLM-5.2-fp8", loaded: true },
              ],
            }),
            { status: 200 },
          );
        }
        if (href.includes(":8080/v1/models")) {
          return new Response(
            JSON.stringify({
              data: [
                { id: "Qwen3.8-27B-Abliterated-MLX-BF16" },
                { id: "gemma-4-31b-it-bf16" },
                { id: "GLM-5.2-fp8" },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options.find((option) => option.id === "omlx::gemma-4-31b-it-bf16")).toMatchObject({
      custom: true,
      loaded: true,
    });
    expect(catalog.options.find((option) => option.id === "omlx::GLM-5.2-fp8")).toMatchObject({
      custom: true,
      loaded: true,
    });
    expect(catalog.options.find((option) => option.id === "omlx::Qwen3.8-27B-Abliterated-MLX-BF16")?.loaded).toBeUndefined();
  });

  it("appends live host models as custom without touching official rows", async () => {
    const catalog = await mergeLocalInject(
      { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Claude Sonnet 5" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        if (String(url).includes(":8080")) {
          return new Response(JSON.stringify({ data: [{ id: "GLM-5.2-fp8" }, { id: "nomic-embed" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options[0]).toEqual({ id: "claude-sonnet-5", label: "Claude Sonnet 5" });
    expect(catalog.options.some((option) => option.id === "omlx::GLM-5.2-fp8" && option.custom)).toBe(true);
    expect(catalog.options.some((option) => option.id.includes("nomic"))).toBe(false);
  });

  it("lists a local catalog by name, with its context window, as local rows", async () => {
    // A catalog with optional model metadata.
    const row = (id: string) => ({
      id, object: "model", created: 1767225600, owned_by: "example", name: "Harbor Swift", context_length: 262144,
      top_provider: { context_length: 262144, max_completion_tokens: 262144, is_moderated: false },
      supported_parameters: ["tools", "tool_choice", "max_tokens", "temperature", "stream", "reasoning_effort"],
    });
    const seen: string[] = [];
    const catalog = await mergeLocalInject(
      { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Claude Sonnet 5" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        seen.push(String(url));
        if (String(url) === "http://127.0.0.1:9337/v1/models") {
          return new Response(JSON.stringify({ object: "list", data: [row("harbor-swift"), row("harbor-swift-chat")] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(seen).toContain("http://127.0.0.1:9337/v1/models");
    const local = catalog.options.filter((option) => option.local);
    expect(local).toEqual([
      { id: "llamaserver::harbor-swift", label: "Harbor Swift", custom: true, local: true, contextWindow: 262144 },
      { id: "llamaserver::harbor-swift-chat", label: "Harbor Swift Chat", custom: true, local: true, contextWindow: 262144 },
    ]);
    expect(catalog.options[0]).toEqual({ id: "claude-sonnet-5", label: "Claude Sonnet 5" });
    const env: Record<string, string | undefined> = {};
    expect(applyOpenAIInject(env, "llamaserver::harbor-swift-chat")).toEqual({ model: "harbor-swift-chat", injected: true });
    expect(env.OPENAI_BASE_URL).toBe("http://127.0.0.1:9337/v1");
  });

  it("lists chat models of a gateway only, and keeps a model that announces nothing", async () => {
    const catalog = await mergeLocalInject(
      { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Claude Sonnet 5" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => String(url) === "http://127.0.0.1:9337/v1/models"
        ? new Response(JSON.stringify({ data: [
          { id: "demo-flash", capabilities: ["chat.completions"] },
          { id: "demo-image", capabilities: ["images.generations"] },
          { id: "demo-voice", capabilities: ["audio.speech"] },
          { id: "plain" },
        ] }), { status: 200 })
        : new Response("nope", { status: 500 }),
    );
    expect(catalog.options.filter((option) => option.local).map((option) => option.id)).toEqual(["llamaserver::demo-flash", "llamaserver::plain"]);
  });

  it("reads a server's model names and context windows from /v1/models", () => {
    const facts = modelFactsFromPayload({ data: [
      { id: "a", name: "Model A", context_length: 32768 },
      { id: "b", name: "b", top_provider: { context_length: 8192 } },
      { id: "c", context_length: -1 },
      { id: "bad id with spaces", name: "x" },
    ] });
    expect(facts.get("a")).toEqual({ name: "Model A", contextWindow: 32768 });
    expect(facts.get("b")).toEqual({ contextWindow: 8192 });
    expect(facts.get("c")).toEqual({});
    expect(facts.has("bad id with spaces")).toBe(false);
    expect(modelFactsFromPayload(null).size).toBe(0);
  });

  it("reads max_input_tokens as the window when no other window is published", () => {
    const facts = modelFactsFromPayload({ data: [
      { id: "input-only", max_input_tokens: 200000, max_tokens: 8192 },
      { id: "nested-info", model_info: { max_input_tokens: 128000, max_tokens: 4096 } },
      { id: "length-wins", context_length: 32768, max_input_tokens: 200000 },
      { id: "provider-wins", top_provider: { context_length: 8192 }, max_input_tokens: 200000 },
      { id: "ranked", max_model_len: 4096, max_input_tokens: 200000 },
      { id: "budget", max_tokens: 8192 },
      { id: "fraction", max_input_tokens: 3.2 },
    ] });
    expect(facts.get("input-only")).toEqual({ contextWindow: 200000 });
    expect(facts.get("nested-info")).toEqual({ contextWindow: 128000 });
    expect(facts.get("length-wins")).toEqual({ contextWindow: 32768 });
    expect(facts.get("provider-wins")).toEqual({ contextWindow: 8192 });
    // max_model_len stays the probe's window, so this reader does not hide it.
    expect(facts.get("ranked")?.contextWindow).toBeUndefined();
    expect(facts.get("budget")).toEqual({});
    expect(facts.get("fraction")?.contextWindow).toBeUndefined();
  });

  it("keeps a model's announced pictures, and says nothing when the server does not", () => {
    const facts = modelFactsFromPayload({ data: [
      { id: "eye", capabilities: ["vision"] },
      { id: "pen", capabilities: ["chat.completions"] },
      { id: "quiet" },
      { id: "photo", supported_input_modalities: ["text", "image"] },
      { id: "text", supported_input_modalities: ["text"], supported_output_modalities: ["text"] },
    ] });
    expect(facts.get("eye")).toEqual({ images: true });
    expect(facts.get("pen")).toEqual({});
    expect(facts.get("quiet")).toEqual({});
    expect(facts.get("photo")).toEqual({ images: true });
    expect(facts.get("text")).toEqual({ images: false });
  });

  it("puts an announced pictures flag on the local row, and leaves a quiet server's row unmarked", async () => {
    const catalog = await mergeLocalInject(
      { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Claude Sonnet 5" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => String(url) === "http://127.0.0.1:9337/v1/models"
        ? new Response(JSON.stringify({ data: [
          { id: "eye", capabilities: ["vision"] },
          { id: "text", supported_input_modalities: ["text"], supported_output_modalities: ["text"] },
          { id: "quiet" },
        ] }), { status: 200 })
        : new Response("nope", { status: 500 }),
    );
    const row = (id: string) => catalog.options.find((option) => option.id === `llamaserver::${id}`);
    expect(row("eye")?.images).toBe(true);
    expect(row("text")?.images).toBe(false);
    expect(row("quiet")?.images).toBeUndefined();
  });

  it("drops a leftover custom API id that a live inject already covers", async () => {
    const catalog = await mergeLocalInject(
      {
        default: "claude-sonnet-5",
        options: [
          { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
          { id: "orcarouter/Qwen3.8-27B-Uncensored-GGUF", label: "orcarouter/Qwen3.8-27B-Uncensored-GGUF", custom: true },
        ],
      },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        if (String(url).includes(":8888")) {
          return new Response(JSON.stringify({ data: [{ id: "orcarouter/Qwen3.8-27B-Uncensored-GGUF" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options.some((option) => option.id === "orcarouter/Qwen3.8-27B-Uncensored-GGUF")).toBe(false);
    expect(catalog.options.some((option) => option.id === "unsloth::orcarouter/Qwen3.8-27B-Uncensored-GGUF" && option.custom)).toBe(
      true,
    );
  });
});

describe("applyOpenAIInject", () => {
  it("points an OpenAI-compatible CLI at the local host", () => {
    const env: Record<string, string | undefined> = {};
    const applied = applyOpenAIInject(env, "omlx::MiniMax-M3-4bit");
    expect(applied).toEqual({ model: "MiniMax-M3-4bit", injected: true });
    expect(env.OPENAI_BASE_URL).toBe("http://127.0.0.1:8080/v1");
    expect(env.OPENAI_API_KEY).toBe("omlx");
  });
});

describe("applyClaudeInject", () => {
  it("points Claude at the local host instead of Anthropic", () => {
    const env: Record<string, string | undefined> = {};
    const applied = applyClaudeInject(env, "omlx::MiniMax-M3-4bit");
    expect(applied).toEqual({ model: "MiniMax-M3-4bit", injected: true });
    expect(env.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:8080");
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("omlx");
    expect(env.ANTHROPIC_MODEL).toBe("MiniMax-M3-4bit");
  });
});

describe("codexLocalProviderArgs", () => {
  it("configures custom providers through env keys without putting credentials on argv", () => {
    const env: Record<string, string | undefined> = { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" };
    const args = codexLocalProviderArgs(env, "unsloth::local-model");
    const rendered = JSON.stringify(args);
    expect(rendered).toContain("model_providers.unsloth.base_url");
    expect(rendered).toContain("SAGAX_LOCAL_UNSLOTH_API_KEY");
    expect(rendered).not.toContain("unsloth-secret");
    expect(rendered).not.toContain("model_providers.ollama.base_url");
    expect(rendered).not.toContain("model_providers.lmstudio.base_url");
    expect(env.SAGAX_LOCAL_UNSLOTH_API_KEY).toBe("unsloth-secret");
  });
});

describe("ensureGrokInjectSlug", () => {
  it("writes a config block the first time and reuses it after", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-grok-inject-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".grok"), { recursive: true });
    writeFileSync(join(home, ".grok", "config.toml"), "[cli]\nchannel = \"alpha\"\n");
    const first = ensureGrokInjectSlug("omlx::GLM-5.2-fp8", { HOME: home });
    const again = ensureGrokInjectSlug("omlx::GLM-5.2-fp8", { HOME: home });
    expect(first).toBe(again);
    const text = readFileSync(join(home, ".grok", "config.toml"), "utf8");
    expect(text).toContain(`model = "GLM-5.2-fp8"`);
    expect(text).toContain(`base_url = "http://127.0.0.1:8080/v1"`);
  });

  it("writes the resolved Unsloth credential instead of a placeholder", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-grok-unsloth-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".grok"), { recursive: true });
    ensureGrokInjectSlug("unsloth::local-model", {
      HOME: home,
      UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret",
    });
    const text = readFileSync(join(home, ".grok", "config.toml"), "utf8");
    expect(text).toContain(`api_key = "unsloth-secret"`);
  });

  it("puts the resolved oMLX slug after agent on the Grok child argv", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-grok-argv-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".grok"), { recursive: true });
    const dump = join(home, "dump.json");
    const instance = await GrokAgentDriver.create({
      instanceId: "grok-omlx-argv",
      displayName: "Grok",
      environment: { HOME: home, USERPROFILE: home, FAKE_ACP_DUMP: dump },
      enabled: true,
      config: { cli: FAKE_ACP, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({
        threadId: "t-omlx",
        text: "hi",
        model: "omlx::GLM-5.2-fp8",
      });
      await recorder.until((e) => e.type === "turn.completed");
      const argv = JSON.parse(readFileSync(dump, "utf8")).argv as string[];
      const agent = argv.indexOf("agent");
      const modelFlag = argv.indexOf("-m");
      expect(agent).toBeGreaterThan(-1);
      expect(modelFlag).toBeGreaterThan(agent);
      expect(argv.indexOf("stdio")).toBeGreaterThan(modelFlag);
      expect(argv[modelFlag + 1]).toBe("omlx-glm-5.2-fp8");
      const configCalls = JSON.parse(readFileSync(`${dump}.config.json`, "utf8")) as Array<{
        method: string;
        params: { modelId?: string };
      }>;
      expect(configCalls).toContainEqual({
        method: "session/set_model",
        params: { sessionId: "fake-acp-session", modelId: "omlx-glm-5.2-fp8" },
      });
      expect(readFileSync(join(home, ".grok", "config.toml"), "utf8")).toContain(`model = "GLM-5.2-fp8"`);
    } finally {
      await instance.dispose();
    }
  });
});

describe("ensureKimiInjectAlias", () => {
  it("writes an openai_legacy provider and model alias without touching hooks", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-inject-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "config.toml"), "# keep me\n[[hooks]]\nevent = \"Stop\"\n");
    const first = ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const again = ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    expect(first).toBe("omlx/GLM-5.2-fp8");
    expect(again).toBe(first);
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text).toContain("[[hooks]]");
    expect(text.match(/\[providers\.omlx\]/g)?.length).toBe(1);
    expect(text).toContain(`base_url = "http://127.0.0.1:8080/v1"`);
    expect(text).toContain(`model = "GLM-5.2-fp8"`);
    expect(text).toContain(`protocol = "openai"`);
    expect(text).toContain(`max_context_size = 262144`);
  });

  it("amends an existing alias with protocol and context size and leaves user keys", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-patch-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      [
        "[[hooks]]",
        'event = "Stop"',
        "",
        "[providers.omlx]",
        'type = "openai_legacy"',
        'base_url = "http://127.0.0.1:8080/v1"',
        'api_key = "omlx"',
        "",
        '[models."omlx/GLM-5.2-fp8"]',
        'provider = "omlx"',
        'model = "GLM-5.2-fp8"',
        'display_name = "keep me"',
        "",
      ].join("\n"),
    );
    expect(ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home })).toBe("omlx/GLM-5.2-fp8");
    expect(ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home })).toBe("omlx/GLM-5.2-fp8");
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text).toContain("[[hooks]]");
    expect(text).toContain('display_name = "keep me"');
    expect(text).toContain('provider = "omlx"');
    expect(text).toContain('model = "GLM-5.2-fp8"');
    expect(text.match(/protocol = "openai"/g)?.length).toBe(1);
    expect(text.match(/max_context_size = 262144/g)?.length).toBe(1);
  });

  it("does not overwrite a user's protocol or context size", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-keep-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      [
        '[models."omlx/GLM-5.2-fp8"]',
        'provider = "omlx"',
        'model = "GLM-5.2-fp8"',
        'protocol = "openai_responses"',
        "max_context_size = 8192",
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text).toContain('protocol = "openai_responses"');
    expect(text).toContain("max_context_size = 8192");
    expect(text).not.toContain('protocol = "openai"');
    expect(text).not.toContain("max_context_size = 262144");
  });

  it("treats a quoted protocol key as already set and does not duplicate it", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-quoted-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      [
        '[models."omlx/GLM-5.2-fp8"]',
        'provider = "omlx"',
        'model = "GLM-5.2-fp8"',
        '"protocol" = "openai"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.match(/protocol/g)?.length).toBe(1);
    expect(text).toContain("max_context_size = 262144");
  });

  it("finds a heading with a trailing comment and does not append a second table", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-heading-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      ['[models."omlx/GLM-5.2-fp8"] # keep', 'provider = "omlx"', 'model = "GLM-5.2-fp8"', ""].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.match(/\[models\./g)?.length).toBe(1);
    expect(text).toContain("# keep");
    expect(text).toContain('protocol = "openai"');
  });

  it("does not hide a model table behind an apostrophe in a preceding comment", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-apos-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      [
        "# user's setting",
        '[models."omlx/GLM-5.2-fp8"]',
        'provider = "omlx"',
        'model = "GLM-5.2-fp8"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.match(/\[models\./g)?.length).toBe(1);
    expect(text).toContain("# user's setting");
    expect(text).toContain('protocol = "openai"');
    expect(text).toContain("max_context_size = 262144");
  });

  it("stops a model table before a following array-of-tables heading", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-aot-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      [
        '[models."omlx/GLM-5.2-fp8"]',
        'provider = "omlx"',
        'model = "GLM-5.2-fp8"',
        "",
        "[[hooks]]",
        'event = "Stop"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.indexOf('protocol = "openai"')).toBeLessThan(text.indexOf("[[hooks]]"));
    expect(text.indexOf("max_context_size = 262144")).toBeLessThan(text.indexOf("[[hooks]]"));
    expect(text).toMatch(/\[\[hooks\]\]\s*event = "Stop"/);
  });

  it("treats a unicode-escaped model key as the same table as the literal alias", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-unicode-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      ['[models."omlx/GLM-\\u0035.2-fp8"]', 'provider = "omlx"', 'model = "GLM-5.2-fp8"', ""].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.match(/\[models\./g)?.length).toBe(1);
    expect(text).toContain("GLM-\\u0035.2-fp8");
    expect(text).toContain('protocol = "openai"');
    expect(text).toContain("max_context_size = 262144");
  });

  it("does not treat a malformed escape as a canonical alias", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-badesc-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      ['[models."omlx/GLM-\\q.2-fp8"]', 'provider = "omlx"', 'model = "nope"', ""].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text).toContain("GLM-\\q.2-fp8");
    expect(text).toContain('model = "nope"');
    expect(text.match(/\[models\./g)?.length).toBe(2);
    expect(text).toContain('model = "GLM-5.2-fp8"');
    expect(text).toContain('protocol = "openai"');
  });

  it("treats whitespace around dotted heading keys as the same table", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-dots-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      ['[models . "omlx/GLM-5.2-fp8"]', 'provider = "omlx"', 'model = "GLM-5.2-fp8"', ""].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.match(/\[models/g)?.length).toBe(1);
    expect(text).toContain('protocol = "openai"');
    expect(text).toContain("max_context_size = 262144");
  });

  it("does not treat a triple-quote inside a single-line string as multiline", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-squote-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      [
        '[models."omlx/GLM-5.2-fp8"]',
        'provider = "omlx"',
        'model = "GLM-5.2-fp8"',
        `note = '"""'`,
        'protocol = "openai"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.match(/protocol = "openai"/g)?.length).toBe(1);
    expect(text).toContain("max_context_size = 262144");
  });

  it("does not treat a triple-quote inside a comment as multiline", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-hash-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      [
        '[models."omlx/GLM-5.2-fp8"]',
        'provider = "omlx"',
        'model = "GLM-5.2-fp8"',
        'note = "x" # """',
        'protocol = "openai"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.match(/protocol = "openai"/g)?.length).toBe(1);
    expect(text).toContain("max_context_size = 262144");
  });

  it("does not treat a bracket line inside a multiline string as a table", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-ml-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      [
        '[models."omlx/GLM-5.2-fp8"]',
        'provider = "omlx"',
        'model = "GLM-5.2-fp8"',
        'notes = """',
        "[providers.evil]",
        'protocol = "skip"',
        '"""',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text).toContain('protocol = "skip"');
    expect(text).toContain('protocol = "openai"');
    const notesOpen = text.indexOf('"""', text.indexOf("notes"));
    const notesClose = text.indexOf('"""', notesOpen + 3);
    const protocolAt = text.indexOf('protocol = "openai"');
    expect(protocolAt).toBeGreaterThan(notesClose);
    expect(text).toContain("[providers.omlx]");
    expect(text).toContain("[providers.evil]");
  });

  it("treats USERPROFILE as the same home for credentials and config", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-userprofile-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".kimi-code", "credentials"), { recursive: true });
    writeFileSync(join(home, ".kimi-code", "credentials", "kimi-code.json"), "{}");
    const instance = await KimiAgentDriver.create({
      instanceId: "kimi-userprofile",
      displayName: "Kimi",
      environment: { HOME: "", USERPROFILE: home },
      enabled: true,
      config: { cli: FAKE_ACP, fullAuto: false },
    });
    try {
      const snap = await instance.snapshot();
      expect(snap.state).toBe("available");
      expect(snap.authenticated).toBe(true);
      expect(ensureKimiInjectAlias("omlx::GLM-5.2-fp8", { HOME: undefined, USERPROFILE: home })).toBe("omlx/GLM-5.2-fp8");
      expect(readFileSync(join(home, ".kimi-code", "config.toml"), "utf8")).toContain("[providers.omlx]");
    } finally {
      await instance.dispose();
    }
  });
});

describe("applyKimiLocalModelEnv", () => {
  it("overlays an OpenAI-compatible default for a local inject pick", () => {
    const env: Record<string, string | undefined> = {};
    applyKimiLocalModelEnv(env, "ollama::harbor:35b-bf16");
    expect(env).toMatchObject({
      KIMI_MODEL_NAME: "harbor:35b-bf16",
      KIMI_MODEL_API_KEY: "ollama",
      KIMI_MODEL_BASE_URL: "http://127.0.0.1:11434/v1",
      KIMI_MODEL_PROVIDER_TYPE: "openai",
    });
  });

  it("leaves subscription slugs and already-resolved aliases alone", () => {
    const env: Record<string, string | undefined> = { KIMI_MODEL_NAME: "keep-me" };
    applyKimiLocalModelEnv(env, "kimi-code/k3");
    applyKimiLocalModelEnv(env, "ollama/harbor:35b-bf16");
    applyKimiLocalModelEnv(env, undefined);
    expect(env.KIMI_MODEL_NAME).toBe("keep-me");
    expect(env.KIMI_MODEL_API_KEY).toBeUndefined();
  });

  it("reads the Unsloth token from the turn env", () => {
    const env: Record<string, string | undefined> = { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" };
    applyKimiLocalModelEnv(env, "unsloth::demo-code");
    expect(env.KIMI_MODEL_API_KEY).toBe("unsloth-secret");
    expect(env.KIMI_MODEL_BASE_URL).toBe("http://127.0.0.1:8888/v1");
  });

  it("puts the overlay on the Kimi child only for a local inject pick", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-overlay-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".kimi-code"), { recursive: true });
    const dump = join(home, "dump.json");
    const instance = await KimiAgentDriver.create({
      instanceId: "kimi-overlay",
      displayName: "Kimi",
      environment: { HOME: home, FAKE_ACP_DUMP: dump, KIMI_MODEL_NAME: "from-shell" },
      enabled: true,
      config: { cli: FAKE_ACP, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({
        threadId: "t-inject",
        text: "hi",
        model: "ollama::harbor:35b-bf16",
      });
      await recorder.until((e) => e.type === "turn.completed");
      const injectDump = JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string> };
      expect(injectDump.env).toMatchObject({
        KIMI_MODEL_NAME: "harbor:35b-bf16",
        KIMI_MODEL_API_KEY: "ollama",
        KIMI_MODEL_BASE_URL: "http://127.0.0.1:11434/v1",
        KIMI_MODEL_PROVIDER_TYPE: "openai",
      });

      await instance.adapter.sendTurn({
        threadId: "t-cloud",
        text: "hi",
        model: "kimi-code/k3",
      });
      await recorder.until((e) => e.type === "turn.completed" && e.threadId === "t-cloud");
      const cloudDump = JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string> };
      expect(cloudDump.env.KIMI_MODEL_NAME).toBeUndefined();
    } finally {
      await instance.dispose();
    }
  });
});

describe("engine config files that hold a provider key", () => {
  // Windows reports 0666 for a writable file, so a mode mask cannot see 0600.
  // Owner-only there is the ACL makeEngineConfigPrivate sets (#5258).
  const privateMode = (path: string) => isOwnerOnlyProtected(path);

  it("writes the Droid settings file 0600 and tightens one that was loose", () => {
    const home = mkdtempSync(join(tmpdir(), "local-inject-droid-mode-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".factory"), { recursive: true });
    const path = join(home, ".factory", "settings.json");
    writeFileSync(path, JSON.stringify({ hooks: { Stop: [] } }));
    chmodSync(path, 0o644);
    ensureDroidInjectModel("omlx::MiniMax-M3-4bit", { HOME: home });
    expect(privateMode(path)).toBe(true);
    expect(readFileSync(path, "utf8")).toContain("http://127.0.0.1:8080/v1");
  });

  // A file the driver had no reason to rewrite is the one that was written
  // before this tightening: its key is in it either way.
  it("tightens the Droid settings file when its row is reused with nothing to write", () => {
    const home = mkdtempSync(join(tmpdir(), "local-inject-droid-reuse-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".factory"), { recursive: true });
    const path = join(home, ".factory", "settings.json");
    writeFileSync(path, JSON.stringify({ hooks: { Stop: [] } }));
    chmodSync(path, 0o600);
    const id = ensureDroidInjectModel("omlx::MiniMax-M3-4bit", { HOME: home });
    const written = readFileSync(path, "utf8");
    chmodSync(path, 0o644);
    expect(ensureDroidInjectModel("omlx::MiniMax-M3-4bit", { HOME: home })).toBe(id);
    expect(readFileSync(path, "utf8"), "a reused row writes nothing").toBe(written);
    expect(privateMode(path)).toBe(true);
  });

  it("scopes Hermes updates to providers across matching sibling sections", () => {
    const home = mkdtempSync(join(tmpdir(), "provider-scope-"));
    scratchDirs.push(home);
    const path = join(home, "config.yaml");
    const before = "aliases:\r\n  ollama:\r\n    label: pine\r\nproviders:\r\n";
    const after = "  # keep this note\r\n  lake:\r\n    label: blue\r\nroutes:\r\n  ollama:\r\n    label: fern\r\n";
    for (const current of ["", "  ollama:  \r\n    base_url: stale\r\n"]) {
      writeFileSync(path, before + current + after);
      const register = () => ensureHermesInjectProvider("ollama::fir-chat", { HERMES_HOME: home });
      register();
      const result = readFileSync(path, "utf8");
      expect(result.startsWith(before + "  ollama:\r\n    base_url: ")).toBe(true);
      expect(result.endsWith(after)).toBe(true);
      expect(result).not.toContain("stale");
      register();
      expect(readFileSync(path, "utf8") === result).toBe(true);
    }
  });

  it("writes the Hermes provider config 0600 on a fresh file", () => {
    const home = mkdtempSync(join(tmpdir(), "local-inject-hermes-mode-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".hermes"), { recursive: true });
    const path = join(home, ".hermes", "config.yaml");
    ensureHermesInjectProvider("omlx::gemma-4-31b-it-bf16", { HOME: home });
    expect(privateMode(path)).toBe(true);
    expect(readFileSync(path, "utf8")).toContain("api_key:");
  });

  it("tightens the Hermes config when its provider block was already there", () => {
    const home = mkdtempSync(join(tmpdir(), "local-inject-hermes-reuse-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".hermes"), { recursive: true });
    const path = join(home, ".hermes", "config.yaml");
    ensureHermesInjectProvider("omlx::gemma-4-31b-it-bf16", { HOME: home });
    const written = readFileSync(path, "utf8");
    chmodSync(path, 0o644);
    ensureHermesInjectProvider("omlx::gemma-4-31b-it-bf16", { HOME: home });
    expect(readFileSync(path, "utf8"), "an unchanged provider block writes nothing").toBe(written);
    expect(privateMode(path)).toBe(true);
  });

  it("writes opencode.json 0600 and keeps the models it merges", () => {
    const home = mkdtempSync(join(tmpdir(), "local-inject-opencode-mode-"));
    scratchDirs.push(home);
    const dir = join(home, ".config", "opencode");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "opencode.json");
    writeFileSync(path, JSON.stringify({ provider: { omlx: { models: { "already-there": { name: "Keep me" } } } } }));
    chmodSync(path, 0o644);
    ensureOpenCodeInjectModel("omlx::GLM-5.2-fp8", { HOME: home });
    expect(privateMode(path)).toBe(true);
    const config = JSON.parse(readFileSync(path, "utf8")) as { provider: { omlx: { models: Record<string, unknown> } } };
    expect(config.provider.omlx.models["already-there"]).toEqual({ name: "Keep me" });
    expect(config.provider.omlx.models["GLM-5.2-fp8"]).toBeTruthy();
  });

  it("logs and continues when icacls refuses the owner-only ACL", () => {
    // A chmod a platform cannot do is no failure, and an icacls the host
    // refuses (a network share) is the same: the engine still starts.
    const home = mkdtempSync(join(tmpdir(), "local-inject-acl-refused-"));
    scratchDirs.push(home);
    const path = join(home, "engine-config.yaml");
    writeFileSync(path, "api_key: demo\n", { mode: 0o644 });
    const calls: string[][] = [];
    setOwnerOnlyAclTestHooks({
      platform: "win32",
      runner: (args) => {
        calls.push(args);
        throw Object.assign(new Error("access is denied"), { code: "EPERM" });
      },
    });
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
    try {
      expect(() => makeEngineConfigPrivate(path)).not.toThrow();
    } finally {
      console.error = original;
      setOwnerOnlyAclTestHooks(null);
    }
    expect(calls[0]?.[0]).toBe(path);
    expect(logged.some((line) => line.includes("owner-only ACL was not applied (EPERM)"))).toBe(true);
    expect(readFileSync(path, "utf8")).toBe("api_key: demo\n");
  });
});

describe("ensureDroidInjectModel", () => {
  it("upserts a generic-chat-completion BYOK row and reuses it", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-droid-inject-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".factory"), { recursive: true });
    writeFileSync(join(home, ".factory", "settings.json"), JSON.stringify({ hooks: { Stop: [] } }));
    const first = ensureDroidInjectModel("ollama::Nimbus-7B", { HOME: home });
    const again = ensureDroidInjectModel("ollama::Nimbus-7B", { HOME: home });
    expect(first).toBe("custom:sagax-ollama-Nimbus-7B");
    expect(again).toBe(first);
    const settings = JSON.parse(readFileSync(join(home, ".factory", "settings.json"), "utf8")) as {
      hooks: unknown;
      customModels: Array<{ id: string; model: string; baseUrl: string; provider: string }>;
    };
    expect(settings.hooks).toEqual({ Stop: [] });
    expect(settings.customModels).toHaveLength(1);
    expect(settings.customModels[0]).toMatchObject({
      id: first,
      model: "Nimbus-7B",
      baseUrl: "http://127.0.0.1:11434/v1",
      provider: "generic-chat-completion-api",
    });
  });

  it("persists a generated id onto a matching customModels row that has none", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-droid-inject-noid-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".factory"), { recursive: true });
    writeFileSync(
      join(home, ".factory", "settings.json"),
      JSON.stringify({
        customModels: [{ model: "Nimbus-7B", baseUrl: "http://127.0.0.1:11434/v1", displayName: "local" }],
      }),
    );
    const id = ensureDroidInjectModel("ollama::Nimbus-7B", { HOME: home });
    const settings = JSON.parse(readFileSync(join(home, ".factory", "settings.json"), "utf8")) as {
      customModels: Array<{ id?: string; model: string }>;
    };
    expect(id).toBe("custom:sagax-ollama-Nimbus-7B");
    expect(settings.customModels).toHaveLength(1);
    expect(settings.customModels[0]?.id).toBe(id);
  });
});

describe("applyDroidLocalAuthEnv", () => {
  it("fills a placeholder Factory key only for a local inject pick", () => {
    const env: Record<string, string | undefined> = {};
    applyDroidLocalAuthEnv(env, "ollama::demo-chat:compact");
    expect(env.FACTORY_API_KEY).toBe("sagax-local");
    applyDroidLocalAuthEnv(env, "ollama::demo-chat:compact");
    expect(env.FACTORY_API_KEY).toBe("sagax-local");
  });

  it("leaves a real Factory key and cloud slugs alone", () => {
    const kept: Record<string, string | undefined> = { FACTORY_API_KEY: "fk-real" };
    applyDroidLocalAuthEnv(kept, "ollama::harbor:35b-bf16");
    expect(kept.FACTORY_API_KEY).toBe("fk-real");
    const cloud: Record<string, string | undefined> = {};
    applyDroidLocalAuthEnv(cloud, "claude-opus-5");
    applyDroidLocalAuthEnv(cloud, undefined);
    expect(cloud.FACTORY_API_KEY).toBeUndefined();
  });

  it("does not invent a Factory key when a Droid auth file already exists", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-droid-authfile-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".factory"), { recursive: true });
    writeFileSync(join(home, ".factory", "auth.v2.file"), "signed-in");
    const env: Record<string, string | undefined> = { FACTORY_HOME_OVERRIDE: home };
    applyDroidLocalAuthEnv(env, "ollama::harbor:35b-bf16");
    expect(env).toEqual({ FACTORY_HOME_OVERRIDE: home });
  });

  it("puts the placeholder on the Droid child only for a local inject pick", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-droid-overlay-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".factory"), { recursive: true });
    const dump = join(home, "dump.json");
    const instance = await DroidAgentDriver.create({
      instanceId: "droid-overlay",
      displayName: "Droid",
      environment: { HOME: home, FACTORY_HOME_OVERRIDE: home, FAKE_ACP_DUMP: dump, FACTORY_API_KEY: "" },
      enabled: true,
      config: { cli: FAKE_ACP, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({
        threadId: "t-inject",
        text: "hi",
        model: "ollama::harbor:35b-bf16",
      });
      await recorder.until((e) => e.type === "turn.completed");
      expect(JSON.parse(readFileSync(dump, "utf8")).env.FACTORY_API_KEY).toBe("sagax-local");

      await instance.adapter.sendTurn({
        threadId: "t-cloud",
        text: "hi",
        model: "claude-opus-5",
      });
      await recorder.until((e) => e.type === "turn.completed" && e.threadId === "t-cloud");
      expect(JSON.parse(readFileSync(dump, "utf8")).env.FACTORY_API_KEY).not.toBe(
        "sagax-local",
      );
    } finally {
      await instance.dispose();
    }
  });
});

describe("ensureOpenCodeInjectModel", () => {
  it("merges a host provider into opencode.json without dropping existing models", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-opencode-inject-"));
    scratchDirs.push(home);
    const dir = join(home, ".config", "opencode");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "opencode.json"),
      JSON.stringify({
        provider: {
          omlx: {
            npm: "@ai-sdk/openai-compatible",
            name: "oMLX",
            options: { baseURL: "http://127.0.0.1:8080/v1" },
            models: { "already-there": { name: "Keep me" } },
          },
        },
      }),
    );
    const native = ensureOpenCodeInjectModel("omlx::GLM-5.2-fp8", { HOME: home });
    expect(native).toBe("omlx/GLM-5.2-fp8");
    const config = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8")) as {
      provider: { omlx: { models: Record<string, { name: string }>; options: { baseURL: string } } };
    };
    expect(config.provider.omlx.models["already-there"]).toEqual({ name: "Keep me" });
    expect(config.provider.omlx.models["GLM-5.2-fp8"]).toBeTruthy();
    expect(config.provider.omlx.options.baseURL).toBe("http://127.0.0.1:8080/v1");
  });

  it("injects into a default object when opencode.json is malformed", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-opencode-bad-json-"));
    scratchDirs.push(home);
    const dir = join(home, ".config", "opencode");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "opencode.json"), "{not-json");
    expect(ensureOpenCodeInjectModel("omlx::GLM-5.2-fp8", { HOME: home })).toBe("omlx/GLM-5.2-fp8");
    const config = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8")) as {
      provider: { omlx: { models: Record<string, unknown> } };
    };
    expect(config.provider.omlx.models["GLM-5.2-fp8"]).toBeTruthy();
  });
});

describe("ensureHermesInjectProvider", () => {
  it("writes a named custom provider and returns the ACP model id", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-hermes-inject-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".hermes"), { recursive: true });
    writeFileSync(join(home, ".hermes", "config.yaml"), "model:\n  provider: auto\n  base_url: https://openrouter.ai/api/v1\n");
    const native = ensureHermesInjectProvider("omlx::gemma-4-31b-it-bf16", { HOME: home });
    expect(native).toBe("custom:omlx:gemma-4-31b-it-bf16");
    const again = ensureHermesInjectProvider("omlx::gemma-4-31b-it-bf16", { HOME: home });
    expect(again).toBe(native);
    const text = readFileSync(join(home, ".hermes", "config.yaml"), "utf8");
    expect(text).toContain("provider: auto");
    expect(text).toContain("https://openrouter.ai/api/v1");
    expect(text.match(/^  omlx:$/gm)?.length).toBe(1);
    expect(text).toContain("base_url: http://127.0.0.1:8080/v1");
    expect(text).toContain("api_key: omlx");
  });

  it("replaces a nested provider block without leaving orphan YAML lines", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-hermes-nested-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".hermes"), { recursive: true });
    writeFileSync(
      join(home, ".hermes", "config.yaml"),
      [
        "providers:",
        "  omlx:",
        "    base_url: http://old",
        "    extras:",
        "      nested: keep-sibling-not-this",
        "    api_key: old",
        "  other:",
        "    base_url: http://other",
        "",
      ].join("\n"),
    );
    ensureHermesInjectProvider("omlx::gemma-4-31b-it-bf16", { HOME: home });
    const text = readFileSync(join(home, ".hermes", "config.yaml"), "utf8");
    expect(text).toContain("  other:\n    base_url: http://other");
    expect(text).toContain("base_url: http://127.0.0.1:8080/v1");
    expect(text).not.toContain("nested: keep-sibling-not-this");
    expect(text).not.toContain("http://old");
    expect(text.match(/^  omlx:$/gm)?.length).toBe(1);
  });
});

describe("ensureQwenInjectModel", () => {
  it("upserts an OpenAI-compatible provider without dropping existing rows", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-qwen-inject-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".qwen"), { recursive: true });
    writeFileSync(
      join(home, ".qwen", "settings.json"),
      JSON.stringify({
        modelProviders: {
          openai: [{ id: "keep-me", name: "Keep me", baseUrl: "http://127.0.0.1:9/v1", envKey: "KEEP" }],
        },
      }),
    );
    const native = ensureQwenInjectModel("omlx::GLM-5.2-fp8", { HOME: home });
    expect(native).toBe("GLM-5.2-fp8");
    const settings = JSON.parse(readFileSync(join(home, ".qwen", "settings.json"), "utf8")) as {
      env: Record<string, string>;
      modelProviders: { openai: Array<{ id: string }> };
    };
    expect(settings.modelProviders.openai.map((row) => row.id)).toEqual(["keep-me", "GLM-5.2-fp8"]);
    expect(settings.env.SAGAX_QWEN_OMLX_API_KEY).toBe("omlx");
    if (process.platform !== "win32") {
      expect(statSync(join(home, ".qwen", "settings.json")).mode & 0o777).toBe(0o600);
    }
  });

  it("injects into a default object when settings.json is malformed", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-qwen-bad-json-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".qwen"), { recursive: true });
    writeFileSync(join(home, ".qwen", "settings.json"), "{not-json");
    expect(ensureQwenInjectModel("omlx::GLM-5.2-fp8", { HOME: home })).toBe("GLM-5.2-fp8");
    const settings = JSON.parse(readFileSync(join(home, ".qwen", "settings.json"), "utf8")) as {
      modelProviders: { openai: Array<{ id: string }> };
    };
    expect(settings.modelProviders.openai.map((row) => row.id)).toEqual(["GLM-5.2-fp8"]);
  });
});

describe("live Custom lists on every local CLI harness", () => {
  it("merges probed host models onto Kimi and Droid", async () => {
    const previous = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL) => {
      if (String(url).includes(":8080")) {
        return new Response(JSON.stringify({ data: [{ id: "GLM-5.2-fp8" }] }), { status: 200 });
      }
      return new Response("nope", { status: 500 });
    }) as typeof fetch;
    const home = mkdtempSync(join(tmpdir(), "demo-all-inject-"));
    scratchDirs.push(home);
    const environment = { HOME: home, SAGAX_PROBE_LOCAL_INJECT: "1" };
    const instances: Array<Awaited<ReturnType<typeof KimiAgentDriver.create>>> = [];
    try {
      instances.push(
        await KimiAgentDriver.create({
          instanceId: "kimi",
          displayName: "Kimi",
          environment,
          enabled: true,
          config: { cli: FAKE_ACP, fullAuto: false },
        }),
      );
      instances.push(
        await DroidAgentDriver.create({
          instanceId: "droid",
          displayName: "Droid",
          environment,
          enabled: true,
          config: { cli: FAKE_ACP, fullAuto: false },
        }),
      );
      for (const instance of instances) {
        expect(instance.models.options.some((option) => option.id === "omlx::GLM-5.2-fp8" && option.custom)).toBe(
          true,
        );
      }
    } finally {
      globalThis.fetch = previous;
      for (const instance of instances) await instance.dispose();
    }
  });
});

describe("oMLX seed port", () => {
  it("keeps saved omlx selections on 8080 and adds the desktop seed separately", () => {
    // Existing bots store the host id, so changing its port would redirect their requests.
    const omlx = LOCAL_HOSTS.find((host) => host.id === "omlx8000");
    const legacy = LOCAL_HOSTS.find((host) => host.id === "omlx");
    expect(omlx?.baseUrl).toBe("http://127.0.0.1:8000/v1");
    expect(legacy?.baseUrl).toBe("http://127.0.0.1:8080/v1");
    expect(legacy?.label).toBe(omlx?.label);
    expect(ELECTRON_SEED).toEqual(SEED_ENDPOINTS);
    const ports = new Set(LOCAL_HOSTS.map((host) => new URL(host.baseUrl).port));
    for (const row of SEED_ENDPOINTS) expect(ports.has(new URL(row.baseUrl).port)).toBe(true);
  });
});

describe("an address this server probes itself", () => {
  it("lists an unlisted port as a local row and still treats the id as local before it is registered", async () => {
    // A solo server adds a loopback port that is not in the fixed table.
    // The id is local even while the host is unregistered, so a 429 stays a busy local server.
    expect(isLocalModelId("ownabc123::demo-chat")).toBe(true);
    expect(decodeInjectId("ownabc123::demo-chat")).toBeNull();
    expect(localModelFailureKind("429 too many requests")).toBe("busy");
    upsertOwnInjectHost({ id: "ownabc123", label: "Demo", baseUrl: "http://127.0.0.1:9001/v1", apiKey: "sk-demo" });
    expect(decodeInjectId("ownabc123::demo-chat")).toEqual({ host: "ownabc123", model: "demo-chat" });
    const catalog = await mergeLocalInject(
      { default: "keep", options: [{ id: "keep", label: "Keep" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        if (String(url) === "http://127.0.0.1:9001/v1/models") {
          return new Response(JSON.stringify({ data: [{ id: "demo-chat" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options.find((option) => option.id === "ownabc123::demo-chat")).toMatchObject({ local: true, custom: true });
    const env: Record<string, string | undefined> = {};
    expect(applyOpenAIInject(env, "ownabc123::demo-chat")).toEqual({ model: "demo-chat", injected: true });
    expect(env.OPENAI_BASE_URL).toBe("http://127.0.0.1:9001/v1");
    expect(env.OPENAI_API_KEY).toBe("sk-demo");
    const claude: Record<string, string | undefined> = {};
    expect(applyClaudeInject(claude, "ownabc123::demo-chat").injected).toBe(true);
    expect(claude.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:9001");
  });

  it("refuses https and a public host, and does not double a fixed host", async () => {
    expect(() => upsertOwnInjectHost({ id: "ownabc123", label: "Demo", baseUrl: "https://127.0.0.1:9001/v1" })).toThrow(/refused/);
    expect(() => upsertOwnInjectHost({ id: "ownabc123", label: "Demo", baseUrl: "http://exemple.com:8081/v1" })).toThrow(/refused/);
    upsertOwnInjectHost({ id: "ownabc123", label: "Again", baseUrl: "http://127.0.0.1:11434/v1" });
    const catalog = await mergeLocalInject(
      { default: "keep", options: [{ id: "keep", label: "Keep" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        if (String(url).includes(":11434/v1/models")) {
          return new Response(JSON.stringify({ data: [{ id: "demo-chat" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options.some((option) => option.id === "ollama::demo-chat")).toBe(true);
    expect(catalog.options.some((option) => option.id.startsWith("ownabc123::"))).toBe(false);
  });
});

it("uses the saved credential on the fixed host for discovery and saved selections", async () => {
  // Both aliases target the same address. Keep their saved ids when a key is added.
  upsertOwnInjectHost({ id: "ownabc123", label: "Demo", baseUrl: "http://localhost:11434/v1", apiKey: "fixture" });
  const catalog = await mergeLocalInject({ default: "", options: [] }, { SAGAX_PROBE_LOCAL_INJECT: "1" }, async (url, init) => {
    const valid = String(url).includes(":11434/v1/models") && init?.redirect === "error"
      && new Headers(init.headers).get("authorization") === "Bearer fixture";
    return Response.json(valid ? { data: [{ id: "demo-chat" }] } : {});
  });
  expect(catalog.options.map((row) => row.id)).toEqual(["ollama::demo-chat"]);
  for (const alias of ["ollama", "local_ollama"]) {
    const env: Record<string, string> = {};
    applyOpenAIInject(env, alias + "::demo-chat");
    expect(env.OPENAI_API_KEY).toBe("fixture");
  }
});

it("does not leak a saved discovery key through a second status probe", async () => {
  const baseUrl = SEED_ENDPOINTS.find(row => row.id === "desk8000")!.baseUrl;
  upsertOwnInjectHost({ id: "ownabc123", label: "Luma", baseUrl, apiKey: "demo-pass" });
  const calls: Array<string | null> = [];
  await mergeLocalInject({ default: "", options: [] }, { SAGAX_PROBE_LOCAL_INJECT: "1" }, async (url, init) => {
    if (!String(url).startsWith(new URL(baseUrl).origin + "/")) return Response.json({});
    calls.push(new Headers(init?.headers).get("authorization"));
    return String(url).endsWith("/health") ? Response.json({ ready: true }) : new Response(null, { status: 401 });
  });
  expect(calls).toEqual([null, null]);
});

it("keeps the local model's levels separate from a neighbour's manual Effort", async () => {
  const base = SEED_ENDPOINTS[0]!.baseUrl;
  const catalog = await mergeLocalInject({ default: "", options: [] }, { SAGAX_PROBE_LOCAL_INJECT: "1" }, async url =>
    Response.json({ data: String(url) === base + "/models" ? [
      { id: "luma", reasoning: { efforts: ["high", "low"], default: "high" } }, { id: "nova" },
    ] : [] }));
  expect(catalog.options[0]).toMatchObject({ effortLevels: ["low", "high"], defaultEffort: "high" });
  expect(catalog.options[1]?.effortLevels).toBeUndefined();
});
