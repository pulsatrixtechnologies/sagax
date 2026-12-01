import { describe, expect, it, vi } from "vitest";
import { effortForModel } from "../../shared/model-capabilities.ts";
import { routineTurnEffort } from "../../shared/routine-effort.ts";
import { effortAcceptedByEngine, resolveEngineTurnEffort } from "../../shared/ultracode-effort.ts";
import { createConnectorPlanForTurn } from "../connectors/turn-plan.ts";
import { createPrepareAdmitStartTurn } from "./start-turn-prepare-admit.ts";
import { createDispatchStartTurn } from "./start-turn-dispatch.ts";
import { createTurnState } from "./start-turn-state.ts";
import type { StartTurnHost } from "./start-turn-types.ts";
import type { SendTurnInput } from "../contracts.ts";

// One turn, admitted and dispatched, against a host that does nothing else.
// `over` replaces the answers of one turn: the server it stands for, and what
// its turn is told about the person's computers.
function fixture(driverKind = "codex", over: Record<string, unknown> = {}) {
    const selection = { instanceId: "engine", model: "chat-model", effort: "high" as const };
    const bot = { id: "bot", name: "Runner", modelSelection: selection as typeof selection & { fast?: { instanceId: string; model: string } }, contextWindow: undefined as number | undefined };
    const sendTurn = vi.fn(async (_input: SendTurnInput) => ({}));
    const instance = { instanceId: "engine", driverKind, models: { options: [{ id: "chat-model" }, { id: "routine-model" }] },
      adapter: { capabilities: { effortLevels: ["low", "high"] }, sendTurn } };
    let routine = true;
    let takenOver = false;
    let routineSubagent: string | null = null;
    const receipt = new Map();
    const noOp = vi.fn();
    // Turn setup gives every turn its connector plan (start-turn-setup.ts,
    // #3368); this fixture skips setup, so it computes the plan the same way.
    const connectorPlanForTurn = createConnectorPlanForTurn<typeof bot & { toolScope?: unknown }, typeof instance>({
      accountConnectorInput: (_bot, engine, speaker) => ({ identity: "solo", restrictedByPolicy: false, driver: engine.driverKind, instanceId: engine.instanceId, speaker, ownerPrincipalId: "", localPrincipalId: "" }),
      withholdHostToolsFor: () => false,
    });
    const values: Record<string, unknown> = {
      IDENTITY: { kind: "solo" }, cfg: {}, turnStartLogLine: () => "fixture turn", voiceLatency: { mark: noOp },
      extractTurnImages: (text: string) => ({ text, images: [], videos: [] }), promptWithDataContext: (text: string) => text,
      quietTurnThreads: new Set(), autoTurnsByThread: new Map(), turnRunByThread: receipt, turnModelRequested: new Map(), turnRunFor: (value: unknown) => value,
      effortAcceptedByEngine, effortForModel, resolveEngineTurnEffort,
      routineModelForTurn: () => routine && !takenOver ? { model: "routine-model" } : null,
      routineSubagentModelForTurn: () => routineSubagent && !takenOver ? { model: routineSubagent } : null,
      routineEffortForTurn: (_botId: string, _threadId: string, engine: typeof instance) => routineTurnEffort({
        effort: routine ? "low" : undefined, botInstanceId: "engine", turnInstanceId: engine.instanceId,
        takenOver, levels: ["low", "high"],
      }),
      store: { activePath: () => [], appendMessage: noOp, isConfidentialThread: () => false, taskByThread: () => undefined },
      coordinator: { answer: () => false }, voiceCalls: { active: () => false }, resolveTurnSpeaker: () => ({ origin: "owner-routine" }),
      remoteComputerForTurn: () => ({}), turnWorksOn: () => ({}), decideWorkplace: () => ({ principal: "person" }),
      workplaceTurnText: (text: string) => ({ text }), withWorkplaceNote: (text: string) => text,
      handoffs: { dispatching: noOp }, directTurnClaimIsCurrent: () => true, directTurnClaimExists: () => true,
      fitTurnImagesForModel: async () => [], botRecoveryBackups: () => [],
      withDesktopModelPerson: (_person: unknown, work: () => unknown) => work(), runAsBotEngine: (_botId: string, work: () => unknown) => work(),
      guardTurnDispatch: (work: unknown) => work, withRecalled: (_recalled: unknown, text: string) => text,
      savedSteps: { dispatch: { sendTurn: (_engine: unknown, _replay: unknown, input: SendTurnInput, dispatch: (input: SendTurnInput) => unknown) => dispatch(input) } },
      managedPolicy: { restrictsMcp: () => false }, connectorPlanForTurn,
      // #4417: the size in force, as the server resolves it (shared/context-size.ts)
      turnContextWindow: (turnBot: typeof bot) => turnBot.contextWindow,
      ...over,
    };
    const host = new Proxy(values, { get: (target, key: string) => target[key] ?? noOp }) as unknown as StartTurnHost;
    async function turn(init: { text?: string; opts?: Record<string, unknown> } = {}) {
      const text = init.text ?? "Do the task";
      const state = createTurnState({ botId: bot.id, text, opts: init.opts ?? { cardContinuation: true }, startTurn: async () => {} });
      Object.assign(state, { bot, instance, threadId: "thread", answer: {}, plan: {}, activeMessages: [], transcript: [], tagged: [], contextOrder: [],
        integrations: {}, dispatchContext: { turnText: "Do the task", handoff: {} }, prompt: { text: "", stable: "", volatile: "" } });
      state.connectorPlan = connectorPlanForTurn(bot, instance, { origin: "owner-routine" }, "thread");
      const claim = vi.fn(() => ({ kind: "continue" as const }));
      await createPrepareAdmitStartTurn(host, claim)(state);
      expect(claim).toHaveBeenCalledOnce();
      await createDispatchStartTurn(host)(state);
      return sendTurn.mock.calls.at(-1)![0];
    }
    return {
      turn, bot, selection, receipt,
      setRoutine: (value: boolean) => { routine = value; },
      setRoutineSubagent: (value: string | null) => { routineSubagent = value; },
      takeover: () => { takenOver = true; },
    };
}

