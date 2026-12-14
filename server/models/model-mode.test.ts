// Composer modes (#4900): what Fast, Expert and Heavy run for a person
// with one provider, several providers, and (D-20261119-027) never locals.
import { describe, expect, it } from "vitest";

import { HEAVY_MAX_EXPERTS } from "../../shared/heavy-team.ts";
import { FORCED_MODEL_MODES, HEAVY_MAX_AGENTS, isForcedModelMode } from "../../shared/model-mode.ts";
import { bareModelId, modelForTier, type AutoEngine, type AutoRequest, type CatalogFacts, type CatalogLookup } from "./model-auto.ts";
import { MODE_TIER, bestPerProvider, heavySeats, localSize, pickModeModel, rankForMode, resolveModes } from "./model-mode.ts";

const FACTS: Record<string, CatalogFacts> = {
  "claude-opus-5-5": { name: "Claude Opus 5.5", reasoning: true, vision: true, context: 1_000_000, costInput: 4, costOutput: 20, releaseDate: "2026-09-22" },
  "claude-fable-5-1": { name: "Claude Fable 5.1", reasoning: true, vision: true, context: 1_000_000, costInput: 10, costOutput: 50, releaseDate: "2026-09-01" },
  "claude-sonnet-5-5": { name: "Claude Sonnet 5.5", reasoning: true, vision: true, context: 1_000_000, costInput: 2, costOutput: 10, releaseDate: "2026-09-28" },
  "claude-haiku-4-5": { name: "Claude Haiku 4.5", reasoning: true, vision: true, context: 200_000, costInput: 1, costOutput: 5, releaseDate: "2025-10-16" },
  "gpt-6-astra": { name: "GPT-6 Astra", reasoning: true, vision: true, context: 1_050_000, costInput: 10, costOutput: 50, releaseDate: "2026-09-04" },
  "gpt-5.6-luna": { name: "GPT-5.6 Luna", reasoning: true, vision: true, context: 1_050_000, costInput: 0.2, costOutput: 1.2, releaseDate: "2026-07-09" },
  "gpt-5.5-codex": { name: "GPT-5.5 Codex", reasoning: true, vision: false, context: 400_000, costInput: 1.25, costOutput: 10, releaseDate: "2026-05-01" },
  "grok-4.7": { name: "Grok 4.7", reasoning: true, vision: true, context: 500_000, costInput: 2, costOutput: 6, releaseDate: "2026-09-21" },
  "grok-4-fast": { name: "Grok 4 Fast", reasoning: true, vision: true, context: 2_000_000, costInput: 0.2, costOutput: 0.5, releaseDate: "2025-09-23" },
  "gemini-3-pro": { name: "Gemini 3 Pro", reasoning: true, vision: true, context: 1_000_000, costInput: 2, costOutput: 12, releaseDate: "2026-06-01" },
  "gemini-3-flash": { name: "Gemini 3 Flash", reasoning: true, vision: true, context: 1_000_000, costInput: 0.3, costOutput: 2.5, releaseDate: "2026-06-01" },
  k3: { name: "Kimi K3", reasoning: true, vision: true, context: 256_000, costInput: 1, costOutput: 3, releaseDate: "2026-08-01" },
  "k3-256k": { name: "Kimi K3 256K", reasoning: true, vision: true, context: 256_000, costInput: 1, costOutput: 3, releaseDate: "2026-08-02" },
  "kimi-for-coding": { name: "Kimi for Coding", reasoning: true, vision: false, context: 256_000, costInput: 0.5, costOutput: 2, releaseDate: "2026-08-03" },
  "kimi-for-coding-highspeed": { name: "Kimi for Coding Highspeed", reasoning: true, vision: false, context: 256_000, costInput: 0.5, costOutput: 2, releaseDate: "2026-08-03" },
};
const catalog: CatalogLookup = (_driver, id) => FACTS[bareModelId(id)];

