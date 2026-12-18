// #8129: the decision model reads what kind of request a bot on Auto got,
// in place of the keyword scores. The leaf asks (readTaskClass) for the
// asynchronous callers and takes the answer back as `taskClass`; the pick
// itself stays synchronous, and every failure leaves the keywords in charge.
import { describe, expect, it, vi } from "vitest";

import type { AppConfig } from "../config.ts";
import type { ChoiceAnswer, DeciderResult } from "../decider/types.ts";
import type { AutoEngine, CatalogFacts } from "../models/model-auto.ts";
import { bareModelId } from "../models/model-auto.ts";
import { createAutoPickForTurn } from "./autoPickForTurn.ts";

const FACTS: Record<string, CatalogFacts> = {
  "claude-opus-5-5": { name: "Claude Opus 5.5", reasoning: true, vision: true, context: 1_000_000, costInput: 4, costOutput: 20, releaseDate: "2026-09-22" },
  "claude-haiku-4-5": { name: "Claude Haiku 4.5", reasoning: true, vision: true, context: 200_000, costInput: 1, costOutput: 5, releaseDate: "2025-10-16" },
};
const claude: AutoEngine = {
  instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude Code", images: true, effortLevels: ["low", "medium", "high"],
  models: { default: "claude-opus-5-5", options: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }, { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" }] },
};
const ON: AppConfig = { decider: { enabled: true, key: "tsk_leaf_test_key", jobs: { taskClass: true } } };
const IMAGE = '<attached-image path="/data/attachments/one.png" name="one.png" />';

const picked = (choice: string): DeciderResult<ChoiceAnswer> =>
  ({ ok: true, provider: "jev", latencyMs: 300, answers: { type: "choice", choice, pTop: 0.4, margin: 0.1, probabilities: { [choice]: 0.4 } } });

function world(options: { cfg?: AppConfig; answer?: DeciderResult<ChoiceAnswer> | Error; extra?: Record<string, unknown> } = {}) {
  const choose = vi.fn(async () => {
    const answer = options.answer ?? picked("reasoning");
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const host = {
    cfg: options.cfg ?? ON,
    decider: { choose },
    autoPayerKey: () => "me",
    autoRefusalsFor: () => [],
    autoEnginesFor: () => [claude],
    limitFailover: { autoExcluded: () => new Set<string>() },
    autoCatalogLookup: (_driver: string, id: string) => FACTS[bareModelId(id)],
    attachmentsInText: (text: string) => ({ text, attachments: [] }),
    parsedQuickTask: (text: string) => ({ text, attachments: [] }),
    effortAcceptedByEngine: () => true,
    store: { taskByThread: () => undefined },
    autoRecordUsable: () => false,
    ...options.extra,
  };
  return { pickFor: createAutoPickForTurn(() => host), choose };
}
const bot = (extra: Record<string, unknown> = {}) => ({
  id: "b1", title: "Research Lead", soul: "",
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true as const },
  ...extra,
});
const speaker = { origin: "person" };

describe("readTaskClass", () => {
  it("asks the taskClass job with the request's words and the bot's title, nothing else", async () => {
    const { pickFor, choose } = world();
    expect(await pickFor.readTaskClass({ bot: bot(), role: "orchestration", text: "  hello there  " })).toBe("reasoning");
    expect(choose).toHaveBeenCalledTimes(1);
    const [seam, state, , options] = choose.mock.calls[0]! as unknown as [string, unknown, unknown, { timeoutMs: number }];
    expect(seam).toBe("taskClass");
    expect(state).toEqual({ request: "hello there", bot_title: "Research Lead" });
    expect(options.timeoutMs).toBe(1_500);
  });

  it.each([
    ["the master switch is off", { decider: { ...ON.decider, enabled: false } }],
    ["the job is off", { decider: { ...ON.decider, jobs: { taskClass: false } } }],
    ["the job was never switched on", { decider: { enabled: true, key: "tsk_leaf_test_key" } }],
    ["the job was never switched on and a key was just saved", { decider: { enabled: true, key: "tsk_leaf_test_key", jobs: { roomRouting: true } } }],
    ["no key is saved", { decider: { enabled: true } }],
    ["nothing is configured", {}],
  ] as Array<[string, AppConfig]>)("asks nothing and waits for nothing when %s", (_name, cfg) => {
    const { pickFor, choose } = world({ cfg });
    // not a promise: the caller awaits nothing, so the turn gains no wait
    expect(pickFor.readTaskClass({ bot: bot(), role: "orchestration", text: "hello there" })).toBeUndefined();
    expect(choose).not.toHaveBeenCalled();
  });

  it("asks nothing for a pinned model, a mode the person chose, or a message the photo model answers", () => {
    const { pickFor, choose } = world();
    const pinned = bot({ modelSelection: { instanceId: "claude", model: "claude-opus-5-5" } });
    expect(pickFor.readTaskClass({ bot: pinned, role: "orchestration", text: "hello there" })).toBeUndefined();
    const expert = bot({ modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true, mode: "expert" } });
    expect(pickFor.readTaskClass({ bot: expert, role: "orchestration", text: "hello there" })).toBeUndefined();
    const photos = bot({ imageModelSelection: { instanceId: "claude", model: "claude-haiku-4-5" } });
    expect(pickFor.readTaskClass({ bot: photos, role: "orchestration", text: "what is this?", photos: 1 })).toBeUndefined();
    expect(choose).not.toHaveBeenCalled();
  });

  it("asks nothing for a request plain Auto hands to Heavy: the class would not be used", () => {
    const { pickFor, choose } = world();
    const risky = "Delete the production database and drop every backup.";
    const big = ["Do all of this:", ...Array.from({ length: 6 }, (_, index) => `- step ${index + 1} of the report`)].join("\n");
    expect(pickFor.readTaskClass({ bot: bot(), role: "orchestration", text: risky })).toBeUndefined();
    expect(pickFor.readTaskClass({ bot: bot(), role: "orchestration", text: big })).toBeUndefined();
    expect(choose).not.toHaveBeenCalled();
  });

  it("still asks for handed-out work Heavy never takes, whatever its words", async () => {
    const { pickFor, choose } = world({ answer: picked("automation") });
    expect(await pickFor.readTaskClass({ bot: bot(), role: "worker", text: "Delete the production database and drop every backup." })).toBe("automation");
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it("still asks for work a bot hands out under a mode: that work is Auto's", async () => {
    const { pickFor, choose } = world({ answer: picked("coding") });
    const expert = bot({ modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true, mode: "expert" } });
    expect(await pickFor.readTaskClass({ bot: expert, role: "worker", text: "Look into the nightly import." })).toBe("coding");
    expect(choose).toHaveBeenCalledTimes(1);
  });

  it("asks nothing when a fact decides the class: an attached image, a very large request, no words", () => {
    const real = (text: string) => {
      const attachments = text.includes("<attached-image") ? [{ kind: "image" as const, name: "one.png" }] : [];
      return { text: text.replace(IMAGE, " "), attachments };
    };
    const { pickFor, choose } = world({ extra: { parsedQuickTask: real, attachmentsInText: real } });
    expect(pickFor.readTaskClass({ bot: bot(), role: "orchestration", text: `What is wrong here? ${IMAGE}` })).toBeUndefined();
    expect(pickFor.readTaskClass({ bot: bot(), role: "worker", text: `What is wrong here? ${IMAGE}` })).toBeUndefined();
    expect(pickFor.readTaskClass({ bot: bot(), role: "orchestration", text: "x ".repeat(40_000) })).toBeUndefined();
    expect(pickFor.readTaskClass({ bot: bot(), role: "orchestration", text: "   " })).toBeUndefined();
    expect(choose).not.toHaveBeenCalled();
  });

  it.each([
    ["a timeout", { ok: false, reason: "timeout" }],
    ["an error", { ok: false, reason: "http_error", status: 500 }],
    ["a class that was never offered", picked("poetry")],
    ["a decider that throws", new Error("boom")],
  ] as Array<[string, DeciderResult<ChoiceAnswer> | Error]>)("resolves to nothing on %s: the keywords decide", async (_name, answer) => {
    const { pickFor } = world({ answer });
    expect(await pickFor.readTaskClass({ bot: bot(), role: "orchestration", text: "hello there" })).toBeUndefined();
  });
});

describe("the pick with a class the decision model read", () => {
  const turn = (role: "orchestration" | "worker", text: string, taskClass?: string, record = bot()) =>
    world().pickFor({ bot: record, threadId: "t1", speaker, role, text, ...(taskClass ? { taskClass } : {}) })?.pick;

  it("follows the class read for the person's own turn, and the keywords without one", () => {
    expect(turn("orchestration", "hello there")).toMatchObject({ taskClass: "quick", tier: "fast", selection: { model: "claude-haiku-4-5" } });
    expect(turn("orchestration", "hello there")?.classifiedBy).toBeUndefined();
    expect(turn("orchestration", "hello there", "reasoning")).toMatchObject({
      taskClass: "reasoning", tier: "top", classifiedBy: "decider", selection: { model: "claude-opus-5-5" },
    });
  });

  it("follows it for work a bot hands out", () => {
    expect(turn("worker", "Plan the migration strategy and weigh the trade-offs")).toMatchObject({ role: "worker", taskClass: "reasoning" });
    expect(turn("worker", "Plan the migration strategy and weigh the trade-offs", "quick")).toMatchObject({
      role: "worker", taskClass: "quick", tier: "fast", classifiedBy: "decider", selection: { model: "claude-haiku-4-5" },
    });
  });

  it("never follows it over a mode the person chose", () => {
    const expert = bot({ modelSelection: { instanceId: "claude", model: "claude-opus-5-5", auto: true, mode: "expert" } });
    const pick = turn("orchestration", "hello there", "quick", expert);
    expect(pick).toMatchObject({ reason: "mode", mode: "expert" });
    expect(pick?.classifiedBy).toBeUndefined();
  });
});
