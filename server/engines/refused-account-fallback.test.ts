// [D-20261207-080] An unattended routine, webhook or wake whose model account
// is refused runs on the bot's fallback. The owner is told once, with the
// account card that already exists, never a new notice and never a banner.
import { describe, expect, it } from "vitest";

import { handleRuntimeLifecycle } from "../runtime-events/runtime-lifecycle.ts";
import { clearEngineRefusal, noteEngineRefusal } from "./engine-refusals.ts";
import { createEngineFallbackCards, engineFallbackCard, engineFallbackKey, engineFallbackWords } from "./engine-fallback-card.ts";
import { accountCardCoversRoutineAlert, moveUnattendedRefusedAccount, noteRefusedAccountFailure, noteRefusedAccountTurn } from "./refused-account-fallback.ts";

const selection = { instanceId: "engine-north", model: "north-large" };
const south = { instanceId: "engine-south", model: "south-small" };
const east = { instanceId: "engine-east", model: "east-fast" };
const refused = [{ instanceId: "engine-north", model: "north-large", reason: "refused" }];

describe("unattended work on a refused account [D-20261207-080]", () => {
  it("runs on the bot's first healthy fallback", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection, backups: [south], excluded: refused, refusals: [],
    })).toEqual({ engineId: "engine-north", kind: "refused", cause: "signed_out", selection: south });
  });

  it("leaves a person's turn on the model they still have to change", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: false, selection, backups: [south], excluded: refused, refusals: [],
    })).toBeNull();
  });

  it("does not treat a usage limit as a refused account", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection, backups: [south], excluded: [],
      refusals: [{ engine: "engine-north", cause: "usage_limit" }],
    })).toBeNull();
  });

  it("names the account when the bot has no fallback, and does not invent one", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection, backups: [],
      excluded: [{ instanceId: "engine-north", reason: "reconnect" }], refusals: [],
    })).toEqual({ engineId: "engine-north", kind: "disconnected", cause: "signed_out" });
  });

  it("skips a fallback whose account is refused too", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection, backups: [south, east],
      excluded: [{ instanceId: "engine-north", reason: "refused" }, { instanceId: "engine-south", reason: "credentials" }],
      refusals: [],
    })?.selection).toEqual(east);
  });

  it("does not move an organization account onto the owner's engine", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, orgAccount: true, selection, backups: [south], excluded: refused, refusals: [],
    })).toBeNull();
  });

  it("does not move a second time in the same turn", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, alreadyMoved: true, selection, backups: [south], excluded: refused, refusals: [],
    })).toBeNull();
  });

  it("keeps the credit card for an account that is out of credit", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection, backups: [south], excluded: [],
      refusals: [{ engine: "engine-north", cause: "credits" }],
    })).toMatchObject({ cause: "credits", kind: "credits", selection: south });
  });

  it("reads a plan wall as the same reconnect card", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection, backups: [south], excluded: [],
      refusals: [{ engine: "engine-north", cause: "signed_out" }],
      stillOffered: new Set(["engine-north"]),
    })).toMatchObject({ kind: "subscription", cause: "signed_out", selection: south });
  });

  // [M-20261210-005] a model of a computer listed under the refused engine runs on no account of it
  const onComputer = { instanceId: "engine-north", model: "deskab12cd::demo-local-7b" };
  it.each(["signed_out", "credits"] as const)("leaves a model of a computer where it is when its engine is %s", (cause) => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection: onComputer, backups: [south], excluded: [{ instanceId: "engine-north", reason: "reconnect" }],
      refusals: [{ engine: "engine-north", cause }],
    })).toBeNull();
  });

  it("takes a model of a computer under the refused engine as the fallback", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection, backups: [onComputer, south], excluded: [],
      refusals: [{ engine: "engine-north", cause: "signed_out" }],
    })?.selection).toEqual(onComputer);
  });
});

