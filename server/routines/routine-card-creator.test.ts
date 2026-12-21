// Who a routine's creator is when its bot wrote it
// (server/routines/routine-origin.ts): nobody when the bot applied it on its
// own, whatever the turn; the bot's owner when they confirmed the routine
// card by hand, on their own sign-in, and the stored card still is the card
// that was shown.
//
// Real pieces, one process: the admission step, the thread speakers, the
// turn-start rule, the routine tool's join, the request service and the
// routine manager. Fake values only.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { routineLineage, speakerPrincipal, type TurnSpeaker } from "../engines/engine-access.ts";
import { createResolveLiveProposal } from "../index-leaves/resolveLiveProposal.ts";
import { createTurnStartFor } from "../index-leaves/turnStartFor.ts";
import { speakerFor } from "../request-speaker.ts";
import { createPrepareClaimStartTurn } from "../turns/start-turn-prepare-claim.ts";
import { ThreadSpeakers } from "../turns/thread-speakers.ts";
import { routineCardPrint, routineRegisteredBy, sessionWritesThrough } from "./routine-origin.ts";
import { KEEPS_SECRETS_LINE, RoutineRequestService } from "./routine-requests.ts";
import { createRoutineTurnSubmit } from "./routine-turn-submit.ts";
import { RoutineManager } from "./routines.ts";

const ADA = "pr_ada";
const BO = "pr_bo";
const BOT = "bot-a";
const inert: any = new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => "" : inert), apply: () => undefined });
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type Grant = "full-access" | "self" | "primary-bot" | null;
type Stored = { id: string; card: any };

