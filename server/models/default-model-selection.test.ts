import { readFileSync } from "node:fs";
import { transpileTs } from "../testing/transpile.ts";
import { describe, expect, it, vi } from "vitest";

import type { EngineAccess, ModelCatalog, ModelSelection, ProviderSnapshot } from "../contracts.ts";
import { autoNewBotSelection, instancesForPerson, localOnlyEngine, memberNewBotSelection, readyToRun, selectDefaultModelSelection, starredModelSelections, withInstanceConfig, withNewBotEffort, type SelectableInstance } from "./default-model-selection.ts";
import { ManagedDesktopPolicy } from "../managed-policy.ts";
import { createDefaultSelection } from "../index-leaves/defaultSelection.ts";

const codex = {
  instanceId: "codex",
  driverKind: "codex",
  snapshot: { state: "available", authenticated: true } satisfies ProviderSnapshot,
  models: {
    default: "codex-default",
    options: [{ id: "codex-default", label: "Default" }, { id: "selected-model", label: "Selected" }],
  } satisfies ModelCatalog,
  capabilities: { effortLevels: ["low", "high"] as const },
};
const claude = {
  instanceId: "claude",
  driverKind: "claudeAgent",
  snapshot: { state: "available", authenticated: true } satisfies ProviderSnapshot,
  models: { default: "claude-default", options: [{ id: "claude-default", label: "Claude" }] },
};

