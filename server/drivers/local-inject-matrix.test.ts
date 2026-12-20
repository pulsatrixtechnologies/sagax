// Broad inject matrix — every local host × every agent writer, plus the
// model-id dialects those CLIs actually speak. Catches day-one failures
// like Hermes auto-routing to OpenRouter (HTTP 401 Missing Authentication
// header) before a user hits them.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { DroidAgentDriver, droidInjectId, ensureDroidInjectModel } from "./acp/droid.ts";
import { ensureGrokInjectSlug } from "./acp/grok.ts";
import { HermesAgentDriver, ensureHermesInjectProvider, hermesAcpModelId } from "./acp/hermes.ts";
import { ensureKimiInjectAlias, KimiAgentDriver } from "./acp/kimi.ts";
import { ensureOpenCodeInjectModel } from "./acp/opencode-go.ts";
import { ensureQwenInjectModel, QwenAgentDriver } from "./acp/qwen.ts";
import { ensurePiInjectModel, PiDriver } from "./pi.ts";
import { recordEvents } from "../testing/events.ts";
import {
  applyClaudeInject,
  applyOpenAIInject,
  anthropicBaseUrl,
  codexLocalProviderArgs,
  decodeInjectId,
  encodeInjectId,
  hostApiKey,
  injectedApiModel,
  LOCAL_HOSTS,
  localHost,
  mergeLocalInject,
} from "./local-inject.ts";

const FAKE_ACP = join(dirname(fileURLToPath(import.meta.url)), "..", "testing", "fake-acp-cli.ts");

const scratchDirs: string[] = [];
afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratchHome(prefix: string): string {
  const home = mkdtempSync(join(tmpdir(), prefix));
  scratchDirs.push(home);
  return home;
}

const UNIQUE_HOSTS = LOCAL_HOSTS.filter((host, index, all) => all.findIndex((row) => row.baseUrl === host.baseUrl) === index);

/** Model ids we have covering API id formats accepted by oMLX / Unsloth / Ollama / LM Studio. */
const LIVE_MODEL_IDS = [
  "demo-loaded-chat",
  "Demo-Portable-Chat",
  "Demo-5.2-standard",
  "Demo-5.2-compact",
  "Demo-Compact-Chat",
  "Demo-Taggable-Chat",
  "Demo-Taggable-Chat:reasoning",
  "Demo-Standby-Chat",
  "example/Demo-5.2-compact",
  "example/Demo-Portable-Chat",
  "demo-chat:large",
  "demo-code:medium",
  "example/demo-code",
] as const;

const OFFICIAL_SLUGS = [
  "claude-sonnet-5",
  "claude-opus-5",
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "grok-4.6",
  "grok-4.5",
  "kimi-code/k3",
  "kimi-code/kimi-for-coding",
  "gpt-5.6-sol",
  "opencode-go/minimax-m3",
  "gemini-3.1-pro-high",
  "auto",
] as const;

describe("inject id dialect", () => {
  it.each(UNIQUE_HOSTS)("encodes $id as a pickable Custom row", (host) => {
    const id = encodeInjectId(host.id, "demo-loaded-chat");
    expect(id).toBe(`${host.id}::demo-loaded-chat`);
    expect(decodeInjectId(id)).toEqual({ host: host.id, model: "demo-loaded-chat" });
  });

  it.each([...LIVE_MODEL_IDS])("accepts live model id %s", (model) => {
    expect(decodeInjectId(encodeInjectId("omlx", model))).toEqual({ host: "omlx", model });
  });

  it.each([...OFFICIAL_SLUGS])("does not treat official slug %s as an inject", (slug) => {
    expect(decodeInjectId(slug)).toBeNull();
    expect(injectedApiModel(slug)).toBeNull();
    expect(hermesAcpModelId(slug)).toBeNull();
  });

  it("rejects empty, unknown-host, and junk ids", () => {
    expect(decodeInjectId("")).toBeNull();
    expect(decodeInjectId("::gemma-4")).toBeNull();
    expect(decodeInjectId("omlx::")).toBeNull();
    expect(decodeInjectId("notahost::demo-loaded-chat")).toBeNull();
    expect(decodeInjectId("omlx::bad id")).toBeNull();
  });
});

