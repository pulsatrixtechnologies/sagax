// M-20261129-006: Heavy (and Fast, Expert) never pick a provider the
// organization hid, or one with no usable account. The hidden-base exception
// in autoEnginesFor (D-20261126-018, #5417 / #5351) is for a bot already on
// that provider; a mode's new choice must not surface ORG_ENGINE_HIDDEN.
import { describe, expect, it } from "vitest";

import type { AutoEngine, CatalogFacts } from "../models/model-auto.ts";
import { bareModelId } from "../models/model-auto.ts";
import { SeatBench, askOnSeats } from "../heavy-team.ts";
import type { ModeModel } from "../../shared/model-mode.ts";
import { createAutoPickForTurn } from "./autoPickForTurn.ts";

const HIDDEN = "Your organization does not offer this model provider for a new choice. A bot already on it keeps it.";

const FACTS: Record<string, CatalogFacts> = {
  "claude-opus-5-5": { name: "Claude Opus 5.5", reasoning: true, vision: true, context: 1_000_000, costInput: 4, costOutput: 20, releaseDate: "2026-09-22" },
  "claude-haiku-4-5": { name: "Claude Haiku 4.5", reasoning: true, vision: true, context: 200_000, costInput: 1, costOutput: 5, releaseDate: "2025-10-16" },
  "grok-4.7": { name: "Grok 4.7", reasoning: true, vision: true, context: 500_000, costInput: 2, costOutput: 6, releaseDate: "2026-09-21" },
  "grok-4-fast": { name: "Grok 4 Fast", reasoning: true, vision: true, context: 2_000_000, costInput: 0.2, costOutput: 0.5, releaseDate: "2025-09-23" },
};

