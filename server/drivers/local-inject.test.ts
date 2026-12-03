import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { applyDroidLocalAuthEnv, DroidAgentDriver, ensureDroidInjectModel } from "./acp/droid.ts";
import { ensureGrokInjectSlug, GrokAgentDriver } from "./acp/grok.ts";
import { applyKimiLocalModelEnv, ensureKimiInjectAlias, KimiAgentDriver } from "./acp/kimi.ts";
import { ensureOpenCodeInjectModel } from "./acp/opencode-go.ts";

const FAKE_ACP = join(dirname(fileURLToPath(import.meta.url)), "..", "testing", "fake-acp-cli.ts");
import { recordEvents } from "../testing/events.ts";
import { ensureHermesInjectProvider } from "./acp/hermes.ts";
import { ensureQwenInjectModel } from "./acp/qwen.ts";
import {
  applyClaudeInject,
  applyOpenAIInject,
  codexLocalProviderArgs,
  decodeInjectId,
  encodeInjectId,
  contextWindowsFromPs,
  loadedIdsFromPayloads,
  isLocalModelId,
  LOCAL_HOSTS,
  mergeLocalInject,
  modelFactsFromPayload,
  resolveInjectId,
} from "./local-inject.ts";

const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("inject ids", () => {
  it("round-trips a host and API id", () => {
    expect(decodeInjectId(encodeInjectId("omlx", "Demo-5.2-standard"))).toEqual({
      host: "omlx",
      model: "Demo-5.2-standard",
    });
  });

  it("rejects official cloud slugs", () => {
    expect(decodeInjectId("claude-sonnet-5")).toBeNull();
    expect(decodeInjectId("gpt-5.6-sol")).toBeNull();
  });
});

describe("isLocalModelId", () => {
  it("knows a local or computer-shared model, registered or not", () => {
    expect(isLocalModelId("omlx::Demo-Medium-Chat")).toBe(true);
    expect(isLocalModelId("deskab12cd::Demo-Medium-Chat")).toBe(true);
    expect(isLocalModelId("claude-opus-4-7")).toBe(false);
    expect(isLocalModelId("anthropic/claude-opus")).toBe(false);
    expect(isLocalModelId("nothere::model")).toBe(false);
    expect(isLocalModelId(undefined)).toBe(false);
  });
});

describe("contextWindowsFromPs", () => {
  it("reads Ollama's per-model context_length from /api/ps, keyed by full and base id", () => {
    const windows = contextWindowsFromPs({
      models: [
        { name: "demo-code:small", model: "demo-code:small", context_length: 40960 },
        { name: "demo-chat:1b", model: "demo-chat:1b", context_length: 8192 },
        { name: "demo-chat:70b", model: "demo-chat:70b", context_length: 131072 },
        { name: "no-ctx:1b", model: "no-ctx:1b" },
        { name: "bad:1b", model: "bad:1b", context_length: -1 },
      ],
    });
    expect(windows.get("demo-code:small")).toBe(40960);
    expect(windows.get("demo-code")).toBe(40960);
    expect(windows.get("demo-chat:1b")).toBe(8192);
    expect(windows.get("demo-chat:70b")).toBe(131072);
    expect(windows.get("demo-chat")).toBe(8192);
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
    expect(resolveInjectId("unsloth::example/demo-remote-chat", [])).toBe(
      "unsloth::example/demo-remote-chat",
    );
  });

  it("maps a leftover API id onto the live host:: row", () => {
    expect(
      resolveInjectId("example/demo-remote-chat", [
        {
          id: "unsloth::example/demo-remote-chat",
          host: "unsloth",
          model: "example/demo-remote-chat",
          label: "example/demo-remote-chat (Unsloth)",
        },
      ]),
    ).toBe("unsloth::example/demo-remote-chat");
  });

  it("prefers a loaded host when several serve the same API id", () => {
    expect(
      resolveInjectId("Demo-5.2-standard", [
        { id: "omlx::Demo-5.2-standard", host: "omlx", model: "Demo-5.2-standard", label: "Demo-5.2-standard (oMLX)" },
        { id: "lmstudio::Demo-5.2-standard", host: "lmstudio", model: "Demo-5.2-standard", label: "Demo-5.2-standard (LM Studio)", loaded: true },
      ]),
    ).toBe("lmstudio::Demo-5.2-standard");
  });
});