describe("the existing account card is the one notice", () => {
  const base = {
    botName: "Nimbus", ownerPrincipalId: "pr_ada", threadId: "home",
    engine: { engine: "engine-north", name: "North", account: JSON.stringify(["subscription", "pr_ada", "primary"]) },
    backupName: "South", cause: "signed_out" as const,
  };

  it("is raised once per person and account, for two bots and two runs", () => {
    const open = new Set<string>();
    const raised: string[] = [];
    const cards = createEngineFallbackCards({
      pendingKeyed: (key, person) => open.has(`${person}\0${key}`) ? { key } : null,
      append: (_thread, access) => {
        open.add(`${(access.payerPrincipalId ?? "server").toLowerCase()}\0${access.key}`);
        raised.push(access.botId);
      },
      notify: () => {},
    });
    expect(cards.raise({ ...base, botId: "bot-a" })).toBe(true);
    expect(cards.raise({ ...base, botId: "bot-b" })).toBe(false);
    expect(cards.raise({ ...base, botId: "bot-a", routineRunId: "run-2" })).toBe(false);
    const otherPerson = {
      ...base, botId: "bot-c", ownerPrincipalId: "pr_bea",
      engine: { engine: "engine-north", name: "North", account: JSON.stringify(["subscription", "pr_bea", "primary"]) },
    };
    expect(cards.raise(otherPerson)).toBe(true);
    expect(raised).toEqual(["bot-a", "bot-c"]);
  });

  it("names the account and leads to reconnect, with no status code, and stays in the chat", () => {
    const card = engineFallbackCard({ ...base, botId: "bot-a", backupName: "" });
    expect(card.cause).toBe("sign_in_expired");
    expect(card.engine).toBe("North");
    expect(card.key).toBe(engineFallbackKey("engine-north"));
    expect(card.meanwhile).toBeUndefined();
    expect(card.routine).toBeUndefined();
    expect(card.subscriptionSignIn).toBe(true);
    expect(JSON.stringify(card)).not.toMatch(/\b(401|403)\b/);
    expect(engineFallbackWords({ engine: base.engine, backupName: "", cause: "signed_out" }).text).toBe(
      "North is signed out, so this bot could not answer. Reconnect North to continue.",
    );
    const running = engineFallbackCard({ ...base, botId: "bot-a" });
    expect(running.meanwhile).toBe("South");
    expect(running.routine).toBeUndefined();
  });

  it("does not cover a usage-limit alert", () => {
    expect(accountCardCoversRoutineAlert("This bot's engine is signed out. Sign in again.")).toBe(true);
    expect(accountCardCoversRoutineAlert("North's sign-in has expired. Reconnect North.")).toBe(true);
    expect(accountCardCoversRoutineAlert("North's account is out of credit.")).toBe(true);
    expect(accountCardCoversRoutineAlert("The usage limit resets at 18:00.")).toBe(false);
    expect(accountCardCoversRoutineAlert(undefined)).toBe(false);
  });
});