describe("new bot default model selection", () => {
  it("accepts a configured API-key provider", () => {
    const instance = { ...codex, instanceId: "mistral", driverKind: "mistral", access: "api" as const };
    const preferred = { instanceId: "mistral", model: "selected-model" };
    expect(selectDefaultModelSelection([instance], preferred)).toEqual(preferred);
  });
  it("keeps a saved custom endpoint even when its account sign-in is false", () => {
    const instance = { ...codex, access: "custom" as const, snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot };
    const preferred = { instanceId: "codex", model: "selected-model" };
    expect(selectDefaultModelSelection([claude, instance], preferred)).toEqual(preferred);
  });
  it("preserves an intentional variant for ACP validation, including variants absent from the preview catalog", () => {
    const preferred = { instanceId: "codex", model: "selected-model", variant: "default" };
    expect(selectDefaultModelSelection([{ ...codex, capabilities: { modelVariants: true } }], preferred))
      .toEqual(preferred);
    expect(selectDefaultModelSelection([codex], preferred)).toEqual({ instanceId: "", model: "" });
    expect(preferred.variant).toBe("default");
  });
  it.each(["low", "high"] as const)("honors the configured provider, model, and supported %s effort ahead of the Claude preference", (effort) => {
    const preferred = { instanceId: "codex", model: "selected-model", effort };
    const selection = selectDefaultModelSelection([claude, codex], preferred);
    expect(selection).toEqual(preferred);
    expect(selection).not.toBe(preferred);
  });

  it.each([
    { label: "missing capabilities", capabilities: undefined },
    { label: "no effort control", capabilities: {} },
    { label: "empty effort list", capabilities: { effortLevels: [] } },
    { label: "changed effort support", capabilities: { effortLevels: ["low"] as const } },
  ])("omits stale effort for $label without changing the provider, model, or saved preference", ({ capabilities }) => {
    const preferred = { instanceId: "codex", model: "selected-model", effort: "high" as const };
    const selection = selectDefaultModelSelection([
      { ...claude, capabilities: { effortLevels: ["high"] } },
      { ...codex, capabilities },
    ], preferred);
    expect(selection).toEqual({ instanceId: "codex", model: "selected-model" });
    expect(selection).not.toHaveProperty("effort");
    expect(preferred.effort).toBe("high");
  });

  it("accepts the provider default even when it is not repeated in its options", () => {
    expect(selectDefaultModelSelection(
      [{ ...codex, models: { default: "codex-default", options: [] } }],
      { instanceId: "codex", model: "codex-default" },
    )).toEqual({ instanceId: "codex", model: "codex-default" });
  });

  it.each([
    { label: "missing provider", instances: [claude] },
    { label: "unavailable provider", instances: [claude, { ...codex, snapshot: { state: "unavailable" as const } }] },
    { label: "signed-out provider", instances: [claude, { ...codex, snapshot: { state: "available" as const, authenticated: false } }] },
    { label: "disabled provider", instances: [claude, { ...codex, enabled: false }] },
    { label: "removed model", instances: [claude, { ...codex, models: { default: "new-model", options: [] } }] },
  ])("returns setup for a saved $label without changing provider", ({ instances }) => {
    expect(selectDefaultModelSelection(instances, { instanceId: "codex", model: "selected-model" }))
      .toEqual({ instanceId: "", model: "" });
  });

  describe("a saved model its vendor shut down", () => {
    const openai = (...ids: string[]) => ({
      ...codex, instanceId: "openai", driverKind: "openai-compat",
      models: { default: ids[0]!, options: ids.map((id) => ({ id, label: id })) },
    });
    const context = { replacement: (model: string) => model === "gpt-5" ? "gpt-6.2-sol" : null };
    const saved = { instanceId: "openai", model: "gpt-5", effort: "high" as const };

    it("gives new bots the replacement the vendor names, on the same provider", () => {
      expect(selectDefaultModelSelection([claude, openai("gpt-6.1-terra", "gpt-6.2-sol")], saved, context))
        .toEqual({ ...saved, model: "gpt-6.2-sol" });
      expect(saved.model).toBe("gpt-5");
    });

    it("stays on the saved model where the provider still lists it", () => {
      expect(selectDefaultModelSelection([openai("gpt-6.2-sol", "gpt-5")], saved, context)).toEqual(saved);
    });

    it("sends new bots to setup where the provider does not have the replacement either", () => {
      expect(selectDefaultModelSelection([claude, openai("gpt-6.1-terra")], saved, context)).toEqual({ instanceId: "", model: "" });
    });
  });

  it("keeps the existing Claude preference when no default was saved", () => {
    expect(selectDefaultModelSelection([codex, claude])).toEqual({ instanceId: "claude", model: "claude-default" });
    expect(selectDefaultModelSelection([codex])).toEqual({ instanceId: "codex", model: "codex-default" });
    expect(selectDefaultModelSelection([])).toEqual({ instanceId: "", model: "" });
  });

  it("treats a fully empty saved default as unset, but keeps incomplete choices intentional", () => {
    expect(selectDefaultModelSelection([codex], { instanceId: "", model: "" }))
      .toEqual({ instanceId: "codex", model: "codex-default" });
    for (const preferred of [{ instanceId: "codex", model: "" }, { instanceId: "", model: "selected-model" }]) {
      expect(selectDefaultModelSelection([claude, codex], preferred)).toEqual({ instanceId: "", model: "" });
    }
  });

  it("skips empty model catalogs instead of choosing an unusable preferred provider", () => {
    const empty = { ...claude, models: { default: "", options: [] } };
    expect(selectDefaultModelSelection([empty, codex])).toEqual({ instanceId: "codex", model: "codex-default" });
    expect(selectDefaultModelSelection([empty])).toEqual({ instanceId: "", model: "" });
    expect(selectDefaultModelSelection([{ ...empty, models: { default: " ", options: [{ id: "", label: "Empty" }] } }]))
      .toEqual({ instanceId: "", model: "" });
  });

  it("uses the first nonempty model when a configured catalog has no default", () => {
    const models = { default: "", options: [{ id: "", label: "Empty" }, { id: " ", label: "Blank" }, { id: "usable-model", label: "Usable" }] };
    expect(selectDefaultModelSelection([{ ...claude, models }, codex]))
      .toEqual({ instanceId: "claude", model: "usable-model" });
    expect(selectDefaultModelSelection([{ ...codex, models: { default: "catalog-default", options: [] } }]))
      .toEqual({ instanceId: "codex", model: "catalog-default" });
  });

  it.each([
    { configuredDefault: "", expected: "cloud-first" },
    { configuredDefault: "local-demo", expected: "cloud-first" },
    { configuredDefault: "cloud-second", expected: "cloud-second" },
    { configuredDefault: "unlisted-default", expected: "unlisted-default" },
  ])("selects an automatic model from a mixed catalog with default '$configuredDefault'", ({ configuredDefault, expected }) => {
    const models: ModelCatalog = {
      default: configuredDefault,
      options: [
        { id: "local-demo", label: "Local", local: true },
        { id: "cloud-first", label: "Cloud first" },
        { id: "cloud-second", label: "Cloud second", local: false },
      ],
    };
    const instance = { ...claude, models };
    expect(selectDefaultModelSelection([instance, codex])).toEqual({ instanceId: "claude", model: expected });
    const preferred = { instanceId: "claude", model: "local-demo" };
    expect(selectDefaultModelSelection([instance, codex], preferred)).toEqual(preferred);
  });

  it("never automatically chooses a disabled engine, even for signed-out setup", () => {
    const disabled = { ...claude, enabled: false };
    expect(readyToRun(disabled)).toBe(false);
    expect(selectDefaultModelSelection([disabled, codex])).toEqual({ instanceId: "codex", model: "codex-default" });
    expect(selectDefaultModelSelection([disabled])).toEqual({ instanceId: "", model: "" });
    const signedOutCodex = { ...codex, snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot };
    expect(selectDefaultModelSelection([disabled, signedOutCodex])).toEqual({ instanceId: "codex", model: "codex-default" });
  });

  // One rule for every server, enrolled or not: an engine that can run a turn
  // now wins (Claude first), then any available one. A bot moved off a
  // removed engine gets exactly this choice too (computer-engine-removal.ts).
  it("prefers an engine that can run a turn now over a signed-out Claude", () => {
    const signedOut = { ...claude, snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot };
    expect(selectDefaultModelSelection([signedOut, codex])).toEqual({ instanceId: "codex", model: "codex-default" });
    expect(selectDefaultModelSelection([codex, signedOut])).toEqual({ instanceId: "codex", model: "codex-default" });
    // Nothing can run yet: the first available engine, Claude first.
    const codexOut = { ...codex, snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot };
    expect(selectDefaultModelSelection([codexOut, signedOut])).toEqual({ instanceId: "claude", model: "claude-default" });
    // A custom endpoint brings its own credential, so its sign-in does not count.
    const custom = { ...codexOut, instanceId: "router", access: "custom" as const };
    expect(selectDefaultModelSelection([signedOut, custom])).toEqual({ instanceId: "router", model: "codex-default" });
  });

  // D-20261119-027: a server on this network (Another server) is never the
  // automatic default; a hand pick of its model still runs. Its rows carry the
  // on-this-network mark, not the one for a model of this computer.
  it("never automatically chooses a local-only server, and keeps a hand pick", () => {
    const localServer = {
      instanceId: "compat-demo",
      driverKind: "openai-compat",
      snapshot: { state: "available", authenticated: true } satisfies ProviderSnapshot,
      models: {
        default: "demo-large",
        options: [
          { id: "demo-large", label: "Demo Large", localNetwork: true },
          { id: "demo-fast", label: "Demo Fast", localNetwork: true },
        ],
      } satisfies ModelCatalog,
    };
    expect(localOnlyEngine(localServer)).toBe(true);
    // A machine's own rows keep the same rule under their own mark.
    expect(localOnlyEngine({ ...localServer, models: {
      default: "host-a::qwen",
      options: [{ id: "host-a::qwen", label: "Qwen", local: true, custom: true }],
    } satisfies ModelCatalog })).toBe(true);
    // A solo server's own host id is the same kind of row: never the automatic default.
    expect(localOnlyEngine({ ...localServer, models: {
      default: "ownabc123::demo-chat",
      options: [{ id: "ownabc123::demo-chat", label: "Demo chat", local: true, custom: true }],
    } satisfies ModelCatalog })).toBe(true);
    expect(localOnlyEngine(claude)).toBe(false);
    expect(selectDefaultModelSelection([localServer])).toEqual({ instanceId: "", model: "" });
    expect(selectDefaultModelSelection([localServer, claude])).toEqual({ instanceId: "claude", model: "claude-default" });
    const signedOut = { ...claude, snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot };
    expect(selectDefaultModelSelection([signedOut, localServer])).toEqual({ instanceId: "claude", model: "claude-default" });
    expect(selectDefaultModelSelection([localServer, claude], { instanceId: "compat-demo", model: "demo-fast" }))
      .toEqual({ instanceId: "compat-demo", model: "demo-fast" });
  });

  it.each([{ local: true }, { localNetwork: true }])("skips a local default row on a mixed engine (%j)", (mark) => {
    const mixed = {
      ...claude,
      models: {
        default: "demo-local",
        options: [{ id: "demo-local", label: "Demo Local", ...mark }, ...claude.models.options],
      },
    };
    const manual = { instanceId: claude.instanceId, model: "demo-local" };
    expect(selectDefaultModelSelection([mixed])).toEqual({ instanceId: claude.instanceId, model: "claude-default" });
    expect(selectDefaultModelSelection([mixed], manual)).toEqual(manual);
  });
});

