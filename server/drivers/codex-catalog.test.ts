import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { isComputerModel } from "../../shared/model-provider.ts";
import { CodexDriver } from "./codex.ts";
import {
  decodeCodexSelection,
  encodeCodexSelection,
  OFFICIAL_CODEX_PROVIDER,
  readCodexModelCatalog,
  STATIC_CODEX_MODELS,
} from "./codex-catalog.ts";

const scratchDirs: string[] = [];
const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "testing", "fake-codex-app-server.ts");

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratchHome(files: Record<string, string>, parent = tmpdir()): string {
  const home = mkdtempSync(join(parent, "demo-codex-catalog-"));
  scratchDirs.push(home);
  const root = join(home, ".codex");
  mkdirSync(root, { recursive: true });
  for (const [relative, body] of Object.entries(files)) {
    const path = join(root, relative);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, body);
  }
  return home;
}

describe("decodeCodexSelection", () => {
  it("forces official rows onto the ChatGPT provider", () => {
    expect(decodeCodexSelection("gpt-5.6-sol")).toEqual({
      model: "gpt-5.6-sol",
      modelProvider: OFFICIAL_CODEX_PROVIDER,
      serviceTier: "standard",
    });
  });

  it("forces newly discovered bare ids onto the ChatGPT provider too", () => {
    expect(decodeCodexSelection("gpt-future-codex")).toEqual({
      model: "gpt-future-codex",
      modelProvider: OFFICIAL_CODEX_PROVIDER,
      serviceTier: "standard",
    });
  });

  // A thread keeps the last tier it was sent, so a plain official row that
  // names no tier would inherit the previous turn's Fast or Ultrafast speed.
  it("re-states Standard for a plain official row that names no tier", () => {
    expect(decodeCodexSelection("gpt-5.6-sol")).toMatchObject({ serviceTier: "standard" });
  });

  it("keeps the catalog default tier of a plain official row", () => {
    const catalog = {
      default: "gpt-page-two",
      options: [{ id: "gpt-page-two", label: "GPT Page Two", defaultServiceTier: "priority" }],
    };
    expect(decodeCodexSelection("gpt-page-two", catalog)).toMatchObject({ serviceTier: "priority" });
  });

  it("reads a Fast or Ultrafast row as its base model on that service tier", () => {
    expect(decodeCodexSelection("gpt-5.6-sol+priority")).toEqual({
      model: "gpt-5.6-sol",
      modelProvider: OFFICIAL_CODEX_PROVIDER,
      serviceTier: "priority",
    });
    expect(decodeCodexSelection("gpt-6.2-sol+ultrafast")).toEqual({
      model: "gpt-6.2-sol",
      modelProvider: OFFICIAL_CODEX_PROVIDER,
      serviceTier: "ultrafast",
    });
  });

  it("splits provider-encoded custom ids", () => {
    expect(decodeCodexSelection("omlx::Demo-Taggable-Chat:reasoning")).toEqual({
      model: "Demo-Taggable-Chat:reasoning",
      modelProvider: "omlx",
    });
  });

  it("still resolves a stored built-in provider id from before as that cloud provider", () => {
    const stored = encodeCodexSelection(OFFICIAL_CODEX_PROVIDER, "gpt-unlisted-demo");
    expect(decodeCodexSelection(stored)).toEqual(decodeCodexSelection("gpt-unlisted-demo"));
    expect(decodeCodexSelection(stored)).toEqual({
      model: "gpt-unlisted-demo",
      modelProvider: OFFICIAL_CODEX_PROVIDER,
      serviceTier: "standard",
    });
  });
});