describe("routine effort at turn admission and dispatch", () => {
  // #4417: the bot's context size reaches its next turn, and only when set
  it("sends the bot's context size with the turn, and nothing without one", async () => {
    const f = fixture("claudeAgent");
    f.setRoutine(false);
    expect((await f.turn()).contextWindow).toBeUndefined();
    f.bot.contextWindow = 200_000;
    expect(await f.turn()).toMatchObject({ model: "chat-model", contextWindow: 200_000 });
  });

  it.each(["codex", "claudeAgent"])("sends low routine effort to %s and its sub-agents; chat keeps the bot's settings", async (driver) => {
    const f = fixture(driver);
    expect(await f.turn()).toMatchObject({ model: "routine-model", effort: "low", subagentEffort: "low", subagentModel: "routine-model" });
    expect(f.receipt.get("thread")).toMatchObject({ model: "routine-model", effort: "low" });
    expect(f.bot.modelSelection).toBe(f.selection);
    f.setRoutine(false);
    const chat = await f.turn();
    expect(chat).toMatchObject({ model: "chat-model", effort: "high" });
    expect(chat.subagentEffort).toBeUndefined();
    expect(chat.subagentModel).toBeUndefined();
    expect(f.bot.modelSelection).toEqual({ instanceId: "engine", model: "chat-model", effort: "high" });
  });

  it("leaves the takeover's settings in place", async () => {
    const f = fixture();
    f.takeover();
    expect(await f.turn()).toMatchObject({ model: "chat-model", effort: "high" });
  });

  it("derives Claude subagentModel from the bot's fast model when no routine model is set (#2038)", async () => {
    const f = fixture("claudeAgent");
    f.setRoutine(false);
    f.bot.modelSelection = {
      ...f.selection,
      fast: { instanceId: "engine", model: "haiku-fast" },
    };
    const chat = await f.turn();
    expect(chat).toMatchObject({ model: "chat-model", effort: "high", subagentModel: "haiku-fast" });
  });

  it("lets a per-routine subagentModel override the fast model without changing the main model (#2038)", async () => {
    const f = fixture("claudeAgent");
    f.setRoutine(false);
    f.setRoutineSubagent("sonnet-workers");
    f.bot.modelSelection = {
      ...f.selection,
      fast: { instanceId: "engine", model: "haiku-fast" },
    };
    const chat = await f.turn();
    expect(chat).toMatchObject({ model: "chat-model", subagentModel: "sonnet-workers" });
  });
});