describe("this turn only", () => {
  const engines = [
    { instanceId: "engine-north", displayName: "North", enabled: true },
    { instanceId: "engine-south", displayName: "South", enabled: true },
    { instanceId: "engine-east", displayName: "East", enabled: true },
  ];
  function host(extra: Record<string, unknown> = {}) {
    const notices: Array<{ backup: string; cause: string; engine: string }> = [];
    const bag = {
      cfg: {},
      botRecoveryBackups: () => [south],
      autoRefusalsFor: () => [{ instanceId: "engine-north", model: "north-large" }],
      orgEngineHidden: () => false,
      orgEngineTurnRefusal: () => undefined,
      personPaysEngine: () => true,
      registry: {
        get: (id: string) => engines.find((engine) => engine.instanceId === id),
        instances: () => engines,
      },
      engineDisplayName: (engine: { displayName?: string }) => engine.displayName ?? "Engine",
      turnModelSwitches: { set: () => {} },
      raiseEngineFallback: (_bot: unknown, _thread: string, engine: { engine: string }, backup: string, cause: string) => {
        notices.push({ backup, cause, engine: engine.engine });
        return true;
      },
      botMainThread: () => "home",
      effectiveBotOwner: () => "pr_ada",
      refusedAccountOrgBound: () => false,
      store: { setTaskActivity: () => {}, projectBotForTask: () => ({ id: "bot-a", threadId: "home", modelSelection: selection }) },
      directTurnBots: { delete: () => {} },
      ...extra,
    };
    return { bag, notices };
  }

  it("points this unattended turn at the fallback and asks for the one card", () => {
    const { bag, notices } = host();
    const state = {
      warmOnly: false, person: "pr_ada", threadId: "thread-1",
      opts: { automationSource: "schedule" },
      bot: { id: "bot-a", threadId: "home", modelSelection: { ...selection } },
    };
    noteRefusedAccountTurn(state, bag);
    expect(state.bot.modelSelection).toMatchObject(south);
    expect(state.opts).toMatchObject({ refusedAccountMoved: true });
    expect(notices).toEqual([{ backup: "South", cause: "signed_out", engine: "engine-north" }]);
  });

  it.each(["hidden", "not allowed"])("runs on East when South is %s by the organization", (restriction) => {
    const { bag, notices } = host({
      botRecoveryBackups: () => [south, east],
      orgEngineHidden: (id: string) => restriction === "hidden" && id === south.instanceId,
      orgEngineTurnRefusal: (_bot: unknown, engine: { instanceId: string }, speaker: { origin: string }) =>
        restriction === "not allowed" && engine.instanceId === south.instanceId && speaker.origin === "owner-routine"
          ? "Engine not allowed" : undefined,
    });
    const state = {
      threadId: "run-1", opts: { automationSource: "schedule" },
      bot: { id: "bot-a", threadId: "home", modelSelection: { ...selection } },
    };
    noteRefusedAccountTurn(state, bag);
    expect(state.bot.modelSelection).toEqual(east);
    expect(notices).toEqual([{ backup: "East", cause: "signed_out", engine: selection.instanceId }]);
  });

  it("can use another model on the bot's own hidden engine", () => {
    const sameEngine = { ...selection, model: "north-small" };
    const { bag, notices } = host({
      botRecoveryBackups: () => [sameEngine, south],
      orgEngineHidden: (id: string) => id === selection.instanceId,
    });
    const state = {
      threadId: "run-1", opts: { automationSource: "schedule" },
      bot: { id: "bot-a", threadId: "home", modelSelection: { ...selection } },
    };
    noteRefusedAccountTurn(state, bag);
    expect(state.bot.modelSelection).toEqual(sameEngine);
    expect(notices).toEqual([{ backup: "North", cause: "signed_out", engine: selection.instanceId }]);
  });

  it("moves the payer with a refusal and leaves the other payer's routine on North", () => {
    const account = JSON.stringify(["subscription", "pr_bea", "primary"]);
    noteEngineRefusal({ engine: selection.instanceId, account, cause: "credits", at: Date.now() });
    const { bag, notices } = host({
      autoRefusalsFor: () => [],
      autoPayerKey: (_bot: unknown, speaker: { principalId: string }) => speaker.principalId,
    });
    const routine = (principalId: string) => ({
      threadId: `run-${principalId}`,
      opts: { automationSource: "schedule", speaker: { origin: "owner-routine" as const, principalId } },
      bot: { id: "bot-a", threadId: "home", modelSelection: { ...selection } },
    });
    const ada = routine("pr_ada");
    const bea = routine("pr_bea");
    try {
      noteRefusedAccountTurn(ada, bag);
      noteRefusedAccountTurn(bea, bag);
      expect(ada.bot.modelSelection).toEqual(selection);
      expect(bea.bot.modelSelection).toEqual(south);
      expect(notices).toEqual([{ backup: "South", cause: "credits", engine: selection.instanceId }]);
    } finally {
      clearEngineRefusal(selection.instanceId, account);
    }
  });

  it("leaves the backup line off the routine's credit card when its only backup is hidden", () => {
    const { bag, notices } = host({
      orgEngineHidden: (id: string) => id === south.instanceId,
      IDENTITY: { kind: "perspicax" },
      routines: { runForThread: () => ({ botId: "bot-a" }) },
      turnSpeakers: new Map([["run-1", { origin: "owner-routine" }]]),
      turnAccessByThread: new Map(),
      autoTurnsByThread: new Map(),
      readinessFailureClass: () => ({ kind: "owner", cause: "credits" }),
      noteEngineRefusal: () => {},
      refusalAccount: () => undefined,
      turnSlotFor: () => "primary",
      limitFailover: {},
      errorTranscript: () => ({ kind: "error" }),
      keyRefusedCard: () => null,
      subscriptionExpiredCard: () => null,
      failedTurnTool: () => ({}),
      preSendRefusalKind: () => null,
    });
    handleRuntimeLifecycle({
      type: "runtime.error", threadId: "run-1", providerInstanceId: selection.instanceId,
      message: "North's account is out of credit.",
    }, {
      bot: { id: "bot-a", threadId: "home", modelSelection: selection },
    }, bag);
    expect(notices).toEqual([{ backup: "", cause: "credits", engine: selection.instanceId }]);
  });

  // [M-20261210-005] a routine's turn on a model of a computer: its server's refusal is no account's
  it.each([
    "North's account is out of credit.",
    "The server of this bot's local model refused the turn, so no reply came back. It said: Not logged in · Please run /login",
  ])("records nothing against the engine's account, raises no card and keeps the row when a computer's model fails: %s", (message) => {
    const recorded: unknown[] = [];
    const rows: unknown[] = [];
    const onComputer = { instanceId: selection.instanceId, model: "deskab12cd::demo-local-7b" };
    const { bag, notices } = host({
      IDENTITY: { kind: "perspicax" },
      routines: { runForThread: () => ({ botId: "bot-a" }) },
      turnSpeakers: new Map([["run-1", { origin: "owner-routine" }]]),
      turnAccessByThread: new Map(),
      autoTurnsByThread: new Map(),
      readinessFailureClass: () => ({ kind: "owner", cause: message.includes("credit") ? "credits" : "signed_out" }),
      noteEngineRefusal: (row: unknown) => { recorded.push(row); },
      refusalAccount: () => undefined,
      turnSlotFor: () => "primary",
      limitFailover: { dispatchOf: () => ({ selection: onComputer }), refusalHoldsEngine: () => true },
      errorTranscript: () => ({ kind: "error" }),
      keyRefusedCard: () => null,
      subscriptionExpiredCard: () => null,
      failedTurnTool: () => ({}),
      preSendRefusalKind: () => null,
      repeatsShownFailure: () => false,
      reportIncident: () => {},
      redactSecretsInText: (text: string) => text,
      store: { messagesFor: () => [] },
    });
    handleRuntimeLifecycle({ type: "runtime.error", threadId: "run-1", providerInstanceId: selection.instanceId, message }, {
      bot: { id: "bot-a", threadId: "home", modelSelection: onComputer }, pushMessage: (row: unknown) => { rows.push(row); },
    }, bag);
    expect(recorded).toEqual([]);
    expect(notices).toEqual([]);
    // the chat keeps the failure's row: nothing else would say it
    expect(rows).toEqual([{ role: "bot", kind: "activity", tool: {} }]);
  });

  it("does not point a person's turn anywhere else", () => {
    const { bag, notices } = host();
    const state = {
      warmOnly: false, threadId: "thread-1", opts: {},
      bot: { id: "bot-a", threadId: "home", modelSelection: { ...selection } },
    };
    noteRefusedAccountTurn(state, bag);
    expect(state.bot.modelSelection).toMatchObject(selection);
    expect(notices).toEqual([]);
  });

  it("starts a failed unattended turn once on the fallback", async () => {
    const started: unknown[] = [];
    const { bag, notices } = host();
    const state = {
      warmOnly: false, bot: { id: "bot-a", threadId: "home", modelSelection: { ...selection } }, threadId: "run-1", text: "do the round",
      instanceId: "engine-north", instance: { displayName: "North" },
      opts: { automationSource: "webhook" }, userMessage: { id: "m1" }, dispatchClaimId: "claim-1",
      startTurn: async (_id: string, _text: string, opts: { refusedAccountSelection?: unknown; refusedAccountMoved?: boolean }) => {
        started.push(opts.refusedAccountSelection);
        expect(opts.refusedAccountMoved).toBe(true);
      },
    };
    await expect(noteRefusedAccountFailure(state, bag, "The account is not signed in", { canRetry: true, authRefused: false })).resolves.toBe(true);
    expect(started).toEqual([south]);
    expect(notices).toEqual([{ backup: "South", cause: "signed_out", engine: "engine-north" }]);
  });

  it("keeps today's outcome when there is no fallback, and still raises the card", async () => {
    const { bag, notices } = host({ botRecoveryBackups: () => [] });
    const started: unknown[] = [];
    const state = {
      warmOnly: false, bot: { id: "bot-a", threadId: "home", modelSelection: { ...selection } }, threadId: "run-1", text: "do the round",
      instanceId: "engine-north", instance: { displayName: "North" },
      opts: { automationSource: "proactive" },
      startTurn: async () => { started.push(true); },
    };
    await expect(noteRefusedAccountFailure(state, bag, "API key was refused", { canRetry: true, authRefused: true })).resolves.toBe(false);
    expect(started).toEqual([]);
    expect(notices).toEqual([{ backup: "", cause: "signed_out", engine: "engine-north" }]);
  });

  it("does not start on a fallback whose account is refused too", async () => {
    const started: unknown[] = [];
    const { bag, notices } = host({
      autoRefusalsFor: () => [
        { instanceId: "engine-north", model: "north-large" },
        { instanceId: "engine-south", model: "south-small" },
      ],
    });
    const state = {
      warmOnly: false, bot: { id: "bot-a", threadId: "home", modelSelection: { ...selection } }, threadId: "run-1", text: "do the round",
      instanceId: "engine-north", instance: { displayName: "North" },
      opts: { automationSource: "schedule" },
      startTurn: async () => { started.push(true); },
    };
    await expect(noteRefusedAccountFailure(state, bag, "The account is not signed in", { canRetry: true, authRefused: false })).resolves.toBe(false);
    expect(started).toEqual([]);
    expect(notices).toEqual([{ backup: "", cause: "signed_out", engine: "engine-north" }]);
  });

  // [M-20261210-005] the refusal of a computer's model server is no account's: no card, no move, no second start
  it("raises no account card and starts nothing for a model of a computer", async () => {
    const { bag, notices } = host();
    const state = {
      warmOnly: false, bot: { id: "bot-a", threadId: "home", modelSelection: { instanceId: "engine-north", model: "deskab12cd::demo-local-7b" } }, threadId: "run-1", text: "do the round",
      instanceId: "engine-north", instance: { displayName: "North" },
      opts: { automationSource: "schedule" }, startTurn: async () => { throw new Error("should not start"); },
    };
    await expect(noteRefusedAccountFailure(state, bag, "Not logged in · Please run /login", { canRetry: true, authRefused: true })).resolves.toBe(false);
    expect(notices).toEqual([]);
    // before a turn: the engine's remembered sign-out leaves the computer's model where it is
    noteEngineRefusal({ engine: "engine-north", cause: "signed_out", at: Date.now() });
    try {
      noteRefusedAccountTurn(state, { ...bag, autoRefusalsFor: () => [], botRecoveryBackups: () => [south] });
    } finally {
      clearEngineRefusal("engine-north");
    }
    expect(state.bot.modelSelection).toEqual({ instanceId: "engine-north", model: "deskab12cd::demo-local-7b" });
    expect(notices).toEqual([]);
  });

  it("leaves a usage limit on its own path", async () => {
    const { bag, notices } = host();
    const state = {
      warmOnly: false, bot: { id: "bot-a", modelSelection: { ...selection } }, threadId: "run-1", text: "do the round",
      instanceId: "engine-north", instance: { displayName: "North" },
      opts: { automationSource: "schedule" }, startTurn: async () => { throw new Error("should not start"); },
    };
    await expect(noteRefusedAccountFailure(state, bag, "The usage limit resets at 18:00.", { canRetry: true, authRefused: false })).resolves.toBe(false);
    expect(notices).toEqual([]);
  });
});

