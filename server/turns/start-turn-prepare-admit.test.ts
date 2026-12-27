import { acceptedSendMatch } from "../messages/send-idempotency.ts";
import { Store } from "../store.ts";
import { consumeFirstReply } from "../threads/title-after-reply.ts";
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
      botmailConfined: Object.assign(() => false, { opening: () => ({}), verdict: () => undefined }),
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
    const states: unknown[] = [];
    async function admit(init: { text?: string; opts?: Record<string, unknown> } = {}, threadId = "thread") {
      const text = init.text ?? "Do the task";
      const state = createTurnState({ botId: bot.id, text, opts: init.opts ?? { cardContinuation: true }, startTurn: async () => {} });
      Object.assign(state, { bot, instance, threadId, answer: {}, plan: {}, activeMessages: [], transcript: [], tagged: [], contextOrder: [],
        integrations: {}, dispatchContext: { turnText: "Do the task", handoff: {} }, prompt: { text: "", stable: "", volatile: "" } });
      state.connectorPlan = connectorPlanForTurn(bot, instance, { origin: "owner-routine" }, "thread");
      const claim = vi.fn(() => ({ kind: "continue" as const }));
      const result = await createPrepareAdmitStartTurn(host, claim)(state);
      return { state, claim, result };
    }
    async function turn(init: Parameters<typeof admit>[0] = {}) {
      const { state, claim } = await admit(init);
      expect(claim).toHaveBeenCalledOnce();
      states.push(state);
      await createDispatchStartTurn(host)(state);
      return sendTurn.mock.calls.at(-1)![0];
    }
    return {
      admit, turn, bot, instance, selection, receipt, states,
      setRoutine: (value: boolean) => { routine = value; },
      setRoutineSubagent: (value: string | null) => { routineSubagent = value; },
      takeover: () => { takenOver = true; },
    };
}

// Exercise admission itself because a pre-armed job skips the chat engine check.
it("arms a direct title for a separate writer when the chat engine only sends turns", async () => {
  const f = fixture("codex", {
    cfg: { summaryModel: { instanceId: "writer", model: "small" } },
    personalFeatureOn: () => true,
    typedCommandForTurn: async () => ({ kind: "none" }),
    bundledKnowledgeIndex: async () => null,
    officeTurnText: (text: string) => ({ text, images: [] }),
    store: {
      titleTaskFromFirstMessage: () => ({ title: "Plan a picnic" }),
      appendMessage: () => ({ id: "request", at: 1, text: "Plan a picnic" }),
      activePath: () => [], isConfidentialThread: () => false, taskByThread: () => undefined,
    },
  });
  f.setRoutine(false);
  await f.turn({ text: "Plan a picnic", opts: {} });
  expect(consumeFirstReply("thread", "Bring cake")).toMatchObject({
    botId: f.bot.id, snippet: "Plan a picnic", request: "Plan a picnic",
  });
});

// /swarm, and its older spelling /burst, reach the engine as one instruction to
// share the request among teammates; the transcript keeps what was typed.
it("sends the same shared-work instruction for /swarm and /burst", async () => {
  const sent: string[] = [];
  for (const name of ["swarm", "burst"]) {
    const f = fixture("claudeAgent", {
      peerHopTurn: () => false,
      typedCommandForTurn: async () => ({ kind: "none" }),
      bundledKnowledgeIndex: async () => null,
      officeTurnText: (text: string) => ({ text, images: [] }),
    });
    f.setRoutine(false);
    Object.assign(f.instance.adapter.capabilities, { agentsMcp: true });
    const { state } = await f.admit({ text: `/${name} compare the two plans` });
    sent.push((state as { providerText: string }).providerText);
  }
  expect(sent[0]).toContain("coordinate_bots");
  expect(sent[0]).toContain("Request: compare the two plans");
  expect(sent[1]).toBe(sent[0]);
});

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

  // server/index-leaves/botmailConfined.ts decides, once, as the turn is admitted; the line that opens the turn keeps it
  it("saves on the line that opens a turn whether it lifts the confinement, a line already written included", async () => {
    const lines: Record<string, unknown>[] = [];
    const asked: unknown[][] = [];
    const written = (lifts: boolean) => places({
      botmailConfined: Object.assign(() => !lifts, { verdict: () => undefined, opening: (...args: unknown[]) => { asked.push([...args, lines.length]); return lifts ? { confinedOpening: false } : {}; } }),
      store: {
        activePath: () => lines,
        appendMessage: (_threadId: string, message: Record<string, unknown>) => { const row = { id: `m${lines.length}`, at: Date.now(), role: "user", kind: "text", ...message }; lines.push(row); return row; },
        patchMessage: (_threadId: string, id: string, patch: Record<string, unknown>) => Object.assign(lines.find((row) => row.id === id)!, patch),
        branchMessage: (_threadId: string, _id: string, text: string) => { const row = { id: `m${lines.length}`, at: Date.now(), role: "user", kind: "text", text }; lines.push(row); return row; },
        patchTask: () => undefined,
        isConfidentialThread: () => false,
        taskByThread: () => undefined,
        titleTaskFromFirstMessage: () => undefined,
      },
    });
    await written(false).f.turn({ text: "Finish the run.", opts: { automationSource: "schedule", continuesRun: true } });
    expect(asked.at(-1), "asked with the turn's options and words, before its line is written").toEqual(["thread", expect.objectContaining({ continuesRun: true }), "Finish the run.", 0]);
    expect(lines.at(-1)).not.toHaveProperty("confinedOpening");
    await written(true).f.turn({ text: "Read what is new", opts: {} });
    expect(lines.at(-1)).toMatchObject({ text: "Read what is new", confinedOpening: false });
    // a queue drained onto the thread wrote the line first; an edit writes its own
    const queued = { id: "queued", at: Date.now(), role: "user", kind: "text", text: "And this", queueId: "queue-1" };
    lines.push(queued);
    const { state } = await written(true).f.admit({ text: "And this", opts: { userMessage: queued } });
    expect(queued).toMatchObject({ confinedOpening: false });
    expect(state.userMessage).toMatchObject({ id: "queued", confinedOpening: false });
    await written(true).f.turn({ text: "Rather this", opts: { editedMessageId: "queued" } });
    expect(lines.at(-1)).toMatchObject({ text: "Rather this", confinedOpening: false });
  });
});

