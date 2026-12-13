import { describe, expect, it } from "vitest";

import type { InstanceInfo } from "@/state/store";
import { summaryMarksOf } from "../../../shared/summary-choice";
import { activeModelProviders, onCount, providerSummaryChoice, summaryMarkTarget, summaryRowsOf, summaryToggle, switchableModels, toggledList } from "./ModelSwitchesSettings";

type Row = { id: string; label?: string; local?: boolean; custom?: boolean; server?: string };
const instance = (instanceId: string, driverKind: string, displayName: string, rows: Row[], extra: Partial<InstanceInfo> & { canWrite?: boolean } = {}): InstanceInfo & { canWrite?: boolean; summaryModels?: string[] } => ({
  instanceId, driverKind, displayName,
  snapshot: { state: "available", authenticated: true },
  models: { default: rows[0]?.id ?? "", options: rows.map((row) => ({ label: row.label ?? row.id, ...row })) },
  ...extra,
}) as InstanceInfo;

describe("Settings > Models > Active models", () => {
  it("lists an engine's own models, never a model of this computer grafted on it", () => {
    expect(switchableModels({ models: { default: "a", options: [{ id: "a", label: "A" }, { id: "b", label: "" }, { id: "x", label: "X", local: true }, { id: "srv::m", label: "M" }] } })).toEqual([
      { id: "a", label: "A" },
      { id: "b", label: "b" },
    ]);
  });

  it("counts the models on and switches one in the person's list", () => {
    const models = [{ id: "opus" }, { id: "sonnet" }, { id: "haiku" }];
    expect(onCount("claude", models, { org: ["claude/opus"], mine: ["claude/haiku"] })).toBe(1);
    expect(toggledList(["claude/haiku"], "claude/sonnet", false)).toEqual(["claude/haiku", "claude/sonnet"]);
    expect(toggledList(["claude/haiku", "claude/sonnet"], "claude/haiku", true)).toEqual(["claude/sonnet"]);
  });

  // #4329 lot 4: the folds are the providers of the shared catalog, never the engines
  it("folds by provider, with the providers' names and order, each model once with every engine that runs it", () => {
    const groups = activeModelProviders([
      instance("pi", "piAgent", "pi", [
        { id: "anthropic/claude-opus-5" }, { id: "openai/gpt-6" }, { id: "xai/grok-5" }, { id: "mistral/large-3" },
        { id: "px-own-lab/qwen3", label: "qwen3", custom: true, server: "Home server" },
      ]),
      instance("opencodeGo", "opencodeGo", "OpenCode", [{ id: "opencode/big-pickle", label: "Big Pickle" }, { id: "openai/gpt-6" }]),
      instance("codex", "codex", "Codex", [{ id: "gpt-6", label: "GPT-6" }], { access: "subscription" }),
      instance("chatgpt", "codex", "ChatGPT plan", [{ id: "gpt-6", label: "GPT-6" }], { access: "subscription" }),
      instance("grok", "grokAgent", "Grok", [{ id: "grok-5", label: "Grok 5" }], { access: "subscription" }),
      instance("claude", "claudeAgent", "Claude", [{ id: "claude-opus-5", label: "Opus 5" }, { id: "desk::qwen3", local: true }], { access: "subscription" }),
    ], "solo");
    const labels = groups.map((group) => group.label);
    // the signed-in accounts first, Claude, OpenAI and the xAI group heading them
    expect(labels.slice(0, 3)).toEqual(["Claude", "OpenAI", "SpaceXSI"]);
    expect(labels).toContain("Home server");
    expect(labels).toContain("OpenCode");
    // never a fold named after a tool or an engine, never this computer
    for (const word of ["Codex", "ChatGPT plan", "Grok", "pi", "Other (OpenAI-compatible)", "This computer"]) expect(labels).not.toContain(word);
    const openai = groups.find((group) => group.label === "OpenAI")!;
    expect(openai.models).toHaveLength(1);
    expect(openai.models[0]).toMatchObject({ label: "GPT-6", keys: ["codex/gpt-6", "chatgpt/gpt-6", "pi/openai/gpt-6", "opencodeGo/openai/gpt-6"] });
    const claude = groups.find((group) => group.label === "Claude")!;
    expect(claude.models.map((model) => model.keys)).toEqual([["claude/claude-opus-5", "pi/anthropic/claude-opus-5"]]);
    // a server added by address is a provider of its own name
    expect(groups.find((group) => group.label === "Home server")!.models.map((model) => model.keys)).toEqual([["pi/px-own-lab/qwen3"]]);
    // only OpenCode's own subscription models stay under OpenCode
    expect(groups.find((group) => group.label === "OpenCode")!.models.map((model) => model.label)).toEqual(["Big Pickle"]);
  });

  it("keeps out the models of an engine that cannot run them now, and a provider left with none", () => {
    const groups = activeModelProviders([
      instance("claude", "claudeAgent", "Claude", [{ id: "claude-opus-5" }], { access: "subscription", snapshot: { state: "available", authenticated: false } }),
      instance("pi", "piAgent", "pi", [{ id: "anthropic/claude-opus-5" }, { id: "openai/gpt-6" }], { snapshot: { state: "unavailable" } }),
      instance("codex", "codex", "Codex", [{ id: "gpt-6" }], { access: "subscription" }),
    ], "solo");
    expect(groups.map((group) => group.label)).toEqual(["OpenAI"]);
    expect(groups[0]!.models[0]!.keys).toEqual(["codex/gpt-6"]);
  });

  it("puts local models first on the one list and refuses a choice off that list or a second list", () => {
    const rows = summaryRowsOf([
      { instanceId: "cloud", models: { options: [{ id: "demo-chat", label: "Demo chat" }, { id: "demo-brief", label: "Demo brief" }] } },
      { instanceId: "desk", models: { options: [{ id: "nimbus-local", label: "Nimbus", local: true }] } },
    ]);
    expect(rows.map((row) => row.model)).toEqual(["nimbus-local", "demo-chat", "demo-brief"]);
    expect(rows.every((row) => row.list === "providers")).toBe(true);
    const chosen = providerSummaryChoice(rows, { instanceId: "desk", model: "nimbus-local" });
    expect(chosen.refused).toBeNull();
    expect(chosen.choice).toEqual({ instanceId: "desk", model: "nimbus-local" });
    expect(providerSummaryChoice(rows, { instanceId: "cloud", model: "not-on-the-list" })).toMatchObject({ choice: null, refused: "off-list" });
    const second = rows.map((row) => ({ ...row, list: "modes" }));
    expect(providerSummaryChoice(second, { instanceId: "desk", model: "nimbus-local" })).toMatchObject({ choice: null, refused: "second-picker" });
    expect(summaryToggle({ instanceId: "desk", model: "nimbus-local" }, { instanceId: "desk", model: "nimbus-local" })).toBeNull();
    expect(summaryToggle(null, { instanceId: "desk", model: "nimbus-local" })).toEqual({ instanceId: "desk", model: "nimbus-local" });
    const marked = summaryRowsOf([
      { instanceId: "desk", canWrite: true, models: { options: [{ id: "nimbus-local", label: "Nimbus", local: true }] } },
      { instanceId: "pictures", canWrite: false, models: { options: [{ id: "nimbus-image", label: "Image" }] } },
    ]);
    expect(marked.map((row) => row.model)).toEqual(["nimbus-local"]);
  });

  // A chat-only engine is not a summary writer. The mark targets the first
  // engine that can write, and stays hidden when none can.
  it("targets the first engine that can write a summary and hides the mark when none can", () => {
    expect(summaryMarkTarget([
      { instanceId: "chat", model: "demo", canWrite: false },
      { instanceId: "writer", model: "demo", canWrite: true },
    ])).toMatchObject({ instanceId: "writer", model: "demo" });
    expect(summaryMarkTarget([{ instanceId: "chat", model: "demo", canWrite: false }])).toBeNull();
    const groups = activeModelProviders([
      instance("codex", "codex", "Codex", [{ id: "gpt-6", label: "GPT-6" }], { access: "subscription", canWrite: false }),
      instance("opencodeGo", "opencodeGo", "OpenCode", [{ id: "openai/gpt-6", label: "GPT-6" }], { canWrite: true }),
      instance("grok", "grokAgent", "Grok", [{ id: "only-image", label: "Only image" }], { access: "subscription", canWrite: false }),
    ], "solo");
    const gpt = groups.flatMap((group) => group.models).find((model) => model.label === "GPT-6");
    expect(summaryMarkTarget(gpt?.engines ?? [])?.instanceId).toBe("opencodeGo");
    const image = groups.flatMap((group) => group.models).find((model) => model.label === "Only image");
    expect(summaryMarkTarget(image?.engines ?? [])).toBeNull();
  });

  // The server's list is model by model: one model of an engine may be
  // left out while its neighbour stays. The rows are marked here by the
  // function the server marks them with, then read as the app reads them.
  it("shows the summary mark model by model, as the server's list holds it", () => {
    const writers = [{ instanceId: "opencodeGo", model: "openai/gpt-6" }, { instanceId: "desk", model: "nimbus-local" }];
    const catalog = [
      instance("opencodeGo", "opencodeGo", "OpenCode", [{ id: "openai/gpt-6", label: "GPT-6" }, { id: "openai/gpt-6-mini", label: "GPT-6 mini" }]),
      instance("codex", "codex", "Codex", [{ id: "gpt-6-mini", label: "GPT-6 mini" }], { access: "subscription" }),
      instance("desk", "openaiCompat", "This computer", [{ id: "nimbus-local", label: "Nimbus", local: true }]),
    ];
    const marked = catalog.map((row) => ({ ...row, ...summaryMarksOf(row, writers) }));
    expect(marked.map((row) => [row.instanceId, row.canWrite, row.summaryModels])).toEqual([
      ["opencodeGo", true, ["openai/gpt-6"]],
      ["codex", false, undefined],
      ["desk", true, undefined],
    ]);
    // the rows offered: exactly the server's list
    expect(summaryRowsOf(marked).map((row) => `${row.instanceId}/${row.model}`).toSorted()).toEqual(writers.map((row) => `${row.instanceId}/${row.model}`).toSorted());
    // the mark on each provider row
    const models = activeModelProviders(marked, "solo").flatMap((group) => group.models);
    expect(summaryMarkTarget(models.find((model) => model.label === "GPT-6")?.engines ?? [])).toMatchObject({ instanceId: "opencodeGo", model: "openai/gpt-6" });
    // no engine of the mini model may write: the engine's own mark does not lend it one
    expect(models.find((model) => model.label === "GPT-6 mini")?.engines.length).toBeGreaterThan(0);
    expect(summaryMarkTarget(models.find((model) => model.label === "GPT-6 mini")?.engines ?? [])).toBeNull();
  });

  it("switches every key of a model at once", () => {
    expect(toggledList(["a/x"], ["claude/opus", "pi/anthropic/opus"], false)).toEqual(["a/x", "claude/opus", "pi/anthropic/opus"]);
    expect(toggledList(["a/x", "claude/opus", "pi/anthropic/opus"], ["claude/opus", "pi/anthropic/opus"], true)).toEqual(["a/x"]);
  });
});
