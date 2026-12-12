import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { createSummaryTasks, type SummaryTaskDeps } from "./summary-tasks.ts";

function tasks(over: Partial<SummaryTaskDeps> = {}) {
  const saved: Array<{ owner: string; value: unknown }> = [];
  const calls: Array<{ purpose: string; instanceId: string; model?: string }> = [];
  const base: SummaryTaskDeps = {
    kind: () => "solo",
    installation: () => ({ summaryModel: { instanceId: "paid", model: "nimbus-chat" } }),
    person: () => ({}),
    personOwner: () => null,
    botOwner: () => "person",
    saveInstallation: (value) => { saved.push({ owner: "installation", value }); },
    savePerson: (owner, value) => { saved.push({ owner, value }); },
    offered: () => [{ instanceId: "desk", model: "nimbus-local" }],
    assigned: () => true,
    policyRefusal: () => undefined,
    instance: (instanceId) => instanceId === "paid"
      ? { instanceId, enabled: true, generateText: async () => "paid" }
      : instanceId === "desk"
        ? { instanceId, enabled: true, generateText: async () => "local" }
        : undefined,
    followUpsEnabled: () => true,
    book: (_bot, instance, purpose) => async (_prompt, options) => {
      calls.push({ purpose, instanceId: instance.instanceId, model: options?.model });
      return "Nimbus title";
    },
    replies: () => [{ id: "m1", kind: "text", role: "bot", turnId: "turn-1" }],
    patchReply: () => {},
  };
  return { tasks: createSummaryTasks({ ...base, ...over }), calls, saved };
}

const bot = { modelSelection: { instanceId: "paid", model: "nimbus-chat" } };
const own = { instanceId: "paid", generateText: async () => "own" };

describe("summary tasks", () => {
  it("does not title or draft follow-ups on an account the person did not choose", async () => {
    const { tasks: made, calls } = tasks();
    const engine = made.botTitleEngine(bot, own);
    expect(await engine.generateText!("name this")).toBe("");
    expect(calls).toEqual([]);
    const patched: unknown[] = [];
    const refused = tasks({ patchReply: (_thread, _id, patch) => { patched.push(patch); } });
    await refused.tasks.draftSummaryFollowUps(bot, "thread-1", "The reply is ready.");
    expect(patched).toEqual([]);
    expect(refused.calls).toEqual([]);
    expect(made.route.refusal({ instanceId: "paid", model: "nimbus-chat" })).toBe("Choose a model from the provider list.");
  });

  it("titles and drafts follow-ups with the chosen local model", async () => {
    const patched: unknown[] = [];
    const { tasks: made, calls } = tasks({
      installation: () => ({ summaryModel: { instanceId: "desk", model: "nimbus-local" } }),
      patchReply: (_thread, id, patch) => { patched.push({ id, patch }); },
    });
    const engine = made.botTitleEngine(bot, own);
    expect(await engine.generateText!("name this")).toBe("Nimbus title");
    expect(calls).toEqual([{ purpose: "title", instanceId: "desk", model: "nimbus-local" }]);
    await made.draftSummaryFollowUps(bot, "thread-1", "The reply is ready.\nAsk one more thing.");
    expect(calls.map((call) => call.purpose)).toContain("follow-up");
    expect(calls.every((call) => call.instanceId === "desk")).toBe(true);
    expect(made.route.refusal({ instanceId: "desk", model: "nimbus-local" })).toBeNull();
  });

  it("keeps titles on the bot's own engine when no summary model is chosen", async () => {
    const { tasks: made, calls } = tasks({ installation: () => ({}) });
    const engine = made.botTitleEngine(bot, own);
    expect(await engine.generateText!("name this")).toBe("Nimbus title");
    expect(calls).toEqual([{ purpose: "title", instanceId: "paid", model: "nimbus-chat" }]);
  });

  it("gives the runtime subscriber the summary follow-up writer", () => {
    const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
    const start = source.indexOf("installMainRuntimeEventSubscriber(bus, () => ({");
    expect(start).toBeGreaterThan(-1);
    expect(source.slice(start, start + 800)).toContain("get draftSummaryFollowUps()");
    expect(source).toContain("summaryRefusal:");
  });
});