const claude = (over: Partial<AutoEngine> = {}): AutoEngine => ({
  instanceId: "claude",
  driverKind: "claudeAgent",
  displayName: "Claude Code",
  via: "subscription",
  effortLevels: ["low", "medium", "high", "xhigh"],
  models: {
    default: "claude-sonnet-5-5",
    options: [
      { id: "claude-fable-5-1", label: "Claude Fable 5.1" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
    ],
  },
  ...over,
});
/** Claude without Fable: Opus is its strongest model. */
const claudeOpus = () => claude({ models: { default: "claude-sonnet-5-5", options: claude().models.options.filter((option) => option.id !== "claude-fable-5-1") } });
const codex: AutoEngine = {
  instanceId: "codex",
  driverKind: "codex",
  displayName: "Codex",
  via: "speaker-key",
  effortLevels: ["low", "medium", "high"],
  models: {
    default: "gpt-6-astra",
    options: [{ id: "gpt-6-astra", label: "GPT-6 Astra" }, { id: "gpt-5.6-luna", label: "GPT-5.6 Luna" }, { id: "gpt-5.5-codex", label: "GPT-5.5 Codex" }],
  },
};
const grok: AutoEngine = {
  instanceId: "grok-build",
  driverKind: "grokAgent",
  displayName: "Grok Build",
  via: "org-key",
  effortLevels: ["low", "medium", "high"],
  models: { default: "grok-4.7", options: [{ id: "grok-4.7", label: "Grok 4.7" }, { id: "grok-4-fast", label: "Grok 4 Fast" }] },
};
const gemini: AutoEngine = {
  instanceId: "gemini",
  driverKind: "geminiAgent",
  displayName: "Gemini",
  models: { default: "gemini-3-pro", options: [{ id: "gemini-3-pro", label: "Gemini 3 Pro" }, { id: "gemini-3-flash", label: "Gemini 3 Flash" }] },
};
const kimi: AutoEngine = {
  instanceId: "kimi",
  driverKind: "kimiAgent",
  displayName: "Kimi",
  models: {
    default: "k3",
    options: [
      { id: "k3", label: "Kimi K3" }, { id: "k3-256k", label: "Kimi K3 256K" },
      { id: "kimi-for-coding", label: "Kimi for Coding" }, { id: "kimi-for-coding-highspeed", label: "Kimi for Coding Highspeed" },
    ],
  },
};
/** The person's own model server: rows the catalogue never lists. */
const server = (over: Partial<AutoEngine> = {}): AutoEngine => ({
  instanceId: "px-own-incoai",
  driverKind: "openai-compat",
  displayName: "Local server",
  models: { default: "", options: [] },
  unranked: [
    { id: "incoai--Qwen3.5-122B-A10B", label: "Qwen3.5 122B A10B", contextWindow: 262_144 },
    { id: "incoai--Qwen3.6-27B", label: "Qwen3.6 27B", contextWindow: 131_072 },
    { id: "incoai--Qwen3-Coder-30B-A3B", label: "Qwen3 Coder 30B A3B", contextWindow: 131_072 },
    { id: "incoai--Qwen3-1.7B", label: "Qwen3 1.7B", contextWindow: 32_768 },
  ],
  ...over,
});

const request = (engines: AutoEngine[], base: AutoRequest["base"] = { instanceId: engines[0]!.instanceId, model: engines[0]!.models.default, auto: true }): AutoRequest =>
  ({ base, engines, catalog });
const models = (list: ReadonlyArray<{ model: string }> | undefined) => (list ?? []).map((entry) => entry.model);

describe("modes with one provider", () => {
  const one = request([claude()]);

  it("Fast is the provider's quick model at low effort", () => {
    const pick = pickModeModel(one, "fast")!;
    expect(pick.selection).toEqual({ instanceId: "claude", model: "claude-haiku-4-5", effort: "low" });
    expect(pick).toMatchObject({ reason: "mode", mode: "fast", tier: "fast", modelLabel: "Claude Haiku 4.5" });
  });

  it("Expert is the strongest model at high effort", () => {
    expect(pickModeModel(one, "expert")!.selection).toEqual({ instanceId: "claude", model: "claude-fable-5-1", effort: "high" });
  });


  it("Heavy's leader is the strongest model; one account seats its two strongest models (#5089)", () => {
    const pick = pickModeModel(one, "heavy")!;
    expect(pick.selection.model).toBe("claude-fable-5-1");
    expect(models(pick.team)[0]).toBe("claude-fable-5-1");
    expect(new Set(models(pick.team)).size).toBe(pick.team!.length);
    expect(pick.team!.length).toBe(2);
  });

  it("two accounts of one provider each get a seat before a second model does (#5089)", () => {
    const second = claude({ instanceId: "claude-work", displayName: "Claude Code (work)" });
    const pick = pickModeModel(request([claude(), second]), "heavy")!;
    expect(pick.team!.slice(0, 2).map((seat) => seat.instanceId).toSorted()).toEqual(["claude", "claude-work"]);
    // then the second models, on each account
    expect(pick.team!.length).toBe(4);
    expect(new Set(pick.team!.slice(2).map((seat) => seat.model)).has("claude-fable-5-1")).toBe(false);
  });

  it("takes the effort the engine offers, and none when it offers none", () => {
    const noHigh = claude({ effortLevels: ["low", "medium"] });
    expect(pickModeModel(request([noHigh]), "expert")!.selection.effort).toBe("medium");
    const none = claude({ effortLevels: undefined });
    expect(pickModeModel(request([none]), "expert")!.selection.effort).toBeUndefined();
  });

  it("Fast leads with the bot's own fast model when it has one", () => {
    const withFast = claude({ fast: { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" } });
    const pick = pickModeModel(request([withFast], { instanceId: "claude", model: "claude-fable-5-1", auto: true, fast: { instanceId: "claude", model: "claude-sonnet-5-5" } }), "fast")!;
    expect(pick.selection).toMatchObject({ model: "claude-sonnet-5-5", effort: "low" });
    expect(pick.reason).toBe("mode");
  });

  it("skips a model a recent refusal took out", () => {
    const pick = pickModeModel({ ...one, skip: [{ instanceId: "claude", model: "claude-fable-5-1" }] }, "expert")!;
    expect(pick.selection.model).toBe("claude-opus-5-5");
  });
});

describe("modes with several providers", () => {
  const all = request([claudeOpus(), codex, grok, gemini, kimi]);

  it("Expert ranks the best model of each provider and takes the top one", () => {
    const ranked = rankForMode(all, "expert");
    expect(ranked.map((contender) => contender.id)).toEqual(["gpt-6-astra", "claude-opus-5-5", "gemini-3-pro", "grok-4.7", "k3"]);
    expect(pickModeModel(all, "expert")!.selection).toEqual({ instanceId: "codex", model: "gpt-6-astra", effort: "high" });
  });

  it("does not depend on which engine the bot runs on", () => {
    const onGrok = request([claudeOpus(), codex, grok], { instanceId: "grok-build", model: "grok-4.7", auto: true });
    expect(pickModeModel(onGrok, "expert")!.selection.model).toBe("gpt-6-astra");
  });

  it("Fast is the quickest good model across providers", () => {
    expect(pickModeModel(all, "fast")!.selection).toMatchObject({ instanceId: "grok-build", model: "grok-4-fast", effort: "low" });
  });


  it("Heavy's seats are each account's strongest model first, the strongest leading, then their second ones", () => {
    const pick = pickModeModel(all, "heavy")!;
    // the five firsts used to fill the five seats; with eight, the second models follow (D-20261126-023)
    expect(models(pick.team)).toEqual(["gpt-6-astra", "claude-opus-5-5", "gemini-3-pro", "grok-4.7", "k3", "k3-256k"]);
    expect(pick.selection.model).toBe("gpt-6-astra");
  });

  it("Heavy keeps at most HEAVY_MAX_AGENTS providers", () => {
    // D-20261126-023: as many seats as the most experts a team may have
    expect(HEAVY_MAX_AGENTS).toBe(HEAVY_MAX_EXPERTS);
    expect(HEAVY_MAX_AGENTS).toBe(8);
    const many = [claudeOpus(), codex, grok, gemini, kimi, server(), claude({ instanceId: "claude-b" }), claude({ instanceId: "claude-c" }), claude({ instanceId: "claude-d" })];
    expect(heavySeats(request(many)).length).toBe(HEAVY_MAX_AGENTS);
    expect(pickModeModel(request(many), "heavy")!.team).toHaveLength(HEAVY_MAX_AGENTS);
  });

  it("two accounts seat their strongest models first, then their second ones, never padded", () => {
    const seats = heavySeats(request([claudeOpus(), grok]));
    expect(models(seats).slice(0, 2)).toEqual(["claude-opus-5-5", "grok-4.7"]);
    expect(new Set(seats.map((seat) => `${seat.instanceId}/${seat.model}`)).size).toBe(seats.length);
  });

  it("an engine that serves several vendors counts once per vendor", () => {
    const pi: AutoEngine = {
      instanceId: "pi", driverKind: "piAgent", displayName: "pi", models: {
        default: "anthropic/claude-opus-5-5",
        options: [{ id: "anthropic/claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "xai/grok-4.7", label: "Grok 4.7" }],
      },
    };
    expect(bestPerProvider(request([pi]), "top").map((contender) => contender.id).toSorted()).toEqual(["anthropic/claude-opus-5-5", "xai/grok-4.7"]);
  });

  it("a mode picked for another engine's turn leaves the chain a refusal climbs", () => {
    const pick = pickModeModel(all, "expert")!;
    expect(pick.chain.map((entry) => entry.model).slice(0, 3)).toEqual(["gpt-6-astra", "claude-opus-5-5", "gemini-3-pro"]);
    expect(pick.fromEngineLabel).toBe("Claude Code");
  });
});

describe("modes with only local models (D-20261119-027)", () => {
  const onlyLocal = request([server()], { instanceId: "px-own-incoai", model: "incoai--Qwen3.6-27B", auto: true });

  it("reads a row's size from its name", () => {
    expect(localSize({ id: "incoai--Qwen3.5-122B-A10B", label: "Qwen3.5 122B A10B" })).toMatchObject({ total: 122, active: 10 });
    expect(localSize({ id: "incoai--Qwen3.6-27B", label: "Qwen3.6 27B", contextWindow: 9 })).toEqual({ total: 27, context: 9 });
    expect(localSize({ id: "mystery", label: "Mystery" })).toEqual({ context: 0 });
  });

  it("Expert returns null when only locals are usable", () => {
    expect(pickModeModel(onlyLocal, "expert")).toBeNull();
  });

  it("Fast returns null when only locals are usable", () => {
    expect(pickModeModel(onlyLocal, "fast")).toBeNull();
  });

  it("Heavy with only local models has empty seats", () => {
    expect(heavySeats(onlyLocal)).toEqual([]);
    expect(pickModeModel(onlyLocal, "heavy")).toBeNull();
  });

  it("a local model never outranks a catalogue model, and never takes a Heavy seat", () => {
    const mixed = request([claudeOpus(), server()]);
    expect(pickModeModel(mixed, "expert")!.selection.model).toBe("claude-opus-5-5");
    expect(pickModeModel(mixed, "fast")!.selection.model).toBe("claude-haiku-4-5");
    const heavy = models(pickModeModel(mixed, "heavy")!.team);
    expect(heavy[0]).toBe("claude-opus-5-5");
    expect(heavy.some((id) => id.startsWith("incoai--"))).toBe(false);
  });

  it("never picks a row this server probes itself", () => {
    // An address added on a solo server is host::model with local: true.
    // Modes skip it the same way they skip every other local row (D-20261119-027).
    const own = claudeOpus();
    own.models = {
      ...own.models,
      options: [{ id: "ownabc123::demo-chat", label: "Demo chat", local: true, custom: true }, ...own.models.options],
    };
    expect(pickModeModel(request([own]), "expert")!.selection.model).toBe("claude-opus-5-5");
    expect(models(pickModeModel(request([own]), "heavy")!.team).includes("ownabc123::demo-chat")).toBe(false);
  });

  // A loopback Another-server list whose ids match the catalogue (the red
  // before the mark on its rows): modes still skip every row of that server,
  // which carries the mark of a server on this network, not the one for a
  // model of this computer.
  it("never picks an Another-server row on its network mark, even when the catalogue knows its id", () => {
    const rows = [
      { id: "claude-opus-5-5", label: "Demo Large" },
      { id: "claude-haiku-4-5", label: "Demo Fast" },
    ];
    const onNetwork = (mark: Record<string, boolean>): AutoEngine => ({
      instanceId: "compat-demo",
      driverKind: "openai-compat",
      displayName: "Demo server",
      models: { default: "demo-large", options: rows.map((row) => ({ ...row, ...mark })) },
    });
    const loopback = onNetwork({ localNetwork: true, custom: true });
    expect(pickModeModel(request([loopback]), "expert")).toBeNull();
    expect(pickModeModel(request([loopback]), "fast")).toBeNull();
    expect(pickModeModel(request([loopback]), "heavy")).toBeNull();
    const mixed = request([claudeOpus(), loopback]);
    expect(pickModeModel(mixed, "expert")!.selection).toMatchObject({ instanceId: "claude", model: "claude-opus-5-5" });
    expect(pickModeModel(mixed, "fast")!.selection.model).toBe("claude-haiku-4-5");
    expect(models(pickModeModel(mixed, "heavy")!.team).length).toBeGreaterThan(0);
    expect(pickModeModel(mixed, "heavy")!.team!.every((seat) => seat.instanceId !== "compat-demo")).toBe(true);
  });

  // The network mark decides on its own: an engine that lists these rows
  // without the custom mark (a provider's own cloud catalogue, an organization
  // deployment typed by hand) still never hands them to a mode.
  it("skips a server on this network on the network mark alone, without the custom mark", () => {
    const networkOnly: AutoEngine = {
      instanceId: "compat-lan",
      driverKind: "openai-compat",
      displayName: "Lab server",
      models: {
        default: "claude-opus-5-5",
        options: [
          { id: "claude-opus-5-5", label: "Demo Large", localNetwork: true },
          { id: "claude-haiku-4-5", label: "Demo Fast", localNetwork: true },
        ],
      },
    };
    expect(pickModeModel(request([networkOnly]), "expert")).toBeNull();
    expect(pickModeModel(request([networkOnly]), "fast")).toBeNull();
    expect(pickModeModel(request([networkOnly]), "heavy")).toBeNull();
    const mixed = request([claudeOpus(), networkOnly]);
    expect(pickModeModel(mixed, "expert")!.selection.instanceId).toBe("claude");
    expect(pickModeModel(mixed, "heavy")!.team!.every((seat) => seat.instanceId !== "compat-lan")).toBe(true);
  });

  it("a mode with nothing usable returns null so Auto reads the request as before", () => {
    expect(pickModeModel(request([{ ...claude(), models: { default: "x", options: [] } }]), "expert")).toBeNull();
  });
});

describe("the ranking Auto and the modes share", () => {
  it("Google's Pro is its strongest model, not a variant dropped while Flash is listed", () => {
    // red before #4900: "-pro" was a variant, Flash stayed alone, and Google had no top model
    expect(modelForTier(gemini, "top", catalog)?.id).toBe("gemini-3-pro");
    expect(modelForTier(gemini, "fast", catalog)?.id).toBe("gemini-3-flash");
  });
});

describe("Build (D-20261126-005)", () => {
  it("is no mode the server knows: nothing picks it and no table names it", () => {
    expect(FORCED_MODEL_MODES).toEqual(["fast", "expert", "heavy"]);
    expect(isForcedModelMode("build")).toBe(false);
    expect(Object.keys(MODE_TIER)).toEqual(["fast", "expert", "heavy"]);
  });
});

describe("resolveModes", () => {
  it("says what every mode runs, for the picker's tooltips", () => {
    const modes = resolveModes(request([claudeOpus(), grok]));
    // D-20261126-005: Build is not answered, so no menu can offer it
    expect(Object.keys(modes)).toEqual(["auto", "fast", "expert", "heavy"]);
    expect(modes.expert.pick).toMatchObject({ model: "claude-opus-5-5", modelLabel: "Claude Opus 5.5", engineLabel: "Claude Code" });
    expect(modes.expert.effort).toBe("high");
    expect(modes.heavy.team!.slice(0, 2).map((seat) => seat.model)).toEqual(["claude-opus-5-5", "grok-4.7"]);
    expect(modes.fast.pick?.model).toBe("grok-4-fast");
  });

  it("heavySeats of nothing is no seat", () => {
    expect(heavySeats(request([], { instanceId: "none", model: "none", auto: true }))).toEqual([]);
  });
});