describe("new bot default model selection while enrolled in an organisation", () => {
  const signedOut = { ...claude, instanceId: "personal-claude", snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot };
  const companyClaude = { ...claude, instanceId: "company.fixture.anthropic", models: { default: "company-claude", options: [{ id: "company-claude", label: "Company" }] } };
  const companyRouter = {
    instanceId: "company.fixture.openrouter", driverKind: "openai-compat",
    snapshot: { state: "available", authenticated: true } satisfies ProviderSnapshot,
    models: { default: "company/router", options: [{ id: "company/router", label: "Router" }] },
  };
  const company = (instanceId: string) => instanceId.startsWith("company.");

  it("picks a Company model that can run over an installed but signed-out personal Claude", () => {
    expect(selectDefaultModelSelection([signedOut, companyClaude], undefined, { company }))
      .toEqual({ instanceId: "company.fixture.anthropic", model: "company-claude" });
    // Claude first among Company models, whatever order they are listed in.
    expect(selectDefaultModelSelection([signedOut, companyRouter, companyClaude], undefined, { company }))
      .toEqual({ instanceId: "company.fixture.anthropic", model: "company-claude" });
    expect(selectDefaultModelSelection([signedOut, companyRouter], undefined, { company }))
      .toEqual({ instanceId: "company.fixture.openrouter", model: "company/router" });
  });

  it("keeps a signed-in personal engine, so billing stays the person's choice", () => {
    expect(selectDefaultModelSelection([companyClaude, claude], undefined, { company }))
      .toEqual({ instanceId: "claude", model: "claude-default" });
    expect(selectDefaultModelSelection([signedOut, companyClaude, codex], undefined, { company }))
      .toEqual({ instanceId: "codex", model: "codex-default" });
  });

  it("falls back to today's choice when nothing can run yet", () => {
    const companyMissingCli = { ...companyClaude, snapshot: { state: "unavailable", reason: "claude CLI not found" } satisfies ProviderSnapshot };
    expect(selectDefaultModelSelection([signedOut, companyMissingCli], undefined, { company }))
      .toEqual({ instanceId: "personal-claude", model: "claude-default" });
  });

  it("is the same choice as without an enrolment when no Company model exists", () => {
    for (const instances of [[signedOut, codex], [codex, signedOut], [codex], [signedOut], []]) {
      expect(selectDefaultModelSelection(instances, undefined, {})).toEqual(selectDefaultModelSelection(instances));
      expect(selectDefaultModelSelection(instances, undefined, { company, refusal: () => undefined })).toEqual(selectDefaultModelSelection(instances));
    }
    expect(selectDefaultModelSelection([codex, signedOut], undefined, { company })).toEqual({ instanceId: "codex", model: "codex-default" });
  });

  it("never picks an engine the organisation's policy refuses", () => {
    // companyModelsOnly: every personal instance is refused.
    const companyOnly = (instance: { instanceId: string }) => company(instance.instanceId) ? undefined : "Fixture Company allows only company models on this computer.";
    expect(selectDefaultModelSelection([claude, codex, companyRouter], undefined, { company, refusal: companyOnly }))
      .toEqual({ instanceId: "company.fixture.openrouter", model: "company/router" });
    expect(selectDefaultModelSelection([claude, codex], undefined, { company, refusal: companyOnly }))
      .toEqual({ instanceId: "", model: "" });
    // An allow-list without Claude skips Claude, personal or Company.
    const noClaude = (instance: { driverKind: string }) => instance.driverKind === "claudeAgent" ? "Fixture Company does not allow the Claude engine on this computer." : undefined;
    expect(selectDefaultModelSelection([claude, companyClaude, companyRouter], undefined, { company, refusal: noClaude }))
      .toEqual({ instanceId: "company.fixture.openrouter", model: "company/router" });
    // A saved choice the organisation refuses sends new bots to setup, never elsewhere.
    expect(selectDefaultModelSelection([claude, companyRouter], { instanceId: "claude", model: "claude-default" }, { company, refusal: companyOnly }))
      .toEqual({ instanceId: "", model: "" });
  });
});

