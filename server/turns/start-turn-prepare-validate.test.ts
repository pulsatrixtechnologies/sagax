import { expect, it, vi } from "vitest";
import { waitClaudePrewarmed } from "../drivers/claude/warm-ready.ts";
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
    guestDrivenTurns: new Map(),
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
      guestDrivenTurns: new Map(),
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