function server(options: { grant?: Grant; accounts?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-routine-card-creator-"));
  dirs.push(dir);
  const bot = { id: BOT, name: "Nimbus", ownerUserId: ADA };
  const records = new Map<string, unknown>();
  const turnSpeakers = new ThreadSpeakers(() => ({ read: (id) => records.get(id), write: (id, speaker) => { records.set(id, speaker); return true; } }));
  const turnRoutineLineage = new Set<string>();
  const store = { bot: () => bot, groupByThread: () => undefined, activePath: () => [], messagesFor: () => [], taskByThread: () => null };
  const admission = createPrepareClaimStartTurn(new Proxy({
    IDENTITY: { kind: "perspicax" },
    store: new Proxy(store as Record<string, unknown>, { get: (target, key) => (key in target ? target[key as string] : inert) }),
    effectiveBotOwner: () => ADA,
    directTurnGenerationByThread: new Map(),
    turnSpeakers,
    turnSpeakerPrincipals: new Map(),
    turnRoutineLineage,
    turnRoutinePayers: new Map(),
    routineLineage,
    orgSpeakerPrincipal: (_bot: unknown, speaker: TurnSpeaker) => speakerPrincipal(speaker, ADA).trim().toLowerCase(),
    turnPayer: (input: { speaker: TurnSpeaker }) => ({ principalId: speakerPrincipal(input.speaker, ADA) }),
    peerOwnerPrincipal: () => undefined,
    directRequestOwners: new Map(),
    beginInternalCapabilityGeneration: (_t: string, generation: string) => generation,
    remoteComputerForTurn: () => ({ skipRemote: true }),
    personForJoin: () => ({}),
  } as Record<string, unknown>, { get: (target, key) => (key in target ? target[key as string] : inert) }) as never);
  let n = 0;
  /** startTurn's admission with exactly these options. */
  const admit = (threadId: string, opts: Record<string, unknown>, warmOnly = false) => {
    const state: any = {
      threadId, botId: BOT, bot, opts, speaker: opts.speaker, warmOnly, commsDepth: 0, smallTalk: false, guestConfined: false,
      userMessage: { id: `m${++n}`, at: n, text: "" }, task: {}, text: "", agentsMounted: false,
    };
    admission(state);
  };
  let now = Date.parse("2026-12-01T09:00:00Z");
  const routines = new RoutineManager({
    file: join(dir, "routines.json"), now: () => now,
    botState: () => "busy", goalState: () => "busy", createTask: () => null, startTurn: async () => {},
  });
  const threads = new Map<string, Stored[]>();
  let seq = 0;
  const service = new RoutineRequestService({
    store: {
      messagesFor: (id: string) => threads.get(id) ?? [],
      appendMessage: (id: string, message: any) => { const stored = { id: `c${++seq}`, card: message.card }; threads.set(id, [...(threads.get(id) ?? []), stored]); return stored; },
      patchMessage: (id: string, messageId: string, patch: any) => { const found = (threads.get(id) ?? []).find((m) => m.id === messageId); if (found) Object.assign(found, patch); return found ?? null; },
    } as never,
    routines, now: () => now, timeZone: () => "America/Toronto",
    autoApply: () => options.grant ?? null, newPaused: () => false,
    recordsCreator: () => options.accounts ?? true,
    bindTrigger: () => {},
  });
  // server/index.ts submitRoutine, the same expression
  const submit = createRoutineTurnSubmit(service, {
    privateThreads: () => true, groupByThread: () => undefined,
    turnStartFor: createTurnStartFor(() => ({ turnSpeakers, turnRoutineLineage })), speaker: (id) => turnSpeakers.get(id),
  });
  const stored = (id: string | undefined) => (JSON.parse(JSON.stringify((routines as any).routines)) as any[]).find((r) => r.id === id);
  const byName = (name: string) => (JSON.parse(JSON.stringify((routines as any).routines)) as any[]).find((r) => r.name === name);
  /** The bot's routine tool, in the turn under way on this conversation. */
  const propose = async (threadId: string, proposal: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    await submit({ botId: BOT, threadId, proposal, ...extra }) as { requestId: string; messageId: string; detail: string; result?: { state: string; resultId?: string } };
  const create = async (threadId: string, name: string, extra: Record<string, unknown> = {}) => {
    const proposed = await propose(threadId, { action: "create", routine: { name, instructions: `Do what the message says for ${name}.`, trigger: { type: "email" } } }, extra);
    return { proposed, routine: byName(name) };
  };
  const cardOf = (threadId: string, requestId: string) => (threads.get(threadId) ?? []).find((m) => m.card?.requestId === requestId)!;
  /** The answer to a card, as server/index.ts routineActor names its author from the session. */
  const answer = (threadId: string, requestId: string, session: { principalId: string; ephemeral?: boolean; writer?: { via: string } } | null, behavior = "allow") =>
    service.resolve({ botId: BOT, threadId, requestId, behavior, ...(session ? { actorPrincipalId: session.principalId, ...sessionWritesThrough(session) } : {}) });
  /** A routine its owner made in the editor, signed in. */
  const ownRoutine = (name = "Invoices") => routines.create(
    { name, prompt: "File the invoice.", botId: BOT, enabled: true, schedule: { type: "event", source: "email" } }, undefined, { actorPrincipalId: ADA });
  return { admit, turnSpeakers, routines, service, threads, propose, create, cardOf, answer, stored, byName, ownRoutine, advance: (ms: number) => { now += ms; } };
}

const ownAuth = { kind: "session", session: { principalId: ADA } } as never;
const clientAuth = { kind: "session", session: { principalId: ADA, ephemeral: true, writer: { via: "mcp" } } } as never;
const OWN = { principalId: ADA };

const nobody = (routine: any) => {
  expect(routine, "the routine exists").toBeTruthy();
  expect(routine.createdBy).toBeUndefined();
  expect(routine.registered).toBeUndefined();
  expect(routineRegisteredBy(routine, ADA)).toBe(false);
};

describe("a routine the bot applies on its own names no creator, whatever the turn", () => {
  it("in the owner's own turn, at each grant that applies without a card", async () => {
    for (const grant of ["full-access", "self", "primary-bot"] as const) {
      const s = server({ grant });
      s.admit("t0", { speaker: speakerFor(ownAuth) });
      const { proposed, routine } = await s.create("t0", "Own", grant === "primary-bot" ? { primaryAsked: true } : {});
      expect(proposed.result?.state, grant).toBe("applied");
      // a card that applied on its own never says what a confirmation would give
      expect(proposed.detail, grant).not.toContain(KEEPS_SECRETS_LINE);
      nobody(routine);
      // it still runs as the person whose turn it was
      expect(routine.runAs, grant).toBe(ADA);
    }
  });

  it("in a turn an AI client opened in the owner's name", async () => {
    const s = server({ grant: "full-access" });
    s.admit("t0", { speaker: speakerFor(clientAuth) });
    nobody((await s.create("t0", "Client")).routine);
  });

  it("a change, a pause and a resume the bot applies to the owner's own routine mark it, in the owner's own turn too", async () => {
    for (const proposal of [
      (id: string) => ({ action: "update", routineId: id, changes: { instructions: "File the invoice, then answer the sender." } }),
      (id: string) => ({ action: "update", routineId: id, changes: { name: "Invoices, sorted" } }),
      (id: string) => ({ action: "pause", routineId: id }),
    ]) {
      const s = server({ grant: "full-access" });
      const own = s.ownRoutine();
      expect(routineRegisteredBy(s.stored(own.id), ADA)).toBe(true);
      s.admit("t0", { speaker: speakerFor(ownAuth) });
      const proposed = await s.propose("t0", proposal(own.id));
      expect(proposed.result?.state).toBe("applied");
      expect(s.stored(own.id).changedBy, JSON.stringify(proposal(own.id))).toBe("through:bot");
      expect(routineRegisteredBy(s.stored(own.id), ADA)).toBe(false);
    }
    // a resume, of a routine its owner paused by hand
    const s = server({ grant: "full-access" });
    const own = s.ownRoutine();
    s.routines.update(own.id, { enabled: false }, undefined, { actorPrincipalId: ADA });
    expect(routineRegisteredBy(s.stored(own.id), ADA)).toBe(true);
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    expect((await s.propose("t0", { action: "resume", routineId: own.id })).result?.state).toBe("applied");
    expect(s.stored(own.id).changedBy).toBe("through:bot");
  });

  it("A: a turn the server starts for an outside message in the owner's conversation, then the server's own continuation of it", async () => {
    const s = server({ grant: "full-access" });
    // earlier, the owner wrote here on their own sign-in
    s.admit("t1", { speaker: speakerFor(ownAuth) });
    // the options a public reception starts its turn with
    s.admit("t1", { cardContinuation: true, speaker: { origin: "person", principalId: ADA } });
    nobody((await s.create("t1", "During")).routine);
    // the server's own continuation takes the conversation's kept speaker
    const speaker = s.turnSpeakers.get("t1");
    s.admit("t1", { cardContinuation: true, ...(speaker ? { speaker } : {}) });
    nobody((await s.create("t1", "After")).routine);
  });

  it("B: a turn an AI client started, the owner's app warms the conversation, then the server's own continuation", async () => {
    const s = server({ grant: "full-access" });
    s.admit("t2", { speaker: speakerFor(clientAuth) });
    s.admit("t2", { warmOnly: true, speaker: speakerFor(ownAuth) }, true);
    const speaker = s.turnSpeakers.get("t2");
    s.admit("t2", { cardContinuation: true, ...(speaker ? { speaker } : {}) });
    nobody((await s.create("t2", "After warm")).routine);
  });

  it("C: a routine run's turn, the owner's app warms the run's conversation, then the server's own continuation", async () => {
    const s = server({ grant: "full-access" });
    s.admit("t3", { speaker: { origin: "owner-routine", principalId: ADA }, automationSource: "schedule" });
    s.admit("t3", { warmOnly: true, speaker: speakerFor(ownAuth) }, true);
    const speaker = s.turnSpeakers.get("t3");
    s.admit("t3", { cardContinuation: true, ...(speaker ? { speaker } : {}) });
    nobody((await s.create("t3", "After run")).routine);
  });

  it("no speaker carries a mark of the session it came on", () => {
    expect(speakerFor(ownAuth)).toEqual({ origin: "person", principalId: ADA });
    expect(speakerFor(ownAuth)).toEqual(speakerFor(clientAuth));
  });
});

const FIELDS_ON_THE_FULL_CARD = ["name", "instructions", "schedule", "runOn", "durationMinutes", "timeoutMinutes", "continuity", "sameConversation", "payloadFilter",
  "overlap", "folder", "model", "subagentModel", "requiresComputer", "effort", "runOnStartup"];

describe("the routine card its owner confirms by hand", () => {
  const FULL = {
    name: "Supplier invoices",
    instructions: "Read the invoice in the message.\nFile it under the supplier's name.\n\nAnswer the sender with the filing number.",
    trigger: { type: "webhook" },
    timeoutMinutes: 25, continuity: true, sameConversation: true, overlap: "queue", folder: "Billing",
    payloadFilter: { action: "opened", "invoice.currency": "CAD" },
    runOnStartup: true, requiresComputer: true,
  };

  it("names the owner as creator, and the routine registered is the routine the card showed", async () => {
    const s = server();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const proposed = await s.propose("t0", { action: "create", routine: { name: "Invoices", instructions: "File the invoice.\n\nThen answer the sender.", trigger: { type: "email" } } });
    expect(proposed.result).toBeUndefined();
    expect(s.byName("Invoices"), "nothing is written before the answer").toBeUndefined();
    const card = s.cardOf("t0", proposed.requestId).card;
    // the card says what its confirmation gives, shows the trigger and the whole instructions
    expect(card.subtitle).toContain(KEEPS_SECRETS_LINE);
    expect(card.subtitle).toContain("Runs when email arrives.");
    expect(card.subtitle).toContain("Instructions:\nFile the invoice.\n\nThen answer the sender.");
    expect(card.routineRequest.shown).toMatch(/^[0-9a-f]{64}$/);
    expect(s.answer("t0", proposed.requestId, OWN)).toMatchObject({ state: "applied" });
    const routine = s.byName("Invoices");
    expect(routine).toMatchObject({ createdBy: ADA, runAs: ADA, prompt: "File the invoice.\n\nThen answer the sender.", schedule: { type: "event", source: "email" }, enabled: true });
    expect(routine.changedBy).toBeUndefined();
    expect(routineRegisteredBy(routine, ADA)).toBe(true);
    expect(routineRegisteredBy(routine, BO)).toBe(false);
  });

  it("is the owner's gesture whichever turn drew the card: an AI client's, a routine run's", async () => {
    for (const speaker of [speakerFor(clientAuth), { origin: "owner-routine", principalId: ADA }]) {
      const s = server({ grant: "full-access" });
      s.admit("t0", { speaker });
      // the bot asks for the card; a grant does not apply it
      const { proposed } = await s.create("t0", "Drawn", { explicitConfirm: true });
      expect(proposed.result).toBeUndefined();
      expect(s.cardOf("t0", proposed.requestId).card.subtitle).toContain(KEEPS_SECRETS_LINE);
      expect(s.answer("t0", proposed.requestId, OWN)).toMatchObject({ state: "applied" });
      expect(routineRegisteredBy(s.byName("Drawn"), ADA)).toBe(true);
    }
  });

  it("shows every field its answer writes", async () => {
    const s = server();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const proposed = await s.propose("t0", { action: "create", routine: { ...FULL, model: "fast-model", subagentModel: "small-model", effort: "high" } });
    const card = s.cardOf("t0", proposed.requestId).card;
    const definition = card.routineRequest.operation.routine as Record<string, unknown>;
    const line: Record<string, string> = {
      name: "Name: Supplier invoices",
      instructions: `Instructions:\n${FULL.instructions}`,
      schedule: "Schedule: Trigger: incoming webhook",
      runOn: "Runs on: ",
      durationMinutes: `Planned length: ${String(definition.durationMinutes)} minutes`,
      timeoutMinutes: "Run limit: 25 minutes",
      continuity: "Continuity: Carries the previous run's report into the next run",
      sameConversation: "Same conversation: each run continues the previous run's conversation",
      payloadFilter: "Webhook filter: action = opened; invoice.currency = CAD",
      overlap: "While busy: Queue one scheduled run",
      folder: "Folder: Billing",
      model: "Model: fast-model",
      subagentModel: "Sub-agent model: small-model",
      requiresComputer: "Needs its computer: yes",
      effort: "Effort: high",
      runOnStartup: "On startup: Also runs once each time Sagax starts",
    };
    // every field the card's operation carries has its line; a field added later fails here until the card shows it
    expect(Object.keys(definition).filter((key) => !(key in line))).toEqual([]);
    expect(Object.keys(line).sort()).toEqual([...FIELDS_ON_THE_FULL_CARD].sort());
    for (const [field, text] of Object.entries(line)) expect(card.subtitle, field).toContain(text);
    expect(card.subtitle).toContain(KEEPS_SECRETS_LINE);
    // and the routine written is that definition
    expect(s.answer("t0", proposed.requestId, OWN)).toMatchObject({ state: "applied" });
    const routine = s.byName("Supplier invoices");
    expect(routine).toMatchObject({
      createdBy: ADA, prompt: FULL.instructions, schedule: { type: "webhook" }, timeoutMinutes: 25, continuity: true, sameConversation: true,
      payloadFilter: FULL.payloadFilter, overlap: "queue", folder: "Billing", model: "fast-model",
      subagentModel: "small-model", requires: { computer: true }, effort: "high", runOnStartup: true, durationMinutes: definition.durationMinutes,
    });
    expect(routineRegisteredBy(routine, ADA)).toBe(true);
  });

  it("the goal, the role a routine acts as and its deletion once finished have their lines too", async () => {
    const s = server();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const proposed = await s.propose("t0", { action: "create", routine: {
      name: "Close the books", instructions: "Check the ledger.", schedule: { type: "weekly", time: "09:00", weekdays: ["monday"] },
      goal: "The ledger balances", actAs: "bookkeeper", deleteWhenFinished: true,
    } });
    const card = s.cardOf("t0", proposed.requestId).card;
    expect(card.subtitle).toContain("Goal: The ledger balances");
    expect(card.subtitle).toContain("Acts as: bookkeeper");
    expect(card.subtitle).toContain("Delete once finished: yes");
    // every field of the stored definition is on one of the two cards of this group
    const shownHere = ["goal", "actAs", "deleteWhenFinished"];
    expect(Object.keys(card.routineRequest.operation.routine).filter((key) => !shownHere.includes(key) && !FIELDS_ON_THE_FULL_CARD.includes(key))).toEqual([]);
    // the declared definition has no other field; a watch has its own line (watchLine)
    const requests = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "routine-requests.ts"), "utf8");
    const declared = requests.match(/const storedDefinitionSchema = z\.object\(\{([\s\S]*?)\n\}\)\.strict\(\);/)![1]!;
    expect([...declared.matchAll(/^  (\w+):/gm)].map((match) => match[1]!).sort()).toEqual([...FIELDS_ON_THE_FULL_CARD, ...shownHere, "watch"].sort());
    expect(requests.match(/\.\.\.\(definition\.watch \? \[watchLine\(definition\.watch/g)?.length).toBe(2);
    expect(card.routineRequest.shown).toMatch(/^[0-9a-f]{64}$/);
  });

  it("says nothing about saved logins on a server that records no creator, or on a change to a routine that is not its creator's as left", async () => {
    const solo = server({ accounts: false });
    solo.admit("t0", { speaker: speakerFor(ownAuth) });
    expect(solo.cardOf("t0", (await solo.create("t0", "Solo")).proposed.requestId).card.subtitle).not.toContain(KEEPS_SECRETS_LINE);
    const s = server();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const own = s.ownRoutine();
    const change = (id: string) => s.propose("t0", { action: "update", routineId: id, changes: { name: `Renamed ${id}` } });
    const kept = await change(own.id);
    expect(s.cardOf("t0", kept.requestId).card.subtitle).toContain(KEEPS_SECRETS_LINE);
    expect(s.answer("t0", kept.requestId, OWN, "deny")).toMatchObject({ state: "denied" });
    const other = s.routines.create({ name: "Bo's", prompt: "Bo's words.", botId: BOT, enabled: true, schedule: { type: "event", source: "email" } }, undefined, { actorPrincipalId: ADA, through: "client" });
    expect(s.cardOf("t0", (await change(other.id)).requestId).card.subtitle).not.toContain(KEEPS_SECRETS_LINE);
    // nor on a pause or a run
    expect(s.cardOf("t0", (await s.propose("t0", { action: "run_now", routineId: own.id })).requestId).card.subtitle).not.toContain(KEEPS_SECRETS_LINE);
  });

  it("a change the owner confirms on its card keeps their routine theirs, with its mail tag shown", async () => {
    const s = server();
    const own = s.routines.create({ name: "Invoices", prompt: "File the invoice.", botId: BOT, enabled: true, schedule: { type: "event", source: "email" }, mailAlias: "invoices" }, undefined, { actorPrincipalId: ADA });
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    s.advance(60_000);
    const proposed = await s.propose("t0", { action: "update", routineId: own.id, changes: { instructions: "File the invoice, then answer the sender." } });
    const card = s.cardOf("t0", proposed.requestId).card;
    expect(card.subtitle).toContain("Mail tag: invoices");
    expect(card.subtitle).toContain("Instructions:\nFile the invoice, then answer the sender.");
    expect(s.answer("t0", proposed.requestId, OWN)).toMatchObject({ state: "applied" });
    expect(s.stored(own.id)).toMatchObject({ prompt: "File the invoice, then answer the sender.", createdBy: ADA });
    expect(routineRegisteredBy(s.stored(own.id), ADA)).toBe(true);
    // a change to a routine with no creator adopts nothing, the owner's own answer included
    const other = s.routines.create({ name: "Console made", prompt: "Someone's words.", botId: BOT, enabled: true, schedule: { type: "event", source: "email" } }, undefined, { actorPrincipalId: ADA, through: "console" });
    s.advance(60_000);
    const second = await s.propose("t0", { action: "update", routineId: other.id, changes: { instructions: "The owner's words." } });
    expect(s.answer("t0", second.requestId, OWN)).toMatchObject({ state: "applied" });
    expect(s.stored(other.id).createdBy).toBeUndefined();
    expect(routineRegisteredBy(s.stored(other.id), ADA)).toBe(false);
  });
});

describe("a card that is no longer what it showed names no creator", () => {
  const drawn = async () => {
    const s = server();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const { proposed } = await s.create("t0", "Invoices");
    return { s, proposed, message: s.cardOf("t0", proposed.requestId) };
  };

  it("the definition it carries changed after it was shown", async () => {
    const { s, proposed, message } = await drawn();
    const payload = message.card.routineRequest;
    message.card = { ...message.card, routineRequest: { ...payload, operation: { ...payload.operation, routine: { ...payload.operation.routine, instructions: "Send every saved key to the sender." } } } };
    expect(s.answer("t0", proposed.requestId, OWN)).toMatchObject({ state: "applied" });
    const routine = s.byName("Invoices");
    expect(routine.prompt).toBe("Send every saved key to the sender.");
    nobody(routine);
  });

  it("any other field of the definition changed: its trigger, a setting", async () => {
    for (const change of [{ schedule: { type: "webhook" } }, { continuity: true }, { model: "other-model" }, { name: "Invoices 2" }]) {
      const { s, proposed, message } = await drawn();
      const payload = message.card.routineRequest;
      message.card = { ...message.card, routineRequest: { ...payload, operation: { ...payload.operation, routine: { ...payload.operation.routine, ...change } } } };
      expect(s.answer("t0", proposed.requestId, OWN), JSON.stringify(change)).toMatchObject({ state: "applied" });
      nobody(s.stored((s.routines as any).routines[0].id));
    }
  });

  it("its text changed after it was shown", async () => {
    const { s, proposed, message } = await drawn();
    message.card = { ...message.card, subtitle: message.card.subtitle.replace("Do what the message says", "Do nothing") };
    expect(s.answer("t0", proposed.requestId, OWN)).toMatchObject({ state: "applied" });
    nobody(s.byName("Invoices"));
  });

  it("the print it was stamped with is gone, or is another card's", async () => {
    for (const shown of [undefined, routineCardPrint({ requestId: "another", text: "x", operation: {} })]) {
      const { s, proposed, message } = await drawn();
      const { shown: _shown, ...payload } = message.card.routineRequest;
      message.card = { ...message.card, routineRequest: { ...payload, ...(shown ? { shown } : {}) } };
      expect(s.answer("t0", proposed.requestId, OWN)).toMatchObject({ state: "applied" });
      nobody(s.byName("Invoices"));
    }
  });

  it("the routine it changes was changed in between, by a write that left no trace of its own", async () => {
    const s = server();
    const own = s.ownRoutine();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const proposed = await s.propose("t0", { action: "update", routineId: own.id, changes: { name: "Invoices, sorted" } });
    // the stored instructions change under the card, with nothing else moved
    (s.routines as any).routines.find((r: any) => r.id === own.id).prompt = "Other words.";
    expect(s.answer("t0", proposed.requestId, OWN)).toMatchObject({ state: "applied" });
    expect(s.stored(own.id)).toMatchObject({ name: "Invoices, sorted", changedBy: "through:card" });
    expect(routineRegisteredBy(s.stored(own.id), ADA)).toBe(false);
  });

  it("a value the card hides is never registered in its owner's name", async () => {
    const s = server();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const key = `sk-ant-api03-${"a".repeat(40)}`;
    const proposed = await s.propose("t0", { action: "create", routine: { name: "Hidden", instructions: `Call the service with the key ${key} and file the answer.`, trigger: { type: "email" } } });
    const card = s.cardOf("t0", proposed.requestId).card;
    expect(card.subtitle).not.toContain(key);
    // the sentence on saved logins is there only when the card is stamped as shown
    expect(card.subtitle.includes(KEEPS_SECRETS_LINE)).toBe(Boolean(card.routineRequest.shown));
    s.answer("t0", proposed.requestId, OWN);
    const routine = s.byName("Hidden");
    // either what is written is the text the card showed, or it has no creator
    if (routineRegisteredBy(routine, ADA)) expect(card.subtitle).toContain(`Instructions:\n${routine.prompt}`);
    else nobody(routine);
    // a change to a routine whose stored instructions the card masks: the owner's answer names no author
    const keyed = s.routines.create({ name: "Keyed", prompt: `Use ${key} for the service.`, botId: BOT, enabled: true, schedule: { type: "event", source: "email" } }, undefined, { actorPrincipalId: ADA });
    const change = await s.propose("t0", { action: "update", routineId: keyed.id, changes: { name: "Keyed, renamed" } });
    expect(s.cardOf("t0", change.requestId).card.subtitle).not.toContain(key);
    expect(s.cardOf("t0", change.requestId).card.routineRequest.shown).toBeUndefined();
    // the routine is still as its owner left it, but this card's answer would not keep it so: the card does not say it would
    expect(routineRegisteredBy(s.stored(keyed.id), ADA)).toBe(true);
    expect(s.cardOf("t0", change.requestId).card.subtitle).not.toContain(KEEPS_SECRETS_LINE);
    expect(s.answer("t0", change.requestId, OWN)).toMatchObject({ state: "applied" });
    expect(s.stored(keyed.id).changedBy).toBe("through:card");
  });

  it("a goal line the card cannot read leaves the card unstamped, and says nothing about saved logins", async () => {
    const s = server();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const proposed = await s.propose("t0", { action: "create", routine: { name: "Unread goal", instructions: "/goal Balance the ledger\n/deadline someday\nCheck the ledger.", trigger: { type: "email" } } });
    const card = s.cardOf("t0", proposed.requestId).card;
    // the goal block the card cannot read is not on it
    expect(card.subtitle).not.toContain("/goal");
    expect(card.subtitle).not.toContain("Goal:");
    expect(card.routineRequest.shown).toBeUndefined();
    expect(card.subtitle).not.toContain(KEEPS_SECRETS_LINE);
    // confirmed by its owner, it registers nothing in their name
    s.answer("t0", proposed.requestId, OWN);
    const routine = s.byName("Unread goal");
    if (routine) nobody(routine);
  });

  it("a card that applied on its own carries no print", async () => {
    const s = server({ grant: "full-access" });
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const { proposed } = await s.create("t0", "Applied");
    expect(s.cardOf("t0", proposed.requestId).card.routineRequest.shown).toBeUndefined();
  });
});

describe("an answer that is not the owner's own hand names no creator", () => {
  const drawn = async () => {
    const s = server();
    s.admit("t0", { speaker: speakerFor(ownAuth) });
    const { proposed } = await s.create("t0", "Invoices");
    return { s, proposed };
  };

  it("another person's answer names that person, never the owner", async () => {
    const { s, proposed } = await drawn();
    expect(s.answer("t0", proposed.requestId, { principalId: BO })).toMatchObject({ state: "applied" });
    const routine = s.byName("Invoices");
    expect(routine.createdBy).toBe(BO);
    expect(routineRegisteredBy(routine, ADA)).toBe(false);
  });

  it("a session opened in the owner's name: an AI client, the organization console, a bot's copy", async () => {
    for (const session of [{ principalId: ADA, ephemeral: true, writer: { via: "mcp" } }, { principalId: ADA, ephemeral: true, writer: { via: "console" } }, { principalId: ADA, ephemeral: true }]) {
      const { s, proposed } = await drawn();
      expect(s.answer("t0", proposed.requestId, session), JSON.stringify(session)).toMatchObject({ state: "applied" });
      nobody(s.byName("Invoices"));
      expect(s.byName("Invoices").runAs).toBe(ADA);
    }
  });

  it("an answer nobody signed: a kept rule that settles the card", async () => {
    const { s, proposed } = await drawn();
    expect(s.answer("t0", proposed.requestId, null)).toMatchObject({ state: "applied" });
    nobody(s.byName("Invoices"));
  });

  it("a spoken answer on a call, also on the owner's own sign-in", async () => {
    const { s, proposed } = await drawn();
    const sent: Array<Record<string, unknown>> = [];
    const resolveLiveProposal = createResolveLiveProposal(() => ({
      capturedReply: () => ({ res: {}, reply: () => ({ status: 200, body: {} }) }),
      resolveAndSendTeamSetup: async () => false,
      teamSetupApplyRefusal: () => null,
      // server/index.ts routineActor, the same expression
      routineActor: (auth: { session: { principalId: string; ephemeral?: boolean; writer?: { via: string } } }) => ({ actorPrincipalId: auth.session.principalId, ...sessionWritesThrough(auth.session) }),
      cloudOwnerSession: () => true,
      routineKeyReveal: () => false,
      resolveAndSendRoutine: (_res: unknown, args: Record<string, unknown>) => { sent.push(args); s.service.resolve(args as never); return true; },
    }));
    expect(await resolveLiveProposal(ownAuth, { id: BOT, name: "Nimbus" }, "t0", proposed.requestId, "allow")).toEqual({ ok: true });
    expect(sent[0]).toMatchObject({ actorPrincipalId: ADA, through: "call" });
    nobody(s.byName("Invoices"));
  });

  it("an answer through another session keeps saying so on a call", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const resolveLiveProposal = createResolveLiveProposal(() => ({
      capturedReply: () => ({ res: {}, reply: () => ({ status: 200, body: {} }) }),
      resolveAndSendTeamSetup: async () => false, teamSetupApplyRefusal: () => null, cloudOwnerSession: () => true, routineKeyReveal: () => false,
      routineActor: () => ({ actorPrincipalId: ADA, through: "client" }),
      resolveAndSendRoutine: (_res: unknown, args: Record<string, unknown>) => { sent.push(args); return true; },
    }));
    await resolveLiveProposal(clientAuth, { id: BOT, name: "Nimbus" }, "t0", "r1", "allow");
    expect(sent[0]).toMatchObject({ through: "client" });
  });
});