// The server's own wiring, not a copy: run index.ts's actual defaultSelection
// and policyModelRefusal against a synthetic registry, enrolment and policy.
describe("new bot default model selection wiring in index.ts", () => {
  // Windows checkouts may use CRLF; match on normalised line endings.
  const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const extract = (signature: string) => {
    const start = source.indexOf(`\n${signature}`), end = source.indexOf("\n}\n", start);
    expect(start).toBeGreaterThan(0); expect(end).toBeGreaterThan(start);
    return source.slice(start + 1, end + 2);
  };
  // defaultSelection itself moved to index-leaves/ in the index.ts split
  // (#1388, #2331); its host bindings come from index.ts below.
  const code = transpileTs(`${extract("function policyModelRefusal(")}\n${extract("function selectableInstances<")}`);
  const companyRouter = {
    instanceId: "company.fixture.openrouter", driverKind: "openai-compat",
    snapshot: { state: "available", authenticated: true } satisfies ProviderSnapshot,
    models: { default: "company/router", options: [{ id: "company/router", label: "Router" }] },
  };
  const companyClaude = { ...claude, instanceId: "company.fixture.anthropic", models: { default: "company-claude", options: [{ id: "company-claude", label: "Company" }] } };
  const signedOut = { ...claude, snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot };
  function server(instances: unknown[], { enrolled = false, companyModelsOnly = false, saved, configs = {} }: { enrolled?: boolean; companyModelsOnly?: boolean; saved?: ModelSelection; configs?: Record<string, { enabled?: boolean; access?: EngineAccess; config?: { url?: string } }> } = {}) {
    const managedPolicy = new ManagedDesktopPolicy();
    if (companyModelsOnly) managedPolicy.apply({ organizationId: "11111111-1111-4111-8111-111111111111", organizationName: "Fixture Company", expiresAt: Date.now() + 60_000,
      version: 1, companyModelsOnly: true, allowedEngines: "all", mcp: { allowCustom: true, allowlist: [] },
      computers: { thisComputer: true, localVm: true, box: true, vps: true }, remoteAccess: true });
    const managedDesktop = { owns: (instanceId: string) => enrolled && instanceId.startsWith("company.") };
    const describe = vi.fn(async () => instances);
    const { policyModelRefusal, selectableInstances } = new Function("managedDesktop", "managedPolicy", "BUILT_IN_DRIVERS", "providerConfigs", "withInstanceConfig",
      `${code}; return { policyModelRefusal, selectableInstances };`)(managedDesktop, managedPolicy,
      [{ driverKind: "claudeAgent", metadata: { displayName: "Claude" } }], () => configs, withInstanceConfig);
    const host = { hostedModels: undefined, cfg: { defaultModelSelection: saved }, registry: { describe }, managedDesktop, policyModelRefusal, selectableInstances, providerConfigs: () => configs,
      // the organization's engine allow-list (orgEngineAllowRefusal, org policy) and its hidden
      // providers (orgEngineHiddenRefusal) have their own tests; here every engine is allowed
      orgEngineAllowRefusal: () => undefined, orgEngineHiddenRefusal: () => undefined };
    const defaultSelection = createDefaultSelection(() => host) as (saved?: ModelSelection | null, instances?: readonly SelectableInstance[]) => Promise<ModelSelection>;
    return { defaultSelection, describe, close: () => managedPolicy.close() };
  }

  it("honors a disabled configured provider in both automatic and saved selection", async () => {
    const fixture = server([claude, codex], { configs: { claude: { enabled: false } } });
    await expect(fixture.defaultSelection()).resolves.toEqual({ instanceId: "codex", model: "codex-default" });
    await expect(fixture.defaultSelection({ instanceId: "claude", model: "claude-default" })).resolves.toEqual({ instanceId: "", model: "" });
    fixture.close();
  });

  it("uses configured custom credentials instead of an unrelated account's sign-in state", async () => {
    const fixture = server([signedOut], { configs: { claude: { access: "custom" } } });
    await expect(fixture.defaultSelection({ instanceId: "claude", model: "claude-default" })).resolves.toEqual({ instanceId: "claude", model: "claude-default" });
    fixture.close();
  });

  it("uses a supplied inventory without probing the provider a second time", async () => {
    const fixture = server([claude]);
    await expect(fixture.defaultSelection(null, [codex])).resolves.toEqual({ instanceId: "codex", model: "codex-default" });
    expect(fixture.describe).not.toHaveBeenCalled();
    fixture.close();
  });

  it("passes the enrolment into the choice, and is the plain choice without one", async () => {
    // Not enrolled, the Company id is an ordinary engine that can run.
    const notEnrolled = server([signedOut, companyClaude]);
    await expect(notEnrolled.defaultSelection()).resolves.toEqual({ instanceId: "company.fixture.anthropic", model: "company-claude" });
    const nothingReady = server([signedOut]);
    await expect(nothingReady.defaultSelection()).resolves.toEqual({ instanceId: "claude", model: "claude-default" });
    const enrolled = server([signedOut, companyClaude], { enrolled: true });
    await expect(enrolled.defaultSelection()).resolves.toEqual({ instanceId: "company.fixture.anthropic", model: "company-claude" });
  });

  it("leaves the saved default out only when asked, for a bot moved off a removed engine", async () => {
    const saved = server([claude, codex], { saved: { instanceId: "computer", model: "claude-fable-5" } });
    await expect(saved.defaultSelection()).resolves.toEqual({ instanceId: "", model: "" });
    await expect(saved.defaultSelection(null)).resolves.toEqual({ instanceId: "claude", model: "claude-default" });
    saved.close();
  });

  it("moves a new bot off a model OpenAI shut down only at OpenAI's own address", async () => {
    const openai = {
      ...codex, instanceId: "openai", driverKind: "openai-compat",
      models: { default: "gpt-6.2-sol", options: [{ id: "gpt-6.2-sol", label: "sol" }, { id: "gpt-6.1-terra", label: "terra" }] },
    };
    const saved = { instanceId: "openai", model: "gpt-5" };
    const own = server([openai], { configs: { openai: { config: { url: "https://api.openai.com/v1" } } } });
    await expect(own.defaultSelection(saved)).resolves.toEqual({ instanceId: "openai", model: "gpt-6.2-sol" });
    own.close();
    const gateway = server([openai], { configs: { openai: { config: { url: "https://llm.example.test/v1" } } } });
    await expect(gateway.defaultSelection(saved)).resolves.toEqual({ instanceId: "", model: "" });
    gateway.close();
  });

  it("passes the organisation's policy into the choice", async () => {
    const policy = server([claude, companyRouter], { enrolled: true, companyModelsOnly: true });
    await expect(policy.defaultSelection()).resolves.toEqual({ instanceId: "company.fixture.openrouter", model: "company/router" });
    const saved = server([claude, companyRouter], { enrolled: true, companyModelsOnly: true, saved: { instanceId: "claude", model: "claude-default" } });
    await expect(saved.defaultSelection()).resolves.toEqual({ instanceId: "", model: "" });
    policy.close(); saved.close();
  });
});