describe("loadedIdsFromPayloads", () => {
  const omlx = LOCAL_HOSTS.find((host) => host.id === "omlx")!;
  const ollama = LOCAL_HOSTS.find((host) => host.id === "ollama")!;
  const lmstudio = LOCAL_HOSTS.find((host) => host.id === "lmstudio")!;

  it("uses oMLX /health default_model when no per-model loaded flags exist", () => {
    const loaded = loadedIdsFromPayloads(
      omlx,
      { data: [{ id: "demo-loaded-chat" }, { id: "Demo-5.2-standard" }] },
      { default_model: "demo-loaded-chat", engine_pool: { loaded_count: 1 } },
    );
    expect([...loaded]).toEqual(["demo-loaded-chat"]);
  });

  it("pins every oMLX /v1/models/status loaded row, not the default_model", () => {
    const loaded = loadedIdsFromPayloads(
      omlx,
      {
        data: [
          { id: "Demo-Standby-Chat" },
          { id: "demo-loaded-chat" },
          { id: "Demo-5.2-standard" },
        ],
      },
      {
        default_model: "Demo-Standby-Chat",
        loaded_count: 2,
        models: [
          { id: "Demo-Standby-Chat", loaded: false },
          { id: "demo-loaded-chat", loaded: true },
          { id: "Demo-5.2-standard", loaded: true },
        ],
      },
    );
    expect([...loaded].sort()).toEqual(["Demo-5.2-standard", "demo-loaded-chat"]);
  });

  it("uses Ollama /api/ps running models", () => {
    const loaded = loadedIdsFromPayloads(
      ollama,
      { data: [{ id: "demo-chat:latest" }, { id: "demo-standby:latest" }] },
      { models: [{ name: "demo-chat:latest", size: 1 }] },
    );
    expect([...loaded]).toEqual(["demo-chat:latest"]);
  });

  it("pins the catalog id when /api/ps reports a tagged name", () => {
    const loaded = loadedIdsFromPayloads(
      ollama,
      { data: [{ id: "demo-chat" }, { id: "demo-standby" }] },
      { models: [{ name: "demo-chat:latest", size: 1 }] },
    );
    expect(loaded.has("demo-chat")).toBe(true);
    expect(loaded.has("demo-chat:latest")).toBe(true);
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
      { data: [{ id: "demo-loaded-chat" }] },
      { default_model: "someone-elses-model" },
    );
    expect(loaded.size).toBe(0);
  });
});