const claude: AutoEngine = {
  instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude Code", effortLevels: ["low", "medium", "high"],
  models: { default: "claude-opus-5-5", options: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" }] },
};
const grok: AutoEngine = {
  instanceId: "grok", driverKind: "grokAgent", displayName: "Grok", effortLevels: ["low", "medium", "high"],
  models: { default: "grok-4.7", options: [{ id: "grok-4.7", label: "Grok 4.7" }, { id: "grok-4-fast", label: "Grok 4 Fast" }] },
};

/** autoEnginesFor's D-20261126-018 exception: the bot's own engine stays even
 * when hidden. The mode pick must still leave it out (M-20261129-006). */
function world(input: {
  offered: readonly AutoEngine[];
  hidden?: readonly string[];
  base?: string;
  modeModels?: Record<string, unknown>;
}) {
  const hidden = new Set(input.hidden ?? []);
  const host = {
    autoPayerKey: () => "me",
    autoRefusalsFor: () => [],
    autoEnginesFor: () => [...input.offered],
    orgEngineHidden: (id: string) => hidden.has(id),
    orgEngineHiddenRefusal: (id: string) => (hidden.has(id) ? HIDDEN : undefined),
    limitFailover: { autoExcluded: () => new Set<string>(), limitedUntil: () => null },
    autoCatalogLookup: (_driver: string, id: string) => FACTS[bareModelId(id)],
    autoModeModelsFor: () => input.modeModels ?? {},
    attachmentsInText: (text: string) => ({ text, attachments: [] }),
    parsedQuickTask: (text: string) => ({ text, attachments: [] }),
    effortAcceptedByEngine: () => true,
    store: { taskByThread: () => undefined },
    autoRecordUsable: () => false,
  };
  const pickFor = createAutoPickForTurn(() => host);
  const base = input.base ?? input.offered[0]?.instanceId ?? "grok";
  const model = base === "claude" ? "claude-opus-5-5" : "grok-4.7";
  const turn = (mode?: "fast" | "expert" | "heavy", withModes = false) => pickFor({
    bot: { id: "b1", title: "", soul: "", modelSelection: { instanceId: base, model, auto: true as const, ...(mode ? { mode } : {}) } },
    threadId: "t1", speaker: { origin: "person" }, role: "orchestration", text: withModes ? "" : "hello there", withModes,
  });
  return { turn, host };
}

describe("M-20261129-006: a mode never picks a hidden provider or one with no account", () => {
  it("Heavy, Expert and Fast skip a provider the organization hid, even when it is the bot's own engine", () => {
    // autoEnginesFor still offered the hidden base (D-20261126-018); on
    // pulsa-v0.8.177 Heavy picked Claude Opus and the turn failed with
    // ORG_ENGINE_HIDDEN when that pick was treated as a new choice.
    const w = world({ offered: [claude, grok], hidden: ["claude"], base: "claude" });
    for (const mode of ["heavy", "expert", "fast"] as const) {
      const pick = w.turn(mode)?.pick;
      expect(pick?.selection.instanceId, mode).toBe("grok");
      expect(pick?.selection.instanceId, mode).not.toBe("claude");
      expect(pick?.team?.some((seat: { instanceId: string }) => seat.instanceId === "claude") ?? false, mode).toBe(false);
      expect(pick?.chain?.some((entry: { instanceId: string }) => entry.instanceId === "claude") ?? false, mode).toBe(false);
    }
    const modes = w.turn(undefined, true)?.modes;
    expect(modes?.heavy.pick?.instanceId).toBe("grok");
    expect(modes?.heavy.team?.map((seat: { instanceId: string }) => seat.instanceId)).toEqual(["grok"]);
    expect(modes?.expert.pick?.instanceId).toBe("grok");
    expect(JSON.stringify(modes)).not.toMatch(/Claude Opus|claude-opus/);
  });

  it("a provider with no usable account is never in Heavy's seats (autoEnginesFor already left it out)", () => {
    // Claude has no account or key for this person: autoEnginesFor omits it.
    const w = world({ offered: [grok], hidden: [], base: "grok" });
    const heavy = w.turn("heavy")?.pick;
    expect(heavy?.selection.instanceId).toBe("grok");
    expect(heavy?.team?.map((seat: { instanceId: string }) => seat.instanceId)).toEqual(["grok"]);
    expect(heavy?.team?.some((seat: { instanceId: string }) => seat.instanceId === "claude")).toBe(false);
  });

  it("the person's own Heavy experts on a hidden provider are skipped; available seats stay", () => {
    const w = world({
      offered: [claude, grok],
      hidden: ["claude"],
      base: "grok",
      modeModels: { heavy: [{ instanceId: "claude", model: "claude-opus-5-5" }, { instanceId: "grok", model: "grok-4-fast" }] },
    });
    expect(w.turn("heavy")?.pick.team?.map((seat: { modelLabel: string }) => seat.modelLabel)).toEqual(["Grok 4 Fast"]);
  });

  it("ORG_ENGINE_HIDDEN is never the outcome of a mode's pick when another model is available", () => {
    const w = world({ offered: [claude, grok], hidden: ["claude"], base: "claude" });
    for (const mode of ["heavy", "expert", "fast"] as const) {
      const pick = w.turn(mode)?.pick;
      expect(pick).toBeTruthy();
      expect(w.host.orgEngineHiddenRefusal(pick!.selection.instanceId)).toBeUndefined();
      for (const seat of pick?.team ?? []) expect(w.host.orgEngineHiddenRefusal(seat.instanceId)).toBeUndefined();
    }
  });
});

describe("M-20261129-006: a Heavy expert that falls is replaced by another available seat", () => {
  const seat = (instanceId: string, model: string, modelLabel: string): ModeModel => ({
    instanceId, model, engineLabel: instanceId, modelLabel,
  });

  it("askOnSeats moves the expert to the next open seat and keeps going", async () => {
    const pool = [seat("claude", "claude-opus-5-5", "Claude Opus 5.5"), seat("grok", "grok-4.7", "Grok 4.7")];
    const bench = new SeatBench(pool);
    const expert = { n: 1, persona: "skeptic", focus: "risk", seat: pool[0]! };
    const asked: string[] = [];
    const refusals: Array<{ from: string; to: string | null }> = [];
    const outcome = await askOnSeats({
      expert,
      prompt: "propose",
      fresh: () => "propose again",
      bench,
      held: () => [],
      ask: async (next) => {
        asked.push(next.instanceId);
        if (next.instanceId === "claude") return { status: "failed", text: "HTTP 403: This model is not available on your plan." };
        return { status: "reply", text: "a plan from grok\nVERDICT: AGREE" };
      },
      onRefusal: (from, _refusal, to) => refusals.push({ from: from.instanceId, to: to?.instanceId ?? null }),
    });
    expect(asked).toEqual(["claude", "grok"]);
    expect(refusals).toEqual([{ from: "claude", to: "grok" }]);
    expect(outcome).toMatchObject({ status: "reply" });
    expect(expert.seat.instanceId).toBe("grok");
  });

  it("with no seat left the expert leaves; the existing refusal surface carries the cause (no second copy)", async () => {
    const only = seat("claude", "claude-opus-5-5", "Claude Opus 5.5");
    const bench = new SeatBench([only]);
    const expert = { n: 1, persona: "skeptic", focus: "risk", seat: only };
    const outcome = await askOnSeats({
      expert,
      prompt: "propose",
      fresh: () => "propose again",
      bench,
      held: () => [],
      ask: async () => ({ status: "failed", text: "HTTP 403: This model is not available on your plan." }),
      onRefusal: () => {},
    });
    expect(outcome).toMatchObject({ status: "refused" });
    expect(String(outcome.text)).toContain("not available on your plan");
  });
});
