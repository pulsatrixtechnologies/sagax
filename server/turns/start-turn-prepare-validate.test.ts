import { expect, it } from "vitest";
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