// M-20261129-036: the person's own words name one of *their* computers, and the
// turn works on that machine for the rest of the turn. Only their own line may
// do it: another bot's sentence, a peer's ask, a card continuation, a
// coordination line or a send a bot wrote names nothing.
describe("the computer the person's own line names", () => {
  const rows = [
    { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, kind: "computer", access: null },
    { key: "portable-dada", name: "Portable d'Ada", platform: "macos", online: false, kind: "computer", access: null },
  ];
  function places(over: Record<string, unknown> = {}) {
    const seeded: unknown[][] = [];
    const f = fixture("claudeAgent", {
      IDENTITY: { kind: "perspicax" },
      // The person's device rows, as the bridge reports them.
      desktopBridges: { devices: () => rows, connected: () => true, current: () => null },
      sandboxPrincipalForTurn: () => "ada",
      orgSpeakerPrincipal: () => "ada",
      routineLineage: () => false,
      resolveTurnSpeaker: () => ({ origin: "owner" }),
      turnWorksOn: () => ({ auto: true }),
      autoWorkspaceWanted: () => null,
      autoStartTarget: () => null,
      decideWorkplace: () => ({ principal: "ada", target: "user-sandbox", reason: "sandbox" }),
      // The seam: what the turn is told about their computers, and the machine
      // their words named (the last argument).
      autoComputerStateFor: (...args: unknown[]) => {
        seeded.push(args);
        return { auto: true, routine: false, sandboxConfigured: true, desktopMounted: true, browserAvailable: true };
      },
      // A person's own line reaches places a card continuation never reaches;
      // these are the same answers the server gives an ordinary message.
      store: {
        activePath: () => [],
        appendMessage: (_threadId: string, message: Record<string, unknown>) => ({ id: "m1", at: Date.now(), role: "user", kind: "text", ...message }),
        isConfidentialThread: () => false,
        taskByThread: () => undefined,
        titleTaskFromFirstMessage: () => undefined,
      },
      desktopLocalModels: { assertAvailable: () => undefined },
      typedCommandForTurn: async () => ({ kind: "none" as const }),
      bundledKnowledgeIndex: async () => null,
      isSmallTalk: () => false,
      listeningSoFarFor: (_threadId: string, _person: unknown, text: string) => text,
      officeTurnText: (text: string) => ({ text, images: [] }),
      turnClockEnabled: () => false,
      principals: { byId: () => null },
      ...over,
    });
    return { f, seeded };
  }

  it("seeds the machine their own words named, and lists their computers", async () => {
    const { f, seeded } = places();
    await f.turn({ text: "ouvre mes notes sur mon Mac", opts: {} });
    const args = seeded.at(-1)!;
    expect((args[5] as { key: string }[]).map((entry) => entry.key)).toEqual(["mac-mini-dada", "portable-dada"]);
    expect(args[6]).toBe("mac-mini-dada");
  });

  it("names nothing when the words come from another bot's ask", async () => {
    const { f, seeded } = places();
    await f.turn({ text: "ouvre mes notes sur mon Mac", opts: { peerAsk: { from: "bot:neighbour" } } });
    const args = seeded.at(-1)!;
    // their computers still ride on the turn: only the pin is refused
    expect((args[5] as { key: string }[]).length).toBe(2);
    expect(args[6]).toBeUndefined();
  });

  it("names nothing on a card continuation or a send a bot wrote", async () => {
    const card = places();
    await card.f.turn({ text: "ouvre mes notes sur mon Mac", opts: { cardContinuation: true } });
    expect(card.seeded.at(-1)![6]).toBeUndefined();
    const act = places({ isBotActSend: () => true });
    await act.f.turn({ text: "ouvre mes notes sur mon Mac", opts: { sendId: "act-0123456789abcdef" } });
    expect(act.seeded.at(-1)![6]).toBeUndefined();
  });
});
