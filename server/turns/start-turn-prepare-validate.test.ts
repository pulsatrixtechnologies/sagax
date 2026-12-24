import { afterEach, expect, it, vi } from "vitest";
import { waitClaudePrewarmed } from "../drivers/claude/warm-ready.ts";
import { clearEngineRefusal, noteEngineRefusal } from "../engines/engine-refusals.ts";
import { VoiceCallWarmup } from "../voice/voice-call-warmup.ts";
import { VoiceLatencyLog } from "../voice/voice-latency.ts";
import { createPrepareValidateStartTurn } from "./start-turn-prepare-validate.ts";
import { createTurnState } from "./start-turn-state.ts";
import type { StartTurnHost } from "./start-turn-types.ts";

it("keeps the selected spare when the prompt names a plugin on the refused account", async () => {
  const original = { instanceId: "original", model: "chat-model" };
  const spare = { ...original, instanceId: "spare" };
  const instances = [original, spare].map(({ instanceId, model }) => ({
    instanceId, driverKind: "claudeAgent", models: { options: [{ id: model }] },
  }));
  const bot = { id: "bot", modelSelection: original };
  const values: Record<string, unknown> = {
    IDENTITY: { kind: "solo" },
    workspaceMaintenance: { assertAvailable: () => {} },
    store: { bot: () => bot, projectBotForTask: () => bot, taskByThread: () => ({}) },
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
    registry: {
      get: (id: string) => instances.find(({ instanceId }) => instanceId === id),
      instances: () => instances,
      access: () => "subscription",
    },
    accountManagedPlugins: (id: string) => id === "original" ? ["Nimbus"] : [],
  };
  const host = new Proxy(values, { get: (target, key: string) => key in target ? target[key] : () => undefined }) as unknown as StartTurnHost;
  const validate = createPrepareValidateStartTurn(host, async (state) => ({ kind: "return", value: state.instance.instanceId }));
  const run = (accountRetry?: { selection: typeof spare; tried: string[] }) => validate(createTurnState({
    botId: bot.id, text: "Find the report in Nimbus", opts: { threadId: "thread", accountRetry }, startTurn: async () => {},
  }));
  expect(await run({ selection: spare, tried: [original.instanceId] })).toEqual({ kind: "return", value: "spare" });
});

// #6405, D-20261205-020: a refused sign-in is remembered for the payer, so the
// next message starts on another account of the same provider. The hold is
// the engine's, not the thread's, so another conversation skips it too.
// D-20261206-037: automatic switching off keeps the selected account.
const heldEngine = "original";
const heldAccount = JSON.stringify(["server", "organization", "primary"]);

function signedOutHost(failover: "on" | "off") {
  const original = { instanceId: "original", model: "chat-model" };
  const spare = { ...original, instanceId: "spare" };
  const instances = [original, spare].map(({ instanceId, model }) => ({
    instanceId, driverKind: "claudeAgent", models: { options: [{ id: model }] },
  }));
  const bot = { id: "bot", modelSelection: original };
  const values: Record<string, unknown> = {
    IDENTITY: { kind: "solo" },
    workspaceMaintenance: { assertAvailable: () => {} },
    store: { bot: () => bot, projectBotForTask: () => bot, taskByThread: () => ({}) },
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
    registry: {
      get: (id: string) => instances.find(({ instanceId }) => instanceId === id),
      instances: () => instances,
      access: () => "subscription",
    },
    accountManagedPlugins: () => [],
    routineEngineForBot: (_bot: unknown, _speaker: unknown, instanceId: string) => ({
      engine: instanceId, account: heldAccount, signedIn: instanceId !== heldEngine,
    }),
  };
  if (failover === "off") process.env.SAGAX_LIMIT_FAILOVER = "0";
  else delete process.env.SAGAX_LIMIT_FAILOVER;
  const host = new Proxy(values, { get: (target, key: string) => key in target ? target[key] : () => undefined }) as unknown as StartTurnHost;
  const validate = createPrepareValidateStartTurn(host, async (state) => ({ kind: "return", value: state.instance.instanceId }));
  return (threadId: string) => validate(createTurnState({
    botId: bot.id, text: "hello", opts: { threadId }, startTurn: async () => {},
  }));
}