describe("mergeLocalInject", () => {
  it("marks oMLX /v1/models/status loaded rows, not the default_model", async () => {
    const catalog = await mergeLocalInject(
      { default: "keep", options: [{ id: "keep", label: "Keep" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        const href = String(url);
        if (href.includes("/v1/models/status")) {
          return new Response(
            JSON.stringify({
              default_model: "Demo-Standby-Chat",
              models: [
                { id: "Demo-Standby-Chat", loaded: false },
                { id: "demo-loaded-chat", loaded: true },
                { id: "Demo-5.2-standard", loaded: true },
              ],
            }),
            { status: 200 },
          );
        }
        if (href.includes(":8080/v1/models")) {
          return new Response(
            JSON.stringify({
              data: [
                { id: "Demo-Standby-Chat" },
                { id: "demo-loaded-chat" },
                { id: "Demo-5.2-standard" },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options.find((option) => option.id === "omlx::demo-loaded-chat")).toMatchObject({
      custom: true,
      loaded: true,
    });
    expect(catalog.options.find((option) => option.id === "omlx::Demo-5.2-standard")).toMatchObject({
      custom: true,
      loaded: true,
    });
    expect(catalog.options.find((option) => option.id === "omlx::Demo-Standby-Chat")?.loaded).toBeUndefined();
  });

  it("appends live host models as custom without touching official rows", async () => {
    const catalog = await mergeLocalInject(
      { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Claude Sonnet 5" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        if (String(url).includes(":8080")) {
          return new Response(JSON.stringify({ data: [{ id: "Demo-5.2-standard" }, { id: "nomic-embed" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options[0]).toEqual({ id: "claude-sonnet-5", label: "Claude Sonnet 5" });
    expect(catalog.options.some((option) => option.id === "omlx::Demo-5.2-standard" && option.custom)).toBe(true);
    expect(catalog.options.some((option) => option.id.includes("demo-embed"))).toBe(false);
  });

  it("lists local catalog names and context windows as local rows", async () => {
    const seed = LOCAL_HOSTS[0]!;
    const row = (id: string) => ({
      id, object: "model", created: 1767225600, owned_by: "demo", name: "Demo Chat", context_length: 262144,
      top_provider: { context_length: 262144, max_completion_tokens: 262144, is_moderated: false },
      supported_parameters: ["tools", "tool_choice", "max_tokens", "temperature", "stream", "reasoning_effort"],
    });
    const seen: string[] = [];
    const catalog = await mergeLocalInject(
      { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Claude Sonnet 5" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        seen.push(String(url));
        if (String(url) === `${seed.baseUrl}/models`) {
          return new Response(JSON.stringify({ object: "list", data: [row("demo-chat"), row("demo-chat-compact")] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(seen).toContain(`${seed.baseUrl}/models`);
    const local = catalog.options.filter((option) => option.local);
    expect(local).toEqual([
      { id: `${seed.id}::demo-chat`, label: "Demo Chat", custom: true, local: true, contextWindow: 262144 },
      { id: `${seed.id}::demo-chat-compact`, label: "Demo Chat Compact", custom: true, local: true, contextWindow: 262144 },
    ]);
    expect(catalog.options[0]).toEqual({ id: "claude-sonnet-5", label: "Claude Sonnet 5" });
    const env: Record<string, string | undefined> = {};
    expect(applyOpenAIInject(env, `${seed.id}::demo-chat-compact`)).toEqual({ model: "demo-chat-compact", injected: true });
    expect(env.OPENAI_BASE_URL).toBe(seed.baseUrl);
  });

  it("lists chat models of a gateway only, and keeps a model that announces nothing", async () => {
    const seed = LOCAL_HOSTS[0]!;
    const catalog = await mergeLocalInject(
      { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Claude Sonnet 5" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => String(url) === `${seed.baseUrl}/models`
        ? new Response(JSON.stringify({ data: [
          { id: "demo-flash", capabilities: ["chat.completions"] },
          { id: "demo-image", capabilities: ["images.generations"] },
          { id: "demo-voice", capabilities: ["audio.speech"] },
          { id: "plain" },
        ] }), { status: 200 })
        : new Response("nope", { status: 500 }),
    );
    expect(catalog.options.filter((option) => option.local).map((option) => option.id)).toEqual([`${seed.id}::demo-flash`, `${seed.id}::plain`]);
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

  it("drops a leftover custom API id that a live inject already covers", async () => {
    const catalog = await mergeLocalInject(
      {
        default: "claude-sonnet-5",
        options: [
          { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
          { id: "example/demo-remote-chat", label: "example/demo-remote-chat", custom: true },
        ],
      },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        if (String(url).includes(":8888")) {
          return new Response(JSON.stringify({ data: [{ id: "example/demo-remote-chat" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options.some((option) => option.id === "example/demo-remote-chat")).toBe(false);
    expect(catalog.options.some((option) => option.id === "unsloth::example/demo-remote-chat" && option.custom)).toBe(
      true,
    );
  });
});

describe("applyOpenAIInject", () => {
  it("points an OpenAI-compatible CLI at the local host", () => {
    const env: Record<string, string | undefined> = {};
    const applied = applyOpenAIInject(env, "omlx::Demo-Compact-Chat");
    expect(applied).toEqual({ model: "Demo-Compact-Chat", injected: true });
    expect(env.OPENAI_BASE_URL).toBe("http://127.0.0.1:8080/v1");
    expect(env.OPENAI_API_KEY).toBe("omlx");
  });
});

describe("applyClaudeInject", () => {
  it("points Claude at the local host instead of Anthropic", () => {
    const env: Record<string, string | undefined> = {};
    const applied = applyClaudeInject(env, "omlx::Demo-Compact-Chat");
    expect(applied).toEqual({ model: "Demo-Compact-Chat", injected: true });
    expect(env.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:8080");
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("omlx");
    expect(env.ANTHROPIC_MODEL).toBe("Demo-Compact-Chat");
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
    const first = ensureGrokInjectSlug("omlx::Demo-5.2-standard", { HOME: home });
    const again = ensureGrokInjectSlug("omlx::Demo-5.2-standard", { HOME: home });
    expect(first).toBe(again);
    const text = readFileSync(join(home, ".grok", "config.toml"), "utf8");
    expect(text).toContain(`model = "Demo-5.2-standard"`);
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
        model: "omlx::Demo-5.2-standard",
      });
      await recorder.until((e) => e.type === "turn.completed");
      const argv = JSON.parse(readFileSync(dump, "utf8")).argv as string[];
      const agent = argv.indexOf("agent");
      const modelFlag = argv.indexOf("-m");
      expect(agent).toBeGreaterThan(-1);
      expect(modelFlag).toBeGreaterThan(agent);
      expect(argv.indexOf("stdio")).toBeGreaterThan(modelFlag);
      expect(argv[modelFlag + 1]).toBe("omlx-demo-5.2-standard");
      const configCalls = JSON.parse(readFileSync(`${dump}.config.json`, "utf8")) as Array<{
        method: string;
        params: { modelId?: string };
      }>;
      expect(configCalls).toContainEqual({
        method: "session/set_model",
        params: { sessionId: "fake-acp-session", modelId: "omlx-demo-5.2-standard" },
      });
      expect(readFileSync(join(home, ".grok", "config.toml"), "utf8")).toContain(`model = "Demo-5.2-standard"`);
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
    const first = ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
    const again = ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
    expect(first).toBe("omlx/Demo-5.2-standard");
    expect(again).toBe(first);
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text).toContain("[[hooks]]");
    expect(text.match(/\[providers\.omlx\]/g)?.length).toBe(1);
    expect(text).toContain(`base_url = "http://127.0.0.1:8080/v1"`);
    expect(text).toContain(`model = "Demo-5.2-standard"`);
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
        '[models."omlx/Demo-5.2-standard"]',
        'provider = "omlx"',
        'model = "Demo-5.2-standard"',
        'display_name = "keep me"',
        "",
      ].join("\n"),
    );
    expect(ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home })).toBe("omlx/Demo-5.2-standard");
    expect(ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home })).toBe("omlx/Demo-5.2-standard");
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text).toContain("[[hooks]]");
    expect(text).toContain('display_name = "keep me"');
    expect(text).toContain('provider = "omlx"');
    expect(text).toContain('model = "Demo-5.2-standard"');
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
        '[models."omlx/Demo-5.2-standard"]',
        'provider = "omlx"',
        'model = "Demo-5.2-standard"',
        'protocol = "openai_responses"',
        "max_context_size = 8192",
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
        '[models."omlx/Demo-5.2-standard"]',
        'provider = "omlx"',
        'model = "Demo-5.2-standard"',
        '"protocol" = "openai"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
      ['[models."omlx/Demo-5.2-standard"] # keep', 'provider = "omlx"', 'model = "Demo-5.2-standard"', ""].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
        '[models."omlx/Demo-5.2-standard"]',
        'provider = "omlx"',
        'model = "Demo-5.2-standard"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
        '[models."omlx/Demo-5.2-standard"]',
        'provider = "omlx"',
        'model = "Demo-5.2-standard"',
        "",
        "[[hooks]]",
        'event = "Stop"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
      ['[models."omlx/Demo-\\u0035.2-standard"]', 'provider = "omlx"', 'model = "Demo-5.2-standard"', ""].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text.match(/\[models\./g)?.length).toBe(1);
    expect(text).toContain("Demo-\\u0035.2-standard");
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
      ['[models."omlx/Demo-\\q.2-standard"]', 'provider = "omlx"', 'model = "nope"', ""].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
    const text = readFileSync(join(root, "config.toml"), "utf8");
    expect(text).toContain("Demo-\\q.2-standard");
    expect(text).toContain('model = "nope"');
    expect(text.match(/\[models\./g)?.length).toBe(2);
    expect(text).toContain('model = "Demo-5.2-standard"');
    expect(text).toContain('protocol = "openai"');
  });

  it("treats whitespace around dotted heading keys as the same table", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-kimi-dots-"));
    scratchDirs.push(home);
    const root = join(home, ".kimi-code");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "config.toml"),
      ['[models . "omlx/Demo-5.2-standard"]', 'provider = "omlx"', 'model = "Demo-5.2-standard"', ""].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
        '[models."omlx/Demo-5.2-standard"]',
        'provider = "omlx"',
        'model = "Demo-5.2-standard"',
        `note = '"""'`,
        'protocol = "openai"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
        '[models."omlx/Demo-5.2-standard"]',
        'provider = "omlx"',
        'model = "Demo-5.2-standard"',
        'note = "x" # """',
        'protocol = "openai"',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
        '[models."omlx/Demo-5.2-standard"]',
        'provider = "omlx"',
        'model = "Demo-5.2-standard"',
        'notes = """',
        "[providers.evil]",
        'protocol = "skip"',
        '"""',
        "",
      ].join("\n"),
    );
    ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: home });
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
      expect(ensureKimiInjectAlias("omlx::Demo-5.2-standard", { HOME: undefined, USERPROFILE: home })).toBe("omlx/Demo-5.2-standard");
      expect(readFileSync(join(home, ".kimi-code", "config.toml"), "utf8")).toContain("[providers.omlx]");
    } finally {
      await instance.dispose();
    }
  });
});

describe("applyKimiLocalModelEnv", () => {
  it("overlays an OpenAI-compatible default for a local inject pick", () => {
    const env: Record<string, string | undefined> = {};
    applyKimiLocalModelEnv(env, "ollama::demo-chat:compact");
    expect(env).toMatchObject({
      KIMI_MODEL_NAME: "demo-chat:compact",
      KIMI_MODEL_API_KEY: "ollama",
      KIMI_MODEL_BASE_URL: "http://127.0.0.1:11434/v1",
      KIMI_MODEL_PROVIDER_TYPE: "openai",
    });
  });

  it("leaves subscription slugs and already-resolved aliases alone", () => {
    const env: Record<string, string | undefined> = { KIMI_MODEL_NAME: "keep-me" };
    applyKimiLocalModelEnv(env, "kimi-code/k3");
    applyKimiLocalModelEnv(env, "ollama/demo-chat:compact");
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
        model: "ollama::demo-chat:compact",
      });
      await recorder.until((e) => e.type === "turn.completed");
      const injectDump = JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string> };
      expect(injectDump.env).toMatchObject({
        KIMI_MODEL_NAME: "demo-chat:compact",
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

describe("ensureDroidInjectModel", () => {
  it("upserts a generic-chat-completion BYOK row and reuses it", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-droid-inject-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".factory"), { recursive: true });
    writeFileSync(join(home, ".factory", "settings.json"), JSON.stringify({ hooks: { Stop: [] } }));
    const first = ensureDroidInjectModel("omlx::Demo-Compact-Chat", { HOME: home });
    const again = ensureDroidInjectModel("omlx::Demo-Compact-Chat", { HOME: home });
    expect(first).toMatch(/^custom:[a-z]+-omlx-Demo-Compact-Chat$/);
    expect(again).toBe(first);
    const settings = JSON.parse(readFileSync(join(home, ".factory", "settings.json"), "utf8")) as {
      hooks: unknown;
      customModels: Array<{ id: string; model: string; baseUrl: string; provider: string }>;
    };
    expect(settings.hooks).toEqual({ Stop: [] });
    expect(settings.customModels).toHaveLength(1);
    expect(settings.customModels[0]).toMatchObject({
      id: first,
      model: "Demo-Compact-Chat",
      baseUrl: "http://127.0.0.1:8080/v1",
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
        customModels: [{ model: "Demo-Compact-Chat", baseUrl: "http://127.0.0.1:8080/v1", displayName: "local" }],
      }),
    );
    const id = ensureDroidInjectModel("omlx::Demo-Compact-Chat", { HOME: home });
    const settings = JSON.parse(readFileSync(join(home, ".factory", "settings.json"), "utf8")) as {
      customModels: Array<{ id?: string; model: string }>;
    };
    expect(id).toMatch(/^custom:[a-z]+-omlx-Demo-Compact-Chat$/);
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
    applyDroidLocalAuthEnv(kept, "ollama::demo-chat:compact");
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
    applyDroidLocalAuthEnv(env, "ollama::demo-chat:compact");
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
        model: "ollama::demo-chat:compact",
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
    const native = ensureOpenCodeInjectModel("omlx::Demo-5.2-standard", { HOME: home });
    expect(native).toBe("omlx/Demo-5.2-standard");
    const config = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8")) as {
      provider: { omlx: { models: Record<string, { name: string }>; options: { baseURL: string } } };
    };
    expect(config.provider.omlx.models["already-there"]).toEqual({ name: "Keep me" });
    expect(config.provider.omlx.models["Demo-5.2-standard"]).toBeTruthy();
    expect(config.provider.omlx.options.baseURL).toBe("http://127.0.0.1:8080/v1");
  });

  it("injects into a default object when opencode.json is malformed", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-opencode-bad-json-"));
    scratchDirs.push(home);
    const dir = join(home, ".config", "opencode");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "opencode.json"), "{not-json");
    expect(ensureOpenCodeInjectModel("omlx::Demo-5.2-standard", { HOME: home })).toBe("omlx/Demo-5.2-standard");
    const config = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8")) as {
      provider: { omlx: { models: Record<string, unknown> } };
    };
    expect(config.provider.omlx.models["Demo-5.2-standard"]).toBeTruthy();
  });
});

describe("ensureHermesInjectProvider", () => {
  it("writes a named custom provider and returns the ACP model id", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-hermes-inject-"));
    scratchDirs.push(home);
    mkdirSync(join(home, ".hermes"), { recursive: true });
    writeFileSync(join(home, ".hermes", "config.yaml"), "model:\n  provider: auto\n  base_url: https://openrouter.ai/api/v1\n");
    const native = ensureHermesInjectProvider("omlx::demo-loaded-chat", { HOME: home });
    expect(native).toBe("custom:omlx:demo-loaded-chat");
    const again = ensureHermesInjectProvider("omlx::demo-loaded-chat", { HOME: home });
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
    ensureHermesInjectProvider("omlx::demo-loaded-chat", { HOME: home });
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
    const native = ensureQwenInjectModel("omlx::Demo-5.2-standard", { HOME: home });
    expect(native).toBe("Demo-5.2-standard");
    const settings = JSON.parse(readFileSync(join(home, ".qwen", "settings.json"), "utf8")) as {
      env: Record<string, string>;
      modelProviders: { openai: Array<{ id: string }> };
    };
    expect(settings.modelProviders.openai.map((row) => row.id)).toEqual(["keep-me", "Demo-5.2-standard"]);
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
    expect(ensureQwenInjectModel("omlx::Demo-5.2-standard", { HOME: home })).toBe("Demo-5.2-standard");
    const settings = JSON.parse(readFileSync(join(home, ".qwen", "settings.json"), "utf8")) as {
      modelProviders: { openai: Array<{ id: string }> };
    };
    expect(settings.modelProviders.openai.map((row) => row.id)).toEqual(["Demo-5.2-standard"]);
  });
});

describe("live Custom lists on every local CLI harness", () => {
  it("merges probed host models onto Kimi and Droid", async () => {
    const previous = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL) => {
      if (String(url).includes(":8080")) {
        return new Response(JSON.stringify({ data: [{ id: "Demo-5.2-standard" }] }), { status: 200 });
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
        expect(instance.models.options.some((option) => option.id === "omlx::Demo-5.2-standard" && option.custom)).toBe(
          true,
        );
      }
    } finally {
      globalThis.fetch = previous;
      for (const instance of instances) await instance.dispose();
    }
  });
});