// [D-20261210-016] On the fallback account, a routine keeps its own model when
// that account lists it. With no routine model, the bot's backup model stays.
describe("the fallback keeps the model the work asked for [D-20261210-016]", () => {
  const north = { instanceId: "engine-north", model: "north-large" };
  const engines = (southModels: Array<{ id: string; local?: boolean }>) => [
    { instanceId: "engine-north", displayName: "North", enabled: true, models: { options: [{ id: "north-large" }, { id: "mid-model" }] } },
    { instanceId: "engine-south", displayName: "South", enabled: true, models: { options: southModels } },
  ];
  function host(southModels: Array<{ id: string; local?: boolean }>, extra: Record<string, unknown> = {}) {
    const notices: Array<{ backup: string; cause: string; engine: string }> = [];
    const list = engines(southModels);
    const bag = {
      cfg: {},
      botRecoveryBackups: () => [{ instanceId: "engine-south", model: "south-big" }],
      autoRefusalsFor: () => [{ instanceId: "engine-north", model: "north-large" }],
      orgEngineHidden: () => false,
      orgEngineTurnRefusal: () => undefined,
      personPaysEngine: () => true,
      registry: { get: (id: string) => list.find((engine) => engine.instanceId === id), instances: () => list },
      engineDisplayName: (engine: { displayName?: string }) => engine.displayName ?? "Engine",
      turnModelSwitches: { set: () => {} },
      raiseEngineFallback: (_bot: unknown, _thread: string, engine: { engine: string }, backup: string, cause: string) => {
        notices.push({ backup, cause, engine: engine.engine });
        return true;
      },
      botMainThread: () => "home",
      effectiveBotOwner: () => "pr_ada",
      refusedAccountOrgBound: () => false,
      activeRoutineRunForThread: () => ({ botId: "bot-a", model: "mid-model" }),
      store: { setTaskActivity: () => {} },
      directTurnBots: { delete: () => {} },
      ...extra,
    };
    return { bag, notices };
  }
  const routineTurn = (source = "schedule") => ({
    threadId: "run-1", opts: { automationSource: source } as Record<string, unknown>,
    bot: { id: "bot-a", threadId: "home", modelSelection: { ...north } },
  });

  it("runs a routine refused on its account on the fallback account with the routine's model, and says so once", () => {
    const { bag, notices } = host([{ id: "south-big" }, { id: "mid-model" }]);
    const state = routineTurn();
    noteRefusedAccountTurn(state, bag);
    expect(state.bot.modelSelection).toEqual({ instanceId: "engine-south", model: "mid-model" });
    expect(notices).toEqual([{ backup: "South", cause: "signed_out", engine: "engine-north" }]);
  });

  it("takes the bot's fallback model, as before, when the fallback account does not list the routine's model", () => {
    const { bag, notices } = host([{ id: "south-big" }]);
    const state = routineTurn();
    noteRefusedAccountTurn(state, bag);
    expect(state.bot.modelSelection).toEqual({ instanceId: "engine-south", model: "south-big" });
    expect(notices).toHaveLength(1);
  });

  it.each([
    ["turned off for the bot's owner", { modelSwitchRefusal: (_id: string, model: string) => model === "mid-model" ? "Turned off." : undefined }, [{ id: "south-big" }, { id: "mid-model" }]],
    ["not on the hosted list", { hostedModels: { allows: (selection: { model: string }) => selection.model !== "mid-model" } }, [{ id: "south-big" }, { id: "mid-model" }]],
    ["a model on a computer", {}, [{ id: "south-big" }, { id: "mid-model", local: true }]],
  ])("does not keep the routine's model when it is %s there", (_why, extra, southModels) => {
    const { bag } = host(southModels, extra);
    const state = routineTurn();
    noteRefusedAccountTurn(state, bag);
    expect(state.bot.modelSelection).toEqual({ instanceId: "engine-south", model: "south-big" });
  });

  it("keeps a webhook routine's own model when that account lists it", () => {
    const { bag, notices } = host([{ id: "south-big" }, { id: "mid-model" }, { id: "north-large" }]);
    const state = routineTurn("webhook");
    noteRefusedAccountTurn(state, bag);
    // [D-20261210-016] This webhook is a routine run set to mid-model. The
    // backup account keeps that model, not the refused turn's (north-large).
    expect(state.bot.modelSelection).toEqual({ instanceId: "engine-south", model: "mid-model" });
    expect(notices).toHaveLength(1);
  });

  it("uses the bot's backup model for a webhook whose routine has no model", () => {
    const { bag, notices } = host([{ id: "south-big" }, { id: "north-large" }], {
      activeRoutineRunForThread: () => ({ botId: "bot-a" }),
    });
    const state = routineTurn("webhook");
    noteRefusedAccountTurn(state, bag);
    // [D-20261210-016] A routine with no model of its own did not ask for one.
    // The backup account keeps the bot's backup model, not the refused turn's,
    // even when that account lists the turn's model.
    expect(state.bot.modelSelection).toEqual({ instanceId: "engine-south", model: "south-big" });
    expect(notices).toHaveLength(1);
  });

  it("uses the bot's backup model for a wake with no routine model", () => {
    const { bag, notices } = host([{ id: "south-big" }, { id: "north-large" }], { activeRoutineRunForThread: () => undefined });
    const state = routineTurn("proactive");
    noteRefusedAccountTurn(state, bag);
    // [D-20261210-016] Changed from keeping the wake's model (north-large).
    // Only a routine's own model stays. A wake keeps the bot's backup model.
    expect(state.bot.modelSelection).toEqual({ instanceId: "engine-south", model: "south-big" });
    expect(notices).toHaveLength(1);
  });

  it("starts a refused run once on the fallback account with the routine's model", async () => {
    const started: unknown[] = [];
    const { bag, notices } = host([{ id: "south-big" }, { id: "mid-model" }]);
    const state = {
      ...routineTurn("webhook"), text: "do the round", instanceId: "engine-north", instance: { displayName: "North" },
      startTurn: async (_id: string, _text: string, opts: { refusedAccountSelection?: unknown }) => { started.push(opts.refusedAccountSelection); },
    };
    await expect(noteRefusedAccountFailure(state, bag, "The account is not signed in", { canRetry: true, authRefused: false })).resolves.toBe(true);
    expect(started).toEqual([{ instanceId: "engine-south", model: "mid-model" }]);
    expect(notices).toEqual([{ backup: "South", cause: "signed_out", engine: "engine-north" }]);
  });

  it("never keeps a model the refusal holds, on the refused engine itself", () => {
    expect(moveUnattendedRefusedAccount({
      unattended: true, selection: north, backups: [{ instanceId: "engine-north", model: "mid-model" }], excluded: refused, refusals: [],
      keepModel: "north-large", offers: () => true,
    })?.selection).toEqual({ instanceId: "engine-north", model: "mid-model" });
  });
});