afterEach(() => {
  clearEngineRefusal(heldEngine, heldAccount);
});

// #6786 meets [D-20261207-080]: the account remap is called through the
// promise it returns, not awaited, so the unattended refused-account note
// must run after that promise settles and before the turn dispatches. An
// `await` at the remap call site would add the microtask break #6786 removed.
// A routine, webhook or wake keeps the account the remap left it on (a
// person's turn is the one the remap may move); the note then reads that
// account and moves the turn onto the bot's fallback.
function fallbackHost(selectModel: { instanceId: string; model: string }, extra: Record<string, unknown> = {}, spareAlso: string[] = []) {
  const spare = { instanceId: "spare", model: "backup-model" };
  const instances = [selectModel, spare].map(({ instanceId, model }) => ({
    instanceId, driverKind: "claudeAgent", models: { options: [model, ...(instanceId === spare.instanceId ? spareAlso : [])].map((id) => ({ id })) }, enabled: true,
  }));
  const projectBot = (id: string, modelSelection: { instanceId: string; model: string }) => ({ id, threadId: "home", modelSelection });
  let live: { bot?: { modelSelection: { instanceId: string; model: string } } } = {};
  const notices: Array<{ backup: string; cause: string; engine: string }> = [];
  const values: Record<string, unknown> = {
    IDENTITY: { kind: "solo" },
    workspaceMaintenance: { assertAvailable: () => {} },
    store: {
      bot: () => projectBot("bot", selectModel),
      projectBotForTask: (id: string) => projectBot(id, live.bot?.modelSelection ?? selectModel),
      taskByThread: () => ({}),
    },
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
    registry: {
      get: (id: string) => instances.find(({ instanceId }) => instanceId === id),
      instances: () => instances,
      access: () => "subscription",
    },
    accountManagedPlugins: () => [],
    autoRefusalsFor: () => [{ instanceId: selectModel.instanceId, model: selectModel.model, reason: "refused" }],
    botRecoveryBackups: () => [spare],
    botMainThread: () => "home",
    turnModelSwitches: { set: () => {} },
    engineDisplayName: (engine: { displayName?: string; instanceId: string }) => engine.displayName ?? engine.instanceId,
    refusedAccountOrgBound: () => false,
    raiseEngineFallback: (_bot: unknown, _thread: string, engine: { engine: string }, backupName: string, cause: string) => {
      notices.push({ backup: backupName, cause, engine: engine.engine });
      return true;
    },
    ...extra,
  };
  const host = new Proxy(values, { get: (target, key: string) => key in target ? target[key] : () => undefined }) as unknown as StartTurnHost;
  const validate = createPrepareValidateStartTurn(host, async (turnState) => {
    live = turnState as unknown as typeof live;
    return { kind: "return", value: turnState.instance.instanceId, model: turnState.bot.modelSelection.model };
  });
  const run = () => validate(createTurnState({
    botId: "bot", text: "do the round", opts: { threadId: "thread-routine", automationSource: "schedule" }, startTurn: async () => {},
  }));
  return { host, validate, run, notices, spare };
}

it("moves an unattended turn onto the bot's fallback after the account remap settles (#6786)", async () => {
  // The account the turn starts on is refused. The remap settles first (its
  // promise), then the note reads that account, moves the turn onto the
  // bot's fallback and raises the one card, before the turn dispatches.
  const selectModel = { instanceId: "original", model: "chat-model" };
  const { run, notices, spare } = fallbackHost(selectModel);
  const result = await run();
  expect(result.kind).toBe("return");
  expect(notices).toEqual([{ backup: spare.instanceId, cause: "signed_out", engine: "original" }]);
});

it("moves the turn even when the conversation is already pre-warmed (#6786)", async () => {
  // A pre-warmed conversation joins before the remap with no await, so an
  // unawaited note would never run. The note is chained on the remap's
  // promise and awaited after the admission check, so it runs here too.
  const selectModel = { instanceId: "original", model: "chat-model" };
  const { run, notices, spare } = fallbackHost(selectModel, {
    threadPrewarm: new Map([["thread-routine", Promise.resolve()]]),
  });
  const result = await run();
  expect(result.kind).toBe("return");
  expect(notices).toEqual([{ backup: spare.instanceId, cause: "signed_out", engine: "original" }]);
});