describe("new bot effort default", () => {
  const selection: ModelSelection = { instanceId: "codex", model: "codex-default" };

  it("adds the workspace effort when the engine offers it", () => {
    expect(withNewBotEffort(selection, "high", ["low", "high"])).toEqual({ ...selection, effort: "high" });
  });

  it("keeps the caller's explicit effort or model variant", () => {
    expect(withNewBotEffort({ ...selection, effort: "low" }, "high", ["low", "high"])).toEqual({ ...selection, effort: "low" });
    const variant = { instanceId: "opencodeGo", model: "provider/model", variant: "minimal" };
    expect(withNewBotEffort(variant, "high", ["high"])).toEqual(variant);
  });

  it("sends no level when none is configured or the engine does not offer it", () => {
    expect(withNewBotEffort(selection, undefined, ["high"])).toEqual(selection);
    expect(withNewBotEffort(selection, "max", ["low", "high"])).toEqual(selection);
    expect(withNewBotEffort(selection, "high", undefined)).toEqual(selection);
  });
});

describe("a brand-new bot starts on Auto", () => {
  it("rides Auto on the resolved engine and model, keeping the concrete pick as the fallback", () => {
    expect(autoNewBotSelection({ instanceId: "claude", model: "claude-sonnet-5" }))
      .toEqual({ instanceId: "claude", model: "claude-sonnet-5", auto: true });
    // The base effort and variant stay on the fallback model.
    expect(autoNewBotSelection({ instanceId: "codex", model: "codex-default", effort: "high" }))
      .toEqual({ instanceId: "codex", model: "codex-default", effort: "high", auto: true });
  });

  it("leaves an unset selection alone: there is no engine for Auto to ride yet", () => {
    expect(autoNewBotSelection({ instanceId: "", model: "" })).toEqual({ instanceId: "", model: "" });
  });

  it("is idempotent on a selection that is already Auto", () => {
    expect(autoNewBotSelection({ instanceId: "claude", model: "claude-sonnet-5", auto: true }))
      .toEqual({ instanceId: "claude", model: "claude-sonnet-5", auto: true });
  });
});