describe("host credentials", () => {
  it.each(UNIQUE_HOSTS)("$label has a stable OpenAI-compatible /v1 base", (host) => {
    expect(host.baseUrl.endsWith("/v1")).toBe(true);
    expect(anthropicBaseUrl(host)).toBe(host.baseUrl.replace(/\/v1$/, ""));
  });

  it("uses the declared placeholder key for oMLX / Ollama / EXO / LM Studio", () => {
    expect(hostApiKey(localHost("omlx")!, {})).toBe("omlx");
    expect(hostApiKey(localHost("ollama")!, {})).toBe("ollama");
    expect(hostApiKey(localHost("exo")!, {})).toBe("exo");
    expect(hostApiKey(localHost("lmstudio")!, {})).toBe("lm-studio");
  });

  it("never sends the Unsloth placeholder when a studio token is present", () => {
    const host = localHost("unsloth")!;
    expect(hostApiKey(host, { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" })).toBe("unsloth-secret");
    expect(hostApiKey(host, {})).not.toBe("unsloth-secret");
  });

  it("reads the Unsloth studio key file from HOME", () => {
    const home = scratchHome("demo-unsloth-key-");
    mkdirSync(join(home, ".unsloth", "studio", "auth"), { recursive: true });
    writeFileSync(join(home, ".unsloth", "studio", "auth", "agent_api_key.json"), JSON.stringify({ api_key: "from-file" }));
    expect(hostApiKey(localHost("unsloth")!, { HOME: home })).toBe("from-file");
  });

  it("reads a minted Unsloth Studio token from the servers map", () => {
    const home = scratchHome("demo-unsloth-minted-");
    mkdirSync(join(home, ".unsloth", "studio", "auth"), { recursive: true });
    writeFileSync(
      join(home, ".unsloth", "studio", "auth", "agent_api_key.json"),
      JSON.stringify({
        servers: {
          "http://127.0.0.1:8888": { saved: [], minted: ["sk-unsloth-minted"] },
        },
      }),
    );
    expect(hostApiKey(localHost("unsloth")!, { HOME: home })).toBe("sk-unsloth-minted");
    expect(hostApiKey(localHost("unsloth_api")!, { HOME: home })).toBe("sk-unsloth-minted");
  });

  it("prefers a localhost minted token over a stale top-level api_key", () => {
    const home = scratchHome("demo-unsloth-mixed-");
    mkdirSync(join(home, ".unsloth", "studio", "auth"), { recursive: true });
    writeFileSync(
      join(home, ".unsloth", "studio", "auth", "agent_api_key.json"),
      JSON.stringify({
        api_key: "stale-legacy",
        servers: {
          "http://127.0.0.1:8888": { saved: [], minted: ["sk-unsloth-fresh"] },
        },
      }),
    );
    expect(hostApiKey(localHost("unsloth")!, { HOME: home })).toBe("sk-unsloth-fresh");
  });
});

describe("OpenAI / Anthropic env dialects", () => {
  it.each(UNIQUE_HOSTS)("applyOpenAIInject routes $id without touching official slugs", (host) => {
    const env: Record<string, string | undefined> = { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" };
    const applied = applyOpenAIInject(env, encodeInjectId(host.id, "demo-loaded-chat"));
    expect(applied).toEqual({ model: "demo-loaded-chat", injected: true });
    expect(env.OPENAI_BASE_URL).toBe(host.baseUrl);
    expect(env.OPENAI_API_KEY).toBe(hostApiKey(host, env));
  });

  it("applyOpenAIInject leaves cloud slugs alone so Hermes cannot auto-openrouter from a leftover key", () => {
    const env: Record<string, string | undefined> = { OPENAI_API_KEY: "sk-or-user" };
    expect(applyOpenAIInject(env, "claude-sonnet-5")).toEqual({ model: "claude-sonnet-5", injected: false });
    expect(env.OPENAI_BASE_URL).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBe("sk-or-user");
  });

  it.each(UNIQUE_HOSTS)("applyClaudeInject strips /v1 for $id (Anthropic-compatible)", (host) => {
    const env: Record<string, string | undefined> = { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" };
    const applied = applyClaudeInject(env, encodeInjectId(host.id, "Demo-Compact-Chat"));
    expect(applied.injected).toBe(true);
    expect(env.ANTHROPIC_BASE_URL).toBe(anthropicBaseUrl(host));
    expect(env.ANTHROPIC_BASE_URL?.endsWith("/v1")).toBe(false);
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe(hostApiKey(host, env));
    expect(env.ANTHROPIC_MODEL).toBe("Demo-Compact-Chat");
  });
});

describe("Codex provider dialect", () => {
  it("does not emit argv for reserved ollama / lmstudio providers", () => {
    expect(codexLocalProviderArgs({}, "ollama::demo-chat:large")).toEqual([]);
    expect(codexLocalProviderArgs({}, "lmstudio::demo-code:medium")).toEqual([]);
  });

  it.each(["omlx", "exo", "unsloth"] as const)("emits a -c provider for %s without putting the secret on argv", (hostId) => {
    const env: Record<string, string | undefined> = { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" };
    const args = codexLocalProviderArgs(env, encodeInjectId(hostId, "demo-loaded-chat"));
    const rendered = JSON.stringify(args);
    expect(rendered).toContain(`model_providers.${hostId}.base_url`);
    expect(rendered).not.toContain("unsloth-secret");
  });
});

describe("Grok / Kimi / Droid / OpenCode writers with demo ids", () => {
  it.each(["demo-loaded-chat", "example/Demo-5.2-compact", "Demo-Taggable-Chat:reasoning"] as const)(
    "Grok writes a reusable slug for %s",
    (model) => {
      const home = scratchHome("demo-grok-mx-");
      mkdirSync(join(home, ".grok"), { recursive: true });
      const slug = ensureGrokInjectSlug(encodeInjectId("omlx", model), { HOME: home });
      expect(slug).not.toContain("::");
      const text = readFileSync(join(home, ".grok", "config.toml"), "utf8");
      expect(text).toContain(`model = "${model}"`);
      expect(text).toContain(`base_url = "http://127.0.0.1:8080/v1"`);
    },
  );

  it("Kimi keeps the API id in model= and sanitizes slashes only in the alias", () => {
    const home = scratchHome("demo-kimi-mx-");
    mkdirSync(join(home, ".kimi-code"), { recursive: true });
    const alias = ensureKimiInjectAlias("omlx::example/demo-code", { HOME: home });
    expect(alias).toBe("omlx/example-demo-code");
    const text = readFileSync(join(home, ".kimi-code", "config.toml"), "utf8");
    expect(text).toContain(`model = "example/demo-code"`);
    expect(text).toContain(`type = "openai_legacy"`);
  });

  it.each(UNIQUE_HOSTS)("Droid BYOK row for $id uses generic-chat-completion-api", (host) => {
    const home = scratchHome("demo-droid-mx-");
    mkdirSync(join(home, ".factory"), { recursive: true });
    writeFileSync(join(home, ".factory", "settings.json"), "{}");
    const id = ensureDroidInjectModel(encodeInjectId(host.id, "demo-loaded-chat"), {
      HOME: home,
      UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret",
    });
    expect(id).toBe(droidInjectId(host.id, "demo-loaded-chat"));
    expect(id).toMatch(new RegExp(`^custom:sagax-${host.id}-demo-loaded-chat$`));
    const settings = JSON.parse(readFileSync(join(home, ".factory", "settings.json"), "utf8")) as {
      customModels: Array<{ provider: string; baseUrl: string; apiKey: string; model: string }>;
    };
    expect(settings.customModels[0]).toMatchObject({
      provider: "generic-chat-completion-api",
      baseUrl: host.baseUrl,
      model: "demo-loaded-chat",
      apiKey: hostApiKey(host, { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" }),
    });
  });

  it.each(["omlx", "ollama", "lmstudio"] as const)("OpenCode provider/%s model key keeps slashes", (hostId) => {
    const home = scratchHome("demo-oc-mx-");
    const native = ensureOpenCodeInjectModel(encodeInjectId(hostId, "example/demo-code"), { HOME: home });
    expect(native).toBe(`${hostId}/example/demo-code`);
    const config = JSON.parse(readFileSync(join(home, ".config", "opencode", "opencode.json"), "utf8")) as {
      provider: Record<string, { options: { baseURL: string }; models: Record<string, unknown> }>;
    };
    expect(config.provider[hostId].options.baseURL).toBe(localHost(hostId)!.baseUrl);
    expect(config.provider[hostId].models["example/demo-code"]).toBeTruthy();
  });
});

describe("Qwen writer × hosts", () => {
  it.each(UNIQUE_HOSTS)("stores $id credentials in settings.env, not in the model row", (host) => {
    const home = scratchHome("demo-qwen-mx-");
    mkdirSync(join(home, ".qwen"), { recursive: true });
    const native = ensureQwenInjectModel(encodeInjectId(host.id, "demo-loaded-chat"), {
      HOME: home,
      UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret",
    });
    expect(native).toBe("demo-loaded-chat");
    const settings = JSON.parse(readFileSync(join(home, ".qwen", "settings.json"), "utf8")) as {
      env: Record<string, string>;
      modelProviders: { openai: Array<{ id: string; baseUrl: string; envKey: string; apiKey?: string }> };
    };
    const row = settings.modelProviders.openai[0];
    expect(row.id).toBe("demo-loaded-chat");
    expect(row.baseUrl).toBe(host.baseUrl);
    expect(row.apiKey).toBeUndefined();
    expect(settings.env[row.envKey]).toBe(hostApiKey(host, { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" }));
  });

  it("leaves official Qwen slugs untouched", () => {
    expect(ensureQwenInjectModel("qwen3-coder-plus", { HOME: scratchHome("demo-qwen-cloud-") })).toBe("qwen3-coder-plus");
  });
});

describe("Hermes writer — OpenRouter 401 class", () => {
  it.each([...LIVE_MODEL_IDS])("ACP model id for %s is custom:host:model, not a bare slug", (model) => {
    expect(hermesAcpModelId(encodeInjectId("omlx", model))).toBe(`custom:omlx:${model}`);
  });

  it.each(UNIQUE_HOSTS)("writes providers.$id without flipping model.provider away from auto", (host) => {
    const home = scratchHome("demo-hermes-mx-");
    mkdirSync(join(home, ".hermes"), { recursive: true });
    writeFileSync(
      join(home, ".hermes", "config.yaml"),
      "model:\n  default: anthropic/claude-opus-4.6\n  provider: auto\n  base_url: https://openrouter.ai/api/v1\n",
    );
    const native = ensureHermesInjectProvider(encodeInjectId(host.id, "demo-loaded-chat"), {
      HOME: home,
      UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret",
    });
    expect(native).toBe(`custom:${host.id}:demo-loaded-chat`);
    const text = readFileSync(join(home, ".hermes", "config.yaml"), "utf8");
    expect(text).toContain("provider: auto");
    expect(text).toContain("https://openrouter.ai/api/v1");
    expect(text).toContain("anthropic/claude-opus-4.6");
    expect(text).toContain(`  ${host.id}:`);
    expect(text).toContain(`base_url: ${host.baseUrl}`);
    expect(text).toContain(`api_key: ${hostApiKey(host, { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" })}`);
  });

  it("does not rewrite the user's OpenRouter default when the pick is a cloud slug", () => {
    const home = scratchHome("demo-hermes-cloud-");
    mkdirSync(join(home, ".hermes"), { recursive: true });
    const original = "model:\n  provider: auto\n";
    writeFileSync(join(home, ".hermes", "config.yaml"), original);
    expect(ensureHermesInjectProvider("anthropic/claude-opus-4.6", { HOME: home })).toBe("anthropic/claude-opus-4.6");
    expect(readFileSync(join(home, ".hermes", "config.yaml"), "utf8")).toBe(original);
  });

  it("upserts the same host once when two models share oMLX", () => {
    const home = scratchHome("demo-hermes-two-");
    mkdirSync(join(home, ".hermes"), { recursive: true });
    ensureHermesInjectProvider("omlx::demo-loaded-chat", { HOME: home });
    ensureHermesInjectProvider("omlx::Demo-5.2-standard", { HOME: home });
    const text = readFileSync(join(home, ".hermes", "config.yaml"), "utf8");
    expect(text.match(/^  omlx:$/gm)?.length).toBe(1);
  });
});

describe("probe payload dialects", () => {
  const probe = (payload: unknown) =>
    mergeLocalInject(
      { default: "keep", options: [{ id: "keep", label: "Keep" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        if (String(url).includes(":8080")) return new Response(JSON.stringify(payload), { status: 200 });
        return new Response("nope", { status: 500 });
      },
    );

  it("reads OpenAI { data: [{ id }] }", async () => {
    const catalog = await probe({ data: [{ id: "demo-loaded-chat" }] });
    expect(catalog.options.some((o) => o.id === "omlx::demo-loaded-chat")).toBe(true);
  });

  it("reads { models: [\"id\"] } and { models: [{ name }] }", async () => {
    const asStrings = await probe({ models: ["Demo-Compact-Chat"] });
    expect(asStrings.options.some((o) => o.id === "omlx::Demo-Compact-Chat")).toBe(true);
    const asNames = await probe({ models: [{ name: "Demo-5.2-standard" }] });
    expect(asNames.options.some((o) => o.id === "omlx::Demo-5.2-standard")).toBe(true);
  });

  it("drops embedding models so they never land in Custom", async () => {
    const catalog = await probe({ data: [{ id: "demo-embed-text" }, { id: "demo-embed-large" }, { id: "ok-chat" }] });
    expect(catalog.options.some((o) => o.id.includes("embed") || o.id.includes("bge-"))).toBe(false);
    expect(catalog.options.some((o) => o.id === "omlx::ok-chat")).toBe(true);
  });

  it("keeps official rows first", async () => {
    const catalog = await probe({ data: [{ id: "demo-loaded-chat" }] });
    expect(catalog.options[0]).toEqual({ id: "keep", label: "Keep" });
  });
});

describe("loaded host probes", () => {
  it("pins every host's actually-loaded models in one Custom list", async () => {
    const catalog = await mergeLocalInject(
      { default: "keep", options: [{ id: "keep", label: "Keep" }] },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        const href = String(url);
        // Keep the fixture on the original omlx host so the seed cannot duplicate its models.
        if (href.includes(":8080/v1/models/status")) {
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
        if (href.includes(":11434/v1/models")) {
          return new Response(JSON.stringify({ data: [{ id: "demo-chat:latest" }, { id: "demo-standby:latest" }] }), {
            status: 200,
          });
        }
        if (href.includes(":11434/api/ps")) {
          return new Response(JSON.stringify({ models: [{ name: "demo-chat:latest" }] }), { status: 200 });
        }
        if (href.includes(":1234/v1/models")) {
          return new Response(JSON.stringify({ data: [{ id: "demo-chat" }, { id: "other" }] }), { status: 200 });
        }
        if (href.includes(":1234/api/v0/models")) {
          return new Response(
            JSON.stringify({ data: [{ id: "demo-chat", state: "loaded" }, { id: "other", state: "not-loaded" }] }),
            { status: 200 },
          );
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options.find((o) => o.id === "omlx::demo-loaded-chat")?.loaded).toBe(true);
    expect(catalog.options.find((o) => o.id === "omlx::Demo-5.2-standard")?.loaded).toBe(true);
    expect(catalog.options.find((o) => o.id === "omlx::Demo-Standby-Chat")?.loaded).toBeUndefined();
    expect(catalog.options.find((o) => o.id === "ollama::demo-chat:latest")?.loaded).toBe(true);
    expect(catalog.options.find((o) => o.id === "ollama::demo-standby:latest")?.loaded).toBeUndefined();
    expect(catalog.options.find((o) => o.id === "lmstudio::demo-chat")?.loaded).toBe(true);
    expect(catalog.options.find((o) => o.id === "lmstudio::other")?.loaded).toBeUndefined();
  });
});

describe("Qwen / Hermes ACP turns", () => {
  it("Qwen selects the full local route over ACP before prompting", async () => {
    const home = scratchHome("demo-qwen-turn-");
    const dump = join(home, "env.json");
    const instance = await QwenAgentDriver.create({
      instanceId: "qwen",
      displayName: "Qwen",
      environment: { HOME: home, USERPROFILE: home, FAKE_ACP_DUMP: dump,
        FAKE_ACP_MODELS: "saved-default(openai),demo-loaded-chat(openai)" },
      enabled: true,
      config: { cli: FAKE_ACP, fullAuto: true },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-qwen", text: "hi", model: "omlx::demo-loaded-chat" });
      await recorder.until((e) => e.type === "turn.completed");
      const seen = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[] };
      // No approvalMode on the turn, so the instance's legacy fullAuto stands
      // and Qwen spells it natively. Model routing is what this asserts; the
      // flag is here to pin that local injection never rewrites the argv.
      expect(seen.argv).toEqual(["--acp", "--yolo"]);
      expect(JSON.parse(readFileSync(`${dump}.config.json`, "utf8"))).toContainEqual({
        method: "session/set_config_option", params: {
          sessionId: "fake-acp-session", configId: "model", value: "demo-loaded-chat(openai)",
        },
      });
      expect(recorder.events.find((event) => event.type === "turn.completed")).toMatchObject({ ok: true });
    } finally {
      await instance.dispose();
    }
  });

  it("Hermes ACP does not inherit OPENAI_API_KEY and set_model uses custom:omlx:…", async () => {
    const home = scratchHome("demo-hermes-turn-");
    mkdirSync(join(home, ".hermes"), { recursive: true });
    writeFileSync(
      join(home, ".hermes", "config.yaml"),
      "model:\n  provider: auto\n  base_url: https://openrouter.ai/api/v1\n",
    );
    const dump = join(home, "env.json");
    const instance = await HermesAgentDriver.create({
      instanceId: "hermes",
      displayName: "Hermes",
      environment: {
        HOME: home,
        USERPROFILE: home,
        FAKE_ACP_DUMP: dump,
        OPENAI_API_KEY: "8989",
        OPENROUTER_API_KEY: "sk-or-should-not-leak",
      },
      enabled: true,
      config: { cli: FAKE_ACP, fullAuto: true },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-hermes", text: "hi", model: "omlx::demo-loaded-chat" });
      await recorder.until((e) => e.type === "turn.completed");
      const seen = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[]; env: Record<string, string> };
      expect(seen.argv).toEqual(["acp"]);
      expect(seen.env.OPENAI_API_KEY).toBeUndefined();
      expect(seen.env.OPENROUTER_API_KEY).toBeUndefined();
      const configCalls = JSON.parse(readFileSync(`${dump}.config.json`, "utf8")) as Array<{
        method: string;
        params: { modelId?: string };
      }>;
      expect(configCalls).toContainEqual({
        method: "session/set_model",
        params: { sessionId: "fake-acp-session", modelId: "custom:omlx:demo-loaded-chat" },
      });
      const yaml = readFileSync(join(home, ".hermes", "config.yaml"), "utf8");
      expect(yaml).toContain("provider: auto");
      expect(yaml).toContain("  omlx:");
    } finally {
      await instance.dispose();
    }
  });
});

describe("room turns must pass the picker model", () => {
  it("Qwen without a model never injects — the room used to do this", async () => {
    const home = scratchHome("demo-qwen-noroom-");
    const dump = join(home, "env.json");
    const instance = await QwenAgentDriver.create({
      instanceId: "qwen",
      displayName: "Qwen",
      environment: { HOME: home, FAKE_ACP_DUMP: dump },
      enabled: true,
      config: { cli: FAKE_ACP, fullAuto: true },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-qwen-bare", text: "hi" });
      await recorder.until((e) => e.type === "turn.completed");
      const seen = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[] };
      // No approvalMode on the turn, so the instance's legacy fullAuto stands
      // and Qwen spells it natively. Model routing is what this asserts; the
      // flag is here to pin that local injection never rewrites the argv.
      expect(seen.argv).toEqual(["--acp", "--yolo"]);
    } finally {
      await instance.dispose();
    }
  });

  it("Hermes without a model never session/set_model — that is the OpenRouter 401", async () => {
    const home = scratchHome("demo-hermes-noroom-");
    mkdirSync(join(home, ".hermes"), { recursive: true });
    const dump = join(home, "env.json");
    const instance = await HermesAgentDriver.create({
      instanceId: "hermes",
      displayName: "Hermes",
      environment: { HOME: home, FAKE_ACP_DUMP: dump },
      enabled: true,
      config: { cli: FAKE_ACP, fullAuto: true },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-hermes-bare", text: "hi" });
      await recorder.until((e) => e.type === "turn.completed");
      let configCalls: Array<{ method: string }> = [];
      try {
        configCalls = JSON.parse(readFileSync(`${dump}.config.json`, "utf8")) as Array<{ method: string }>;
      } catch {
        // no session/set_model → the dump file is never written
      }
      expect(configCalls.some((call) => call.method === "session/set_model")).toBe(false);
    } finally {
      await instance.dispose();
    }
  });
});

describe("Pi writer × hosts", () => {
  it.each(UNIQUE_HOSTS)("stores $id in ~/.pi/agent/models.json as openai-completions", (host) => {
    const home = scratchHome("demo-pi-mx-");
    const split = ensurePiInjectModel(encodeInjectId(host.id, "demo-loaded-chat"), {
      HOME: home,
      UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret",
    });
    expect(split).toEqual({ provider: host.id, modelId: "demo-loaded-chat" });
    const written = JSON.parse(readFileSync(join(home, ".pi", "agent", "models.json"), "utf8")) as {
      providers: Record<
        string,
        { baseUrl: string; api: string; apiKey: string; models: Array<{ id: string }> }
      >;
    };
    const row = written.providers[host.id];
    expect(row.baseUrl).toBe(host.baseUrl);
    expect(row.api).toBe("openai-completions");
    expect(row.apiKey).toBe(hostApiKey(host, { UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret" }));
    expect(row.models.map((m) => m.id)).toEqual(["demo-loaded-chat"]);
  });

  it("leaves official pi slugs untouched", () => {
    expect(ensurePiInjectModel("ollama-cloud/glm-5.2", { HOME: scratchHome("demo-pi-cloud-") })).toEqual({
      provider: "ollama-cloud",
      modelId: "glm-5.2",
    });
  });
});

describe("Cloud vs Local catalog access", () => {
  it("Qwen, Hermes, and pi advertise access=custom", () => {
    expect(QwenAgentDriver.metadata.access).toBe("custom");
    expect(HermesAgentDriver.metadata.access).toBe("custom");
    expect(PiDriver.metadata.access).toBe("custom");
  });

  it("Kimi and Droid stay Cloud (subscription catalog + Custom)", () => {
    expect(KimiAgentDriver.metadata.access ?? "subscription").toBe("subscription");
    expect(DroidAgentDriver.metadata.access ?? "subscription").toBe("subscription");
  });
});

it("selects the model directly on an existing Hermes custom Ollama endpoint", async () => {
  const home = scratchHome("hermes-custom-");
  const dump = join(home, "turn.json");
  const config = join(home, "config.yaml");
  const yaml = `model:\n  provider: custom\n  default: demo\n  base_url: ${localHost("ollama")!.baseUrl}/\n`;
  writeFileSync(config, yaml);
  const instance = await HermesAgentDriver.create({
    instanceId: "hermes-custom", displayName: "Hermes", enabled: true,
    environment: { HOME: home, HERMES_HOME: home, FAKE_ACP_DUMP: dump },
    config: { cli: FAKE_ACP, fullAuto: true },
  });
  const recorder = recordEvents(instance.adapter);
  try {
    await instance.adapter.sendTurn({ threadId: "custom", text: "hi", model: "ollama::demo:small" });
    await recorder.until((e) => e.type === "turn.completed");
    expect(JSON.parse(readFileSync(`${dump}.config.json`, "utf8"))).toContainEqual({
      method: "session/set_model", params: { sessionId: "fake-acp-session", modelId: "custom:demo:small" },
    });
    expect(readFileSync(config, "utf8")).toBe(yaml);
  } finally {
    await instance.dispose();
  }
});