// [D-20261210-016] The move reaches the engine the turn runs on (read right
// after it), and a routine keeps its own model there when that account lists it.
it("runs a refused routine on the fallback account, with the routine's model when that account lists it", async () => {
  const selectModel = { instanceId: "original", model: "chat-model" };
  const routine = { activeRoutineRunForThread: () => ({ botId: "bot", model: "routine-model" }) };
  const listed = fallbackHost(selectModel, routine, ["routine-model"]);
  expect(await listed.run()).toEqual({ kind: "return", value: "spare", model: "routine-model" });
  expect(listed.notices).toEqual([{ backup: "spare", cause: "signed_out", engine: "original" }]);
  const unlisted = fallbackHost(selectModel, routine);
  expect(await unlisted.run()).toEqual({ kind: "return", value: "spare", model: "backup-model" });
  expect(unlisted.notices).toHaveLength(1);
});

function withFailover<T>(mode: "on" | "off", run: () => Promise<T>): Promise<T> {
  const previous = process.env.SAGAX_LIMIT_FAILOVER;
  if (mode === "off") process.env.SAGAX_LIMIT_FAILOVER = "0";
  else delete process.env.SAGAX_LIMIT_FAILOVER;
  return run().finally(() => {
    if (previous === undefined) delete process.env.SAGAX_LIMIT_FAILOVER;
    else process.env.SAGAX_LIMIT_FAILOVER = previous;
  });
}

it("starts the next message on the other account, in this conversation or another, until the refused one is signed in again (#6405)", async () => {
  noteEngineRefusal({ engine: heldEngine, account: heldAccount, cause: "signed_out", at: Date.now() });
  await withFailover("on", async () => {
    const run = signedOutHost("on");
    expect(await run("thread-a")).toEqual({ kind: "return", value: "spare" });
    expect(await run("thread-b")).toEqual({ kind: "return", value: "spare" });
    clearEngineRefusal(heldEngine, heldAccount, Date.now() + 1, true);
    expect(await run("thread-a")).toEqual({ kind: "return", value: "original" });
  });
});

it("keeps the signed-out account when automatic switching is off (#6405, D-20261206-037)", async () => {
  noteEngineRefusal({ engine: heldEngine, account: heldAccount, cause: "signed_out", at: Date.now() });
  await withFailover("off", async () => {
    const run = signedOutHost("off");
    expect(await run("thread-a")).toEqual({ kind: "return", value: "original" });
  });
});

it("skips a signed-out account onto another sign-in, never the provider's api-key instance (#6405)", async () => {
  noteEngineRefusal({ engine: heldEngine, account: heldAccount, cause: "signed_out", at: Date.now() });
  await withFailover("on", async () => {
    const original = { instanceId: "original", model: "chat-model" };
    const instances = ["original", "api-key", "spare"].map((instanceId) => ({
      instanceId, driverKind: "claudeAgent", models: { options: [] as { id: string }[] },
    }));
    const bot = { id: "bot", modelSelection: original };
    const values: Record<string, unknown> = {
      IDENTITY: { kind: "solo" },
      workspaceMaintenance: { assertAvailable: () => {} },
      store: { bot: () => bot, projectBotForTask: () => bot, taskByThread: () => ({}) },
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
      registry: {
        get: (id: string) => instances.find(({ instanceId }) => instanceId === id),
        instances: () => instances,
        access: () => "subscription",
      },
      accountManagedPlugins: () => [],
      providerConfigs: () => ({ "api-key": { access: "api" } }),
      routineEngineForBot: (_bot: unknown, _speaker: unknown, instanceId: string) => ({
        engine: instanceId, account: heldAccount, signedIn: instanceId !== heldEngine,
      }),
    };
    const host = new Proxy(values, { get: (target, key: string) => key in target ? target[key] : () => undefined }) as unknown as StartTurnHost;
    const validate = createPrepareValidateStartTurn(host, async (state) => ({ kind: "return", value: state.instance.instanceId }));
    const result = await validate(createTurnState({ botId: bot.id, text: "hello", opts: { threadId: "thread-api" }, startTurn: async () => {} }));
    expect(result).toEqual({ kind: "return", value: "spare" });
  });
});