describe("an organization member's new bot model (#1060)", () => {
  it("starts on the organization's default for new bots", () => {
    const organization = { instanceId: "codex", model: "selected-model", effort: "high" as const };
    expect(memberNewBotSelection([claude, codex], { organization, server: { instanceId: "claude", model: "claude-default" } }))
      .toEqual(organization);
  });
  it("falls back to the server's default when the organization's cannot run here", () => {
    const organization = { instanceId: "gone", model: "x" };
    expect(memberNewBotSelection([claude, codex], { organization, server: { instanceId: "codex", model: "codex-default" } }))
      .toEqual({ instanceId: "codex", model: "codex-default" });
  });
  it("never leaves the bot without an engine while one can run: Auto on it", () => {
    const signedOutCodex = { ...codex, snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot };
    expect(memberNewBotSelection([signedOutCodex, claude], { organization: { instanceId: "codex", model: "codex-default" } }))
      .toEqual({ instanceId: "claude", model: "claude-default", auto: true });
  });
  it("skips a default the organization's policy refuses", () => {
    const refusal = (instance: SelectableInstance) => instance.instanceId === "codex" ? "not allowed" : undefined;
    expect(memberNewBotSelection([claude, codex], { organization: { instanceId: "codex", model: "codex-default" } }, { refusal }))
      .toEqual({ instanceId: "claude", model: "claude-default", auto: true });
  });
  it("is empty only when no engine is available", () => {
    expect(memberNewBotSelection([], { organization: { instanceId: "codex", model: "codex-default" } })).toEqual({ instanceId: "", model: "" });
  });
});

