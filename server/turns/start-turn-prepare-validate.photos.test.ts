// A bot on a model its owner picked runs the turn of a
// message that carries pictures on its photo model, and only that turn.
import { expect, it } from "vitest";
import { createPrepareValidateStartTurn } from "./start-turn-prepare-validate.ts";
import { createTurnState } from "./start-turn-state.ts";
import type { StartTurnHost } from "./start-turn-types.ts";

const PICTURE = '<attached-image path="/data/attachments/one.png" name="one.png" />';

function world(last = "", extra: Record<string, unknown> = {}) {
  const own = { instanceId: "writer", model: "nimbus-large" };
  const photo = { instanceId: "computer", model: "acme-vision" };
  const instances = [own, photo].map(({ instanceId, model }) => ({ instanceId, driverKind: "codex", models: { options: [{ id: model }] } }));
  const bot = { id: "bot", modelSelection: own, imageModelSelection: photo };
  const asked: string[] = [];
  const values: Record<string, unknown> = {
    IDENTITY: { kind: "solo" },
    workspaceMaintenance: { assertAvailable: () => {} },
    store: { bot: () => bot, projectBotForTask: () => bot, taskByThread: () => ({}), activePath: () => [{ role: "user", kind: "text", text: last }] },
    limitFailover: { beforeTurn: () => undefined },
    directMachinePlan: () => ({ kind: "here" }),
    voiceCalls: { active: () => false },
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
    extractTurnImages: (text: string) => { asked.push(text); return { text, images: text.includes("<attached-image") ? [{ path: "/data/attachments/one.png" }] : [] }; },
    // never an Auto turn here; the detour is the photo model whenever it can run
    autoPickForTurn: Object.assign(() => null, { photoDetour: () => ({ selection: photo, reason: "photos" }) }),
    ...extra,
  };
  const host = new Proxy(values, { get: (target, key: string) => key in target ? target[key] : () => undefined }) as unknown as StartTurnHost;
  const validate = createPrepareValidateStartTurn(host, async (state) => ({ kind: "return", value: { on: state.instance.instanceId, model: state.model ?? state.bot.modelSelection.model, detour: state.fastDetour } }));
  const run = (text: string, opts: Record<string, unknown> = {}) => validate(createTurnState({ botId: bot.id, text, opts: { threadId: "thread", ...opts }, startTurn: async () => {} }));
  return { run, asked, bot };
}

it("runs a message that carries pictures on the bot's photo model, as a detour of that turn", async () => {
  const { run, bot } = world();
  expect(await run(`What is on this picture? ${PICTURE}`)).toEqual({ kind: "return", value: { on: "computer", model: "acme-vision", detour: true } });
  // the conversation keeps the model its owner picked
  expect(bot.modelSelection).toEqual({ instanceId: "writer", model: "nimbus-large" });
});

it("leaves a message with no picture on the bot's own model", async () => {
  const { run } = world();
  expect(await run("And without a picture?")).toEqual({ kind: "return", value: { on: "writer", model: "nimbus-large", detour: false } });
});

it("keeps a card's continuation on the model that answers the person's last message", async () => {
  expect(await world(`Read it ${PICTURE}`).run("continue", { cardContinuation: true })).toMatchObject({ value: { on: "computer" } });
  expect(await world("No picture").run("continue", { cardContinuation: true })).toMatchObject({ value: { on: "writer" } });
});

it("keeps a call on the fast model the call picked, even when the message carries a picture", async () => {
  const call = { instanceId: "writer", model: "nimbus-fast" };
  const spoken = world("", { voicePickForTurn: () => ({ selection: call }) });
  expect(await spoken.run(`${PICTURE}`, { callBrainFallback: true })).toMatchObject({ value: { on: "writer", model: "nimbus-fast", detour: true } });
  expect(spoken.bot.modelSelection).toEqual({ instanceId: "writer", model: "nimbus-large" });
  // Changed when main took over the call pick: a warm-up predicts the fast
  // model only for a pinned call with a brain fallback, and a realtime call
  // warms the conversation's own model. This test used to expect the fast
  // model for any call warm-up, which was this branch's own earlier rule.
  // What the photo model must still hold is kept: it never replaces a call
  // pick, and a warm-up reads no picture and never runs it.
  const warm = world("", { voicePickForTurn: () => ({ selection: call }) });
  expect(await warm.run(PICTURE, { warmOnly: true, voiceCall: { id: "call" }, callBrainFallback: true })).toMatchObject({ value: { on: "writer", model: "nimbus-fast" } });
  expect(warm.asked).toEqual([]);
  const realtime = world("", { voicePickForTurn: () => ({ selection: call }) });
  expect(await realtime.run(PICTURE, { warmOnly: true, voiceCall: { id: "call" } })).toMatchObject({ value: { on: "writer", model: "nimbus-large" } });
  expect(realtime.asked).toEqual([]);
});

it("reads no picture for a compaction, and never moves a turn an account retry placed", async () => {
  const compact = world();
  expect(await compact.run(PICTURE, { compactOnly: true })).toMatchObject({ value: { on: "writer" } });
  expect(compact.asked).toEqual([]);
  const retry = { selection: { instanceId: "writer", model: "nimbus-large" }, tried: ["computer"] };
  expect(await world().run(PICTURE, { accountRetry: retry })).toMatchObject({ value: { on: "writer", detour: false } });
});