// M-20261207-025: on a call, the first spoken turn waited for the call's
// warm with no cap of its own, and a Claude warm waited for an `init` the real
// CLI prints only once it has a prompt, so it always ran to its 120 s cap: a
// first line said 10 s into the call waited about 110 s. A call turn now
// waits at most VOICE_TURN_WARM_JOIN_MS (D-20261206-112) and says so on its
// latency line; the warm goes on for the turn to take its process over.
it("starts a call's first turn within 2 s when the call's warm is still waiting on its engine", async () => {
  vi.useFakeTimers();
  try {
    const bot = { id: "bot", modelSelection: { instanceId: "engine", model: "chat-model" } };
    const instances = [{ instanceId: "engine", driverKind: "claudeAgent", models: { options: [{ id: "chat-model" }] } }];
    const lines: string[] = [];
    const voiceLatency = new VoiceLatencyLog(() => Date.now(), (line) => lines.push(line));
    const voiceWarmup = new VoiceCallWarmup();
    const values: Record<string, unknown> = {
      IDENTITY: { kind: "solo" },
      workspaceMaintenance: { assertAvailable: () => {} },
      store: { bot: () => bot, projectBotForTask: () => bot, taskByThread: () => ({}) },
      limitFailover: { beforeTurn: () => undefined },
      directMachinePlan: () => ({ kind: "here" }),
      voiceCalls: { active: () => ({ callId: "call-0123456789" }) },
      voiceSessions: new Map(),
      voiceWarmup,
      voiceLatency,
      providerInstancesChanging: new Set(),
      boatLifecycleBusyBots: new Set(),
      turnAnswers: () => ({}),
      threadPrewarm: new Map(),
      delegationWakeBudget: { reset: () => {} },
      computerSelectionMoves: new Map(),
      hostedModels: undefined,
      namesEngine: () => true,
      guestDrivenTurns: new Map(), unprovenTurns: new Map(),
      registry: { get: () => instances[0], instances: () => instances, access: () => "subscription" },
      accountManagedPlugins: () => [],
    };
    const host = new Proxy(values, { get: (target, key: string) => key in target ? target[key] : () => undefined }) as unknown as StartTurnHost;
    let admittedAt: number | undefined;
    const validate = createPrepareValidateStartTurn(host, async () => {
      admittedAt = Date.now();
      return { kind: "return", value: "admitted" };
    });
    // The call opens: its warm launched the engine, which says nothing
    // until it has a prompt (the warm's own wait, with its own cap).
    const engine = { sawInit: false, closing: false };
    let warmAborted = false;
    voiceWarmup.begin("thread", "call-0123456789", (signal) => {
      signal.addEventListener("abort", () => { warmAborted = true; });
      return waitClaudePrewarmed(engine as never, signal);
    });
    // The person speaks 10 s into the call.
    await vi.advanceTimersByTimeAsync(10_000);
    voiceLatency.received("thread", "utt-00000001");
    const sentAt = Date.now();
    const turn = validate(createTurnState({ botId: bot.id, text: "hello", opts: { threadId: "thread" }, startTurn: async () => {} }));
    while (admittedAt === undefined && Date.now() - sentAt < 130_000) await vi.advanceTimersByTimeAsync(100);
    const waited = (admittedAt ?? Number.POSITIVE_INFINITY) - sentAt;
    expect(waited, `the turn waited ${waited} ms for the call's warm`).toBeLessThan(2_000);
    await expect(turn).resolves.toEqual({ kind: "return", value: "admitted" });
    // The warm goes on: the engine it launched is what the turn takes over.
    expect(warmAborted).toBe(false);
    voiceLatency.mark("thread", "dispatch");
    voiceLatency.mark("thread", "engine", { warm: true });
    voiceLatency.mark("thread", "firstToken");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[voice-latency\] utt=utt-00000001 received->dispatch \d+ms \(warm-up 1500ms, cap\) dispatch->engine/);
  } finally {
    vi.useRealTimers();
  }
});
