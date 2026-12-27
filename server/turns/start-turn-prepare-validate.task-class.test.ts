// #8129: a turn of a bot on Auto asks the decision model what kind of
// request it is before the pick, and hands the answer to the pick. A
// continuation and a live call ask nothing; with the job off the turn waits
// for nothing.
import { expect, it, vi } from "vitest";
import { createPrepareValidateStartTurn } from "./start-turn-prepare-validate.ts";
import { createTurnState } from "./start-turn-state.ts";
import type { StartTurnHost } from "./start-turn-types.ts";

function world(options: { reading?: () => Promise<string | undefined> | undefined; extra?: Record<string, unknown> } = {}) {
  const base = { instanceId: "writer", model: "nimbus-large", auto: true };
  const instances = [{ instanceId: "writer", driverKind: "codex", models: { options: [{ id: "nimbus-large" }, { id: "nimbus-fast" }] } }];
  const bot = { id: "bot", title: "Writer", modelSelection: base };
  const order: string[] = [];
  const readTaskClass = vi.fn((_input: Record<string, unknown>) => {
    order.push("read");
    return options.reading ? options.reading() : Promise.resolve("reasoning");
  });
  const pick = vi.fn((input: Record<string, unknown>) => {
    order.push("pick");
    return { payer: "me", pick: { role: "orchestration", selection: { instanceId: "writer", model: input.taskClass === "quick" ? "nimbus-fast" : "nimbus-large" }, chain: [] } };
  });
  const values: Record<string, unknown> = {
    IDENTITY: { kind: "solo" },
    workspaceMaintenance: { assertAvailable: () => {} },
    store: { bot: () => bot, projectBotForTask: () => bot, taskByThread: () => ({}), activePath: () => [] },
    limitFailover: { beforeTurn: () => undefined },
    directMachinePlan: () => ({ kind: "here" }),
    voiceCalls: { active: () => false, heldAuto: () => undefined },
    voiceSessions: new Map(),
    providerInstancesChanging: new Set(),
    boatLifecycleBusyBots: new Set(),
    turnAnswers: () => ({}),
    threadPrewarm: new Map(),
    delegationWakeBudget: { reset: () => {} },
    computerSelectionMoves: new Map(),
    hostedModels: undefined,
    namesEngine: () => true,
    guestDrivenTurns: new Map(), unprovenTurns: new Map(),
    registry: { get: (id: string) => instances.find(({ instanceId }) => instanceId === id), instances: () => instances, access: () => "subscription" },
    extractTurnImages: (text: string) => ({ text, images: [] }),
    autoPickForTurn: Object.assign(pick, { readTaskClass, photoDetour: () => null }),
    ...options.extra,
  };
  const host = new Proxy(values, { get: (target, key: string) => key in target ? target[key] : () => undefined }) as unknown as StartTurnHost;
  const validate = createPrepareValidateStartTurn(host, async (state) => ({ kind: "return", value: { model: state.bot.modelSelection.model } }));
  const run = (text: string, opts: Record<string, unknown> = {}) => validate(createTurnState({ botId: bot.id, text, opts: { threadId: "thread", ...opts }, startTurn: async () => {} }));
  return { run, readTaskClass, pick, order, bot };
}

it("asks before the pick and hands the class read to it", async () => {
  const { run, readTaskClass, pick, order } = world({ reading: async () => "quick" });
  expect(await run("hello there")).toEqual({ kind: "return", value: { model: "nimbus-fast" } });
  expect(order).toEqual(["read", "pick"]);
  expect(readTaskClass.mock.calls[0]![0]).toMatchObject({ role: "orchestration", text: "hello there" });
  expect(pick.mock.calls[0]![0]).toMatchObject({ role: "orchestration", taskClass: "quick" });
});

it("asks as a worker for work a bot handed out", async () => {
  const { run, readTaskClass, pick } = world({ reading: async () => "coding" });
  await run("Look into the nightly import.", { autoWorker: true });
  expect(readTaskClass.mock.calls[0]![0]).toMatchObject({ role: "worker" });
  expect(pick.mock.calls[0]![0]).toMatchObject({ role: "worker", taskClass: "coding" });
});

it("leaves the keywords in charge when the reading comes back empty, or when no question goes out", async () => {
  const failed = world({ reading: async () => undefined });
  expect(await failed.run("hello there")).toEqual({ kind: "return", value: { model: "nimbus-large" } });
  expect(failed.pick.mock.calls[0]![0]).not.toHaveProperty("taskClass");
  const off = world({ reading: () => undefined });
  expect(await off.run("hello there")).toEqual({ kind: "return", value: { model: "nimbus-large" } });
  expect(off.pick.mock.calls[0]![0]).not.toHaveProperty("taskClass");
});

it("asks nothing for a continuation: it keeps the thread's pick", async () => {
  const { run, readTaskClass, pick } = world();
  await run("continue", { cardContinuation: true });
  expect(readTaskClass).not.toHaveBeenCalled();
  expect(pick.mock.calls[0]![0]).toMatchObject({ role: "continue" });
  expect(pick.mock.calls[0]![0]).not.toHaveProperty("taskClass");
});

it("asks nothing on a live call: a spoken line never waits for the decision model", async () => {
  const { run, readTaskClass, pick } = world({ extra: {
    voiceCalls: { active: () => true, heldAuto: () => undefined, holdAuto: () => {} },
    voiceWarmup: { joinWithin: async () => false },
    voiceLatency: { warmJoined: () => {} },
  } });
  await run("what time is it");
  expect(readTaskClass).not.toHaveBeenCalled();
  expect(pick.mock.calls[0]![0]).not.toHaveProperty("taskClass");
});

it("asks nothing for a bot on a model its owner picked", async () => {
  const { run, readTaskClass, bot } = world();
  bot.modelSelection = { instanceId: "writer", model: "nimbus-large" } as never;
  await run("hello there");
  expect(readTaskClass).not.toHaveBeenCalled();
});

it("uses a quality backup for this continuation alone", async () => {
  const { run, pick, bot } = world();
  const qualityBackup = { instanceId: "writer", model: "nimbus-fast" };
  expect(await run("resume", { cardContinuation: true, qualityBackup })).toMatchObject({ value: { model: "nimbus-fast" } });
  expect(pick).not.toHaveBeenCalled();
  expect(bot.modelSelection.auto).toBe(true);
  expect(await run("another question")).toMatchObject({ value: { model: "nimbus-large" } });
});