describe("readCodexModelCatalog", () => {
  it("returns the static cloud fallback when there is no config or CLI probe", async () => {
    expect(await readCodexModelCatalog({ HOME: join(tmpdir(), "demo-codex-missing-home") })).toEqual(
      STATIC_CODEX_MODELS,
    );
  });

  it("uses every visible page from the installed Codex app-server catalog", async () => {
    chmodSync(FAKE_CLI, 0o755);
    const catalog = await readCodexModelCatalog(
      { HOME: join(tmpdir(), "demo-codex-app-server-models"), PATH: process.env.PATH },
      fetch,
      FAKE_CLI,
    );

    expect(catalog).toEqual({
      default: "gpt-fake-default",
      options: [
        { id: "gpt-fake-default", label: "GPT Fake Default" },
        { id: "gpt-page-two", label: "GPT Page Two" },
      ],
    });
  });

  it("adds a Fast row after each model that offers Fast and does not already run on it", async () => {
    chmodSync(FAKE_CLI, 0o755);
    const catalog = await readCodexModelCatalog(
      { HOME: join(tmpdir(), "demo-codex-app-server-tiers"), PATH: process.env.PATH, FAKE_CODEX_TIERS: "1" },
      fetch,
      FAKE_CLI,
    );

    expect(decodeCodexSelection("gpt-page-two", catalog)).toMatchObject({ model: "gpt-page-two", serviceTier: "priority" });
    expect(decodeCodexSelection("gpt-fake-default", catalog).serviceTier).toBe("standard");
    expect(catalog).toEqual({
      default: "gpt-fake-default",
      options: [
        { id: "gpt-fake-default", label: "GPT Fake Default" },
        { id: "gpt-fake-default+priority", label: "GPT Fake Default · Fast" },
        { id: "gpt-page-two", label: "GPT Page Two", defaultServiceTier: "priority" },
      ],
    });
  });

  // A Codex that is still starting answers nothing the first time it is asked
  // for its catalog. One refusal must not move the engine onto the static list.
  it("asks the app-server for its catalog once more before the static list takes over", async () => {
    chmodSync(FAKE_CLI, 0o755);
    const home = scratchHome({});
    const state = join(home, "catalog-calls");
    const catalog = await readCodexModelCatalog(
      { HOME: home, PATH: process.env.PATH, FAKE_CODEX_CATALOG_FAILURES: "1", FAKE_CODEX_STATE: state },
      fetch,
      FAKE_CLI,
    );

    expect(catalog).toEqual({
      default: "gpt-fake-default",
      options: [
        { id: "gpt-fake-default", label: "GPT Fake Default" },
        { id: "gpt-page-two", label: "GPT Page Two" },
      ],
    });
    expect(readFileSync(state, "utf8"), "one failed read, then the one that answered").toBe("2");
  });

  it("appends the configured local model and cached catalog slugs as custom", async () => {
    const home = scratchHome({
      "config.toml": `
model_provider = "omlx"
model = "Demo-Taggable-Chat:reasoning"

[model_providers.omlx]
name = "oMLX"
base_url = "http://127.0.0.1:9/v1"
`,
      "omlx.config.toml": `
model_provider = "omlx"
model = "Demo-5.2-compact"
`,
      "model-catalogs/omlx-models.json": JSON.stringify({
        models: [{ slug: "Demo-5.2-compact", display_name: "Demo-5.2-compact (oMLX)" }],
      }),
    });

    const catalog = await readCodexModelCatalog({ HOME: home }, async () => {
      throw new Error("live probe should not be required");
    });

    expect(catalog.default).toBe(encodeCodexSelection("omlx", "Demo-Taggable-Chat:reasoning"));
    expect(catalog.options.slice(0, STATIC_CODEX_MODELS.options.length)).toEqual(STATIC_CODEX_MODELS.options);
    expect(catalog.options.filter((option) => option.custom).map((option) => option.id)).toEqual([
      encodeCodexSelection("omlx", "Demo-Taggable-Chat:reasoning"),
      encodeCodexSelection("omlx", "Demo-5.2-compact"),
    ]);
    expect(catalog.options.find((option) => option.id.endsWith("Demo-5.2-compact"))?.label).toBe("Demo-5.2-compact (oMLX)");
  });

  it("keeps an official-looking model slug bound to its configured local provider", async () => {
    const home = scratchHome({
      "config.toml": `
model_provider = "omlx"
model = "gpt-5.4"

[model_providers.omlx]
name = "oMLX"
`,
    });

    const catalog = await readCodexModelCatalog({ HOME: home });
    const local = encodeCodexSelection("omlx", "gpt-5.4");

    expect(catalog.default).toBe(local);
    expect(catalog.options).toContainEqual({
      id: local,
      label: "gpt-5.4 (oMLX)",
      custom: true,
    });
    expect(decodeCodexSelection(catalog.default)).toEqual({
      model: "gpt-5.4",
      modelProvider: "omlx",
    });
  });

  it("honors CODEX_HOME over HOME and merges live /v1/models", async () => {
    const ignored = scratchHome({
      "config.toml": `model_provider = "omlx"\nmodel = "ignored"\n`,
    });
    const parent = mkdtempSync(join(tmpdir(), "demo-codex-home-"));
    scratchDirs.push(parent);
    const codexHome = join(parent, "codex");
    mkdirSync(codexHome, { recursive: true });
    writeFileSync(
      join(codexHome, "config.toml"),
      `
model_provider = "unsloth_api"
model = "unsloth/gemma-4-26B-A4B-it-GGUF"

[model_providers.unsloth_api]
name = "Unsloth Studio"
base_url = "http://127.0.0.1:8888/v1"
env_key = "UNSLOTH_STUDIO_AUTH_TOKEN"
`,
    );

    const redirects: RequestInit["redirect"][] = [];
    const catalog = await readCodexModelCatalog(
      { HOME: ignored, CODEX_HOME: codexHome, UNSLOTH_STUDIO_AUTH_TOKEN: "sk-test" },
      async (url, init) => {
        expect(String(url)).toBe("http://127.0.0.1:8888/v1/models");
        redirects.push(init?.redirect);
        expect((init as RequestInit | undefined)?.headers).toMatchObject({ Authorization: "Bearer sk-test" });
        return new Response(JSON.stringify({ data: [{ id: "unsloth/extra-live" }, { id: "bad id" }] }), { status: 200 });
      },
    );

    expect(redirects).toEqual(["error"]);
    expect(catalog.options.map((option) => option.id)).toContain(
      encodeCodexSelection("unsloth_api", "unsloth/gemma-4-26B-A4B-it-GGUF"),
    );
    expect(catalog.options.map((option) => option.id)).toContain(encodeCodexSelection("unsloth_api", "unsloth/extra-live"));
    expect(catalog.options.map((option) => option.id)).not.toContain(encodeCodexSelection("omlx", "ignored"));
  });

  it("refuses a relative CODEX_HOME instead of falling back to ~/.codex", async () => {
    const home = scratchHome({
      "config.toml": `
model_provider = "omlx"
model = "leaked-default"

[model_providers.omlx]
name = "oMLX"
base_url = "http://127.0.0.1:9/v1"
`,
    });

    const catalog = await readCodexModelCatalog({ HOME: home, CODEX_HOME: "relative-codex" });

    expect(catalog.default).toBe(STATIC_CODEX_MODELS.default);
    expect(catalog.options.map((option) => option.id)).not.toContain(
      encodeCodexSelection("omlx", "leaked-default"),
    );
  });

  it("refuses a relative user home just like the identity lookup", async () => {
    // Windows cannot express a relative path across different drives.
    const home = scratchHome({
      "config.toml": 'model_provider = "omlx"\nmodel = "relative-home-model"\n[model_providers.omlx]\nname = "Fixture"\nbase_url = "http://127.0.0.1:9/v1"\n',
    }, process.cwd());
    const relativeHome = relative(process.cwd(), home);
    expect(isAbsolute(relativeHome)).toBe(false);
    const catalog = await readCodexModelCatalog({ HOME: relativeHome, USERPROFILE: relativeHome });
    expect(catalog.options.map((option) => option.id)).not.toContain(
      encodeCodexSelection("omlx", "relative-home-model"),
    );
  });

  it("writes an unlisted model of the built-in cloud provider as a bare id", async () => {
    const home = scratchHome({
      "config.toml": `
model_provider = "openai"
model = "gpt-unlisted-demo"

[model_providers.azure]
name = "Azure demo"
base_url = "https://cloud.example/v1"
`,
      "azure.config.toml": `
model_provider = "azure"
model = "demo-azure-chat"
`,
    });

    const catalog = await readCodexModelCatalog({ HOME: home }, async () => {
      throw new Error("live probe should not be required");
    });

    const bare = catalog.options.find((option) => option.id === "gpt-unlisted-demo");
    const azure = catalog.options.find((option) => option.id === encodeCodexSelection("azure", "demo-azure-chat"));
    expect(catalog.default).toBe("gpt-unlisted-demo");
    expect(bare).toMatchObject({ id: "gpt-unlisted-demo", custom: true });
    expect(catalog.options.some((option) => option.id === encodeCodexSelection("openai", "gpt-unlisted-demo"))).toBe(false);
    expect(azure).toMatchObject({ id: encodeCodexSelection("azure", "demo-azure-chat"), custom: true });
    expect(isComputerModel(bare!)).toBe(false);
    expect(isComputerModel(azure!)).toBe(false);
    expect(decodeCodexSelection(catalog.default)).toEqual({
      model: "gpt-unlisted-demo",
      modelProvider: OFFICIAL_CODEX_PROVIDER,
      serviceTier: "standard",
    });
    expect(decodeCodexSelection(azure!.id)).toEqual({
      model: "demo-azure-chat",
      modelProvider: "azure",
    });
  });

  it("ignores invalid slugs and a default that is not in the catalog", async () => {
    const home = scratchHome({
      "config.toml": `
model_provider = "nope!"
model = "not installed"

[model_providers.omlx]
name = "oMLX"
`,
    });
    const catalog = await readCodexModelCatalog({ HOME: home });
    expect(catalog.default).toBe("gpt-5.6-sol");
    expect(catalog.options.every((option) => !option.custom)).toBe(true);
  });
});

describe("CodexDriver catalog", () => {
  it("loads the config catalog when the instance is created", async () => {
    chmodSync(FAKE_CLI, 0o755);
    const home = scratchHome({
      "config.toml": `
model_provider = "omlx"
model = "Demo-Compact-Chat"

[model_providers.omlx]
name = "oMLX"
`,
    });
    const instance = await CodexDriver.create({
      instanceId: "codex-catalog",
      displayName: "Codex",
      environment: { HOME: home, USERPROFILE: home },
      enabled: true,
      config: { ...CodexDriver.defaultConfig(), cli: FAKE_CLI },
    });
    try {
      expect(instance.models.options.some((option) => option.id === "omlx::Demo-Compact-Chat" && option.custom)).toBe(true);
      expect(instance.refreshModels).toEqual(expect.any(Function));
    } finally {
      await instance.dispose();
    }
  });
});
