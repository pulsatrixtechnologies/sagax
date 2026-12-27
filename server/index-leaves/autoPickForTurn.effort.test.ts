// #5658: under plain Auto the reasoning effort follows the work turn by turn,
// as the model does. A level a person pinned for the bot holds, Fast, Expert
// and Heavy set their own, and a live call keeps its low level.
import { describe, expect, it } from "vitest";

import type { AutoEngine, CatalogFacts } from "../models/model-auto.ts";
import { autoModelRecord, bareModelId } from "../models/model-auto.ts";
import { createAutoPickForTurn } from "./autoPickForTurn.ts";

const FACTS: Record<string, CatalogFacts> = {
  "claude-opus-5-5": { name: "Claude Opus 5.5", reasoning: true, vision: true, context: 1_000_000, costInput: 4, costOutput: 20, releaseDate: "2026-09-22" },
  "claude-haiku-4-5": { name: "Claude Haiku 4.5", reasoning: true, vision: true, context: 200_000, costInput: 1, costOutput: 5, releaseDate: "2025-10-16" },
};
const claude: AutoEngine = {
  instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude Code", images: true, effortLevels: ["low", "medium", "high", "xhigh"],
  models: {
    default: "claude-opus-5-5",
    options: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" }],
  },
};

const HARD = "Think through why the list loses items and compare the options";
const PLAIN = "Write a letter to the neighbours about the fence";
const QUICK = "What is a monad?";

function pickFor(engine: AutoEngine = claude, extra: Record<string, unknown> = {}) {
  const host = {
    autoPayerKey: () => "me",
    autoRefusalsFor: () => [],
    autoEnginesFor: () => [engine],
    limitFailover: { autoExcluded: () => new Set<string>() },
    autoCatalogLookup: (_driver: string, id: string) => FACTS[bareModelId(id)],
    attachmentsInText: (text: string) => ({ text, attachments: [] }),
    parsedQuickTask: (text: string) => ({ text, attachments: [] }),
    effortAcceptedByEngine: () => true,
    store: { taskByThread: () => undefined },
    autoRecordUsable: () => true,
    ...extra,
  };
  return createAutoPickForTurn(() => host);
}
const bot = (selection: Record<string, unknown> = {}) => ({
  id: "b1", title: "", soul: "",
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true as const, ...selection },
});
const turn = (text: string, extra: Record<string, unknown> = {}) => ({
  bot: bot(), threadId: "t1", speaker: { origin: "person" }, role: "orchestration" as const, text, ...extra,
});

describe("effort under plain Auto", () => {
  it("follows the work, turn by turn", () => {
    const pick = pickFor();
    expect(pick(turn(HARD)).pick.selection.effort).toBe("high");
    expect(pick(turn(PLAIN)).pick.selection.effort).toBe("medium");
    expect(pick(turn(QUICK)).pick.selection.effort).toBe("low");
  });

  it("follows the work a bot hands out too", () => {
    const pick = pickFor();
    expect(pick(turn("Refactor the parser and fix the bug", { role: "worker" })).pick.selection.effort).toBe("high");
    expect(pick(turn(QUICK, { role: "worker" })).pick.selection.effort).toBe("low");
  });

  it("holds the level a person pinned for the bot", () => {
    const pick = pickFor();
    expect(pick(turn(HARD, { bot: bot({ effort: "low" }) })).pick.selection.effort).toBe("low");
    expect(pick(turn(QUICK, { bot: bot({ effort: "xhigh" }) })).pick.selection.effort).toBe("xhigh");
  });

  it("leaves the mode a person chose with its own level", () => {
    const pick = pickFor();
    expect(pick(turn(QUICK, { bot: bot({ mode: "expert" }) })).pick.selection.effort).toBe("high");
    expect(pick(turn(HARD, { bot: bot({ mode: "fast" }) })).pick.selection.effort).toBe("low");
  });

  it("names no level the picked model does not take", () => {
    const options = [{ id: "claude-opus-5-5", label: "Claude Opus 5.5", effortLevels: ["low", "medium"] as const }];
    const narrow = { ...claude, models: { default: "claude-opus-5-5", options } };
    expect(pickFor(narrow)(turn(HARD)).pick.selection.effort).toBe("medium");
    const none = { ...claude, models: { default: "claude-opus-5-5", options: [{ ...options[0]!, effortLevels: [] }] } };
    expect(pickFor(none)(turn(HARD)).pick.selection.effort).toBeUndefined();
  });

  it("sends none on Grok Build, where another level is another process", () => {
    const grok: AutoEngine = {
      instanceId: "claude", driverKind: "grokAgent", displayName: "Grok Build", effortLevels: ["low", "medium", "high"],
      models: { default: "grok-4.7", options: [{ id: "grok-4.7", label: "Grok 4.7" }] },
    };
    const pick = pickFor(grok);
    for (const text of [HARD, PLAIN, QUICK]) expect(pick(turn(text, { bot: bot({ model: "grok-4.7" }) })).pick.selection.effort).toBeUndefined();
    // a level the person pinned is still theirs
    expect(pick(turn(QUICK, { bot: bot({ model: "grok-4.7", effort: "high" }) })).pick.selection.effort).toBe("high");
  });

  it("sends none to a model of the person's own that announces no level", () => {
    const local: AutoEngine = {
      ...claude,
      models: { default: "claude-opus-5-5", options: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5", local: true }] },
    };
    expect(pickFor(local)(turn(HARD)).pick.selection.effort).toBeUndefined();
  });

  it("keeps a continuation at the level of the turn it continues", () => {
    const pick = pickFor();
    const first = pick(turn(HARD)).pick;
    const record = autoModelRecord(first, 1);
    expect(record.effort).toBe("high");
    const again = pickFor(claude, { store: { taskByThread: () => ({ autoModel: record }) } });
    expect(again(turn("ok", { role: "continue" })).pick.selection.effort).toBe("high");
    // a level the person pins meanwhile takes over
    expect(again(turn("ok", { role: "continue", bot: bot({ effort: "low" }) })).pick.selection.effort).toBe("low");
  });

  it("names no level on a live call, which keeps its own", () => {
    const pick = pickFor();
    expect(pick(turn(HARD, { onCall: true })).pick.selection.effort).toBeUndefined();
  });
});