// #6241: an Auto turn starts in the person's server environment even when
// their computer is connected (#2670), and its first call on a Windows path
// of that computer failed there. The turn must be able to keep the place its
// previous turn ended on: the thread's last place is read back (lastAutoPlace
// reads the activity rows), and the move the path causes is audited like a
// computer_select move, keeps the machine their words named, and costs no
// switch of the turn's budget (#2736 counts the bot's own moves).
describe("the thread's place is kept between turns (#6241)", () => {
  it("seeds a person-asked Auto turn with the thread's last place", async () => {
    const seeded: unknown[][] = [];
    const f = fixture("claudeAgent", {
      IDENTITY: { kind: "perspicax" },
      desktopBridges: { devices: () => [{ key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: true, kind: "computer", access: null }], connected: () => true, current: () => null },
      sandboxPrincipalForTurn: () => "ada",
      orgSpeakerPrincipal: () => "ada",
      routineLineage: () => false,
      resolveTurnSpeaker: () => ({ origin: "person", principalId: "ada" }),
      turnWorksOn: () => ({ auto: true }),
      autoWorkspaceWanted: () => null,
      // The seam: where the turn is sent to start. The thread last worked on
      // the person's computer (its last Workspace line said so), so a turn
      // that continues that work asks for that place; the server answers
      // with it when it is allowed.
      autoStartTarget: (input: { wanted?: unknown }) => ({ target: input.wanted ?? "this_computer", wanted: input.wanted ?? "this_computer", fallback: null }),
      decideWorkplace: () => ({ principal: "ada", target: "user-desktop", reason: "desktop" }),
      autoComputerStateFor: (...args: unknown[]) => {
        seeded.push(args);
        return { auto: true, selected: "this_computer", routine: false, sandboxConfigured: true, desktopMounted: true, browserAvailable: true };
      },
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
    });
    await f.turn({ text: "continue mes notes", opts: {} });
    // the turn was sent to the place the thread was on, not to the cloud
    const args = seeded.at(-1)!;
    expect((args[3] as { target?: string } | null)?.target).toBe("this_computer");
  });
});

describe("retry after turn admission", () => {
  it.each(["retry", "edit", "older", "delivered"])("%s", async (scenario) => {
    const store = new Store(() => ({ instanceId: "engine", model: "chat-model" }));
    const { id, threadId } = store.createBot({});
    const resumeCursors = { engine: "current", other: "previous" };
    store.patchTask(id, threadId, { resumeCursors });
    const access = vi.fn().mockReturnValueOnce(scenario === "delivered" ? null : { reason: "no_access" });
    const f = fixture("codex", {
      store, orgEngineRefusal: access,
      accessCardFor: () => ({ botId: id, reason: "no_access", engine: "engine" }),
      resolveTurnSpeaker: () => ({ origin: "owner" }),
      typedCommandForTurn: async () => ({ kind: "none" }),
      bundledKnowledgeIndex: async () => null,
      officeTurnText: (text: string) => ({ text, images: [] }),
    });
    f.bot.id = id;
    f.setRoutine(false);
    const text = "Plan a picnic";
    const first = await f.admit({ text, opts: { sendId: "first" } }, threadId);
    expect(first.claim).toHaveBeenCalledTimes(scenario === "delivered" ? 1 : 0);
    const original = first.state.userMessage.id;
    if (scenario === "older") store.appendMessage(threadId, { role: "user", kind: "text", text });
    if (scenario === "delivered") store.appendMessage(threadId, { role: "bot", kind: "text", text: "Done" });
    const next = await f.admit({
      text: scenario === "edit" ? "Change the plan" : text,
      opts: { editedMessageId: original, sendId: "second" },
    }, threadId);
    expect(access).toHaveBeenCalledTimes(2);
    expect(next.claim).toHaveBeenCalledOnce();
    const task = store.taskByThread(id, threadId)!;
    expect(Boolean(task.rewound)).toBe(scenario !== "retry");
    expect(next.state.userMessage.sendId).toBe("second");
    if (scenario === "retry") {
      expect(task.resumeCursors).toEqual(resumeCursors);
      for (const sendId of ["first", "second"]) {
        expect(acceptedSendMatch(store.messagesFor(threadId), sendId, text)).toMatchObject({ kind: "match", message: { id: original } });
      }
      expect(next.state.userMessage.refusedBeforeDispatch).toBeUndefined();
      expect(store.messagesFor(threadId).filter(m => m.role === "user").map(m => m.id)).toEqual([original]);
    } else {
      expect(next.state.userMessage.id).not.toBe(original);
      expect(store.activePath(threadId).at(-1)?.id).toBe(next.state.userMessage.id);
    }
  });
});