describe("POST /api/bots for an organization member (#1060)", () => {
  it("resolves the member's model through the organization's default, not the bare server default", () => {
    const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    // 062d7c42e extracted the route; #1383 moved POST /api/bots into bots-core-create.ts.
    const routes = readFileSync(new URL("../routes/bots-core-create.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(source).toMatch(/createBotsCoreRoutes\(\{[\s\S]*?\n  memberDefaultSelection,/);
    const route = routes.slice(routes.indexOf('if (method === "POST" && path === "/api/bots") {'));
    expect(route.slice(0, route.indexOf("store.createBot("))).toContain("memberCreate ? await memberDefaultSelection(sessionPrincipal(auth)) : await defaultSelection()");
    // the helper moved to index-leaves/ in the index.ts split (#1388, #2331)
    const leaf = readFileSync(new URL("../index-leaves/memberDefaultSelection.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const helper = leaf.slice(leaf.indexOf("async function memberDefaultSelection("));
    expect(helper.slice(0, helper.indexOf("\n}\n"))).toContain("cfg.newBotDefaults?.profile.modelSelection");
  });
});

describe("a member's own model first (#1074)", () => {
  it("starts on the first model the person starred that runs here, before the organization's", () => {
    const person = starredModelSelections(JSON.stringify([["gone", "x"], ["codex", "selected-model"], ["claude", "claude-default"]]));
    expect(memberNewBotSelection([claude, codex], { person, organization: { instanceId: "claude", model: "claude-default" } }))
      .toEqual({ instanceId: "codex", model: "selected-model" });
  });
  it("falls back to the organization's default when none of the person's runs here", () => {
    const person = starredModelSelections(JSON.stringify([["gone", "x"]]));
    expect(memberNewBotSelection([claude, codex], { person, organization: { instanceId: "claude", model: "claude-default" } }))
      .toEqual({ instanceId: "claude", model: "claude-default" });
  });
  it("reads only well-formed starred models", () => {
    expect(starredModelSelections("not json")).toEqual([]);
    expect(starredModelSelections(JSON.stringify([["codex"], ["", "m"], [1, 2], ["codex", "m"]]))).toEqual([{ instanceId: "codex", model: "m" }]);
  });
  it("reads the person's starred models for a member's new bot", () => {
    // index-leaves/ since the index.ts split (#1388, #2331)
    const leaf = readFileSync(new URL("../index-leaves/memberDefaultSelection.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const helper = leaf.slice(leaf.indexOf("async function memberDefaultSelection("));
    expect(helper.indexOf("async function memberDefaultSelection(")).toBe(0);
    expect(helper.slice(0, helper.indexOf("\n}\n"))).toContain('preferences["sagax.modelFavorites.v1"]');
  });
});

describe("#1445 a member's new bot starts on an engine that member can run", () => {
  const grok = {
    instanceId: "grok",
    driverKind: "grokAgent",
    snapshot: { state: "available", authenticated: false } satisfies ProviderSnapshot,
    models: { default: "grok-default", options: [{ id: "grok-default", label: "Grok" }] },
  };
  const grokOnly = (instance: SelectableInstance) => instance.instanceId === "grok";

  it("skips the organization's default on an engine the member cannot pay for", () => {
    const instances = instancesForPerson([claude, grok], grokOnly);
    const picked = memberNewBotSelection(instances, { organization: { instanceId: "claude", model: "claude-default" } });
    expect(picked).toEqual({ instanceId: "grok", model: "grok-default", auto: true });
  });

  it("never falls back on the server's own signed-in engine", () => {
    // without the member's view, Claude (the server's sign-in) wins first
    expect(memberNewBotSelection([claude, grok], {})).toMatchObject({ instanceId: "claude" });
    expect(memberNewBotSelection(instancesForPerson([claude, grok], grokOnly), {})).toMatchObject({ instanceId: "grok" });
  });

  it("keeps a starred model the member can run, even when the server's own sign-in is out", () => {
    const instances = instancesForPerson([claude, grok], grokOnly);
    expect(memberNewBotSelection(instances, { person: [{ instanceId: "claude", model: "claude-default" }, { instanceId: "grok", model: "grok-default" }] }))
      .toEqual({ instanceId: "grok", model: "grok-default" });
  });

  it("leaves the bot unset when nothing runs for the member", () => {
    expect(memberNewBotSelection(instancesForPerson([claude, grok], () => false), {})).toEqual({ instanceId: "", model: "" });
  });
});
