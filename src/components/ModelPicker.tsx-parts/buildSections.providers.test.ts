// #4329 (lot 3): the chat bar's model menu grouped by provider, from the
// one grouping (shared/model-provider.ts): who gives the models, never the
// tool that runs them. The accounts and engines of one provider are pooled:
// one model, one row, the others riding on it for "Runs with".
// (#2106 before it: several accounts of one sign-in folded to one section.)
import { describe, expect, it } from "vitest";
import { buildModelPickerSections, type ModelPickerSectionsInput } from "./buildSections";
import type { EngineLimit } from "../../../shared/limit-reset";
import { modelCascade } from "@/lib/model-menu";
import { setLocale } from "@/lib/i18n";
import type { InstanceInfo, ModelSelection } from "@/state/store";

setLocale("en");

const engine = (instanceId: string, driverKind: string, displayName: string, options: InstanceInfo["models"]["options"], extra: Partial<InstanceInfo> = {}): InstanceInfo => ({
  instanceId,
  displayName,
  driverKind,
  access: "subscription",
  snapshot: { state: "available", authenticated: true },
  models: { default: options[0]!.id, options },
  capabilities: { effortLevels: ["low", "medium", "high"] },
  ...extra,
} as InstanceInfo);

const claudeModels = [
  { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
  { id: "claude-opus-5", label: "Claude Opus 5" },
];
const claudeA = engine("claude-a", "claudeAgent", "Work", claudeModels);
const claudeB = engine("claude-b", "claudeAgent", "Personal", claudeModels);
const claudeApi = engine("claudeApi", "claudeAgent", "Anthropic", [{ id: "claude-sonnet-5", label: "Claude Sonnet 5" }], { access: "api" });
const codex = engine("codex", "codex", "Codex", [{ id: "gpt-5.6", label: "GPT-5.6" }]);
const chatgpt = engine("chatgpt", "codex", "ChatGPT plan", [{ id: "gpt-5.6", label: "GPT-5.6" }, { id: "gpt-6", label: "GPT-6" }]);
const grok = engine("grok", "grokAgent", "Grok", [{ id: "grok-4.7", label: "Grok 4.7" }]);
const pi = engine("pi", "piAgent", "pi", [
  { id: "anthropic/claude-opus-5", label: "Claude Opus 5", provider: "anthropic" },
  { id: "openai/gpt-5.6", label: "GPT-5.6" },
  { id: "mistral/mistral-large", label: "Mistral Large" },
], { access: "custom" });
const server = engine("srv-1", "openai-compat", "Home server", [{ id: "qwen3-coder", label: "Qwen3 Coder" }],
  { access: "custom", providerAccount: { provider: "openai", serverId: "home" } });
const local = (instance: InstanceInfo): InstanceInfo => ({ ...instance, models: { ...instance.models,
  options: [...instance.models.options, { id: "desk01::qwen", label: "Qwen", custom: true, local: true, anthropic: true }] } });

function input(selectable: InstanceInfo[], selection: ModelSelection, favoriteKeys: string[] = []): ModelPickerSectionsInput {
  const bot = { id: "bot-1", name: "Scout", threadId: "t1", modelSelection: selection };
  return {
    orgMode: false,
    accountModels: new Map(),
    selection,
    switches: {},
    autoOn: false,
    follows: undefined,
    selectedVariantLabel: undefined,
    fallback: undefined,
    instances: selectable,
    selectable,
    viewerLocal: false,
    autoPreview: null,
    autoRecord: null,
    profile: bot as ModelPickerSectionsInput["profile"],
    botModelInstance: selectable[0],
    botModelName: "",
    health: { orgMode: false, myEngines: null },
    myEngines: null,
    ranOnName: () => "",
    favoriteKeys,
  };
}
const keys = (sections: ReturnType<typeof buildModelPickerSections>["menuSections"]) => sections.map((section) => section.key);
const section = (sections: ReturnType<typeof buildModelPickerSections>["menuSections"], key: string) => sections.find((candidate) => candidate.key === key)!;

describe("the chat bar menu by provider (#4329)", () => {
  it("pools Claude's accounts and key under one Claude provider, one row per model, Favorites under Auto", () => {
    const { menuSections } = buildModelPickerSections(input([claudeA, claudeB, claudeApi], { instanceId: "claude-a", model: "claude-sonnet-5" }, ["claude-a\u0000claude-opus-5"]));
    expect(keys(menuSections)).toEqual(["top", "favorites", "anthropic"]);
    expect(menuSections[0]!.rows.some((row) => row.kind === "auto")).toBe(true);
    expect(menuSections[1]!.rows.map((row) => row.modelId)).toEqual(["claude-opus-5"]);
    const claude = section(menuSections, "anthropic");
    expect(claude.label).toBe("Claude");
    expect(claude.note).toBeUndefined();
    expect(claude.rows.map((row) => [row.instanceId, row.modelId])).toEqual([["claude-a", "claude-sonnet-5"], ["claude-a", "claude-opus-5"]]);
    expect(claude.rows[0]!.current).toBe(true);
    expect(claude.rows[0]!.alternatives?.map((row) => row.instanceId)).toEqual(["claude-b", "claudeApi"]);
  });

  // #7202: old Codex catalogs saved the built-in cloud provider prefix on the bot.
  it("checks the catalog row for a saved Codex model and keeps the follow row usable", () => {
    const modelId = "gpt-unlisted-demo";
    const instance = engine("codex-demo", "codex", "Codex", [{ id: modelId, label: "Demo model", custom: true }]);
    const saved = input([instance], { instanceId: instance.instanceId, model: `openai::${modelId}` });
    const { menuSections } = buildModelPickerSections({ ...saved, follows: false });
    expect(section(menuSections, "openai").rows).toEqual([
      expect.objectContaining({ modelId, current: true, unavailable: undefined }),
    ]);
    expect(section(menuSections, "top").rows.find((row) => row.kind === "follow")).toMatchObject({
      detail: "Demo model",
      warning: undefined,
    });
  });

  it("names OpenAI once for its two sign-ins, never Codex, and the xAI group by its label", () => {
    const { menuSections } = buildModelPickerSections(input([grok, chatgpt, codex], { instanceId: "grok", model: "grok-4.7" }));
    expect(keys(menuSections)).toEqual(["top", "openai", "xai"]);
    expect(menuSections.map((candidate) => candidate.label)).toEqual([undefined, "OpenAI", "SpaceXSI"]);
    expect(section(menuSections, "openai").rows.map((row) => row.modelId)).toEqual(["gpt-5.6", "gpt-6"]);
    const words = JSON.stringify(menuSections.map(({ label, note, rows }) => ({ label, note, rows: rows.map((row) => [row.label, row.detail]) })));
    expect(words).not.toMatch(/Codex|Claude Code|ChatGPT plan|Harness|API key/);
  });

  // M-20261209-024: independent Codex and ChatGPT sign-ins can report the
  // same identity. Exercise the desktop cascade, not just the provider heading.
  it("shows one OpenAI account when Codex and ChatGPT report the same email", () => {
    const cli = { ...codex, snapshot: { ...codex.snapshot, account: { email: "ada@example.com" } } };
    const plan = { ...chatgpt, displayName: "ada@example.com", snapshot: { ...chatgpt.snapshot, chatgptPlan: true, account: { email: " Ada@Example.COM " } } };
    const { menuSections } = buildModelPickerSections(input([cli, plan], { instanceId: cli.instanceId, model: "gpt-5.6" }));
    const [provider] = modelCascade([section(menuSections, "openai")], { local: "Local", thisComputer: "This computer" });
    expect(provider?.accounts.map((account) => account.label)).toEqual(["ada@example.com"]);
    expect(provider?.accounts[0]?.models.map(({ data }) => [data.instanceId, data.modelId])).toEqual([
      [cli.instanceId, "gpt-5.6"], [plan.instanceId, "gpt-6"],
    ]);
  });

  it("keeps a shared sign-in usable when one route hits its usage limit", () => {
    const fixture = input([codex, chatgpt], { instanceId: codex.instanceId, model: "gpt-5.6" });
    const account = {
      driver: "codex", displayName: "OpenAI", installed: true,
      subscription: { supported: true, signedIn: true }, myKey: false, orgKey: false, myTurns: "subscription" as const,
    };
    const myEngines = [
      { ...account, instanceId: codex.instanceId },
      { ...account, instanceId: chatgpt.instanceId, sharesSignInWith: codex.instanceId },
    ];
    const limits: EngineLimit[] = [{
      engine: codex.instanceId, name: "Demo account", driver: "codex",
      window: "weekly", usedPercent: 100, resetsAt: null, blocked: true,
    }];
    const { menuSections } = buildModelPickerSections({
      ...fixture, orgMode: true, myEngines, health: { orgMode: true, myEngines }, limits,
    });
    const [provider] = modelCascade([section(menuSections, "openai")], { local: "Local", thisComputer: "This computer" });
    expect(provider?.accounts).toHaveLength(1);
    expect(provider?.accounts[0]).toMatchObject({ usable: true });
    expect(provider?.accounts[0]?.models).toEqual([
      expect.objectContaining({ usable: true, data: expect.objectContaining({ instanceId: chatgpt.instanceId, modelId: "gpt-5.6" }) }),
      expect.objectContaining({ usable: true, data: expect.objectContaining({ instanceId: chatgpt.instanceId, modelId: "gpt-6" }) }),
    ]);
  });

  it("labels and preserves both payer choices within a known account", () => {
    const subscription = { ...codex, snapshot: { ...codex.snapshot, account: { email: "ada@example.com" } } };
    const key = engine("openai", "openai-compat", "OpenAI", codex.models.options, {
      access: "api", snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com", method: "api-key" } },
    });
    const { menuSections } = buildModelPickerSections(input([subscription, key], { instanceId: subscription.instanceId, model: "gpt-5.6" }));
    const [provider] = modelCascade([section(menuSections, "openai")], { local: "Local", thisComputer: "This computer" });
    expect(provider?.accounts.map((account) => account.label)).toEqual(["ada@example.com · Personal subscription / API key"]);
    expect(provider?.accounts[0]?.models.map(({ data }) => [data.instanceId, data.subtext, data.pinAccount])).toEqual([
      [subscription.instanceId, "Personal subscription", true], [key.instanceId, "API key", true],
    ]);
  });

  it("keeps two sign-in identities and an unlinked API key separate", () => {
    const first = { ...codex, displayName: "Demo", snapshot: { ...codex.snapshot, account: { email: "ada@example.com" } } };
    const second = { ...chatgpt, displayName: "Demo", snapshot: { ...chatgpt.snapshot, chatgptPlan: true, account: { email: "sam@example.com" } } };
    const key = engine("openai", "openai-compat", "OpenAI", codex.models.options, { access: "api" });
    const { menuSections } = buildModelPickerSections(input([first, second, key], { instanceId: first.instanceId, model: "gpt-5.6" }));
    const [provider] = modelCascade([section(menuSections, "openai")], { local: "Local", thisComputer: "This computer" });
    expect(provider?.accounts.map(({ id, label }) => [id, label])).toEqual([
      [first.instanceId, "Demo"], [second.instanceId, "Demo"], [key.instanceId, "API key"],
    ]);
  });

  it("lands each pi row under the vendor before its slash, pooled with the vendor's own tool", () => {
    const { menuSections } = buildModelPickerSections(input([claudeA, codex, pi], { instanceId: "claude-a", model: "claude-opus-5" }));
    expect(keys(menuSections)).toEqual(["top", "anthropic", "openai", "mistral"]);
    const opus = section(menuSections, "anthropic").rows.find((row) => row.modelId === "claude-opus-5")!;
    expect(opus).toMatchObject({ instanceId: "claude-a", harness: "claudeAgent", current: true });
    expect(opus.alternatives?.map((row) => [row.instanceId, row.modelId, row.harness])).toEqual([["pi", "anthropic/claude-opus-5", "piAgent"]]);
    // a vendor only pi reaches is a provider of its own
    expect(section(menuSections, "mistral").rows.map((row) => row.modelId)).toEqual(["mistral/mistral-large"]);
    // the row does not repeat the provider the heading names
    expect(opus.alternatives![0]!.detail ?? "").not.toMatch(/anthropic/i);
  });

  it("draws a pooled model with the engine the bot runs on, so a pick keeps what runs it", () => {
    const { menuSections } = buildModelPickerSections(input([claudeA, codex, pi], { instanceId: "pi", model: "mistral/mistral-large" }));
    const gpt = section(menuSections, "openai").rows[0]!;
    expect(gpt).toMatchObject({ instanceId: "pi", modelId: "openai/gpt-5.6", harness: "piAgent" });
    expect(gpt.alternatives?.map((row) => row.instanceId)).toEqual(["codex"]);
  });

  it("puts a server the person added under its own name, and this computer's models last, once each", () => {
    const { menuSections } = buildModelPickerSections(input([local(claudeA), server, local(grok)], { instanceId: "claude-a", model: "claude-sonnet-5" }));
    expect(keys(menuSections)).toEqual(["top", "anthropic", "xai", "server:home", "computer"]);
    expect(section(menuSections, "server:home").label).toBe("Home server");
    const computer = section(menuSections, "computer");
    expect(computer.label).toBe("This computer");
    expect(computer.rows.map((row) => [row.instanceId, row.modelId])).toEqual([["claude-a", "desk01::qwen"]]);
    expect(computer.rows[0]!.alternatives?.map((row) => row.instanceId)).toEqual(["grok"]);
    expect(computer.rows[0]!.tags ?? []).not.toContain("Local");
  });

  // D-20261119-027: the models of a server on this network carry their own
  // mark (custom, on this network), never the one for a model of this
  // computer: they stay that server's rows, listed so a person can pick one
  // by hand.
  it("keeps a server on this network's own models under that server, for a hand pick", () => {
    const nearby = engine("srv-2", "openai-compat", "Demo server", [
      { id: "demo-large", label: "Demo Large", custom: true, localNetwork: true },
      { id: "demo-fast", label: "Demo Fast", custom: true, localNetwork: true },
    ], { access: "custom", providerAccount: { provider: "openai", serverId: "demo" } });
    const { menuSections } = buildModelPickerSections(input([nearby], { instanceId: "srv-2", model: "demo-large" }));
    expect(keys(menuSections)).toEqual(["top", "server:demo"]);
    const rows = section(menuSections, "server:demo").rows;
    expect(rows.map((row) => row.modelId)).toEqual(["demo-large", "demo-fast"]);
    expect(rows.every((row) => !row.unavailable)).toBe(true);
  });

  it("keeps a favorite starred on an engine now pooled under another row", () => {
    const { menuSections } = buildModelPickerSections(input([claudeA, claudeApi], { instanceId: "claude-a", model: "claude-opus-5" }, ["claudeApi\u0000claude-sonnet-5"]));
    expect(section(menuSections, "favorites").rows.map((row) => [row.instanceId, row.modelId])).toEqual([["claudeApi", "claude-sonnet-5"]]);
  });
});

// M-20261119-015: two Claude accounts, each with its own live list. Every
// row says its account, a model both offer can move to the other, and one
// only the team account offers wears "Special access".
describe("a person's Claude accounts in the menu (M-20261119-015)", () => {
  const personal = engine("claude-personal", "claudeAgent", "Claude Code", [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
  ], { snapshot: { state: "available", authenticated: true, account: { email: "ada@example.com" } } } as Partial<InstanceInfo>);
  const team = engine("claude-team", "claudeAgent", "Team", [
    { id: "claude-mythos-5-2", label: "Claude Mythos 5.2" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
  ]);

  it("names the account of every row and badges the model only one account offers", () => {
    const { menuSections } = buildModelPickerSections(input([personal, team], { instanceId: "claude-personal", model: "claude-opus-5-5" }));
    const claude = section(menuSections, "anthropic");
    const byModel = new Map(claude.rows.map((row) => [row.modelId, row]));
    // offered by both: the account the bot is on is the one a pick takes
    expect(byModel.get("claude-opus-5-5")).toMatchObject({ instanceId: "claude-personal", account: "ada@example.com" });
    expect(byModel.get("claude-opus-5-5")?.badge).toBeUndefined();
    expect(byModel.get("claude-opus-5-5")?.accountRows?.map((row) => [row.instanceId, row.account])).toEqual([
      ["claude-personal", "ada@example.com"], ["claude-team", "Team"],
    ]);
    // offered by the team account alone: it runs there, and says so
    expect(byModel.get("claude-mythos-5-2")).toMatchObject({ instanceId: "claude-team", account: "Team", badge: { label: "Special access", title: "Only Team offers this model" } });
    expect(byModel.get("claude-mythos-5-2")?.accountRows).toBeUndefined();
  });

  it("a favorite on the other account keeps its account in the short list", () => {
    const { menuSections } = buildModelPickerSections(input([personal, team], { instanceId: "claude-personal", model: "claude-opus-5-5" }, ["claude-team\u0000claude-opus-5-5", "claude-team\u0000claude-mythos-5-2"]));
    expect(section(menuSections, "favorites").rows.map((row) => [row.instanceId, row.modelId, row.account, row.badge?.label])).toEqual([
      ["claude-team", "claude-opus-5-5", "Team", undefined],
      ["claude-team", "claude-mythos-5-2", "Team", "Special access"],
    ]);
  });

  it("one account, or one sign-in with a key: no account words and no badge", () => {
    const alone = buildModelPickerSections(input([team], { instanceId: "claude-team", model: "claude-opus-5-5" }));
    expect(section(alone.menuSections, "anthropic").rows.every((row) => row.account === undefined && row.badge === undefined)).toBe(true);
    const keyed = buildModelPickerSections(input([team, claudeApi], { instanceId: "claude-team", model: "claude-opus-5-5" }));
    expect(section(keyed.menuSections, "anthropic").rows.every((row) => row.account === undefined && row.badge === undefined)).toBe(true);
  });

  it("one connected account beside a signed-out one the bot still runs on: never a badge on every model", () => {
    // The badge reads the accounts' own lists, so the team account's other
    // models (both accounts offer them) are not its alone.
    const signedOut = engine("claude-old", "claudeAgent", "Old", team.models.options.filter((option) => option.id !== "claude-mythos-5-2"),
      { snapshot: { state: "available", authenticated: false } } as Partial<InstanceInfo>);
    const { menuSections } = buildModelPickerSections(input([signedOut, team], { instanceId: "claude-old", model: "claude-opus-5-5" }));
    const rows = section(menuSections, "anthropic").rows;
    expect(rows.filter((row) => row.badge).map((row) => row.modelId)).toEqual([]);
    // the accounts are still named apart
    expect(rows.find((row) => row.modelId === "claude-fable-5-2")).toMatchObject({ instanceId: "claude-team", account: "Team" });
  });

  it("Codex and the ChatGPT plan are one sign-in, never two accounts", () => {
    const { menuSections } = buildModelPickerSections(input([codex, { ...chatgpt, snapshot: { ...chatgpt.snapshot, chatgptPlan: true } }], { instanceId: "codex", model: "gpt-5.6" }));
    expect(section(menuSections, "openai").rows.every((row) => row.account === undefined && row.badge === undefined)).toBe(true);
  });
});

// M-20261129-085: "Sign-in required" on the Models page and the model menu
// while Settings > Providers said the person's accounts were connected. The
// note read the server's own sign-in; it now reads the person's own access.
describe("sign-in required has one source: the person's own accounts (M-20261129-085)", () => {
  const signedOutOnServer = (instance: InstanceInfo): InstanceInfo => ({ ...instance, snapshot: { state: "available", authenticated: false } } as InstanceInfo);
  const mine = (instanceId: string, driver: string, signedIn: boolean) => ({
    instanceId, driver, displayName: instanceId, installed: true,
    subscription: { supported: true, signedIn }, myKey: false, orgKey: false,
    myTurns: signedIn ? "subscription" as const : "none" as const,
  });
  const claudeC = engine("claude-c", "claudeAgent", "Team", claudeModels);
  const accounts = [claudeA, claudeB, claudeC, codex].map(signedOutOnServer);
  const org = (myEngines: ReturnType<typeof mine>[]): ModelPickerSectionsInput => ({
    ...input(accounts, { instanceId: "claude-a", model: "claude-sonnet-5" }),
    orgMode: true, health: { orgMode: true, myEngines }, myEngines,
  });

  it("three connected Claude accounts and a connected OpenAI one: no note, whatever the server's own sign-in says", () => {
    const { menuSections } = buildModelPickerSections(org([
      mine("claude-a", "claudeAgent", true), mine("claude-b", "claudeAgent", true), mine("claude-c", "claudeAgent", true), mine("codex", "codex", true),
    ]));
    expect(section(menuSections, "anthropic").note).toBeUndefined();
    expect(section(menuSections, "openai").note).toBeUndefined();
    expect(section(menuSections, "anthropic").accounts?.some((account) => account.state)).toBe(false);
    expect(section(menuSections, "anthropic").rows.map((row) => row.label)).toEqual(["Claude Sonnet 5", "Claude Opus 5"]);
  });

  it("one connected account of the three is enough: the provider is connected, the others say they are signed out", () => {
    const { menuSections } = buildModelPickerSections(org([
      mine("claude-a", "claudeAgent", true), mine("claude-b", "claudeAgent", false), mine("claude-c", "claudeAgent", false), mine("codex", "codex", true),
    ]));
    expect(section(menuSections, "anthropic").note).toBeUndefined();
  });

  it("no connected account: the note is there", () => {
    const { menuSections } = buildModelPickerSections(org([
      mine("claude-a", "claudeAgent", false), mine("claude-b", "claudeAgent", false), mine("claude-c", "claudeAgent", false), mine("codex", "codex", false),
    ]));
    // the bot's own engine stays listed, with its state
    expect(section(menuSections, "anthropic").note).toBe("Sign-in required");
    expect(section(menuSections, "anthropic").accounts?.[0]?.state).toBe("Signed out");
  });

  it("a solo server still reads the engine's own sign-in", () => {
    const { menuSections } = buildModelPickerSections(input([signedOutOnServer(claudeA)], { instanceId: "claude-a", model: "claude-sonnet-5" }));
    expect(section(menuSections, "anthropic").note).toBe("Sign-in required");
  });
});

describe("account limits in the model picker", () => {
  const blocked: EngineLimit = {
    engine: claudeB.instanceId, name: "Demo account", driver: "claude",
    window: "weekly", usedPercent: 100, resetsAt: null, blocked: true,
  };

  it("marks only the exhausted instance in the account list, models and Favorites", () => {
    const fixture = input([claudeA, claudeB], { instanceId: claudeA.instanceId, model: claudeModels[0]!.id },
      [`${claudeB.instanceId}\u0000${claudeModels[0]!.id}`]);
    const limits = [{ ...blocked, engine: claudeA.instanceId, blocked: false }, blocked];
    const { menuSections } = buildModelPickerSections({ ...fixture, limits });
    const provider = section(menuSections, "anthropic");
    const reason = "Usage limit reached for this account";
    expect(provider.accounts?.map(({ instanceId, state }) => [instanceId, state])).toEqual([
      [claudeA.instanceId, undefined], [claudeB.instanceId, reason],
    ]);
    expect(provider.rows[0]?.unavailable).toBeUndefined();
    expect(provider.rows[0]?.alternatives?.[0]?.unavailable).toBe(reason);
    expect(section(menuSections, "favorites").rows[0]?.unavailable).toBe(reason);
  });

  // Only the current disconnected provider needs diagnostic rows in the picker.
  it("keeps a disconnected provider's sign-in reason only when selected", () => {
    const disconnected = { ...codex, snapshot: { ...codex.snapshot, authenticated: false } };
    const fixture = input([claudeA, disconnected], { instanceId: claudeA.instanceId, model: claudeModels[0]!.id });
    expect(buildModelPickerSections(fixture).menuSections.some((entry) => entry.key === "openai")).toBe(false);
    const { menuSections } = buildModelPickerSections(input([claudeA, disconnected], {
      instanceId: disconnected.instanceId, model: disconnected.models.default,
    }));
    expect(section(menuSections, "openai").rows).toEqual([
      expect.objectContaining({ instanceId: codex.instanceId, unavailable: "Signed out", accountHeld: true }),
    ]);
  });

  // #7202: Codex catalog extras can be custom cloud rows with a qualified ID.
  it("keeps an Azure catalog extra under OpenAI with its account hold", () => {
    const modelId = "azure::demo-azure-chat";
    const instance = engine("codex-demo", "codex", "Codex", [{ id: modelId, label: "Demo Azure Chat", custom: true }]);
    const fixture = input([instance], { instanceId: instance.instanceId, model: modelId });
    const { menuSections } = buildModelPickerSections({
      ...fixture, holds: [{ instanceId: instance.instanceId, kind: "subscription" }],
    });
    expect(keys(menuSections)).toEqual(["top", "openai"]);
    expect(section(menuSections, "openai").rows).toEqual([
      expect.objectContaining({
        modelId, current: true, accountHeld: true,
        unavailable: "This account cannot be used here. Connect an API key in Settings, or choose another model.",
      }),
    ]);
  });

  it("keeps local models on an instance with a blocked plan selectable", () => {
    const fixture = input([local(claudeB)], { instanceId: claudeB.instanceId, model: claudeModels[0]!.id });
    const { menuSections } = buildModelPickerSections({ ...fixture, limits: [blocked] });
    expect(section(menuSections, "anthropic").rows[0]?.unavailable).toBe("Usage limit reached for this account");
    expect(section(menuSections, "computer").rows[0]?.unavailable).toBeUndefined();
  });
});

it.each(["mine", "org"])("moves the active pick off a disabled model (%s)", (scope) => {
  const args = input([chatgpt], { instanceId: "chatgpt", model: "gpt-5.6" });
  args.switches = { [scope]: ["chatgpt/gpt-5.6"] };
  const { menuSections, replacement } = buildModelPickerSections(args);
  expect(replacement).toEqual({ instanceId: "chatgpt", model: "gpt-6" });
  const rows = menuSections.flatMap(s => s.rows).filter(r => r.kind === "model");
  expect(rows.map(row => [row.modelId, row.current])).toEqual([["gpt-6", false]]);
});

it("leaves no manual pick when all models are disabled", () => {
  const args = input([codex], { instanceId: "codex", model: "gpt-5.6" });
  args.switches = { mine: ["codex/gpt-5.6"] };
  const { menuSections, replacement } = buildModelPickerSections(args);
  expect(replacement).toBeUndefined();
  expect(menuSections.flatMap(s => s.rows).some(row => row.current || row.kind === "model")).toBe(false);
});

it("drops the bot's own row while the bot's model is off, and keeps it on Auto", () => {
  const args = input([chatgpt], { instanceId: "chatgpt", model: "gpt-5.6" });
  args.switches = { mine: ["chatgpt/gpt-5.6"] };
  args.follows = true;
  const bot = (auto: boolean) => ({ name: "Ada", modelSelection: { instanceId: "chatgpt", model: "gpt-5.6", auto } }) as never;
  args.profile = bot(false);
  const off = buildModelPickerSections(args);
  expect(off).toMatchObject({ botModelOff: true, excluded: true, selectedOff: true });
  expect(off.menuSections.flatMap(s => s.rows).some(row => row.kind === "follow")).toBe(false);
  args.profile = bot(true);
  args.selection = { instanceId: "chatgpt", model: "gpt-5.6", auto: true };
  const auto = buildModelPickerSections(args);
  expect(auto).toMatchObject({ botModelOff: false, excluded: false, selectedOff: true });
  expect(auto.menuSections.flatMap(s => s.rows).find(row => row.kind === "follow")?.detail).toBe("Auto");
});
