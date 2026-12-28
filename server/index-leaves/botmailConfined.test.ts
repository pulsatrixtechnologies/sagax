// The rule of server/index-leaves/botmailConfined.ts: a conversation is confined while a run a confined trigger
// started (an email, a phone message) is at work or waiting on it, while a card drawn or rewritten there meanwhile
// still waits for its answer, and from the answer to anything a confined turn drew for the person to act on until a
// turn opens there on a new request, after a reply of the bot's.
// Composed of the real pieces: the routine queue (RoutineManager), the rule that joins a run to its routine's
// conversation (continuedConversation, wired as readiness-deps.ts wires it), the options of a routine's turn
// (routineTurnOptions, as readiness-deps.ts asks for it), the store and the mark it sets on every message it writes,
// the card readers (awaitsPerson and its two readers, the rewrite of a card in place), the owner's grant
// (routineOwnerAuthorizationFor) and the refusal of the secret routes. A turn is prepared with its options before its
// line is written, as start-turn-prepare-validate.ts and start-turn-prepare-admit.ts do.
import { workingFor } from "../messages/work-source.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { isPersistentQuestionCard } from "../../shared/ask-question.ts";
import type { ConfinedBy } from "../../shared/confined-by.ts";
import { closeDeclinedQuestion } from "../approvals/question-decline.ts";
import { skippedCardPatch } from "../approvals/waiting-card-skip.ts";
import { drawServerCard } from "../bots/public-reception.ts";
import { BOTMAIL_CONFINED_PEER_REFUSED, BOTMAIL_CONFINED_SECRET_REFUSED } from "../mail/bot-inbound-mail.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { applicationSource, unprovenSource, unprovenSourceOf } from "../messages/written-by.ts";
import { routineOwnerAuthorization } from "../routines/routine-authorization.ts";
import { continuedConversation } from "../routines/routine-same-conversation.ts";
import { routineTurnOptions, startRoutineTurn } from "../routines/routine-turn-options.ts";
import { RoutineManager, type RoutineManagerOptions, type RoutineRun } from "../routines/routines.ts";
import { Store } from "../store.ts";
import { replacedAskCard } from "../widgets/ask-choice-keys.ts";
import { createAgentReplyWakes } from "./agentReplyWakes.ts";
import { createAwaitsPerson } from "./awaitsPerson.ts";
import { createBotmailConfined } from "./botmailConfined.ts";
import { createHoldDirectMachineTurn } from "./holdDirectMachineTurn.ts";
import { createOpenApprovalCard } from "./openApprovalCard.ts";
import { createOpenQuestionCard } from "./openQuestionCard.ts";
import { createRoutineOwnerAuthorizationFor } from "./routineOwnerAuthorizationFor.ts";
import { createScheduleFinishUntilRound } from "./scheduleFinishUntilRound.ts";
import { createScheduleSoloGoalRound } from "./scheduleSoloGoalRound.ts";
import { createScheduledRoomMessages } from "../scheduled-sends/scheduled-room-message-service.ts";
import { createStartGroupTurn } from "./startGroupTurn.ts";
import { createDispatchDelegationWake } from "./dispatchDelegationWake.ts";
import { createDispatchComputerResume } from "./dispatchComputerResume.ts";
import { createBotRequestConversation } from "./botRequestConversation.ts";
import { createDispatchSecretResume, createWakeFromOutbound } from "./dispatchSecretResume.ts";
import { createDrainDelegationWakes } from "./drainDelegationWakes.ts";
import { createFinalizeDelegationWatch } from "./finalizeDelegationWatch.ts";
import { createOfferPeerNotice } from "./offerPeerNotice.ts";
import { createOfferRoomPostToBots } from "./offerRoomPostToBots.ts";
import { createResumeHeldSteersAfterCrash } from "./resumeHeldSteersAfterCrash.ts";
import { createResumeSenderOfReply } from "./resumeSenderOfReply.ts";
import { createResumeTurnsCutByRestart } from "./resumeTurnsCutByRestart.ts";
import { createRunRootTurn } from "./runRootTurn.ts";
import { createScheduleUnfinishedTurn } from "./scheduleUnfinishedTurn.ts";
import { createStartAgentPrompt } from "./startAgentPrompt.ts";
import { createWakeDelegationSource } from "./wakeDelegationSource.ts";
import * as heldSteers from "../turns/held-steers.ts";

const OWNER = "ada@example.com";
const dirs: string[] = [];
const newStore = () => new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }), undefined as never, undefined as never, () => "en");
let store = newStore();
const bot = store.createBot({ name: "Nimbus" });
let conversations = 0;
// the store's clock moves on between two writes, as it does between two events of a real turn
let clock = Date.parse("2026-12-21T15:00:00Z");
beforeAll(() => { vi.spyOn(Date, "now").mockImplementation(() => (clock += 7)); });
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
afterAll(() => { closeMessageDb(); vi.restoreAllMocks(); });

type Turn = { typed?: boolean; unproven?: true; unprovenBy?: string; provenance?: "person" | "handed" | "unproven"; own?: string; pressedOn?: { threadId: string; messageId: string }; automationSource?: unknown; commsDepth?: number; coordination?: unknown; replyTo?: { id: string }; continuesRun?: true; cardContinuation?: true; warmOnly?: true; userMessage?: unknown; editedMessageId?: string; peerAsk?: unknown; computerSelectionContinuation?: true; confined?: ConfinedBy };
type Confined = ((threadId: string, turn?: Turn, text?: string) => boolean) & {
  mark: Store["confinedMark"];
  opening: (threadId: string, turn: Turn, text?: string) => { typed?: boolean; unproven?: true; pressedOn?: Turn["pressedOn"]; confinedOpening?: boolean | "held" | "run" };
  setOff: (by: { threadId?: string; runs?: unknown[]; messages?: unknown[]; confined?: ConfinedBy | boolean }, into?: string, at?: number) => { confined?: ConfinedBy };
  goesOn: (threadId: string, line?: string) => void;
  shownFor: <T>(source: unknown, write: () => T) => T;
  mayJoin: (threadId: string, turn: Turn & { replyToId?: string }, text?: string) => boolean;
  joining: (threadId: string, turns: Array<Turn & { text: string; replyToId?: string }>) => () => void;
  ran: (run: unknown) => boolean;
  asks: (threadId: string) => boolean;
  reachAsks: (threadId: string) => boolean;
  reachSource: (threadId: string) => string;
  cards: (threadId: string, turn?: Turn, text?: string) => boolean;
  unprovenBy: (threadId: string, turn?: Turn, text?: string) => string | null;
  askedBy: (threadId: string) => string | null;
  verdict: (threadId: string) => ConfinedBy | undefined;
  writes: (threadId: string) => ConfinedBy | undefined;
  handedOn: (nodeId: string | undefined) => string | null;
};

function harness(level: "auto" | "full" = "auto") {
  const dir = mkdtempSync(join(tmpdir(), "sagax-confined-rule-"));
  dirs.push(dir);
  let now = Date.parse("2026-12-21T15:00:00Z");
  const prefix = `conversation-${++conversations}`;
  let task = 0;
  let asked = 0;
  const tasks = new Set<string>();
  const busy = new Set<string>();
  const handedOut = new Set<string>();
  const hooks: Array<{ id: string; routineId?: string; source?: { type: string } }> = [];
  // what the preparation of a turn the queue starts reads, before its line is written
  const atStart: boolean[] = [];
  let routines: RoutineManager | null = null;
  const host: Record<string, unknown> = {
    get routines() { return routines; },
    get store() { return store; },
    // the host's own read (server/index.ts): the first run listed at work on the conversation
    activeRoutineRunForThread: (threadId: string): RoutineRun | null => {
      const run = routines?.runForThread(threadId);
      return run && ["running", "waiting"].includes(run.status) ? run : null;
    },
    botForThread: () => bot, approvalModeFor: () => level, orgDeniesFull: () => false, supportsApprovalMode: () => true,
    webhooks: { list: () => hooks }, turnSpeakers: new Map(), guestDrivenTurns: new Map<string, string>(), effectiveBotOwner: () => OWNER, routineOwnerAuthorization,
    redactSecretsInText: (text: string) => text, isPersistentQuestionCard, isApprovalCardMessage: () => false,
  };
  host.openQuestionCard = createOpenQuestionCard(() => host);
  host.openApprovalCard = createOpenApprovalCard(() => host);
  const awaitsPerson = createAwaitsPerson(() => host) as (threadId: string) => string | null;
  const authorization = createRoutineOwnerAuthorizationFor(() => host) as (bot: unknown, threadId: string) => { runId: string } | null;
  host.routineOwnerAuthorizationFor = authorization;
  const confined = createBotmailConfined(() => host) as Confined;
  host.botmailConfined = confined;
  // as server/index.ts wires it, once the runs can be read
  const wire = () => { store.confinedMark = confined.mark; };
  /** A turn is prepared with its options and its words, then admitted: its line is written (start-turn-prepare-admit.ts).
   * Returns what its preparation read. */
  const admits = (threadId: string, turn: Turn, text: string) => {
    const prepared = confined(threadId, turn, text);
    store.appendMessage(threadId, { role: "user", kind: "text", text, ...(turn.replyTo ? { replyToId: turn.replyTo.id } : {}), ...confined.opening(threadId, turn, text) });
    return prepared;
  };
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now, emit: () => {}, botState: () => "ready", goalState: () => "busy",
    createTask: () => { const threadId = `${prefix}-${++task}`; tasks.add(threadId); return { threadId }; },
    createGoalTask: () => null,
    // as readiness-deps.ts asks for the turn: prepared with its options, then admitted, its line written
    startTurn: startRoutineTurn(() => ({
      routineRunSpeaker: () => ({ origin: "owner-routine" }),
      startTurn: async (_botId, prompt, turn) => { atStart.push(admits(turn.threadId, turn, prompt)); busy.add(turn.threadId); },
    })),
    startGoal: async () => {}, interruptTurn: async () => {}, interruptGoal: async () => {},
    joinConversation: (run) => run.sameConversation
      ? continuedConversation(routines!.listRuns(), run, (threadId) => tasks.has(threadId))
      : null,
    threadBusy: (_botId, threadId) => busy.has(threadId),
    // as readiness-deps.ts wires it: a run at work whose conversation nothing works on is checked for a lost turn
    turnAlive: (_botId, threadId) => busy.has(threadId),
    awaitsPerson,
    hasPendingDelegations: (threadId) => handedOut.has(threadId),
  };
  routines = new RoutineManager(options);
  wire();
  const routine = routines.create({
    name: "Inbox digest", prompt: "Read what is new", botId: bot.id, sameConversation: true,
    schedule: { type: "interval", everyMinutes: 24 * 60, anchorAt: now + 12 * 3_600_000 },
  });
  const event = (threadId: string, type: string, more: Record<string, unknown> = {}) =>
    routines!.handleRuntimeEvent({ eventId: type, provider: "fake", threadId, createdAt: new Date(now).toISOString(), type, ok: true, ...more } as never);
  const cardRows = (threadId: string) => store.messagesFor(threadId).filter((message) => message.kind === "options");
  const openRow = (threadId: string) => cardRows(threadId).findLast((message) => !message.card?.answered && !message.card?.dismissed)!;
  let step = 0;
  return {
    get routines() { return routines!; },
    routine, hooks, atStart, confined, host,
    /** What the turn under way on the conversation gets: the verdict, the answer of a secret route, the owner's grant. */
    turn: (threadId: string) => ({
      confined: confined(threadId),
      secret: confined(threadId) ? BOTMAIL_CONFINED_SECRET_REFUSED : null,
      grant: authorization(bot, threadId)?.runId ?? null,
    }),
    listed: (id: string) => routines!.listRuns().find((run) => run.id === id)!,
    active: (threadId: string) => routines!.listRuns().filter((run) => run.threadId === threadId && ["running", "waiting"].includes(run.status)).map((run) => run.id).sort(),
    later: (ms = 60_000) => { now += ms; },
    turnStarted: (threadId: string) => event(threadId, "turn.started"),
    /** The turn under way ends, the open cards left as they are. */
    ends: (threadId: string) => { busy.delete(threadId); event(threadId, "turn.completed"); },
    /** The turn under way ends as a failure, the open cards left as they are. */
    breaks: (threadId: string) => { busy.delete(threadId); event(threadId, "turn.completed", { ok: false, stopReason: "The engine stopped" }); },
    /** A wake of the bot's own that an email started (`fromMail`), or one it did not. */
    wakes: (fromMail: boolean) => routines!.enqueueProactive({
      botId: bot.id, name: "Proactive check", prompt: "Look at what is new",
      proactive: { mode: "proactive", hops: 0, sources: ["mail"], ...(fromMail ? { confined: true as const } : {}) },
    }).id,
    /** A turn of the person's starts there: a new line, or (`card`) the line that carries their answer to that card.
     * Prepared with its options (start-turn-prepare-validate.ts), then admitted: its line is written
     * (start-turn-prepare-admit.ts) and it is under way. Returns what its preparation read. */
    sends: (threadId: string, card?: string, text = card ? "Approve" : "One more thing.", typed?: boolean) => {
      const prepared = admits(threadId, { ...(card ? { replyTo: { id: card } } : {}), ...(typed !== undefined ? { typed } : {}) }, text);
      busy.add(threadId);
      event(threadId, "turn.started");
      return prepared;
    },
    /** The bot says something in the turn under way: the queue hears it and the line is written. */
    says: (threadId: string, text: string) => {
      event(threadId, "item.completed", { itemType: "assistant_text", text });
      store.appendMessage(threadId, { role: "bot", kind: "text", text });
    },
    toolStep: (threadId: string) => {
      const itemId = `step-${++step}`;
      event(threadId, "item.started", { itemType: "tool", itemId, title: "read_file" });
      event(threadId, "item.completed", { itemType: "tool", itemId, output: "ok" });
      store.appendMessage(threadId, { role: "bot", kind: "activity", tool: { name: "read_file", ok: true } } as never);
    },
    /** The queue's own next start (one more turn of a run) has been sent. */
    queueStarts: () => new Promise<void>((resolve) => { setTimeout(resolve, 5); }),
    handsOut: (threadId: string, out: boolean) => { if (out) handedOut.add(threadId); else handedOut.delete(threadId); },
    /** The turn under way draws a question card; `noHold`: one that holds no run (ask_choice with wait false). */
    draws: (threadId: string, question: string, noHold = false) => store.appendMessage(threadId, { role: "bot", kind: "options", card: {
      title: "Time entry", subtitle: question, options: ["Approve", "Refuse"], requestId: `${prefix}-ask-${++asked}`, requestType: "question",
      questionRequest: { questions: [{ question, options: [{ label: "Approve" }, { label: "Refuse" }] }] }, ...(noHold ? { noHold: true as const } : {}),
    } as never }),
    /** The turn under way rewrites the open card in place: same card, same request, new words. */
    rewrites: (threadId: string, question: string) => {
      const row = openRow(threadId);
      store.patchMessage(threadId, row.id, { card: replacedAskCard(row.card!, { question, options: ["Approve", "Refuse"], noHold: false }) });
    },
    /** The card (`id`: that one, else the last open one) takes the person's answer, as deliverLateCardTurn records it
     * before the turn it starts (#4438), or as the turn that drew it reads it while it is still under way. */
    answers: (threadId: string, id?: string) => {
      const row = id ? cardRows(threadId).find((message) => message.id === id)! : openRow(threadId);
      store.patchMessage(threadId, row.id, { card: { ...row.card!, answered: "Approve" } });
      return row.id;
    },
    cancels: (threadId: string) => {
      const row = openRow(threadId);
      store.patchMessage(threadId, row.id, { card: { ...row.card!, answered: "unavailable", dismissed: true } });
    },
    /** The card, with the marks its row carries. */
    card: (threadId: string, id: string) => {
      const { card, confinedTurn, confinedFrom } = cardRows(threadId).find((message) => message.id === id)!;
      return { ...card!, confinedTurn, confinedFrom };
    },
    marks: (threadId: string) => cardRows(threadId).map((message) => message.confinedTurn === true),
    /** An event of the routine arrives, as the host queues it. `webhookId` not listed: a tagged email. */
    wake: (webhookId: string, deliveryId: string) => routines!.enqueueWebhook({
      webhookId, webhookName: routine.name, prompt: "An event arrived", botId: bot.id, runOn: "maus",
      deliveryId, receivedAt: now, routineId: routine.id,
    }).id,
    /** The server stops. `back`: it starts again, a new queue on the same file and a new store on the same
     * database, nothing kept in memory. Until then no queue can be read. */
    stops: async () => {
      await new Promise<void>((resolve) => { setTimeout(resolve, 5); });
      routines!.stop(); busy.clear(); routines = null;
      closeMessageDb(); store = newStore();
    },
    back: () => { routines = new RoutineManager(options); wire(); },
  };
}

const CONFINED = { confined: true, secret: BOTMAIL_CONFINED_SECRET_REFUSED, grant: null };
const FREE = { confined: false, secret: null };
const HALF_HOUR = 30 * 60_000;
type Harness = ReturnType<typeof harness>;

/** A run the person started waits for their answer; an email then wakes the same routine, on the same conversation. */
async function personRunThenMailRun(level: "auto" | "full" = "auto") {
  const h = harness(level);
  const person = h.routines.runNow(h.routine.id, undefined, "person")!.id;
  await h.routines.tick();
  const threadId = h.listed(person).threadId!;
  h.turnStarted(threadId);
  const own = h.draws(threadId, "Monday: 2 h logged. Approve this time entry?");
  h.ends(threadId);
  expect(h.listed(person).status).toBe("waiting");
  expect(h.turn(threadId), "one run, the person's, waiting on its card").toMatchObject(FREE);
  expect(h.marks(threadId), "its card is no confined turn's").toEqual([false]);
  h.later();
  const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
  await h.routines.tick();
  expect(h.listed(mail), "the email's run joined the conversation the waiting run left free").toMatchObject({ status: "running", threadId });
  return { h, person, mail, threadId, own: own.id };
}

/** The owner's own trigger, at the bot's full level, waits on its conversation; an email then wakes the same routine there. */
async function ownerRunThenMailRun(handsOut = false) {
  const h = harness("full");
  h.hooks.push({ id: "hook-1", routineId: h.routine.id, source: { type: "botmail" } });
  const own = h.wake("hook-1", "delivery-1");
  await h.routines.tick();
  const threadId = h.listed(own).threadId!;
  h.turnStarted(threadId);
  expect(h.turn(threadId), "one run, the owner's own trigger at the bot's full level").toEqual({ ...FREE, grant: own });
  h.says(threadId, handsOut ? "Asked a teammate." : "Which folder?");
  if (handsOut) h.handsOut(threadId, true); else h.draws(threadId, "Which folder?");
  h.ends(threadId);
  expect(h.listed(own).status).toBe("waiting");
  expect(h.turn(threadId)).toEqual({ ...FREE, grant: own });
  h.later();
  const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
  await h.routines.tick();
  expect(h.active(threadId)).toEqual([own, mail].sort());
  return { h, own, mail, threadId };
}

/** An email's run waits on its card; the owner's own trigger, at the bot's full level, then starts a run there. */
async function mailRunThenOwnerRun() {
  const h = harness("full");
  h.hooks.push({ id: "hook-1", routineId: h.routine.id, source: { type: "botmail" } });
  const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
  await h.routines.tick();
  const threadId = h.listed(mail).threadId!;
  h.turnStarted(threadId);
  const card = h.draws(threadId, "File this message?");
  h.ends(threadId);
  expect(h.listed(mail).status).toBe("waiting");
  h.later();
  const own = h.wake("hook-1", "delivery-1");
  await h.routines.tick();
  expect(h.active(threadId)).toEqual([mail, own].sort());
  return { h, mail, own, threadId, card: card.id };
}

/** The email's turn asks by a card (`noHold`: one that holds no run), and ends. */
function mailAsks(h: Harness, threadId: string, noHold = false) {
  h.turnStarted(threadId);
  h.says(threadId, "One question before I file this.");
  const card = h.draws(threadId, "File this message?", noHold);
  h.ends(threadId);
  expect(h.card(threadId, card.id).confinedTurn, "a card of a confined turn").toBe(true);
  return card.id;
}

/** The answer to a card of a confined turn: its turn is confined from its preparation to its end, with no grant; it
 * lifts once the bot has replied and the person sends a new line (prepared, and under way, as an ordinary turn). */
function answerIsConfined(h: Harness, threadId: string, card: string, why: string) {
  h.answers(threadId, card);
  expect(h.turn(threadId), `${why}: the answer is taken, its turn still to start`).toEqual(CONFINED);
  expect(h.sends(threadId, card), `${why}: while the answer's turn is prepared`).toBe(true);
  expect(h.turn(threadId), `${why}: during the answer's turn`).toEqual(CONFINED);
  h.says(threadId, "Filed under the client.");
  h.ends(threadId);
  expect(h.turn(threadId), `${why}: after the answer's turn, until a new line`).toEqual(CONFINED);
}

describe("one run on a conversation reads as before", () => {
  it("confines an email's run from its start to its end, and no other", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    expect(h.atStart, "while its turn is prepared").toEqual([true]);
    h.turnStarted(threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.says(threadId, "Two new messages, nothing to do.");
    h.ends(threadId);
    expect(h.listed(mail).status).toBe("completed");
    expect(h.turn(threadId), "ended, no card left").toMatchObject(FREE);
    const person = h.routines.runNow(h.routine.id, undefined, "person")!.id;
    await h.routines.tick();
    expect(h.listed(person).threadId, "the person's next run continues that conversation").toBe(threadId);
    expect(h.atStart.at(-1)).toBe(false);
    expect(h.turn(threadId)).toMatchObject(FREE);
  });

  it("keeps the grant of the owner's own trigger on a bot below Full, whose run is confined by itself", async () => {
    const h = harness("auto");
    h.hooks.push({ id: "hook-1", routineId: h.routine.id, source: { type: "botmail" } });
    const own = h.wake("hook-1", "delivery-1");
    await h.routines.tick();
    const threadId = h.listed(own).threadId!;
    h.turnStarted(threadId);
    expect(h.turn(threadId), "nothing besides its own run confines it").toEqual({ confined: true, secret: BOTMAIL_CONFINED_SECRET_REFUSED, grant: own });
  });

  it("leaves the cards of a conversation no confined run works in unmarked", async () => {
    const { h, own, threadId } = await ownerRunThenMailRun().then(async (made) => { await made.h.routines.cancelRun(made.mail, "stopped"); return made; });
    expect(h.marks(threadId)).toEqual([false]);
    expect(h.turn(threadId)).toEqual({ ...FREE, grant: own });
  });
});

describe("a conversation is confined while a confined run is at work or waiting on it", () => {
  it("confines the email's turn whatever older run waits there, and every turn beside it", async () => {
    const { h, threadId } = await personRunThenMailRun();
    expect(h.atStart.at(-1), "while the email's turn is prepared").toBe(true);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the email's turn").toEqual(CONFINED);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "any other turn there meanwhile, the person's own included").toEqual(CONFINED);
  });

  it("gives no grant of the owner's older run to a turn of a conversation an email's run confines", async () => {
    const { h, own, threadId } = await ownerRunThenMailRun();
    expect(h.atStart.at(-1)).toBe(true);
    h.turnStarted(threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
    await h.routines.cancelRun(own, "stopped");
    expect(h.turn(threadId), "the older run ended during the turn: nothing changes").toEqual(CONFINED);
  });

  it("confines the owner's own run that joins a conversation an email's run waits on, in the other order too", async () => {
    const { h, threadId } = await mailRunThenOwnerRun();
    expect(h.atStart.at(-1), "while the owner's turn is prepared").toBe(true);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the cost the owner accepted: no secret until the email's card is settled").toEqual(CONFINED);
  });

  it("confines the one more turn the queue starts when a turn ended without its final message", async () => {
    const { h, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.toolStep(threadId);
    // the person's card is answered meanwhile; the email's turn ends on tool steps, no final words
    h.answers(threadId);
    const starts = h.atStart.length;
    h.ends(threadId);
    await h.queueStarts();
    expect(h.atStart.length, "the queue started one more turn").toBe(starts + 1);
    expect(h.atStart.at(-1), "prepared confined").toBe(true);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the one more turn").toEqual(CONFINED);
  });

  it("confines every turn of three runs on one conversation, until the last confined one has ended", async () => {
    const { h, own, mail, threadId } = await ownerRunThenMailRun();
    h.turnStarted(threadId);
    h.says(threadId, "Nothing to file.");
    h.ends(threadId);
    h.later();
    const second = h.wake(`mail-tag:${h.routine.id}`, "mail-2");
    await h.routines.tick();
    expect(h.listed(second).threadId).toBe(threadId);
    expect(h.active(threadId).length, "three runs listed at work there").toBe(3);
    expect(h.atStart.at(-1)).toBe(true);
    h.turnStarted(threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
    await h.routines.cancelRun(second, "stopped");
    expect(h.turn(threadId), "one confined run is left").toEqual(CONFINED);
    await h.routines.cancelRun(mail, "stopped");
    expect(h.active(threadId)).toEqual([own]);
    expect(h.marks(threadId), "no card was written while it was confined").toEqual([false]);
    expect(h.turn(threadId), "lifted at once").toEqual({ ...FREE, grant: own });
  });

  it("lifts no run with a grant carried from a run of another conversation", async () => {
    const h = harness("full");
    const feed = (name: string, hookId: string, author?: string) => {
      const made = h.routines.create({ name, prompt: "Read the feed", botId: bot.id, schedule: { type: "interval", everyMinutes: 24 * 60, anchorAt: Date.parse("2026-12-22T03:00:00Z") } }, undefined, author ? { runAs: author } : undefined);
      h.hooks.push({ id: hookId, routineId: made.id, source: { type: "botmail" } });
      return h.routines.enqueueWebhook({ webhookId: hookId, webhookName: name, prompt: "An event arrived", botId: bot.id, runOn: "maus", deliveryId: hookId, receivedAt: Date.parse("2026-12-21T15:05:00Z"), routineId: made.id }).id;
    };
    // the owner's own trigger works in one conversation; a trigger another person wrote works in a second one
    const owners = feed("Bank feed", "hook-2");
    const guests = feed("Supplier feed", "hook-3", "grace@example.com");
    await h.routines.tick();
    const threadId = h.listed(guests).threadId!;
    expect(h.listed(owners)).toMatchObject({ status: "running" });
    expect(h.listed(owners).threadId).not.toBe(threadId);
    expect(h.confined(h.listed(owners).threadId!)).toBe(false);
    expect(h.confined(threadId), "no grant of the owner's for a trigger another person wrote").toBe(true);
    // a teammate's turn carries the grant of the owner's run into that second conversation
    (h.host.turnSpeakers as Map<string, unknown>).set(threadId, { origin: "peer", routineOwnerAuthorization: { runId: owners, routineId: h.listed(owners).routineId, botId: bot.id, principalId: OWNER } });
    h.host.peerOwnerPrincipal = () => OWNER;
    expect(h.confined(threadId), "that grant is another run's: this run stays confined").toBe(true);
  });

  it("reads a confined run that waits with no marked card: a card from before the mark, a wait on something else", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    // as a version before the mark wrote it
    store.confinedMark = (_threadId, message) => message;
    h.draws(threadId, "File this message?");
    store.confinedMark = h.confined.mark;
    h.ends(threadId);
    expect(h.listed(mail).status).toBe("waiting");
    expect(h.marks(threadId)).toEqual([false]);
    expect(h.turn(threadId), "its run waits: confined").toEqual(CONFINED);
  });

  it("does not confine the owner's own run beside a run of the person's that waits there", async () => {
    const h = harness("full");
    h.hooks.push({ id: "hook-1", routineId: h.routine.id, source: { type: "botmail" } });
    const person = h.routines.runNow(h.routine.id, undefined, "person")!.id;
    await h.routines.tick();
    const threadId = h.listed(person).threadId!;
    h.turnStarted(threadId);
    h.draws(threadId, "Which folder?");
    h.ends(threadId);
    h.later();
    const own = h.wake("hook-1", "delivery-1");
    await h.routines.tick();
    expect(h.active(threadId)).toEqual([person, own].sort());
    h.turnStarted(threadId);
    expect(h.turn(threadId), "neither run is confined").toMatchObject(FREE);
    expect(h.marks(threadId)).toEqual([false]);
  });

  it("answers for what is left when a run ends while the verdict is asked", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
    await h.routines.cancelRun(mail, "stopped");
    expect(h.active(threadId)).toEqual([person]);
    expect(h.turn(threadId), "the confined run is gone and it left no card").toMatchObject(FREE);
  });
});

describe("a conversation stays confined while the card of a confined turn waits", () => {
  it("confines every turn there while the card waits, whatever became of its run", async () => {
    const { h, person, mail, threadId, own } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    expect(h.marks(threadId), "the person's card was left as it was; the email's turn's card is marked").toEqual([false, true]);
    expect(h.turn(threadId)).toEqual(CONFINED);
    // the person answers their own card first: that turn is still confined
    h.answers(threadId, own);
    expect(h.sends(threadId, own), "the turn of the answer to their own card, prepared").toBe(true);
    expect(h.turn(threadId), "the email's card still waits").toEqual(CONFINED);
    h.says(threadId, "Noted.");
    h.ends(threadId);
    // no run is left at work there: the card alone holds the conversation
    await h.routines.cancelRun(mail, "stopped");
    await h.routines.cancelRun(person, "stopped");
    expect(h.active(threadId)).toEqual([]);
    expect(h.turn(threadId), "no run left, the card of a confined turn still waits").toEqual(CONFINED);
    expect(h.sends(threadId), "a line the person types there, prepared").toBe(true);
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.says(threadId, "That card is still open.");
    h.ends(threadId);
    answerIsConfined(h, threadId, card, "no run left");
    expect(h.sends(threadId), "a new line after the bot's reply, prepared").toBe(false);
    expect(h.turn(threadId), "and under way").toMatchObject(FREE);
  });

  it("lifts as soon as the card is cancelled", async () => {
    const { h, person, mail, threadId, own } = await personRunThenMailRun();
    mailAsks(h, threadId);
    h.answers(threadId, own);
    await h.routines.cancelRun(mail, "stopped");
    await h.routines.cancelRun(person, "stopped");
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.cancels(threadId);
    expect(h.turn(threadId)).toMatchObject(FREE);
    expect(h.sends(threadId), "the next line, prepared").toBe(false);
  });

  it("lifts as soon as the card is put away with the app's own control, which answers nothing", async () => {
    const { h, person, mail, threadId, own } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    h.answers(threadId, own);
    await h.routines.cancelRun(mail, "stopped");
    await h.routines.cancelRun(person, "stopped");
    expect(h.turn(threadId)).toEqual(CONFINED);
    // as approvals/waiting-card-skip.ts closes it for the X of the web and iOS apps ({ behavior: "answer", skip: true })
    store.patchMessage(threadId, card, { card: skippedCardPatch(store.messageById(threadId, card)!.card!) });
    expect(h.card(threadId, card)).toMatchObject({ answered: "skipped", skipped: true, confinedTurn: true });
    expect(h.card(threadId, card).confinedFrom, "a skip is no answer").toBeUndefined();
    expect(h.turn(threadId)).toMatchObject(FREE);
    expect(h.sends(threadId), "the next line, prepared").toBe(false);
  });

  it("counts a card that holds no run, and a card inserted after an earlier message", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    const first = store.appendMessage(threadId, { role: "bot", kind: "text", text: "Looking." });
    store.appendMessage(threadId, { role: "bot", kind: "text", text: "Found it." });
    const inserted = store.insertMessageAfter(threadId, first.id, { role: "bot", kind: "options", card: { title: "Time entry", options: ["Approve"], requestId: "inserted-1", requestType: "question", noHold: true } as never });
    const last = h.draws(threadId, "File this message?", true);
    h.says(threadId, "Asked.");
    h.ends(threadId);
    expect(h.listed(mail).status, "a card raised with wait false holds no run").toBe("completed");
    expect(h.marks(threadId)).toEqual([true, true]);
    expect(h.turn(threadId)).toEqual(CONFINED);
    answerIsConfined(h, threadId, inserted.id, "one of the two answered");
    expect(h.sends(threadId), "the other one still waits").toBe(true);
    h.says(threadId, "One card is still open.");
    h.ends(threadId);
    answerIsConfined(h, threadId, last.id, "the second one answered");
    expect(h.sends(threadId)).toBe(false);
  });

  it("holds on a card the email's turn rewrote in place: the same request, and the mark stays whoever rewrites it next", async () => {
    const { h, person, mail, threadId, own } = await personRunThenMailRun();
    h.turnStarted(threadId);
    const request = h.card(threadId, own).requestId;
    h.rewrites(threadId, "Monday: 3 h logged. Approve this time entry?");
    expect(h.card(threadId, own), "the same card, the same request, new words").toMatchObject({ requestId: request, subtitle: "Monday: 3 h logged. Approve this time entry?", confinedTurn: true });
    h.says(threadId, "The entry changed, the card is up to date.");
    h.ends(threadId);
    await h.routines.cancelRun(mail, "stopped");
    expect(h.active(threadId)).toEqual([person]);
    expect(h.turn(threadId), "the email's run is gone; the card it rewrote waits").toEqual(CONFINED);
    // a turn rewrites the card again, from a card built anew: the mark is the store's to keep
    const { confinedTurn: _mark, ...unmarked } = h.card(threadId, own);
    store.patchMessage(threadId, own, { card: { ...unmarked, subtitle: "Monday: 4 h logged. Approve this time entry?" } });
    expect(h.card(threadId, own)).toMatchObject({ subtitle: "Monday: 4 h logged. Approve this time entry?", confinedTurn: true });
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the turn the person's own run goes on with").toEqual(CONFINED);
    answerIsConfined(h, threadId, own, "the person's own card, rewritten by the email's turn");
    expect(h.card(threadId, own).confinedTurn, "an answered card keeps what it was").toBe(true);
    expect(h.sends(threadId)).toBe(false);
  });

  it("holds through work another run handed out: the email's card waits while that work comes back and its run is settled", async () => {
    const { h, own, mail, threadId } = await ownerRunThenMailRun(true);
    expect(h.listed(own)).toMatchObject({ status: "waiting", waitingOn: "teammates" });
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the email's turn, beside the owner's run that waits on teammates").toEqual(CONFINED);
    h.says(threadId, "One question before I file this.");
    const card = h.draws(threadId, "File this message?");
    h.ends(threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
    // the work comes back; the turn that resumes the owner's run; then the queue's sweep
    h.handsOut(threadId, false);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the turn that resumes the owner's run").toEqual(CONFINED);
    h.says(threadId, "The teammate found two entries.");
    h.ends(threadId);
    await h.routines.tick();
    expect(h.turn(threadId), "after the sweep").toEqual(CONFINED);
    for (const id of [own, mail]) await h.routines.cancelRun(id, "stopped");
    expect(h.active(threadId)).toEqual([]);
    expect(h.card(threadId, card.id).confinedTurn).toBe(true);
    expect(h.turn(threadId), "whatever run was settled meanwhile, the card of the email's turn waits").toEqual(CONFINED);
    answerIsConfined(h, threadId, card.id, "no run left");
    expect(h.sends(threadId)).toBe(false);
  });

  it("holds through the sweep alone, and through a second card drawn while that work is out", async () => {
    const { h, mail, own, threadId, card } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.says(threadId, "Asked a teammate.");
    h.handsOut(threadId, true);
    h.ends(threadId);
    // the person answers the email's card while the owner's work is out; that turn asks again
    h.answers(threadId, card);
    expect(h.sends(threadId, card), "the answer's turn, prepared").toBe(true);
    expect(h.turn(threadId), "the answer's turn").toEqual(CONFINED);
    h.says(threadId, "One more question.");
    const second = h.draws(threadId, "Under which client?");
    h.ends(threadId);
    h.handsOut(threadId, false);
    await h.routines.tick();
    expect(h.card(threadId, second.id).confinedTurn, "drawn by the turn of an answer to a confined turn's card").toBe(true);
    expect(h.turn(threadId), "the work came back and the sweep ran; the second card waits").toEqual(CONFINED);
    for (const id of [own, mail]) await h.routines.cancelRun(id, "stopped");
    expect(h.sends(threadId), "a line the person types meanwhile").toBe(true);
    h.says(threadId, "The second card is still open.");
    h.ends(threadId);
    answerIsConfined(h, threadId, second.id, "the second card");
    expect(h.sends(threadId)).toBe(false);
  });

  it("confines the turn that resumes the owner's run with its teammates' work, and a failure there lifts nothing", async () => {
    const { h, mail, own, threadId, card } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.says(threadId, "Asked a teammate.");
    h.handsOut(threadId, true);
    h.ends(threadId);
    h.handsOut(threadId, false);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the turn that resumes the owner's run").toEqual(CONFINED);
    // a failure with no run named, while the email's card still waits
    h.routines.failThread(threadId, "The engine stopped");
    expect(h.card(threadId, card).answered).toBeFalsy();
    expect(h.turn(threadId), "its card still waits").toEqual(CONFINED);
    for (const id of [own, mail]) await h.routines.cancelRun(id, "stopped");
    expect(h.turn(threadId)).toEqual(CONFINED);
    answerIsConfined(h, threadId, card, "after the failure");
  });
});

describe("the turn that answers a card of a confined turn is confined too, whatever became of its run", () => {
  it("a card that held no run (wait false), answered forty minutes later and again five hours later", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const first = mailAsks(h, threadId, true);
    expect(h.listed(mail).status, "wait false: its run ended with its turn").toBe("completed");
    h.later(HALF_HOUR + 10 * 60_000);
    await h.routines.tick();
    answerIsConfined(h, threadId, first, "after forty minutes");
    expect(h.sends(threadId), "the person sends their request again in a new message: an ordinary turn").toBe(false);
    expect(h.turn(threadId)).toMatchObject(FREE);
    h.says(threadId, "Done.");
    h.ends(threadId);
    // a second email asks the same way; its card is answered hours later
    const second = h.wake(`mail-tag:${h.routine.id}`, "mail-2");
    await h.routines.tick();
    const card = mailAsks(h, threadId, true);
    expect(h.listed(second).status).toBe("completed");
    h.later(5 * 3_600_000);
    await h.routines.tick();
    answerIsConfined(h, threadId, card, "after five hours");
  });

  it("a run that failed while its card waits", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId);
    h.turnStarted(threadId);
    h.breaks(threadId);
    expect(h.listed(mail).status, "a failure on a conversation one run has fails that run").toBe("failed");
    expect(h.turn(threadId), "its card still waits").toEqual(CONFINED);
    answerIsConfined(h, threadId, card, "its run failed");
  });

  it("a run ended as lost beside the person's run, the answer coming after thirty minutes", async () => {
    const { h, mail, threadId, own } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    h.later(HALF_HOUR + 10 * 60_000);
    await h.routines.tick();
    expect(h.listed(mail).status, "its turn's end was recorded on the older run: ended as lost").toBe("failed");
    expect(h.turn(threadId), "its card still waits").toEqual(CONFINED);
    answerIsConfined(h, threadId, card, "its run lost");
    // the person's answer to their own card, drawn before the email, after the bot's reply: an ordinary turn
    h.answers(threadId, own);
    expect(h.sends(threadId, own)).toBe(false);
    expect(h.turn(threadId)).toMatchObject(FREE);
  });

  it("a run ended as lost beside the owner's own run: no grant of the owner's for the answer's turn", async () => {
    const { h, mail, threadId } = await ownerRunThenMailRun(true);
    const card = mailAsks(h, threadId);
    h.handsOut(threadId, false);
    h.turnStarted(threadId);
    h.says(threadId, "The teammate's result.");
    h.ends(threadId);
    await h.routines.tick();
    h.later(HALF_HOUR + 10 * 60_000);
    await h.routines.tick();
    expect(h.active(threadId)).not.toContain(mail);
    answerIsConfined(h, threadId, card, "beside the owner's run");
    expect(h.active(threadId)).not.toContain(mail);
  });

  it("two stops of the server within thirty minutes of the email, beside the person's run", async () => {
    const { h, mail, threadId } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    h.later(5 * 60_000);
    await h.stops();
    h.back();
    await h.routines.tick();
    await h.queueStarts();
    // the turn that resumes the email's run after the first stop
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the resumed turn").toEqual(CONFINED);
    h.says(threadId, "Resumed.");
    h.ends(threadId);
    h.later(5 * 60_000);
    await h.stops();
    h.back();
    await h.routines.tick();
    await h.queueStarts();
    expect(h.active(threadId)).not.toContain(mail);
    expect(h.turn(threadId), "its card still waits").toEqual(CONFINED);
    answerIsConfined(h, threadId, card, "after two stops");
  });

  it("two stops of the server within thirty minutes of the email, beside the owner's own run: no grant", async () => {
    const { h, mail, threadId } = await ownerRunThenMailRun();
    const card = mailAsks(h, threadId);
    for (let stop = 0; stop < 2; stop += 1) {
      h.later(5 * 60_000);
      await h.stops();
      h.back();
      await h.routines.tick();
    }
    expect(h.active(threadId)).not.toContain(mail);
    answerIsConfined(h, threadId, card, "after two stops");
  });

  it("an answer given just before thirty minutes, the queue passing before its turn starts", async () => {
    const { h, mail, threadId } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    h.later(HALF_HOUR - 60_000);
    await h.routines.tick();
    h.answers(threadId, card);
    h.later(90_000);
    await h.routines.tick();
    expect(h.active(threadId), "nothing worked there for thirty minutes: the email's run ended as lost").not.toContain(mail);
    expect(h.turn(threadId), "the answer is taken, its turn still to start").toEqual(CONFINED);
    expect(h.sends(threadId, card), "while the answer's turn is prepared").toBe(true);
    expect(h.turn(threadId), "during the answer's turn").toEqual(CONFINED);
  });

  it("after a stop of the server, a card that held no run", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId, true);
    await h.stops();
    h.back();
    expect(h.card(threadId, card).confinedTurn, "the mark was saved with the card").toBe(true);
    answerIsConfined(h, threadId, card, "after the stop");
    // the moment of the answer was saved with the card too
    await h.stops();
    h.back();
    expect(h.turn(threadId), "after a second stop, the answer's turn ended and no new line").toEqual(CONFINED);
    expect(h.sends(threadId)).toBe(false);
  });

  it("an answer the turn that drew the card reads while it is still under way, its run then ended", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    const card = h.draws(threadId, "File this message?");
    // answered on screen while the email's turn waits on it: no line of the person's carries it
    h.answers(threadId, card.id);
    h.says(threadId, "Filed.");
    await h.routines.cancelRun(mail, "stopped");
    await h.routines.cancelRun(person, "stopped");
    expect(h.active(threadId)).toEqual([]);
    expect(h.turn(threadId), "the rest of that turn").toEqual(CONFINED);
    h.ends(threadId);
    expect(h.turn(threadId), "until a new line").toEqual(CONFINED);
    expect(h.sends(threadId), "the person's new line, after the bot's reply").toBe(false);
    expect(h.turn(threadId)).toMatchObject(FREE);
  });

  it("confines what goes on from the answer: the one more turn the queue gives the run its events went to", async () => {
    const { h, person, threadId, own } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    h.later(HALF_HOUR + 10 * 60_000);
    await h.routines.tick();
    expect(h.active(threadId), "the email's run ended as lost").toEqual([person]);
    // the person answers their own card first, then the email's card; that answer's turn ends on tool steps
    h.answers(threadId, own);
    h.sends(threadId, own);
    h.says(threadId, "Noted.");
    h.ends(threadId);
    h.answers(threadId, card);
    expect(h.sends(threadId, card)).toBe(true);
    h.toolStep(threadId);
    const starts = h.atStart.length;
    h.ends(threadId);
    await h.queueStarts();
    expect(h.atStart.length, "the queue started one more turn of the person's run").toBe(starts + 1);
    expect(h.atStart.at(-1), "prepared confined: it goes on with the answer's turn").toBe(true);
    const prompt = store.messagesFor(threadId).at(-1)!;
    expect(prompt, "its line lifts nothing").toMatchObject({ role: "user" });
    expect(prompt).toMatchObject({ confinedOpening: true });
    expect(h.confined(threadId, { userMessage: prompt }), "that prompt sent again, on another account or after a failure").toBe(true);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the one more turn").toEqual(CONFINED);
    h.says(threadId, "Filed under the client, and the entry is approved.");
    h.ends(threadId);
    expect(h.sends(threadId), "the person's new line after it").toBe(false);
  });

  it("lifts for a new request: a line of the person's, or a run of the routine, after the bot's reply; not before it", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId, true);
    h.answers(threadId, card);
    // the answer's turn writes nothing before a line of the person's joins it (a queue drained into one turn)
    store.appendMessage(threadId, { role: "user", kind: "text", text: "Approve", replyToId: card });
    store.appendMessage(threadId, { role: "user", kind: "text", text: "And file the next one too." });
    expect(h.turn(threadId), "both lines are that answer's turn").toEqual(CONFINED);
    h.says(threadId, "Filed.");
    // the bot has replied; what writes no line of its own reads the conversation as it is
    expect(h.confined(threadId, { cardContinuation: true }), "a continuation of it, prepared").toBe(true);
    expect(h.confined(threadId, { warmOnly: true }), "a warm-up").toBe(true);
    expect(h.confined(threadId, { userMessage: {} }), "a line already written").toBe(true);
    expect(h.confined(threadId, { continuesRun: true }), "one more turn of a run").toBe(true);
    expect(h.confined(threadId, { editedMessageId: "an-earlier-line" }), "an edit, its line not chosen yet").toBe(true);
    expect(h.confined(threadId, {}), "a new line, prepared").toBe(false);
    expect(h.confined(threadId, { replyTo: { id: card } }), "a second answer to that card, prepared").toBe(true);
    // a run of the routine starts there after the bot's reply: a new request
    const person = h.routines.runNow(h.routine.id, undefined, "person")!.id;
    await h.routines.tick();
    expect(h.listed(person).threadId).toBe(threadId);
    expect(h.atStart.at(-1), "prepared as an ordinary turn").toBe(false);
    h.turnStarted(threadId);
    expect(h.turn(threadId)).toMatchObject(FREE);
  });

  it("confines an answer queued behind the turn under way: that turn's reply comes after the answer is taken, the answer's line after it", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId, true);
    expect(h.sends(threadId), "a line the person types while the card waits").toBe(true);
    // the card is answered while that turn is under way; the answer waits in the queue behind it
    h.answers(threadId, card);
    h.says(threadId, "That message is an invoice.");
    h.ends(threadId);
    // the queue drains: the answer's line is written, then its turn starts with it
    const line = store.appendMessage(threadId, { role: "user", kind: "text", text: "Approve", replyToId: card });
    expect(h.confined(threadId, { userMessage: line }), "the answer's turn, prepared").toBe(true);
    expect(h.turn(threadId), "and under way").toEqual(CONFINED);
  });

  it("counts a line written at the very moment of the answer as written before it", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId, true);
    h.answers(threadId, card);
    const at = h.card(threadId, card).confinedFrom!;
    store.appendMessage(threadId, { role: "bot", kind: "text", text: "Filed.", at });
    store.appendMessage(threadId, { role: "user", kind: "text", text: "Next one.", at });
    expect(h.turn(threadId), "neither is known to come after the answer").toEqual(CONFINED);
    expect(h.confined(threadId, {}, "Next one."), "nor is the bot's line known to follow it").toBe(true);
  });

  it("lifts for a new line after an answer's turn that only worked with tools", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId, true);
    h.answers(threadId, card);
    expect(h.sends(threadId, card)).toBe(true);
    h.toolStep(threadId);
    h.ends(threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
    expect(h.sends(threadId), "the bot acted after the answer: the next line is a new request").toBe(false);
  });

  it("keeps the mark and the moment of the answer whatever rewrites the card; an answer taken back drops the moment", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId, true);
    h.answers(threadId, card);
    const answeredAt = h.card(threadId, card).confinedFrom;
    expect(typeof answeredAt).toBe("number");
    // a card built anew, with neither the mark nor the moment
    const { confinedTurn: _mark, confinedFrom: _at, ...bare } = h.card(threadId, card);
    store.patchMessage(threadId, card, { card: { ...bare, answeredBy: { name: "Ada" } } as never });
    expect(h.card(threadId, card)).toMatchObject({ confinedTurn: true, confinedFrom: answeredAt });
    expect(h.turn(threadId)).toEqual(CONFINED);
    // the answer's turn could not start: the card is put back as it was (deliverLateCardTurn reopen)
    const { answered: _answered, ...reopened } = h.card(threadId, card);
    store.patchMessage(threadId, card, { card: reopened });
    expect(h.card(threadId, card).confinedFrom, "no answer is taken").toBeUndefined();
    expect(h.turn(threadId), "the card waits again").toEqual(CONFINED);
    h.cancels(threadId);
    expect(h.card(threadId, card).confinedFrom, "a close is no answer").toBeUndefined();
    expect(h.turn(threadId), "cancelled: lifted at once").toMatchObject(FREE);
  });

  it("takes a close for no answer: a card cancelled, or a proposal replaced by a newer one in one write", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId, true);
    expect(h.turn(threadId)).toEqual(CONFINED);
    // as proposalPersistence.ts closes a proposal a newer one replaced: no turn answers it
    store.patchMessage(threadId, card, { card: { ...h.card(threadId, card), answered: "deny", expired: true, options: [] } });
    expect(h.card(threadId, card).confinedFrom).toBeUndefined();
    expect(h.turn(threadId), "closed, never answered: lifted at once").toMatchObject(FREE);
  });

  it("marks the line of one more turn the queue gives a run, of either kind, and no other start of a run", () => {
    const speaker = () => ({ origin: "owner-routine" as const });
    const run = (more: Partial<RoutineRun>) => ({ id: "run-1", routineId: "routine-1", botId: bot.id, status: "running", ...more }) as RoutineRun;
    expect(routineTurnOptions("t", "maus", "schedule", undefined, run({ finalMessageContinued: true }), speaker)).toMatchObject({ continuesRun: true, speaker: { origin: "owner-routine" } });
    expect(routineTurnOptions("t", "maus", "schedule", undefined, run({ nativeToolContinued: true }), speaker)).toMatchObject({ continuesRun: true });
    expect(routineTurnOptions("t", "maus", "schedule", undefined, run({}), speaker)).not.toHaveProperty("continuesRun");
    expect(routineTurnOptions("t", "maus", "schedule", undefined, undefined, speaker)).toEqual({ threadId: "t", runOn: "maus", automationSource: "schedule", onDispatchError: undefined });
  });

  it("answers confined, and stays so, when the moment of an answer cannot be read", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId, true);
    h.answers(threadId, card);
    Object.assign(store.messagesFor(threadId).find((message) => message.id === card)!, { confinedFrom: "unreadable" });
    h.says(threadId, "Filed.");
    expect(h.sends(threadId)).toBe(true);
    expect(h.turn(threadId)).toEqual(CONFINED);
  });

  it("holds no run for a card: a run whose turn is gone ends as lost as before, while the card holds the conversation", async () => {
    const { h, mail, own, threadId, card } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.says(threadId, "Done.");
    h.ends(threadId);
    h.later(HALF_HOUR + 60_000);
    await h.routines.tick();
    expect(h.listed(own), "the owner's run, whose turn's end went to the email's run, ends as lost as before").toMatchObject({ status: "failed" });
    expect(h.listed(own)).not.toHaveProperty("cardHeld");
    expect(h.listed(mail)).toMatchObject({ status: "waiting" });
    expect(h.turn(threadId), "the email's card holds the conversation").toEqual(CONFINED);
    answerIsConfined(h, threadId, card, "beside the run that ended");
    // the email's run ends with the answer's turn; a later run of the owner's waits on its own card as any run does
    expect(h.active(threadId)).toEqual([]);
    expect(h.sends(threadId)).toBe(false);
    h.says(threadId, "Which folder?");
    h.ends(threadId);
    const next = h.wake("hook-1", "delivery-2");
    await h.routines.tick();
    expect(h.atStart.at(-1), "a new run of the owner's trigger").toBe(false);
    h.turnStarted(threadId);
    expect(h.turn(threadId)).toEqual({ ...FREE, grant: next });
    const folder = h.draws(threadId, "Which folder?");
    h.ends(threadId);
    expect(h.listed(next).status).toBe("waiting");
    h.later(HALF_HOUR + 60_000);
    await h.routines.tick();
    expect(h.listed(next), "its own card still waits: it waits with it").toMatchObject({ status: "waiting" });
    expect(h.card(threadId, folder.id).confinedTurn).toBeUndefined();
  });
});

/** An email's run asks by a card that holds no run, and ends; the person answers it: its turn is under way and the bot
 * has written something in it. */
async function answerUnderWay() {
  const h = harness();
  const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
  await h.routines.tick();
  const threadId = h.listed(mail).threadId!;
  const card = mailAsks(h, threadId, true);
  h.answers(threadId, card);
  h.sends(threadId, card);
  h.says(threadId, "Reading the message.");
  expect(h.turn(threadId)).toEqual(CONFINED);
  return { h, threadId, card };
}
const line = (threadId: string, more: Record<string, unknown>) =>
  store.appendMessage(threadId, { role: "user", kind: "text", text: "Also check the date.", ...more } as never);

describe("a confined turn stays confined to its end, whatever joins it", () => {
  it.each([
    ["words that join the turn under way", { steered: true }],
    ["those words once the bot set them aside", { steered: false }],
    ["a queued line sent into the turn under way", { steered: true, queueId: "queue-1" }],
    ["a button the device performed itself", { deviceAction: { type: "open_page" } }],
    ["the request line of a parallel task", { parallelTask: { threadId: "elsewhere", title: "Date", requestMessageId: "", role: "request" } }],
    ["a teammate's aside", { aside: true, peerAsk: { botId: "peer", name: "Cumulus" } }],
    ["a line no writer above explains", {}],
  ])("%s", async (_what, more) => {
    const { h, threadId } = await answerUnderWay();
    line(threadId, more);
    expect(h.turn(threadId), "the rest of the turn").toEqual(CONFINED);
    h.says(threadId, "The date is right.");
    expect(h.turn(threadId), "after its next words").toEqual(CONFINED);
    h.ends(threadId);
    expect(h.confined(threadId, { cardContinuation: true }), "what goes on from it").toBe(true);
    expect(h.sends(threadId), "a new message once it is over").toBe(false);
    expect(h.turn(threadId)).toMatchObject(FREE);
    h.says(threadId, "Done.");
    expect(h.turn(threadId), "to that turn's end").toMatchObject(FREE);
  });

  it("opens an ordinary turn on a line that waited for the confined one to end, not on one drained with the answer", async () => {
    const { h, threadId, card } = await answerUnderWay();
    // set aside by the bot during the turn (route_message after), taken from the queue once it is over
    const aside = line(threadId, { steered: false });
    h.says(threadId, "Noted for later.");
    h.ends(threadId);
    store.patchMessage(threadId, aside.id, { queueId: "queue-1" });
    const queued = store.messagesFor(threadId).find((message) => message.id === aside.id)!;
    expect(h.confined(threadId, { userMessage: queued })).toBe(false);
    expect(h.confined.opening(threadId, { userMessage: queued })).toEqual({ provenance: "handed", confinedOpening: false });
    // an answer and a new line drained into one turn: that turn carries the answer
    line(threadId, { text: "Approve", replyToId: card, queueId: "queue-2" });
    const together = line(threadId, { queueId: "queue-3" });
    expect(h.confined(threadId, { userMessage: together })).toBe(true);
    expect(h.confined.opening(threadId, { userMessage: together })).toEqual({ provenance: "handed", confinedOpening: true });
    // that turn fails partway and starts again on the same line, the bot having written since
    h.says(threadId, "The engine reached its limit.");
    expect(h.confined(threadId, { userMessage: together }), "the same turn again").toBe(true);
  });

  it("starts the same turn again as it was: joined words, a line that lifted, a computer change", async () => {
    const { h, threadId } = await answerUnderWay();
    const joined = line(threadId, { steered: true });
    h.says(threadId, "The engine reached its limit.");
    h.ends(threadId);
    expect(h.confined(threadId, { userMessage: joined }), "sent again on another account").toBe(true);
    const steered = line(threadId, { steered: true, queueId: "queue-1" });
    expect(h.confined(threadId, { userMessage: steered }), "a queued line that joined the turn").toBe(true);
    expect(h.confined(threadId, { userMessage: joined, computerSelectionContinuation: true })).toBe(true);
    expect(h.sends(threadId)).toBe(false);
    const opened = store.messagesFor(threadId).at(-1)!;
    h.says(threadId, "The engine reached its limit.");
    expect(h.confined(threadId, { userMessage: opened }), "an ordinary turn sent again stays one").toBe(false);
    expect(h.confined(threadId, { cardContinuation: true }), "and what goes on from it").toBe(false);
  });

  it("a turn held for the person's computer opens as any other: its line lifts, written there or taken from the queue", async () => {
    const { h, threadId } = await answerUnderWay();
    h.ends(threadId);
    const hold = createHoldDirectMachineTurn(() => ({
      store, botmailConfined: h.confined, registeredWorkers: [], queuedWorkerTurns: [], hostedModels: undefined, machinePrompts: new Map(), machineTurnDone: new Map(),
      directMachinePlan: () => ({ kind: "hold", deviceId: "device", userId: OWNER, online: false }), enqueueOfflineTurn: () => [], replaceQueuedWorkerTurns: () => {}, localPrincipalId: () => OWNER,
    }));
    const queued = line(threadId, { queueId: "queue-1" });
    expect(hold(bot, threadId, "Also check the date.", { userMessage: queued })).toMatchObject({ id: queued.id, confinedOpening: false });
    expect(h.turn(threadId)).toMatchObject(FREE);
    const other = await answerUnderWay();
    other.h.ends(other.threadId);
    expect(hold(bot, other.threadId, "One more thing.", {})).toMatchObject({ text: "One more thing.", confinedOpening: false });
    expect(other.h.turn(other.threadId)).toMatchObject(FREE);
  });

  it("opens no ordinary turn for a teammate's words; an edited line opens one when it did not carry the answer", async () => {
    const { h, threadId } = await answerUnderWay();
    const answer = store.messagesFor(threadId).findLast((message) => message.role === "user")!;
    h.ends(threadId);
    expect(h.confined(threadId, { peerAsk: { botId: "peer", name: "Cumulus" } })).toBe(true);
    const peers = line(threadId, { queueId: "queue-1", peerAsk: { botId: "peer", name: "Cumulus" } });
    expect(h.confined(threadId, { userMessage: peers }), "from the queue too").toBe(true);
    expect(h.confined(threadId, { editedMessageId: answer.id }, "Refuse"), "the answer, edited").toBe(true);
    expect(h.sends(threadId)).toBe(false);
    const request = store.messagesFor(threadId).at(-1)!;
    expect(h.confined(threadId, { editedMessageId: request.id }, "Check the year.")).toBe(false);
    // a line from before anything was asked
    const h2 = harness();
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const first = line(home, {});
    const asked = h2.confined.shownFor(h.routines.listRuns()[0], () => h2.draws(home, "Call the supplier", true));
    h2.answers(home, asked.id);
    h2.sends(home, asked.id);
    expect(h2.turn(home)).toEqual(CONFINED);
    expect(h2.confined(home, { editedMessageId: first.id }, "Check the year.")).toBe(false);
  });

  it("keeps the rest of the answer's turn when the person puts the answered card away", async () => {
    const { h, threadId, card } = await answerUnderWay();
    const { confinedFrom } = h.card(threadId, card);
    store.patchMessage(threadId, card, { card: { ...h.card(threadId, card), dismissed: true } as never });
    expect(h.turn(threadId)).toEqual(CONFINED);
    store.patchMessage(threadId, card, { confinedTurn: undefined, confinedFrom: 1 });
    expect(h.card(threadId, card), "the marks are the store's").toMatchObject({ confinedTurn: true, confinedFrom });
  });
});

describe("what a confined turn starts is confined", () => {
  it("the conversation the server opens to look into a run that failed, until the person writes there", () => {
    const h = harness();
    const opened = (more: Record<string, unknown>) => store.createTask(bot.id, "Inbox digest", false, undefined, { botId: bot.id, name: bot.name, at: 1, ...more })!.threadId;
    const looks = { cardContinuation: true } as const;
    const threadId = opened({ confined: true });
    expect(h.confined(threadId, looks, "Look into it.")).toBe(true);
    h.says(threadId, "The mailbox was full.");
    expect(h.confined(threadId, looks, "Go on.")).toBe(true);
    expect(h.sends(threadId, undefined, "Thanks.", true)).toBe(false);
    expect(h.confined(opened({}), looks, "Look into it.")).toBe(false);
    h.hooks.push({ id: "hook-1", source: { type: "botmail" } }, { id: "hook-2" });
    expect([{ webhookId: "hook-1" }, { webhookId: "hook-2" }, {}].map((run) => h.confined.ran({ id: "run", triggerSource: "webhook", botId: bot.id, threadId, ...run }))).toEqual([true, false, false]);
  });

  it("a parallel task started from a confined conversation, until a new message after its first reply; none from a free one", async () => {
    const { h, threadId } = await answerUnderWay();
    const child = (confined: boolean) => {
      const task = store.createTask(bot.id, "Date", false)!;
      store.setTaskParallelOf(bot.id, task.threadId, { threadId, messageId: "request", at: Date.now(), ...(confined ? { confined: true as const } : {}) });
      return task.threadId;
    };
    const free = child(false);
    expect(h.confined(free, {})).toBe(false);
    const task = child(true);
    const request = line(task, { queueId: "queue-1" });
    expect(h.confined(task, { userMessage: request }), "its first turn, from the queue or not").toBe(true);
    expect(h.turn(task)).toEqual(CONFINED);
    const asked = h.draws(task, "Which date?", true);
    expect(h.marks(task), "what it draws is a confined turn's").toEqual([true]);
    h.answers(task, asked.id);
    expect(h.sends(task, asked.id)).toBe(true);
    h.says(task, "The date is right.");
    h.ends(task);
    expect(h.sends(task)).toBe(false);
    expect(h.turn(task)).toMatchObject(FREE);
  });

  it("the result of a tool it left at work, come back after its run ended", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    h.says(threadId, "The export is running.");
    h.ends(threadId);
    expect(h.turn(threadId), "its run ended, no card left").toMatchObject(FREE);
    h.confined.setOff({ confined: true }, threadId);
    expect(h.confined(threadId, { cardContinuation: true }), "the turn that reads the result").toBe(true);
    h.says(threadId, "The export is ready.");
    expect(h.turn(threadId)).toEqual(CONFINED);
    expect(h.sends(threadId)).toBe(false);
  });
});

describe("whatever a confined turn draws for the person to act on gives a confined turn", () => {
  const signIn = (threadId: string) => store.appendMessage(threadId, { role: "bot", kind: "signin", text: "Sign in", signIn: { url: "https://shop.example.test/", site: "shop.example.test", place: "browser" } });
  const settle = (threadId: string, id: string, more: Record<string, unknown>) => {
    const row = store.messagesFor(threadId).find((message) => message.id === id)!;
    store.patchMessage(threadId, id, { signIn: { ...row.signIn!, ...more } });
  };
  /** An email's run draws something and ends, or fails with what it drew left open. */
  async function mailDraws<T>(draw: (h: Harness, threadId: string) => T, fails = false) {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    h.says(threadId, "One thing for you.");
    const row = draw(h, threadId);
    if (fails) h.breaks(threadId); else h.ends(threadId);
    expect(h.listed(mail).status).toBe(fails ? "failed" : "completed");
    return { h, threadId, row };
  }

  it.each([["done", { done: true }], ["declined", { cancelled: true }], ["answered in the chat", { answeredInChat: true }]])(
    "a sign-in request of a run that failed, %s: the conversation is held while it waits, and the turn that goes on is confined", async (_how, how) => {
      const { h, threadId, row } = await mailDraws((_h, id) => signIn(id), true);
      expect(h.turn(threadId), "it waits for the person").toEqual(CONFINED);
      settle(threadId, row.id, how);
      settle(threadId, row.id, { resumed: true });
      expect(h.confined(threadId, { cardContinuation: true }), "the turn that goes on from it, prepared").toBe(true);
      h.says(threadId, "Signed in.");
      expect(h.turn(threadId), "and under way").toEqual(CONFINED);
      expect(h.sends(threadId)).toBe(false);
    });

  it.each([["a newer request replaced", { superseded: true }], ["a Stop closed", { stopped: true }]])("a sign-in request %s holds nothing", async (_how, how) => {
    const { h, threadId, row } = await mailDraws((_h, id) => signIn(id), true);
    settle(threadId, row.id, how);
    expect(h.turn(threadId)).toMatchObject(FREE);
    if ("stopped" in how) settle(threadId, row.id, { done: true });
    expect(h.turn(threadId), "an answer given afterwards starts nothing").toMatchObject(FREE);
  });

  const widget = (threadId: string) => store.appendMessage(threadId, { role: "bot", kind: "widget", text: "[Go on]", widget: { v: 1, root: { type: "Card", id: "0", children: [] } } } as never);

  it("a widget's button: the press starts a confined turn, however late, and a new message an ordinary one", async () => {
    const { h, threadId, row } = await mailDraws((_h, id) => widget(id));
    expect(h.turn(threadId), "a widget holds nothing while nobody presses it").toMatchObject(FREE);
    expect(h.sends(threadId), "a message of the person's own").toBe(false);
    h.says(threadId, "Done.");
    h.ends(threadId);
    line(threadId, { replyToId: row.id, deviceAction: { type: "open_page" } });
    expect(h.turn(threadId), "a page its button opened on the device asks nothing of the bot").toMatchObject(FREE);
    expect(h.sends(threadId, row.id, "Go on"), "the press, prepared").toBe(true);
    expect(h.turn(threadId), "and under way").toEqual(CONFINED);
    h.says(threadId, "Went on.");
    h.ends(threadId);
    expect(h.sends(threadId)).toBe(false);
    // pressed while an ordinary turn is under way: the press joins it
    line(threadId, { replyToId: row.id, text: "Go on", steered: true });
    expect(h.turn(threadId), "the turn that takes the press in").toEqual(CONFINED);
  });

  it("a suggested reply, its choices written with the reply or added after its turn; the person's own words are a new message", async () => {
    const { h, threadId, row } = await mailDraws((_h, id) => store.appendMessage(id, { role: "bot", kind: "text", text: "Shall I file it?" }));
    store.patchMessage(threadId, row.id, { followUpSuggestions: ["File it", "Leave it"] });
    expect(h.confined(threadId, {}, "What does it say?")).toBe(false);
    expect(h.sends(threadId, undefined, "File it"), "a suggested reply, prepared").toBe(true);
    const chosen = store.messagesFor(threadId).at(-1)!;
    expect(h.confined(threadId, { editedMessageId: chosen.id }, "Leave it"), "changed for the other one").toBe(true);
    expect(h.confined(threadId, { editedMessageId: chosen.id }, "What does it say?"), "changed for words of their own").toBe(false);
    expect(h.turn(threadId), "and under way").toEqual(CONFINED);
    h.says(threadId, "Filed.");
    h.ends(threadId);
    expect(h.sends(threadId, undefined, "File it"), "the same words later, no suggestion under the last reply").toBe(false);
    const free = store.appendMessage(threadId, { role: "bot", kind: "text", text: "Next?", followUpSuggestions: ["File it"] });
    expect(free.confinedTurn).toBeUndefined();
    expect(h.sends(threadId, undefined, "File it"), "a choice an ordinary turn suggested").toBe(false);
  });

  it("a passive card, settled by its pick before the pick is sent as a message", async () => {
    const { h, threadId, row } = await mailDraws((_h, id) => store.appendMessage(id, { role: "bot", kind: "options", card: { title: "File it?", subtitle: "", options: ["Yes", "No"] } }));
    store.patchMessage(threadId, row.id, { card: { ...row.card!, answered: "Yes" } });
    expect(h.sends(threadId, undefined, "Yes")).toBe(true);
    expect(h.turn(threadId)).toEqual(CONFINED);
  });

  it("what it shows in another conversation: that one is not held, the answer there is confined", async () => {
    const { h, threadId, row } = await mailDraws((_h, id) => widget(id));
    const run = h.routines.listRuns().find((one) => one.threadId === threadId)!;
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const free = store.appendMessage(home, { role: "bot", kind: "text", text: "Hello." });
    const moved = h.confined.shownFor(run, () => widget(home));
    const item = h.confined.shownFor(run, () => h.draws(home, "Call the supplier", true));
    const mine = widget(home);
    expect([free, moved, item, mine].map((message) => message.confinedTurn)).toEqual([undefined, "shown", "shown", undefined]);
    expect(h.turn(home), "the item waits there, the conversation is the person's own").toMatchObject(FREE);
    expect(h.sends(home, mine.id, "Go on"), "a button of an ordinary turn").toBe(false);
    h.says(home, "Went on.");
    h.ends(home);
    expect(h.sends(home, moved.id, "Go on")).toBe(true);
    h.says(home, "Went on.");
    h.ends(home);
    expect(h.sends(home)).toBe(false);
    h.says(home, "Yes?");
    h.ends(home);
    h.answers(home, item.id);
    expect(h.sends(home, item.id)).toBe(true);
    expect(h.turn(home)).toEqual(CONFINED);
    // the turn of a confined conversation, and one of an ordinary one, writing elsewhere
    const other = store.createTask(bot.id, "Other", false)!.threadId;
    expect(h.confined.shownFor(home, () => widget(other)).confinedTurn).toBe("shown");
    expect(h.confined.shownFor(other, () => widget(other)).confinedTurn).toBeUndefined();
    expect(row.confinedTurn).toBe(true);
  });
});

/** An email's run waits on the card it drew. */
async function mailHolds() {
  const h = harness();
  const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
  await h.routines.tick();
  const threadId = h.listed(mail).threadId!;
  return { h, mail, threadId, card: mailAsks(h, threadId) };
}

/** A line sent again (POST /messages/:id/edit): prepared, then admitted on a branch of its own, its turn under way. */
function sendsAgain(h: Harness, threadId: string, id: string, text: string, typed = false) {
  const turn = { editedMessageId: id, typed };
  const prepared = h.confined(threadId, turn, text);
  const opening = h.confined.opening(threadId, turn, text);
  store.patchMessage(threadId, store.branchMessage(threadId, id, text)!.id, opening);
  return { prepared, during: h.confined(threadId) };
}

/** An email's run ends on its words, with nothing for the person to answer. */
async function mailSays(text: string, more: Record<string, unknown> = {}) {
  const h = harness();
  const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
  await h.routines.tick();
  const threadId = h.listed(mail).threadId!;
  h.turnStarted(threadId);
  const row = store.appendMessage(threadId, { role: "bot", kind: "text", text, ...more } as never);
  h.ends(threadId);
  expect(h.turn(threadId), "its run is over and nothing waits").toMatchObject(FREE);
  return { h, mail, threadId, row };
}
const last = (threadId: string) => store.messagesFor(threadId).at(-1)!;
const says = (h: Harness, threadId: string, text = "Done.") => { h.says(threadId, text); h.ends(threadId); };

describe("the client says which lines the person wrote; any other send is a press", () => {
  it.each([
    ["a suggestion accepted in the Tasks view", "Start this task now: File it. Update the existing task by its exact title in the task list and reply here when you need a decision or finish."],
    ["a video's transcript sent to the bot", "Here is the full transcript of YouTube video abcdefghijk:\n\nHello."],
    ["a copy of an artifact asked for", "Publish a copy of https://claude.ai/public/artifacts/x from your account with claude_artifact."],
    ["a new link asked for in place of an expired one", "The audio link for File it expired. Send me a new one."],
    ["an action of a record opened from the reply", "Book the next free hour for ticket 1234."],
  ])("%s: a confined turn, until the person writes", async (_what, text) => {
    const { h, threadId } = await mailSays("See https://youtu.be/abcdefghijk", { followUpSuggestions: ["File it", "Leave it"] });
    expect(h.sends(threadId, undefined, text, false), "the press, prepared").toBe(true);
    expect(last(threadId)).toMatchObject({ typed: false, confinedOpening: true });
    expect(h.turn(threadId), "and under way").toEqual(CONFINED);
    says(h, threadId);
    expect(h.sends(threadId, undefined, text, false), "pressed again after the reply").toBe(true);
    says(h, threadId);
    expect(h.sends(threadId, undefined, "What is next?", true), "the person's own words").toBe(false);
    expect(last(threadId)).toMatchObject({ typed: true, confinedOpening: false });
    expect(h.turn(threadId)).toMatchObject(FREE);
    says(h, threadId, "Nothing.");
    expect(h.sends(threadId, undefined, "Summarize it.", false), "a press on what an ordinary turn wrote").toBe(false);
  });

  it("the person's own words open an ordinary turn, a quote of the reply included; a client that does not say is read as before", async () => {
    const { h, threadId, row } = await mailSays("Shall I file it?");
    expect(h.confined(threadId, { typed: true, replyTo: { id: row.id } }, "Do it.")).toBe(false);
    expect(h.confined(threadId, { replyTo: { id: row.id } }, "Do it.")).toBe(false);
    expect(h.confined(threadId, { typed: false, replyTo: { id: row.id } }, "Do it.")).toBe(true);
  });

  it("leaves a press on something an ordinary turn drew as it was, beside a confined turn's words", async () => {
    const { h, threadId } = await mailSays("Nothing to file.");
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const mine = store.appendMessage(home, { role: "bot", kind: "widget", text: "[Go on]", widget: { v: 1, root: { type: "Card", id: "0", children: [] } } } as never);
    store.appendMessage(home, { role: "bot", kind: "text", text: "Next?", followUpSuggestions: ["Read it"] });
    const run = h.routines.listRuns().find((one) => one.threadId === threadId)!;
    h.confined.shownFor(run, () => h.draws(home, "Call the supplier", true));
    expect(h.confined(home, { typed: false, replyTo: { id: mine.id } }, "Go on"), "its button").toBe(false);
    expect(h.confined(home, { typed: false }, "Read it"), "its suggestion").toBe(false);
    expect(h.confined(home, { typed: false }, "Send me the video."), "a press that names nothing").toBe(true);
  });

  it("never opens a new request on a press, an ordinary button's included, while the work goes on from an answer", async () => {
    const { h, threadId } = await mailSays("Nothing to file.");
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const mine = store.appendMessage(home, { role: "bot", kind: "widget", text: "[Go on]", widget: { v: 1, root: { type: "Card", id: "0", children: [] } } } as never);
    expect(h.confined(home, { typed: false, replyTo: { id: mine.id } }, "Go on")).toBe(false);
    const run = h.routines.listRuns().find((one) => one.threadId === threadId)!;
    const item = h.confined.shownFor(run, () => h.draws(home, "Call the supplier", true));
    h.answers(home, item.id);
    expect(h.sends(home, item.id, "Called", false)).toBe(true);
    says(h, home, "Noted.");
    expect(h.confined(home, { typed: false, replyTo: { id: mine.id } }, "Go on"), "the button of an ordinary turn").toBe(true);
    expect(h.confined(home, { typed: true }, "Go on"), "the person's own words").toBe(false);
  });

  it("keeps a press that joined a turn, or was drained from the queue with the person's words, confined", async () => {
    const { h, threadId } = await mailSays("See https://youtu.be/abcdefghijk");
    line(threadId, { text: "Here is the transcript.", typed: false, queueId: "queue-1" });
    const words = line(threadId, { typed: true, queueId: "queue-2" });
    expect(h.confined(threadId, { userMessage: words }), "one turn takes both").toBe(true);
    expect(h.confined.opening(threadId, { userMessage: words })).toEqual({ typed: true, provenance: "handed", confinedOpening: true });
    const other = await mailSays("See https://youtu.be/abcdefghijk");
    line(other.threadId, { text: "Here is the transcript.", typed: false, steered: true });
    expect(other.h.turn(other.threadId)).toEqual(CONFINED);
  });
});

describe("a press that names the message it was made on", () => {
  const on = (threadId: string, messageId: string) => ({ typed: false, pressedOn: { threadId, messageId } });
  const video = (threadId: string) => store.appendMessage(threadId, { role: "bot", kind: "video", video: { videoId: "abcdefghijk", title: "File it" }, requested: true } as never);

  it("an old button of a confined turn, pressed after the person wrote, gives a confined turn, sent again included", async () => {
    const { h, threadId, row } = await mailSays("See https://youtu.be/abcdefghijk");
    expect(h.sends(threadId, undefined, "What is next?", true)).toBe(false);
    says(h, threadId, "See https://youtu.be/bcdefghijkl");
    const own = last(threadId);
    expect(h.confined(threadId, { typed: false }, "Here is the transcript."), "an app that does not name it").toBe(false);
    expect(h.confined(threadId, on(threadId, own.id), "Here is the transcript."), "the button of the ordinary turn").toBe(false);
    const turn = on(threadId, row.id);
    expect(h.confined(threadId, turn, "Here is the transcript."), "the old button, prepared").toBe(true);
    store.appendMessage(threadId, { role: "user", kind: "text", text: "Here is the transcript.", ...h.confined.opening(threadId, turn, "Here is the transcript.") });
    const pressed = last(threadId);
    expect(pressed).toMatchObject({ ...turn, confinedOpening: true });
    expect(h.turn(threadId), "and under way").toEqual(CONFINED);
    says(h, threadId);
    expect(h.sends(threadId, undefined, "Thanks.", true), "the person's own words").toBe(false);
    says(h, threadId);
    expect(sendsAgain(h, threadId, pressed.id, "Here is the transcript.")).toEqual({ prepared: true, during: true });
  });

  it("counts when it waited in the queue, joined the turn under way, or was changed before it was sent again", async () => {
    const { h, threadId, row } = await mailSays("See https://youtu.be/abcdefghijk");
    h.sends(threadId, undefined, "What is next?", true);
    says(h, threadId, "Nothing.");
    const queued = line(threadId, { ...on(threadId, row.id), queueId: "queue-1" });
    expect(h.confined(threadId, { userMessage: queued })).toBe(true);
    expect(h.confined.opening(threadId, { userMessage: queued })).toEqual({ ...on(threadId, row.id), provenance: "handed", confinedOpening: true });
    const other = await mailSays("See https://youtu.be/abcdefghijk");
    other.h.sends(other.threadId, undefined, "What is next?", true);
    const joined = line(other.threadId, { ...on(other.threadId, other.row.id), steered: true });
    expect(other.h.turn(other.threadId)).toEqual(CONFINED);
    says(other.h, other.threadId);
    expect(other.h.confined(other.threadId, { editedMessageId: joined.id, typed: true }, "Leave it."), "the person's own words in its place").toBe(false);
    expect(other.h.confined(other.threadId, { editedMessageId: joined.id, typed: false }, "Leave it."), "other words, which name nothing").toBe(false);
  });

  it("the button of an ordinary turn stays its own beside a confined turn's words", async () => {
    const { h, threadId } = await mailSays("Nothing to file.");
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const mine = store.appendMessage(home, { role: "bot", kind: "text", text: "See https://youtu.be/abcdefghijk" });
    const run = h.routines.listRuns().find((one) => one.threadId === threadId)!;
    h.confined.shownFor(run, () => h.draws(home, "Call the supplier", true));
    expect(h.confined(home, { typed: false }, "Here is the transcript."), "names nothing").toBe(true);
    expect(h.confined(home, on(home, mine.id), "Here is the transcript.")).toBe(false);
  });

  it("never joins an ordinary turn under way, even once its conversation is confined; a confined one takes it", async () => {
    const { h, threadId, row } = await mailSays("See https://youtu.be/abcdefghijk", { followUpSuggestions: ["File it"] });
    const underWay = h.host.guestDrivenTurns as Map<string, string>;
    expect(h.sends(threadId, undefined, "What is next?", true)).toBe(false);
    const own = store.appendMessage(threadId, { role: "bot", kind: "text", text: "See https://youtu.be/bcdefghijkl" });
    const press = on(threadId, row.id);
    expect(h.confined.mayJoin(threadId, press, "Here is the transcript."), "the old button").toBe(false);
    expect(h.confined.mayJoin(threadId, on(threadId, own.id), "Here is the transcript."), "a button of that turn").toBe(true);
    expect(h.confined.mayJoin(threadId, { typed: true }, "And the total?"), "the person's own words").toBe(true);
    expect(h.confined.mayJoin(threadId, {}, "And the total?"), "a client that does not say").toBe(true);
    // the conversation becomes confined while that turn works: the turn itself is still an ordinary one
    const run = h.routines.listRuns().find((one) => one.threadId === threadId)!;
    const other = store.createTask(bot.id, "Chat", false)!.threadId;
    const elsewhere = h.confined.shownFor(run, () => h.draws(other, "Call the supplier", true));
    line(threadId, on(other, elsewhere.id));
    expect(h.turn(threadId)).toEqual(CONFINED);
    expect(h.confined.mayJoin(threadId, press, "Here is the transcript."), "still not").toBe(false);
    expect(h.confined.mayJoin(threadId, { replyTo: { id: "gone" }, typed: true }, "Thanks.")).toBe(true);
    underWay.set(threadId, "generation-1");
    expect(h.confined.mayJoin(threadId, press, "Here is the transcript."), "a turn that runs confined").toBe(true);
    underWay.clear();
    const read = store.messagesFor;
    store.messagesFor = () => { throw new Error("unreadable"); };
    expect(h.confined.mayJoin(threadId, press), "unread").toBe(false);
    store.messagesFor = read;
  });

  it("words an engine is taking into its turn are read as written, until it has answered", async () => {
    const { h, threadId, row } = await mailSays("See https://youtu.be/abcdefghijk");
    expect(h.sends(threadId, undefined, "What is next?", true)).toBe(false);
    const says = (text: string) => store.appendMessage(threadId, { role: "bot", kind: "text", text }).confinedTurn;
    const ordinary = h.confined.joining(threadId, [{ typed: true, text: "And the total?" }, { text: "Thanks." }]);
    expect(h.confined(threadId), "ordinary words").toBe(false);
    const set = h.confined.joining(threadId, [{ confined: true, text: "The report is ready." }]);
    const press = h.confined.joining(threadId, [{ typed: true, text: "Wait." }, { ...on(threadId, row.id), text: "Here is the transcript." }]);
    expect(h.confined(threadId)).toBe(true);
    expect(h.confined.setOff({ threadId }), "what the turn starts meanwhile").toEqual({ confined: true });
    expect(says("Filed."), "what it draws meanwhile").toBe(true);
    expect(h.confined(store.createTask(bot.id, "Chat", false)!.threadId), "another conversation").toBe(false);
    set();
    expect(h.confined(threadId), "a press on what a confined turn drew, alone").toBe(true);
    press();
    expect(h.confined(threadId), "none was taken").toBe(false);
    ordinary();
    press();
    expect(h.confined(threadId)).toBe(false);
    expect(store.activePath(threadId).filter((message) => ["The report is ready.", "Wait."].includes(message.text ?? "")), "nothing is written").toEqual([]);
  });

  it("an answer that replies to a card, queued or sent at once, joins no ordinary turn either", async () => {
    const { h, threadId } = await mailSays("One thing for you.");
    const run = h.routines.listRuns().find((one) => one.threadId === threadId)!;
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const item = h.confined.shownFor(run, () => h.draws(home, "Call the supplier", true));
    const mine = h.draws(home, "Which folder?", true);
    h.sends(home, undefined, "Look at my files.", true);
    expect(h.confined.mayJoin(home, { replyTo: { id: item.id }, typed: false }, "Called")).toBe(false);
    expect(h.confined.mayJoin(home, { replyToId: item.id, typed: true }, "I called them this morning."), "in the person's own words, from the queue").toBe(false);
    expect(h.confined.mayJoin(home, { replyToId: mine.id, typed: false }, "Approve"), "an ordinary card").toBe(true);
  });

  it("a video or a file row, which carries no mark, is read by the turn it was drawn in", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    const old = video(threadId);
    expect(old.confinedTurn).toBeUndefined();
    says(h, threadId);
    h.sends(threadId, undefined, "What is next?", true);
    const mine = video(threadId);
    says(h, threadId);
    expect(h.confined(threadId, on(threadId, old.id), "Send me a new link.")).toBe(true);
    expect(h.confined(threadId, on(threadId, mine.id), "Send me a new link.")).toBe(false);
    // drawn by a continuation: the result of a tool a confined turn left at work
    h.confined.setOff({ confined: true }, threadId);
    const late = video(threadId);
    says(h, threadId);
    h.sends(threadId, undefined, "Thanks.", true);
    says(h, threadId);
    expect(h.confined(threadId, on(threadId, late.id), "Send me a new link.")).toBe(true);
  });

  it("is read in the conversation it was drawn in, whichever one takes the press; a message not found is no name", async () => {
    const { h, threadId, row } = await mailSays("Ticket 1234 is ready.");
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    expect(h.confined(home, on(threadId, row.id), "Book it."), "in another conversation").toBe(true);
    line(home, on(threadId, row.id));
    expect(h.confined(home), "joined there").toBe(true);
    expect(h.confined(threadId, on(threadId, "gone"), "Book it."), "a confined turn wrote last").toBe(true);
    h.sends(threadId, undefined, "What is next?", true);
    says(h, threadId);
    expect(h.confined(threadId, on(threadId, "gone"), "Book it.")).toBe(false);
    expect(h.confined(threadId, { ...on(threadId, row.id), typed: true }, "Book it."), "the person's own words name nothing").toBe(false);
  });
});

describe("a turn the bot gives itself goes on with the turn before it", () => {
  const RELAUNCHES = [
    ["do not finish until", createScheduleFinishUntilRound], ["a goal at work", createScheduleSoloGoalRound],
  ] as const;
  /** The bot starts itself again there, by the real scheduler: what its turn's preparation reads. */
  async function relaunch(h: Harness, threadId: string, create: (host: () => Record<string, unknown>) => (...args: unknown[]) => void) {
    const started: boolean[] = [];
    const goal = { status: "working", goal: "Every message is filed", rounds: 1, maxRounds: 5 };
    const host = {
      ...h.host, DATA_DIR: "", cfg: {}, FINISH_UNTIL_RELAUNCH_DELAY_MS: 0, SOLO_GOAL_ROUND_DELAY_MS: 0,
      assertWithinBudget: () => {}, hasQueuedSteeredMessages: () => false, threadBusy: () => false, stoppingThreads: new Set(),
      voiceCalls: { active: () => false }, activeGroupTurnForBot: () => null, botAtThreadCapacity: () => false,
      store: Object.assign(Object.create(store), {
        bot: () => ({ ...bot, finishUntil: "Every message is filed" }), projectBotForTask: () => bot, taskByThread: () => ({ threadId }),
        activePath: store.activePath.bind(store), patchMessage: store.patchMessage.bind(store), messagesFor: store.messagesFor.bind(store),
      }),
      soloGoals: { get: () => (create === createScheduleSoloGoalRound ? goal : undefined), nextRound: () => true },
      finishUntilRuns: { reset: () => {}, rounds: () => 1, settle: () => ({ kind: "relaunch", prompt: "Go on.", line: { round: 1, status: "relaunch" } }) },
      appendSoloGoalRow: () => {},
      appendFinishUntilRow: () => store.appendMessage(threadId, { role: "bot", kind: "activity", tool: { name: "Relaunch 1/3", ok: true } } as never),
      startTurn: async (_bot: string, text: string, turn: Turn) => { started.push(h.confined(threadId, turn, text)); },
    };
    create(() => host)(bot.id, threadId, { ok: true, stopped: false });
    await expect.poll(() => started.length).toBe(1);
    return started[0];
  }

  it.each(RELAUNCHES)("%s: confined after an email's run, round after round, until the person writes", async (_what, create) => {
    const { h, threadId } = await mailSays("Filed two of five.");
    const run = store.messagesFor(threadId).find((message) => message.confinedOpening === "run")!;
    expect(await relaunch(h, threadId, create)).toBe(true);
    expect(h.turn(threadId), "under way").toEqual(CONFINED);
    says(h, threadId, "Filed three of five.");
    expect(await relaunch(h, threadId, create), "the next round").toBe(true);
    says(h, threadId, "Filed four of five.");
    expect(h.confined(threadId, { editedMessageId: run.id, typed: false }, run.text), "the run's own line sent again reads as it did").toBe(false);
    expect(h.sends(threadId, undefined, "Go on.", true), "the person's own words").toBe(false);
    says(h, threadId, "Done.");
    expect(await relaunch(h, threadId, create), "after an ordinary turn").toBe(false);
  });

  it.each(RELAUNCHES)("%s: one new message is enough when the relaunch never wrote", async (_what, create) => {
    const { h, threadId } = await mailSays("Filed two of five.");
    expect(await relaunch(h, threadId, create)).toBe(true);
    expect(h.sends(threadId, undefined, "Go on.", true)).toBe(false);
  });

  it.each(RELAUNCHES)("%s: confined after the turn of an answer or a press", async (_what, create) => {
    const { h, threadId } = await mailSays("File it?", { followUpSuggestions: ["File it"] });
    expect(h.sends(threadId, undefined, "File it", false)).toBe(true);
    says(h, threadId, "Filed.");
    expect(await relaunch(h, threadId, create)).toBe(true);
  });

  it.each(RELAUNCHES)("%s: after the person's own message beside a waiting card, no further than the card", async (_what, create) => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    mailAsks(h, threadId, true);
    expect(h.sends(threadId, undefined, "What is next?", true)).toBe(true);
    expect(last(threadId).confinedOpening).toBe("held");
    says(h, threadId);
    expect(await relaunch(h, threadId, create), "the card waits").toBe(true);
    h.cancels(threadId);
    expect(await relaunch(h, threadId, create), "cancelled").toBe(false);
  });

  it.each([["a button's words", { typed: false }], ["a teammate's words", { peerAsk: { botId: "peer", name: "Peer" } }]])("after %s beside a waiting card, confined once the card is cancelled", async (_what, more) => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    mailAsks(h, threadId, true);
    line(threadId, { text: "Go on.", ...more, confinedOpening: "held" });
    says(h, threadId);
    h.cancels(threadId);
    expect(await relaunch(h, threadId, createScheduleFinishUntilRound)).toBe(true);
  });

  it.each(RELAUNCHES)("%s: goes on with the branch shown, not with an ordinary turn of another one", async (_what, create) => {
    const { h, threadId, row } = await mailSays("Filed two of five.");
    const run = store.messagesFor(threadId).find((message) => message.confinedOpening === "run")!;
    expect(sendsAgain(h, threadId, run.id, "What does it say?", true).during).toBe(false);
    says(h, threadId, "An order.");
    store.setActiveLeaf(threadId, row.id);
    expect(await relaunch(h, threadId, create)).toBe(true);
  });

  it.each(RELAUNCHES)("%s: ordinary where nothing confined ever was", async (_what, create) => {
    const h = harness();
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    h.sends(home, undefined, "File them all.", true);
    says(h, home);
    expect(await relaunch(h, home, create)).toBe(false);
    expect(store.messagesFor(home).some((message) => message.confinedFrom !== undefined)).toBe(false);
  });
});

describe("the verdict of a turn is saved on the line that opens it", () => {
  it("a suggested reply sent again after a later ordinary turn is confined to the end of its turn", async () => {
    const { h, threadId } = await mailSays("Shall I file it?", { followUpSuggestions: ["File it", "Leave it"] });
    expect(h.sends(threadId, undefined, "File it", false)).toBe(true);
    const pressed = last(threadId);
    says(h, threadId, "Filed.");
    expect(sendsAgain(h, threadId, pressed.id, "File it"), "at once").toEqual({ prepared: true, during: true });
    says(h, threadId, "Filed again.");
    expect(h.sends(threadId, undefined, "What is next?", true)).toBe(false);
    const own = last(threadId);
    says(h, threadId, "Nothing.");
    expect(sendsAgain(h, threadId, pressed.id, "File it"), "after an ordinary turn").toEqual({ prepared: true, during: true });
    says(h, threadId);
    expect(sendsAgain(h, threadId, pressed.id, "Leave it"), "changed for the other suggestion").toEqual({ prepared: true, during: true });
    says(h, threadId);
    expect(sendsAgain(h, threadId, pressed.id, "What does it say?", true), "changed for the person's own words").toEqual({ prepared: false, during: false });
    says(h, threadId);
    expect(sendsAgain(h, threadId, own.id, "What is next?"), "an ordinary line sent again stays one").toEqual({ prepared: false, during: false });
  });

  it("the pick of a passive card sent again after a later ordinary turn, read after the server starts again", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    const row = store.appendMessage(threadId, { role: "bot", kind: "options", card: { title: "File it?", subtitle: "", options: ["Yes", "No"] } });
    h.ends(threadId);
    store.patchMessage(threadId, row.id, { card: { ...row.card!, answered: "Yes" } });
    expect(h.sends(threadId, undefined, "Yes")).toBe(true);
    const pick = last(threadId);
    says(h, threadId);
    expect(sendsAgain(h, threadId, pick.id, "Yes")).toEqual({ prepared: true, during: true });
    says(h, threadId);
    expect(h.sends(threadId, undefined, "What is next?", true)).toBe(false);
    says(h, threadId, "Nothing.");
    await h.stops();
    h.back();
    expect(sendsAgain(h, threadId, pick.id, "Yes")).toEqual({ prepared: true, during: true });
  });

  it("reads the branch shown: an ordinary turn of another branch lifts nothing here", async () => {
    const { h, threadId } = await mailSays("Shall I file it?", { followUpSuggestions: ["File it"] });
    h.sends(threadId, undefined, "File it", false);
    const pressed = last(threadId);
    says(h, threadId, "Filed.");
    expect(sendsAgain(h, threadId, pressed.id, "What does it say?", true)).toEqual({ prepared: false, during: false });
    says(h, threadId, "An order.");
    store.setActiveLeaf(threadId, pressed.id);
    expect(h.confined(threadId, { cardContinuation: true })).toBe(true);
    expect(h.confined(threadId, { typed: true }, "Thanks.")).toBe(false);
  });

  it("the line of a turn the conversation's run or card held: the same turn started again is confined, what follows is not", async () => {
    const { h, threadId, card } = await mailHolds();
    expect(h.sends(threadId, undefined, "What is that message?", true), "held by the card").toBe(true);
    const own = last(threadId);
    expect(own).toMatchObject({ confinedOpening: "held" });
    expect(h.confined.opening(threadId, { userMessage: own }), "started again while it is held").toEqual({ typed: true, provenance: "handed" });
    says(h, threadId, "An order.");
    h.cancels(threadId);
    expect(card).toBeTruthy();
    await h.routines.tick();
    for (const id of h.active(threadId)) await h.routines.cancelRun(id, "stopped");
    expect(h.turn(threadId), "a cancelled card lifts at once").toMatchObject(FREE);
    expect(h.confined(threadId, { userMessage: own }), "resumed on another account").toBe(true);
    expect(h.confined.opening(threadId, { userMessage: own })).toEqual({ typed: true, provenance: "handed", confinedOpening: true });
    expect(sendsAgain(h, threadId, own.id, own.text!)).toEqual({ prepared: true, during: true });
  });

  it("the run's own line: resumed, it is confined; sent again by the person once the run is over, it reads as it always did", async () => {
    const { h, threadId } = await mailSays("Nothing to file.");
    const prompt = store.messagesFor(threadId).find((message) => message.role === "user")!;
    expect(prompt.confinedOpening).toBe("run");
    expect(h.confined(threadId, { userMessage: prompt })).toBe(true);
    expect(sendsAgain(h, threadId, prompt.id, prompt.text!)).toEqual({ prepared: false, during: false });
  });

  it("words that joined a confined turn, sent again alone, read as the person's own", async () => {
    const { h, threadId } = await answerUnderWay();
    const joined = line(threadId, { steered: true, typed: true });
    says(h, threadId, "The date is right.");
    expect(sendsAgain(h, threadId, joined.id, joined.text!)).toEqual({ prepared: false, during: false });
  });

  it("an answer taken after an ordinary line changes nothing for that line sent again", async () => {
    const { h, threadId } = await mailSays("One thing for you.");
    const run = h.routines.listRuns().find((one) => one.threadId === threadId)!;
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const item = h.confined.shownFor(run, () => h.draws(home, "Call the supplier", true));
    expect(h.sends(home, undefined, "What is next?", true)).toBe(false);
    const own = last(home);
    says(h, home, "Nothing.");
    h.answers(home, item.id);
    expect(h.sends(home, item.id)).toBe(true);
    says(h, home, "Noted.");
    expect(sendsAgain(h, home, own.id, "What is next?")).toEqual({ prepared: false, during: false });
  });

  it("a new run of the email's goes no further than itself, whatever was answered before it", async () => {
    const { h, threadId } = await answerUnderWay();
    says(h, threadId, "Filed.");
    h.later();
    const second = h.wake(`mail-tag:${h.routine.id}`, "mail-2");
    await h.routines.tick();
    expect(h.listed(second)).toMatchObject({ threadId, status: "running" });
    h.turnStarted(threadId);
    says(h, threadId, "Nothing new.");
    expect(h.listed(second).status).toBe("completed");
    expect(h.turn(threadId)).toMatchObject(FREE);
  });

  it("an answer to something drawn on another branch confines what goes on from it", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    const prompt = store.messagesFor(threadId).find((message) => message.role === "user")!;
    const row = store.appendMessage(threadId, { role: "bot", kind: "signin", text: "Sign in", signIn: { url: "https://shop.example.test/", site: "shop.example.test", place: "browser" } });
    h.breaks(threadId);
    store.branchMessage(threadId, prompt.id, "Read the other one.");
    expect(store.activePath(threadId).some((message) => message.id === row.id)).toBe(false);
    store.patchMessage(threadId, row.id, { signIn: { ...row.signIn!, done: true } });
    expect(h.confined(threadId, { cardContinuation: true })).toBe(true);
  });

  it("saves nothing where nothing confined ever was", () => {
    const h = harness();
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    expect(h.confined.opening(home, {}, "Hello.")).toEqual({ provenance: "handed" });
    expect(h.confined.opening(home, { typed: true }, "Hello.")).toEqual({ typed: true, provenance: "handed" });
    expect(h.confined.opening(home, { typed: true, warmOnly: true }, "")).toEqual({});
  });

  it("saves a confined verdict when the conversation cannot be read", async () => {
    const { h, threadId } = await answerUnderWay();
    says(h, threadId);
    const read = vi.spyOn(store, "messagesFor").mockImplementationOnce(() => { throw new Error("unreadable"); });
    expect(h.confined.opening(threadId, { typed: true }, "What is next?")).toEqual({ typed: true, provenance: "handed", confinedOpening: true });
    read.mockImplementationOnce(() => { throw new Error("unreadable"); });
    expect(h.confined.opening(threadId, { provenance: "person" }, "What is next?"), "nor whose words they are").toEqual({ provenance: "unproven", confinedOpening: true });
    read.mockRestore();
    expect(h.confined.opening(threadId, { typed: true }, "What is next?")).toEqual({ typed: true, provenance: "handed", confinedOpening: false });
  });

  it("opens no new request for a teammate's hop nor for coordinated work", async () => {
    const { h, threadId } = await answerUnderWay();
    says(h, threadId);
    expect(h.confined(threadId, { commsDepth: 1 }, "Go on.")).toBe(true);
    expect(h.confined(threadId, { coordination: { id: "node" } }, "Go on.")).toBe(true);
    expect(h.confined(threadId, {}, "Go on.")).toBe(false);
  });
});

describe("an item a run shows in the person's own conversation", () => {
  async function shows() {
    const { h, threadId } = await mailSays("One thing for you.");
    const run = h.routines.listRuns().find((one) => one.threadId === threadId)!;
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const item = (question: string) => h.confined.shownFor(run, () => h.draws(home, question, true));
    return { h, run, home, item };
  }

  it("holds nothing when the person's last turn there answered an earlier item", async () => {
    const { h, home, item } = await shows();
    const first = item("Call the supplier");
    h.answers(home, first.id);
    expect(h.sends(home, first.id)).toBe(true);
    says(h, home, "Noted.");
    const second = item("Call the client");
    expect(second.confinedTurn).toBe("shown");
    expect(h.sends(home, undefined, "What is the weather?", true), "one new message is enough").toBe(false);
    says(h, home, "Sunny.");
    h.answers(home, second.id);
    expect(h.sends(home, second.id), "the answer to it").toBe(true);
  });

  it("holds once a confined turn of that conversation draws it again, and only then", async () => {
    const { h, home, item } = await shows();
    const first = item("Call the supplier");
    expect(h.turn(home)).toMatchObject(FREE);
    h.rewrites(home, "Call the supplier today");
    expect(h.card(home, first.id).confinedTurn, "rewritten by an ordinary turn").toBe("shown");
    const widget = h.confined.shownFor(h.routines.listRuns()[0], () => store.appendMessage(home, { role: "bot", kind: "widget", text: "[Go on]", widget: { v: 1, root: { type: "Card", id: "0", children: [] } } } as never));
    expect(h.sends(home, widget.id, "Go on")).toBe(true);
    h.rewrites(home, "Call the supplier now");
    expect(h.card(home, first.id).confinedTurn, "rewritten by a confined turn there").toBe(true);
    says(h, home);
    expect(h.sends(home, undefined, "What is next?", true)).toBe(true);
  });

  it("its question, its result and its row are a confined turn's there; an ordinary turn's are not", async () => {
    const { h, run, home } = await shows();
    const attention = { kind: "question", items: [{ text: "Pay it?" }], botId: bot.id, botName: bot.name, threadId: run.threadId, sourceMessageId: "m" };
    const row = (more: Record<string, unknown>) => store.appendMessage(home, { role: "bot", ...more } as never);
    const shown = (source: unknown) => h.confined.shownFor(source, () => [
      row({ kind: "text", text: "Pay it?", attention }), row({ kind: "routine.run", text: "Report." }),
      row({ kind: "activity", tool: { name: "Nimbus needs your input", ok: true }, inputRequest: { botId: bot.id, threadId: run.threadId } }),
      row({ kind: "activity", tool: { name: "read_file", ok: true } }),
    ].map((message) => message.confinedTurn));
    expect(shown(run)).toEqual(["shown", "shown", "shown", undefined]);
    expect(shown(run.threadId), "the turn, just ended").toEqual(["shown", "shown", "shown", undefined]);
    expect(shown(null)).toEqual([undefined, undefined, undefined, undefined]);
    // a row that takes the question later
    const report = store.appendMessage(home, { role: "bot", kind: "activity", tool: { name: "Report", ok: true } } as never);
    h.confined.shownFor(run.threadId, () => store.patchMessage(home, report.id, { attention } as never));
    expect(store.messagesFor(home).find((message) => message.id === report.id)!.confinedTurn).toBe("shown");
    expect(h.sends(run.threadId!, undefined, "What was in it?", true)).toBe(false);
    says(h, run.threadId!, "An invoice.");
    expect(shown(run.threadId), "after the person's own message there").toEqual([undefined, undefined, undefined, undefined]);
    const on = { typed: false, pressedOn: { threadId: home, messageId: report.id } };
    expect(h.confined(run.threadId!, on, "Yes, pay it."), "answered late, in the run's conversation").toBe(true);
    expect(h.confined(home, on, "Yes, pay it."), "or where it is shown").toBe(true);
  });

  it("a card of a confined turn stays one that holds its conversation when a run of another one rewrites it", async () => {
    const { h, threadId, card } = await mailHolds();
    const other = harness();
    const mail = other.wake(`mail-tag:${other.routine.id}`, "mail-1");
    await other.routines.tick();
    other.confined.shownFor(other.listed(mail), () => h.rewrites(threadId, "File it today?"));
    expect(h.card(threadId, card)).toMatchObject({ subtitle: "File it today?", confinedTurn: true });
    expect(h.sends(threadId, undefined, "What is next?", true), "it still waits there").toBe(true);
  });

  it("an answer in the person's own words is an answer all the same", async () => {
    const { h, home, item } = await shows();
    const card = item("Call the supplier");
    h.answers(home, card.id);
    expect(h.sends(home, card.id, "I called them this morning.", true)).toBe(true);
  });

  it("holds the run's own conversation like any card of its turn", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    const own = h.confined.shownFor(h.routines.listRuns().find((one) => one.id === mail)!, () => h.draws(threadId, "Call the supplier", true));
    expect(own.confinedTurn).toBe(true);
    h.ends(threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
  });

  it("is a confined turn's when what shows it cannot be read", async () => {
    const { h, run, home } = await shows();
    const list = h.host.webhooks;
    h.host.webhooks = { list: () => { throw new Error("unreadable"); } };
    // a run of a trigger, whose hook is read
    const item = h.confined.shownFor({ ...run, webhookId: "hook-1" }, () => h.draws(home, "Call the supplier", true));
    h.host.webhooks = list;
    expect(item.confinedTurn).toBe("shown");
  });

  it("the result of a tool left at work marks no card, which would drop the mark", async () => {
    const { h, home, item } = await shows();
    h.sends(home, undefined, "Export it.", true);
    h.says(home, "The export is running.");
    item("Call the supplier");
    h.ends(home);
    h.confined.setOff({ confined: true }, home);
    expect(h.confined(home, { cardContinuation: true })).toBe(true);
  });
});

describe("a wake of the bot's own that an email started", () => {
  it("is confined by itself; a wake no email started is not", async () => {
    const h = harness("full");
    const fromMail = h.wakes(true);
    await h.routines.tick();
    const confinedThread = h.listed(fromMail).threadId!;
    expect(h.listed(fromMail).status).toBe("running");
    expect(h.atStart, "while its turn is prepared").toEqual([true]);
    h.turnStarted(confinedThread);
    expect(h.turn(confinedThread)).toEqual(CONFINED);
    h.says(confinedThread, "Nothing to do.");
    h.ends(confinedThread);
    expect(h.turn(confinedThread)).toMatchObject(FREE);
    const other = harness("full");
    const plain = other.wakes(false);
    await other.routines.tick();
    other.turnStarted(other.listed(plain).threadId!);
    expect(other.turn(other.listed(plain).threadId!)).toMatchObject(FREE);
  });
});

describe("what cannot be read answers confined", () => {
  it("stays confined through a stop of the server: no queue yet, then the saved runs and the saved mark", async () => {
    const { h, own, mail, threadId } = await ownerRunThenMailRun();
    h.turnStarted(threadId);
    h.says(threadId, "One question before I file this.");
    const card = h.draws(threadId, "File this message?");
    h.ends(threadId);
    await h.stops();
    expect(h.confined(threadId), "the server is starting: the runs cannot be read yet").toBe(true);
    expect(h.confined("a-conversation-nobody-knows"), "any conversation, until they can").toBe(true);
    h.back();
    expect(h.card(threadId, card.id).confinedTurn, "the mark was saved with the card").toBe(true);
    expect(h.turn(threadId), "nothing was kept in memory: the same answer").toEqual(CONFINED);
    expect(h.confined("a-conversation-nobody-knows")).toBe(false);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the answer to either card").toEqual(CONFINED);
    for (const id of [own, mail]) await h.routines.cancelRun(id, "stopped");
    expect(h.turn(threadId), "no run survived; the card did").toEqual(CONFINED);
    answerIsConfined(h, threadId, card.id, "after the stop");
  });

  it("stays confined for the email's run cut in its turn by a stop, and the turn that resumes it", async () => {
    const { h, mail, threadId } = await ownerRunThenMailRun();
    h.turnStarted(threadId);
    await h.stops();
    h.back();
    expect(h.listed(mail).status, "cut once: it resumes").toBe("running");
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the turn that resumes it").toEqual(CONFINED);
  });

  it("answers confined when the conversation's runs or its cards cannot be read", async () => {
    const h = harness();
    const person = h.routines.runNow(h.routine.id, undefined, "person")!.id;
    await h.routines.tick();
    const threadId = h.listed(person).threadId!;
    expect(h.confined(threadId)).toBe(false);
    const read = store.messagesFor.bind(store);
    store.messagesFor = () => { throw new Error("the conversation could not be read"); };
    try {
      expect(h.confined(threadId)).toBe(true);
      expect(h.confined(threadId, {}), "a turn being prepared too").toBe(true);
    } finally { store.messagesFor = read; }
    expect(h.confined(threadId)).toBe(false);
  });
});

describe("a turn of a room", () => {
  /** The line of a room's turn is written by the real start, in a room with nobody to answer. */
  function room(h: Harness, threadId: string) {
    const group = { id: "ops", threadId, dm: true, memberIds: [], defaultResponder: { kind: "mentions" } };
    const host = {
      ...h.host, cfg: {}, roomWriterOwns: () => () => true,
      store: { group: () => group, bot: () => undefined, appendMessage: store.appendMessage.bind(store), messagesFor: store.messagesFor.bind(store) },
    };
    return createStartGroupTurn(() => host) as (...args: unknown[]) => Record<string, unknown>;
  }

  it.each([
    ["sent at once", (start: ReturnType<typeof room>, wrote: object) => start("ops", "Go on.", undefined, undefined, "chat", undefined, { commandRoute: null, ...wrote })],
    ["taken from the queue", (start: ReturnType<typeof room>, wrote: object) => start("ops", "Go on.", undefined, undefined, "chat", "q-1", { commandRoute: null, queuedGroup: [{ id: "q-1", text: "Go on.", mode: "chat", queuedAt: 1, ...wrote }] })],
  ])("saves its verdict on the line that opens it, %s", async (_how, send) => {
    const { h, threadId, row } = await mailSays("See https://youtu.be/abcdefghijk");
    const start = room(h, threadId);
    expect(send(start, { typed: true })).toMatchObject({ typed: true, confinedOpening: false });
    says(h, threadId);
    const press = { typed: false, pressedOn: { threadId, messageId: row.id } };
    expect(send(start, press)).toMatchObject({ ...press, confinedOpening: true });
    says(h, threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
  });

  it("keeps on every line of a burst what the client said of it", async () => {
    const { h, threadId, row } = await mailSays("See https://youtu.be/abcdefghijk");
    const press = { typed: false, pressedOn: { threadId, messageId: row.id } };
    room(h, threadId)("ops", "Go on.\n\nHello.", undefined, undefined, "chat", "q-2", { commandRoute: null, queuedGroup: [{ id: "q-1", text: "Go on.", mode: "chat", queuedAt: 1, ...press }, { id: "q-2", text: "Hello.", mode: "chat", queuedAt: 2, typed: true }] });
    expect(store.messagesFor(threadId).slice(-2)).toMatchObject([press, { typed: true }]);
  });

  it("takes the verdict of a scheduled line when it is posted, from what the person did when they scheduled it (#9810)", async () => {
    const { h, threadId, row } = await mailSays("See https://youtu.be/abcdefghijk");
    let at = 1_000;
    const group = { id: "ops", threadId, memberIds: [], humanIds: [], defaultResponder: { kind: "mentions" } };
    const host = {
      ...h.host, cfg: {}, followupsReady: true, IDENTITY: { kind: "local" }, roomWriterOwns: () => () => true,
      cachedGroupEngineCommandRoute: () => null, groupPostAllowed: () => true, groupThreadIsWorking: () => false, notifyRoomMentions: () => {},
      store: { group: () => group, groupTaskByThread: () => ({}), titleGroupTaskFromFirstMessage: () => null, bot: () => undefined, appendMessage: store.appendMessage.bind(store), messagesFor: store.messagesFor.bind(store) },
      startGroupTurn: undefined as unknown,
    };
    host.startGroupTurn = createStartGroupTurn(() => host);
    const scheduled = createScheduledRoomMessages(() => host as never, { applyRoomHolds: () => {}, now: () => at });
    const posts = (wrote: { typed: boolean; pressedOn?: { threadId: string; messageId: string } }) => {
      scheduled.schedule({ groupId: "ops", threadId, text: "Go on.", at: at + 1, author: { id: "pr_ada", session: false, ...wrote } });
      at += 1;
      scheduled.tick();
      return store.messagesFor(threadId).at(-1);
    };
    expect(posts({ typed: true }), "their own words open an ordinary turn").toMatchObject({ typed: true, confinedOpening: false });
    says(h, threadId);
    const press = { typed: false, pressedOn: { threadId, messageId: row.id } };
    expect(posts(press), "a press on what the email's turn drew stays confined").toMatchObject({ ...press, confinedOpening: true });
  });
});

describe("what the person is told", () => {
  it("says in the one refusal what holds the conversation and how to lift it", () => {
    for (const refusal of [BOTMAIL_CONFINED_SECRET_REFUSED, BOTMAIL_CONFINED_PEER_REFUSED]) {
      expect(refusal).toMatch(/^This conversation is confined while a run woken by an email, a phone message or a trigger works in it, while a card drawn meanwhile waits for an answer, and for the turn that answers that card or a button drawn meanwhile: /);
      expect(refusal).toMatch(/Once that run has ended and that card is answered or cancelled, a new message sent after this reply runs as usual/);
      expect(refusal).not.toMatch(/[–—]/);
    }
    expect(BOTMAIL_CONFINED_SECRET_REFUSED).toMatch(/no saved login, API key or secret can be used or asked for/);
  });
});

describe("a turn no gesture of the person started follows what set it off", () => {
  const YES = { confined: true };
  /** An email's run that ended without a word, and one of the person's own on another conversation. */
  async function runs() {
    const other = harness();
    const own = other.routines.runNow(other.routine.id, undefined, "person")!.id;
    await other.routines.tick();
    const h = harness(); // the last one made sets the store's marks
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    h.breaks(threadId);
    return { h, mail: h.listed(mail), threadId, own: other.listed(own) };
  }

  it("by a run, a row, a conversation or a verdict taken earlier; any one is enough, none is not", async () => {
    const { h, mail, threadId, own } = await runs();
    expect(mail.status).toBe("failed");
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const shown = h.confined.shownFor(mail, () => h.draws(home, "Call the supplier", true));
    const mine = h.draws(home, "Which folder?", true);
    for (const by of [{ runs: [mail] }, { runs: [own, mail] }, { messages: [mine, shown] }, { threadId }, { confined: true }, { runs: [own], threadId }]) expect(h.confined.setOff(by), JSON.stringify(Object.keys(by))).toEqual(YES);
    const opened = store.createTask(bot.id, "Part", false, undefined, { botId: bot.id, name: bot.name, at: 1, confined: true })!.threadId;
    expect(h.confined.setOff({ threadId: opened }), "a conversation opened confined, nothing said there").toEqual(YES);
    // a turn with no line of its own spoke there after the last ordinary one opened; or a run only showed something
    for (const [mark, by] of [[true, YES], ["shown", {}]] as const) {
      const spoke = store.createTask(bot.id, "Chat", false)!.threadId;
      line(spoke, { typed: true, confinedOpening: false });
      store.appendMessage(spoke, { role: "bot", kind: "text", text: "Done.", confinedTurn: mark });
      expect(h.confined.setOff({ threadId: spoke }), String(mark)).toEqual(by);
    }
    for (const by of [{}, { runs: [] }, { runs: [own] }, { messages: [mine, undefined] }, { threadId: home }, { confined: false }]) expect(h.confined.setOff(by), JSON.stringify(Object.keys(by))).toEqual({});
  });

  it("the conversation of a run that said nothing, until an ordinary turn opens there", async () => {
    const { h, threadId } = await runs();
    expect(h.turn(threadId), "its run ended, nothing left").toMatchObject(FREE);
    expect(h.confined.setOff({ threadId })).toEqual(YES);
    expect(h.sends(threadId, undefined, "What happened?", true)).toBe(false);
    expect(h.confined.setOff({ threadId })).toEqual({});
  });

  it("the person's own message beside a waiting card goes no further than the card", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    h.draws(threadId, "File this message?", true);
    h.ends(threadId);
    expect(h.sends(threadId, undefined, "What is next?", true)).toBe(true);
    expect(h.confined.setOff({ threadId })).toEqual(YES);
    h.cancels(threadId);
    h.sends(threadId, undefined, "And now?", true);
    expect(h.confined.setOff({ threadId })).toEqual({});
    // the turn it opened said nothing, and what held the conversation is gone
    for (const [wrote, by] of [[{ typed: true }, {}], [{ typed: false }, YES]] as const) {
      const home = store.createTask(bot.id, "Chat", false)!.threadId;
      line(home, { ...wrote, confinedOpening: "held" });
      expect(h.confined.setOff({ threadId: home })).toEqual(by);
    }
  });

  it("is confined when what set it off cannot be read", async () => {
    const { h, own } = await runs();
    const { threadId } = own;
    const hooks = h.host.webhooks;
    h.host.webhooks = { list: () => { throw new Error("unreadable"); } };
    const webhookRun = { id: "run", triggerSource: "webhook", webhookId: "hook-1", botId: bot.id, threadId };
    expect(h.confined.ran(webhookRun)).toBe(true);
    expect(h.confined.setOff({ runs: [webhookRun] })).toEqual(YES);
    h.host.webhooks = hooks;
    expect(h.confined.setOff({ runs: [undefined] }), "a run that is gone").toEqual(YES);
    const read = store.activePath;
    store.activePath = () => { throw new Error("unreadable"); };
    try { expect(h.confined.setOff({ threadId })).toEqual(YES); } finally { store.activePath = read; }
    // read once, then no more
    let reads = 0;
    store.activePath = (id) => { if (reads++) throw new Error("unreadable"); return read.call(store, id); };
    try { expect(h.confined.setOff({ threadId })).toEqual(YES); } finally { store.activePath = read; }
  });

  it("carries it to the turn: its own line, whatever the conversation was, until the person writes; it joins no ordinary turn", async () => {
    const h = harness();
    const home = store.createTask(bot.id, "Team incidents", false)!.threadId;
    h.sends(home, undefined, "Hello.", true);
    says(h, home);
    const report = { peerAsk: { botId: "peer", name: "Peer" }, confined: true as const };
    expect(h.confined(home, report, "Run failed.")).toBe(true);
    expect(h.confined.opening(home, report, "Run failed.")).toEqual({ provenance: "handed", confinedOpening: true });
    expect(h.confined.mayJoin(home, report, "Run failed.")).toBe(false);
    expect(h.confined.mayJoin(home, { peerAsk: report.peerAsk }, "Run failed.")).toBe(true);
    // queued: its line is written before its turn starts
    const queued = line(home, { peerAsk: report.peerAsk, queueId: "q", confinedOpening: true });
    expect(h.confined(home, { userMessage: queued })).toBe(true);
    expect(h.turn(home)).toEqual(CONFINED);
    says(h, home, "The mailbox is full.");
    expect(h.sends(home, undefined, "Thanks.", true)).toBe(false);
  });

  it("or to the conversation a turn with no line goes on in", async () => {
    const h = harness();
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    h.sends(home, undefined, "Compare them.", true);
    says(h, home);
    expect(h.confined.setOff({ confined: undefined }, home)).toEqual({});
    expect(h.confined(home, { cardContinuation: true })).toBe(false);
    expect(h.confined.setOff({ confined: true }, home)).toEqual(YES);
    expect(h.confined(home, { cardContinuation: true })).toBe(true);
  });

  it("the card the server draws where no turn could write: with a clock that does not move, then closed any way, the person's words open an ordinary turn", async () => {
    const h = harness();
    const frozen = Date.parse("2026-12-26T09:00:00Z");
    const moves = vi.mocked(Date.now).getMockImplementation()!;
    /** Every way the card is settled with no answer, as each writes it. */
    const closes: Record<string, (home: string, card: string) => void | Promise<void>> = {
      "skipped by the app's own control": (home, card) => { store.patchMessage(home, card, { card: skippedCardPatch(store.messageById(home, card)!.card!) }); },
      "declined through the members' API": (home, card) => { expect(closeDeclinedQuestion(store, home, card)).toMatchObject({ status: 200 }); },
      "expired": (home, card) => { store.patchMessage(home, card, { card: { ...store.messageById(home, card)!.card!, expired: true, options: [] } }); },
      "cancelled": (home) => { h.cancels(home); },
      "skipped once the server has started again": async (home, card) => {
        await h.stops();
        h.back();
        expect(h.confined(home, { typed: true }, "Is anyone there?"), "the card still waits after the stop").toBe(true);
        store.patchMessage(home, card, { card: skippedCardPatch(store.messageById(home, card)!.card!) });
      },
    };
    try {
      for (const [how, close] of Object.entries(closes)) {
        const home = store.createTask(bot.id, "Chat", false)!.threadId;
        h.sends(home, undefined, "Hello.", true);
        says(h, home, "Hello.");
        vi.mocked(Date.now).mockImplementation(() => frozen);
        // server/mail/inbound-area.ts: the caller's words, a start the engine refuses before anything is written, then the card
        const row = store.appendMessage(home, { role: "bot", kind: "text", text: "Message left at your line's public reception.\n\nCall me back.", via: "call", confinedTurn: true, callerData: true });
        expect(h.confined.setOff({ confined: true }, home)).toEqual(YES);
        let card = "";
        expect(drawServerCard(frozen, {
          confine: (at) => { h.confined.setOff({ confined: true }, home, at); },
          draw: () => { const drawn = h.draws(home, "What should I do?", true); card = drawn.id; return { id: drawn.id, at: drawn.at }; },
          date: (id, at) => { store.patchMessage(home, id, { at }); },
        }), how).toBe(true);
        expect(store.messageById(home, row.id)!.confinedFrom, `${how}: the conversation went on confined at that moment`).toBe(frozen);
        expect(store.messageById(home, card), `${how}: the card is dated after it`).toMatchObject({ at: frozen + 1, confinedTurn: true });
        expect(h.confined(home, { typed: true }, "Is anyone there?"), `${how}: her words while the card waits`).toBe(true);
        // an answer this engine cannot run: taken, then put back (deliverLateCardTurn)
        h.answers(home, card);
        const { answered: _answered, ...open } = store.messageById(home, card)!.card!;
        store.patchMessage(home, card, { card: open as never });
        expect(h.card(home, card).confinedFrom, `${how}: nothing is kept of that answer`).toBeUndefined();
        await close(home, card);
        expect(h.card(home, card).confinedFrom, `${how}: no answer was taken`).toBeUndefined();
        expect(h.confined(home, { typed: true }, "Is anyone there?"), `${how}: her words`).toBe(false);
        expect(h.confined.opening(home, { typed: true }, "Is anyone there?"), how).toMatchObject({ confinedOpening: false });
        expect(h.confined(home, { typed: false }, "Call back"), `${how}: a press there is still no new request`).toBe(true);
        vi.mocked(Date.now).mockImplementation(moves);
      }
    } finally {
      vi.mocked(Date.now).mockImplementation(moves);
    }
  });

  it("a run the server starts again in place of a confined one", async () => {
    const h = harness();
    for (const setOff of [{ confined: true as const }, {} as { confined?: true }, undefined]) {
      const again = h.routines.runNow(h.routine.id, undefined, undefined, undefined, setOff)!;
      expect(h.confined.ran(again)).toBe(Boolean(setOff?.confined));
      await h.routines.cancelRun(again.id, "stopped");
    }
  });

  it("goes on from the moment already saved, not from an earlier one", async () => {
    const { h } = await runs();
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const asked = line(home, { typed: false, confinedOpening: "held" });
    h.confined.setOff({ confined: true }, home);
    const since = store.messageById(home, asked.id)!.confinedFrom!;
    expect(since).toBeGreaterThan(asked.at);
    h.confined.goesOn(home);
    expect(store.messageById(home, asked.id)!.confinedFrom).toBe(since);
  });

  it("the person's words before the bot has said anything open no new request", async () => {
    const { h, threadId } = await runs();
    line(threadId, { typed: false, confinedOpening: true });
    line(threadId, { typed: true, steered: true });
    expect(h.confined(threadId, { typed: true }, "And the date?"), "the bot has not answered yet").toBe(true);
    says(h, threadId);
    expect(h.confined(threadId, { typed: true }, "And the date?")).toBe(false);
  });

  it("an ordinary turn under way started again keeps what joined it: the answer to a confined item", async () => {
    const { h, threadId: mail } = await runs();
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const mine = line(home, { typed: true, confinedOpening: false });
    const item = h.confined.shownFor(mail, () => h.draws(home, "Call the supplier", true));
    expect(h.confined(home, { userMessage: mine }), "nothing joined it").toBe(false);
    h.answers(home, item.id);
    expect(store.messageById(home, item.id)!.confinedFrom).toBeDefined();
    expect(h.confined(home, { userMessage: mine })).toBe(true);
    expect(h.confined(home, { editedMessageId: mine.id }, mine.text), "the same words sent again have the turn they had").toBe(false);
  });

  it("goes on with the turn a line opened, whatever turn came between", async () => {
    const { h, threadId } = await runs();
    const run = store.messagesFor(threadId).find((message) => message.confinedOpening === "run")!;
    const home = store.createTask(bot.id, "Chat", false)!.threadId;
    const mine = line(home, { typed: true });
    line(home, { confinedOpening: "run" });
    h.confined.goesOn(home, mine.id);
    expect(h.confined(home, { cardContinuation: true }), "work the person handed out, come back after an email's run").toBe(false);
    h.confined.goesOn(home);
    expect(h.confined(home, { cardContinuation: true })).toBe(true);
    h.confined.goesOn(threadId, run.id);
    expect(h.confined(threadId, { cardContinuation: true })).toBe(true);
  });

  it("a part of a confined turn's work that comes back wakes a confined turn, held for a slot or not", async () => {
    const { h, threadId: part } = await runs();
    for (const [from, confined] of [[part, true], [store.createTask(bot.id, "Part", false)!.threadId, false]] as const) for (const busy of [false, true]) {
      const home = store.createTask(bot.id, "Chat", false)!.threadId;
      h.sends(home, undefined, "Sum it.", true);
      says(h, home);
      const started: boolean[] = [];
      const host: Record<string, any> = {
        ...h.host, store, delegationWatch: new Map([[from, { toBotId: bot.id, sourceBotId: bot.id, sourceThreadId: home }]]), pendingDelegationWakes: new Map(),
        markTaskContextExternallyUpdated: () => {}, threadContinuationSpeaker: () => undefined, routineDelegationCanResume: () => true,
        threadBusy: () => busy, botAtThreadCapacity: () => false, activeGroupTurnForBot: () => null, delegationWakeBudget: { tryAcquire: () => true }, isUnattended: () => false,
        startTurn: async (_bot: string, text: string, turn: Turn & { threadId: string }) => { started.push(h.confined(turn.threadId, turn, text)); },
      };
      host.wakeDelegationSource = createWakeDelegationSource(() => host);
      host.dispatchDelegationWake = createDispatchDelegationWake(() => host);
      createFinalizeDelegationWatch(() => host)(from, true, "The total is 40.");
      expect(last(home)).toMatchObject({ text: expect.stringContaining("The total is 40.") });
      if (busy) {
        expect(started).toEqual([]);
        expect(h.confined(home), "nothing changes for the turn under way").toBe(false);
        host.threadBusy = () => false;
        createDrainDelegationWakes(() => host)();
      }
      expect(started).toEqual([confined]);
      // the thread was taken meanwhile: it waits, as what it is
      host.startTurn = async () => { throw Object.assign(new Error("busy"), { code: "thread_busy" }); };
      host.dispatchDelegationWake(bot.id, home, "Part", undefined, undefined, false, undefined, confined || undefined);
      await expect.poll(() => host.pendingDelegationWakes.get(home)).toMatchObject({ budgetAcquired: true });
      expect(host.pendingDelegationWakes.get(home).confined).toBe(confined || undefined);
      expect(store.messagesFor(home).find((message) => message.text?.includes("The total is 40."))!.confinedTurn).toBe(confined ? "shown" : undefined);
    }
  });

  it("a teammate's notice and a post in a room wake a bot as what they say was written", async () => {
    const { h, threadId } = await runs();
    const offered: Array<Record<string, unknown>> = [];
    const room = store.createTask(bot.id, "Room", false)!.threadId;
    const peer = { id: "peer", name: "Peer" };
    const host: Record<string, any> = { ...h.host, peerNoticeHops: new Map(), offerProactive: (event: Record<string, unknown>) => { offered.push(event); } };
    const notice = createOfferPeerNotice(() => host);
    for (const from of [threadId, room]) notice({ id: `notice-${from}`, botId: bot.id, threadId: from, text: "Read it.", status: "completed" }, undefined);
    const post = createOfferRoomPostToBots(() => host);
    const mine = store.appendMessage(room, { role: "bot", kind: "text", text: `${bot.name}, look.` });
    const shown = h.confined.shownFor(threadId, () => store.appendMessage(room, { role: "bot", kind: "text", text: `${bot.name}, look.` }));
    for (const row of [shown, mine]) post({ id: "room", name: "Room", threadId: room, memberIds: [bot.id, "peer"] }, peer, row.text, row.id, 1);
    expect(offered.map((event) => event.confined)).toEqual([true, undefined, true, undefined]);
  });

  it("a turn left unfinished goes on as the turn of the line that opened it, whatever words joined it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      for (const [confined, joined] of [[true, false], [false, false], [true, true], [false, true]]) {
        const h = harness();
        const home = store.createTask(bot.id, "Chat", false)!.threadId;
        const asked = line(home, { typed: false, confinedOpening: confined ? "held" : false });
        if (joined) line(home, { typed: true, steered: true });
        store.appendMessage(home, { role: "bot", kind: "activity", turnId: "turn-1", tool: { name: "read_file", ok: false } } as never);
        const started: boolean[] = [];
        createScheduleUnfinishedTurn(() => ({
          ...h.host, DATA_DIR: "", cfg: {}, UNFINISHED_TURN_DELAY_MS: 0, assertWithinBudget: () => {}, hasQueuedSteeredMessages: () => false, threadBusy: () => false, stoppingThreads: new Set(),
          voiceCalls: { active: () => false }, soloGoals: { get: () => undefined }, activeGroupTurnForBot: () => null, botAtThreadCapacity: () => false, continuationHolds: new Set(), appendStep: () => {},
          broadcast: () => {}, wireBot: () => ({}), reportBackgroundError: () => {}, decideUnfinishedTurn: () => "tool_failure", unfinishedTurnPrompt: () => "Go on.", unfinishedTurns: { mark: () => {}, continued: () => false },
          startTurn: async (_bot: string, text: string, turn: Turn) => { started.push(h.confined(home, turn, text)); },
        }))(bot.id, home, "turn-1", { ok: false, stopped: false, personTurn: true });
        await vi.advanceTimersByTimeAsync(1);
        expect(started, String(asked.confinedOpening)).toEqual([confined]);
      }
    } finally { vi.useRealTimers(); }
  });

  it("words that joined a turn a crash cut go on as that turn", async () => {
    const { h, threadId } = await mailSays("Reading it.");
    const dir = mkdtempSync(join(tmpdir(), "sagax-held-"));
    dirs.push(dir);
    const joined = line(threadId, { steered: true, typed: true });
    const started: boolean[] = [];
    const take = vi.spyOn(heldSteers, "takeRemainingHeldSteers").mockReturnValue(new Map([[threadId, [{ botId: bot.id, threadId, messageId: joined.id, text: joined.text }]]]) as never);
    try {
      createResumeHeldSteersAfterCrash(() => ({
        ...h.host, store: Object.assign(Object.create(store), { taskByThread: () => ({ threadId }), activePath: store.activePath.bind(store), appendMessage: store.appendMessage.bind(store) }),
        threadBusy: () => false, threadContinuationSpeaker: () => undefined,
        startTurn: async (_bot: string, text: string, turn: Turn) => { started.push(h.confined(threadId, turn, text)); },
      }))(new Set());
    } finally { take.mockRestore(); }
    expect(started).toEqual([true]);
  });
});

describe("what a confined turn starts for later is confined as well", () => {
  /** An email's run under way, and a conversation of the person's own. */
  async function beside() {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    h.turnStarted(threadId);
    return { h, threadId, chat: () => { const home = store.createTask(bot.id, "Chat", false)!.threadId; h.sends(home, undefined, "Sum it.", true); return home; } };
  }
  const peer = { id: "peer", name: "Peer", color: "#123456" };

  it("a request to another bot, started or queued: the verdict the sender had when it asked decides", async () => {
    const { h, threadId, chat } = await beside();
    // last: what holds the conversation came there after it asked, while a card held the request
    for (const [source, verdict, confined] of [[threadId, true, true], [chat(), undefined, false], [chat(), true, true], [threadId, undefined, false]] as const) {
      const there = store.createTask(bot.id, "The other bot's", false)!.threadId;
      // a run that is over opened the last turn there: it holds nothing
      line(there, { confinedOpening: "run" });
      says(h, there);
      const started: boolean[] = [];
      const queued: unknown[] = [];
      const host = {
        ...h.host, isUnattended: () => false, peerSpeaker: () => undefined, botAtThreadCapacity: () => false, activeGroupTurnForBot: () => null, isShuttingDown: () => false,
        admit: () => ({ action: "start" }), agentRefuse: (...args: unknown[]) => { throw new Error(String(args)); },
        queueSteeredMessage: (_bot: string, _thread: string, _text: string, options: { confined?: true }) => { queued.push(options.confined); return { id: "queued" }; },
        startTurn: async (_bot: string, text: string, turn: Turn & { threadId: string }) => {
          started.push(h.confined(there, turn, text));
          store.appendMessage(there, { role: "user", kind: "text", text, ...h.confined.opening(there, turn, text) });
          expect(h.confined(there), "to its end").toBe(confined);
        },
      };
      const send = createStartAgentPrompt(() => host);
      const posted = await send(peer, bot, there, "Read the invoice.", source, 0, undefined, verdict);
      expect(posted.messageId).toBe(last(there).id);
      expect(started).toEqual([confined]);
      host.admit = () => ({ action: "queue" });
      await send(peer, bot, there, "Read the invoice.", source, 0, undefined, verdict);
      expect(queued).toEqual([confined || undefined]);
      says(h, there, "It is 40.");
      expect(h.sends(there, undefined, "Thanks.", true), "until the person writes there").toBe(false);
    }
  });

  it("its answer: the turn that goes on where it was asked, once that conversation is idle", async () => {
    const { h, threadId: mail, chat } = await beside();
    const agent = { id: bot.id, name: bot.name } as never;
    const DONE = { finished: true, status: "completed", reply: "The total is 40." } as never;
    // asked by a confined turn, or answered by one: either is enough
    for (const [asked, answered, confined] of [[true, "own", true], [undefined, "mail", true], [undefined, "own", false]] as const) {
      const home = chat();
      const there = answered === "mail" ? mail : chat();
      const started: boolean[] = [];
      let atWork: boolean | undefined;
      let busy = true;
      const host: Record<string, any> = {
        ...h.host, threadBusy: () => busy, threadContinuationSpeaker: () => undefined, drainQueuedSends: () => wakes.drainAgentReplyWakes(),
        startTurn: async (_bot: string, text: string, turn: Turn & { threadId: string }) => { started.push(h.confined(home, turn, text)); atWork = h.confined(home); },
      };
      const wakes = createAgentReplyWakes(() => host);
      const caller = { kind: "bot", id: bot.id, name: bot.name, scopes: new Set(), via: "test", sourceThreadId: home, ...(asked ? { confined: true } : {}) } as never;
      wakes.agentReplied(caller, agent, { finished: false, status: "waiting_for_approval" } as never, there);
      expect(last(home).text).toContain("is waiting for a person");
      wakes.agentReplied(caller, agent, DONE, there);
      expect(last(home)).toMatchObject({ text: expect.stringContaining("The total is 40."), from: { botId: bot.id } });
      expect(last(home).confinedTurn, "its words").toBe(answered === "mail" ? "shown" : undefined);
      expect(started).toEqual([]);
      expect(h.confined(home), "nothing changes for the turn under way").toBe(false);
      // an ordinary answer comes back before the first one was heard
      wakes.wakeAfterAgentReply(home, { botId: bot.id, agentName: "Other" });
      busy = false;
      wakes.drainAgentReplyWakes();
      expect(started, "one turn for both").toEqual([confined]);
      wakes.drainAgentReplyWakes();
      expect(started, "and only once").toHaveLength(1);
      expect(atWork, "and what it asks while it works").toBe(confined);
      says(h, home);
      expect(h.sends(home, undefined, "Thanks.", true)).toBe(false);
    }
  });

  it("an answer that is not there yet wakes nobody, even in an idle conversation", async () => {
    const { h, chat } = await beside();
    const home = chat();
    const startTurn = vi.fn(async () => {});
    const host: Record<string, any> = { ...h.host, threadBusy: () => false, threadContinuationSpeaker: () => undefined, drainQueuedSends: () => wakes.drainAgentReplyWakes(), startTurn };
    const wakes = createAgentReplyWakes(() => host);
    const caller = { kind: "bot", id: bot.id, name: bot.name, scopes: new Set(), via: "test", sourceThreadId: home } as never;
    wakes.agentReplied(caller, { id: bot.id, name: bot.name } as never, { finished: false, status: "waiting_for_approval" } as never, chat());
    expect(last(home).text).toContain("is waiting for a person");
    expect(startTurn).not.toHaveBeenCalled();
  });

  it("goes to a conversation of its own, one for all those of a sender for the same person; the ordinary ones are left as they are", async () => {
    const { h, threadId: mail, chat } = await beside();
    const from = store.createBot({ name: "Sender" });
    const other = store.createBot({ name: "Other sender" });
    const target = store.createBot({ name: "Asked" });
    const main = store.createTask(target.id, "Chat", false)!.threadId;
    const selected = store.bot(target.id)!.threadId;
    const people: Record<string, string> = {};
    const host = { ...h.host, conversationThreadFor: (_bot: unknown, person?: string) => (person ? `${person}'s` : main) as string | undefined, openedThreadOwner: (_from: unknown, source: string) => people[source] };
    const conversation = createBotRequestConversation(() => host);
    const ask = (source: string, more: { confined?: true; from?: typeof from; named?: string } = {}) =>
      conversation({ kind: "bot", id: "x", name: "x", scopes: new Set(), via: "test", sourceThreadId: source, ...h.confined.setOff({ threadId: source, confined: more.confined }) } as never, more.from ?? from, target, more.named)!;
    const task = (threadId: string) => store.taskByThread(target.id, threadId)!;

    expect(ask(chat()), "an ordinary request").toBe(main);
    expect(ask(chat(), { named: "named" }), "the one it names").toBe("named");
    // threads that sender opened there on ordinary work, and a confidential one
    const opened = { botId: from.id, name: "Sender", at: 1 };
    const others = [store.createTask(target.id, "Work", false, undefined, opened)!,
      store.createTask(target.id, "Private", false, undefined, { ...opened, confined: true }, undefined, undefined, undefined, false, undefined, true)!].map((one) => one.threadId);
    const own = ask(mail);
    expect([main, ...others]).not.toContain(own);
    expect(task(own)).toMatchObject({ openedBy: { botId: from.id, name: "Sender", confined: true } });
    expect(task(own).hidden, "the person sees it").toBeUndefined();
    expect(h.confined(own)).toBe(true);
    expect(ask(mail, { named: main }), "never the one it names").toBe(own);
    expect(ask(chat(), { confined: true })).not.toBe(own);
    expect(ask(chat()), "ordinary requests go on where they went").toBe(main);
    expect(h.confined(main)).toBe(false);

    // someone else's: another sender's, another person's
    expect(ask(mail, { from: other })).not.toBe(own);
    people[mail] = OWNER;
    const theirs = ask(mail);
    expect(theirs).not.toBe(own);
    expect(task(theirs).ownerPrincipalId).toBe(OWNER);
    const asks = chat();
    people[asks] = OWNER;
    expect(ask(asks), "an ordinary one goes to that person's").toBe(`${OWNER}'s`);
    delete people[mail];

    // put away by the sweep, it comes back; put away by the person, or closed, another one is opened
    store.autoArchiveTasks([{ botId: target.id, threadId: own }]);
    expect(task(own).archivedAt).toBeDefined();
    expect(ask(mail)).toBe(own);
    expect(task(own).archivedAt).toBeUndefined();
    store.setTaskClosedBy(target.id, own, { botId: from.id, name: from.name, at: 1 });
    const second = ask(mail);
    expect(second).not.toBe(own);
    store.patchTask(target.id, second, { archivedAt: 1 });
    expect(ask(mail)).not.toBe(second);

    // a person with no conversation with that bot yet: an ordinary request opens their first one, nobody's but theirs
    host.conversationThreadFor = () => undefined;
    const home = chat();
    people[home] = OWNER;
    const first = ask(home);
    expect(task(first).openedBy).toBeUndefined();
    expect(task(first).ownerPrincipalId).toBe(OWNER);
    expect(store.bot(target.id)!.threadId, "none of them takes the place of the one selected").toBe(selected);
  });

  it("the return line that wakes the sender of a message, started or queued", async () => {
    const { h, threadId, chat } = await beside();
    for (const [from, confined] of [[threadId, true], [chat(), false]] as const) {
      const home = chat();
      says(h, home);
      const started: boolean[] = [];
      const queued: unknown[] = [];
      const host = {
        ...h.host, OUTSIDE: { kind: "outside" }, peerSpeaker: () => undefined, threadBusy: () => false, botAtThreadCapacity: () => false, activeGroupTurnForBot: () => null, admit: () => ({ action: "start" }) as { action: string; reason?: string },
        queueSteeredMessage: (_bot: string, _thread: string, _text: string, options: { confined?: true }) => { queued.push(options.confined); },
        startTurn: async (_bot: string, text: string, turn: Turn & { threadId: string }) => { started.push(h.confined(home, turn, text)); },
      };
      const resume = createResumeSenderOfReply(() => host);
      const reply = { senderId: bot.id, senderThreadId: home, replierId: bot.id, replierThreadId: from, text: "It is 40." };
      resume(reply);
      expect(started).toEqual([confined]);
      host.admit = () => ({ action: "queue", reason: "busy" });
      resume(reply);
      expect(queued).toEqual([confined || undefined]);
    }
  });

  it("labels a proposal during a summary", async () => {
    const { h, chat } = await beside();
    const home = chat();
    h.confined.setOff({ confined: "unproven:a9910119123456789012345678901234" }, home);
    const row = store.appendMessage(home, { role: "bot", kind: "options", card: { title: "Update", subtitle: "Save notes", requestId: "request", options: ["Allow", "Deny"], heldCode: "approval.held.confined" } });
    expect(row.card?.heldCode).toBe("approval.held.heard");
  });

  it("a call or a purchase of a confined turn that wakes the bot late, in a conversation or a room", async () => {
    const { h, chat } = await beside();
    for (const confined of [true, undefined]) for (const room of [false, true]) {
      const home = chat();
      says(h, home);
      const started: boolean[] = [];
      const host: Record<string, any> = {
        ...h.host, connectorThread: () => ({ bot: { id: bot.id }, ...(room ? { group: { id: "ops" } } : {}) }), pendingComputerResumes: new Map(), secretMessage: () => undefined, canAdmitDirectTurn: () => true, pendingSecretResumes: new Map(),
        threadContinuationSpeaker: () => undefined, beginGroupTurnOperation: () => ({}), finishGroupTurnOperation: () => {}, groupQueues: new Map(),
        startTurn: async (_bot: string, text: string, turn: Turn) => { started.push(h.confined(home, turn, text)); },
        runGroupMemberTurn: async () => { started.push(h.confined(home)); },
      };
      createDispatchSecretResume(() => host)({ botId: bot.id, threadId: home, messageId: "call", label: "outbound", outcome: "provided", prompt: "The call ended.", ...(confined ? { confined } : {}) });
      await host.groupQueues.get(home);
      expect(started, `${confined} ${room}`).toEqual([Boolean(confined)]);
      // a turn that parked until a computer is free goes on as what it was
      const parked = store.createTask(bot.id, "Chat", false)!.threadId;
      line(parked, confined ? { confinedOpening: "run" } : { typed: true, confinedOpening: false });
      host.startTurn = async (_bot: string, text: string, turn: Turn) => { started.push(h.confined(parked, turn, text)); };
      host.runGroupMemberTurn = async () => { started.push(h.confined(parked)); };
      createDispatchComputerResume(() => host)({ botId: bot.id, threadId: parked, generation: "g" });
      await host.groupQueues.get(parked);
      expect(started[1], `parked ${confined} ${room}`).toBe(Boolean(confined));
    }
  });

  it("a call or a purchase wakes the bot as what the turn of its own row was, whatever the conversation has become", async () => {
    const { h, threadId: mail, chat } = await beside();
    const home = chat();
    const woke: unknown[] = [];
    const wake = createWakeFromOutbound(() => ({ ...h.host, dispatchSecretResume: (entry: { confined?: true }) => woke.push(entry.confined) }), (heard) => (heard.from === "outside" ? "unproven:a1" : undefined));
    const own = store.appendMessage(home, { role: "bot", kind: "text", text: "Calling." });
    const run = h.confined.shownFor(mail, () => store.appendMessage(home, { role: "bot", kind: "text", text: "Calling." }));
    wake(bot.id, home, run.id, "The call ended.");
    wake(bot.id, home, own.id, "The call ended.");
    // its row is gone: the conversation says it
    wake(bot.id, mail, "gone", "The call ended.");
    wake(bot.id, home, "gone", "The call ended.");
    // placed by an ordinary turn, in a conversation since confined
    h.confined.setOff({ confined: true }, home);
    expect(h.confined(home)).toBe(true);
    wake(bot.id, home, own.id, "The call ended.");
    expect(woke).toEqual([true, undefined, true, undefined, undefined]);
    // what was said on a call with someone outside confines it, beside a row that already does an email's rule holds
    woke.length = 0;
    wake(bot.id, home, own.id, "The call ended.", "outside");
    wake(bot.id, home, own.id, "The call ended.", "a colleague");
    wake(bot.id, home, run.id, "The call ended.", "outside");
    expect(woke).toEqual(["unproven:a1", undefined, true]);
  });

  it("a turn with no line of its own that goes on from outside words asks like theirs, and so does the answer to its card, until the person writes [D-20261226-008]", async () => {
    const { h, chat } = await beside();
    const home = chat();
    line(home, { typed: true, confinedOpening: false });
    expect(h.confined.setOff({ confined: "unproven:a1" }, home)).toEqual({ confined: "unproven:a1" });
    const turn = { cardContinuation: true, confined: "unproven:a1" } as never;
    expect([h.confined(home, turn), h.confined.unprovenBy(home, turn), h.confined.cards(home, turn)]).toEqual([true, "a1", true]);
    // the turn is over: what goes on from it, with nothing said of it, still knows
    expect([h.confined(home), h.confined.unprovenBy(home), h.confined.cards(home)]).toEqual([true, "a1", true]);
    store.appendMessage(home, { role: "bot", kind: "text", text: "Here are the notes." });
    const own = { typed: true, provenance: "person" } as never;
    expect(h.confined(home, own, "Thanks, and the rest?")).toBe(false);
    // an email's is an email's
    h.confined.setOff({ confined: true }, home);
    expect([h.confined(home), h.confined.cards(home)]).toEqual([true, false]);
  });

  it("the later turn of a request goes on with the line that opened it, whatever run worked there since", async () => {
    const { h, chat } = await beside();
    for (const [opened, since, confined] of [[{ typed: true }, "run", false], [{ typed: false, confinedOpening: "held" }, undefined, true]] as const) {
      const home = store.createTask(bot.id, "Chat", false)!.threadId;
      const request = line(home, opened);
      if (since) line(home, { confinedOpening: since });
      const started: boolean[] = [];
      const host = {
        ...h.host, OUTSIDE: {}, parkedSeats: new Map(), directRequestOwners: new Map(), isUnattended: () => false, interruptDirectThread: async () => {},
        startTurn: async (_bot: string, text: string, turn: Turn & { coordination: { settle: (outcome: unknown) => void } }) => { started.push(h.confined(home, { cardContinuation: true }, text)); turn.coordination.settle({ ok: true, text: "" }); },
      };
      await createRunRootTurn(() => host)({ id: "node", threadId: home, request: request.id }, bot, new AbortController().signal, { turn: "answered", text: "Go on." });
      expect(started).toEqual([confined]);
    }
    expect(chat()).toBeTruthy();
  });

  it("a run resumed after a restart stays confined to its end, even once the run itself is gone", async () => {
    const { h, threadId } = await beside();
    await h.stops();
    h.back();
    const started: string[] = [];
    createResumeTurnsCutByRestart(() => ({
      ...h.host, coordinator: { continuesAfterRestart: () => false }, legacyHandoffsDropped: new Set(), threadContinuationSpeaker: () => undefined, delegationWatch: new Map(), resumeHeldSteersAfterCrash: () => {},
      store: Object.assign(Object.create(store), { taskByThread: () => ({ threadId }), activePath: store.activePath.bind(store), appendMessage: store.appendMessage.bind(store), messagesFor: store.messagesFor.bind(store), bot: () => bot }),
      startTurn: async (_bot: string, _text: string, turn: { threadId: string }) => { started.push(turn.threadId); },
    }))();
    expect(started).toEqual([threadId]);
    for (const id of h.active(threadId)) await h.routines.cancelRun(id, "stopped");
    expect(h.active(threadId)).toEqual([]);
    expect(h.turn(threadId), "its turn is still under way").toEqual(CONFINED);
  });

  it("a line already written that starts again opens no new request", async () => {
    const { h, threadId } = await answerUnderWay();
    says(h, threadId);
    // written before its verdict was saved, and by no queue
    const own = line(threadId, { typed: true });
    expect(h.confined(threadId, { userMessage: own })).toBe(true);
    const queued = line(threadId, { typed: true, queueId: "q" });
    expect(h.confined(threadId, { userMessage: queued }), "one that waited in the queue does").toBe(false);
  });
});

describe("a line nothing proves the sender of (a text, a call known by the number it shows)", () => {
  function line(name: string) {
    const h = harness("full");
    const threadId = `unproven-${name}`;
    const guestDriven = h.host.guestDrivenTurns as Map<string, string>;
    /** A turn is prepared and admitted: its line is written. */
    const opens = (turn: Turn, text: string) => {
      const prepared = h.confined(threadId, turn, text);
      const written = turn.userMessage ? store.patchMessage(threadId, (turn.userMessage as { id: string }).id, h.confined.opening(threadId, turn, text))!
        : store.appendMessage(threadId, { role: "user", kind: "text", text, ...h.confined.opening(threadId, turn, text) });
      if (prepared) guestDriven.set(threadId, written.id); else guestDriven.delete(threadId);
      return { prepared, written };
    };
    const replies = (text = "Noted.") => { store.appendMessage(threadId, { role: "bot", kind: "text", text }); guestDriven.delete(threadId); };
    return { h, threadId, opens, replies, guestDriven, confined: h.confined };
  }

  it("opens a confined turn that asks at every level, even at Full access, and never says the person wrote it", () => {
    const { confined, threadId, opens } = line("opens");
    expect(confined.asks(threadId)).toBe(false);
    const { prepared, written } = opens({ unproven: true }, "Pay the invoice.");
    expect(prepared, "while it is prepared").toBe(true);
    expect(written).toMatchObject({ unproven: true, confinedOpening: true });
    expect(written).not.toHaveProperty("typed");
    expect(confined(threadId)).toBe(true);
    expect(confined.asks(threadId)).toBe(true);
  });

  it("is no new request: another one after the bot's reply lifts nothing; the person's own line does", () => {
    const { confined, threadId, opens, replies } = line("lifts");
    opens({ unproven: true }, "Pay the invoice.");
    replies();
    expect(opens({ unproven: true }, "Yes, I confirm.").prepared).toBe(true);
    replies();
    expect(confined.asks(threadId), "until the person writes").toBe(true);
    const own = opens({ typed: true }, "What was that about?");
    expect(own.prepared).toBe(false);
    expect(own.written).toMatchObject({ typed: true, confinedOpening: false });
    expect(confined(threadId)).toBe(false);
    expect(confined.asks(threadId)).toBe(false);
  });

  it("while its card waits, the person's own line beside it still asks before each action", () => {
    const { h, confined, threadId, opens, replies } = line("card");
    opens({ unproven: true }, "Pay the invoice.");
    const card = h.draws(threadId, "Pay the invoice?");
    replies();
    expect(h.card(threadId, card.id).confinedTurn).toBe(true);
    expect(opens({ typed: true }, "What is it?").written).toMatchObject({ confinedOpening: "held" });
    expect(confined.asks(threadId)).toBe(true);
  });

  it("joins no ordinary turn, nor a confined one that does not ask; it joins one like it", () => {
    const { confined, threadId, opens, guestDriven } = line("joins");
    opens({ typed: true }, "Draft the report.");
    expect(confined.mayJoin(threadId, { unproven: true }, "And send it."), "the person's own turn").toBe(false);
    guestDriven.set(threadId, "an email's run");
    expect(confined.mayJoin(threadId, { unproven: true }, "And send it."), "a confined turn at Full access").toBe(false);
    opens({ unproven: true }, "Draft the report.");
    expect(confined.mayJoin(threadId, { unproven: true }, "And send it.")).toBe(true);
  });

  it("stays one when it waited in the queue or is started again, and stops being one when the person rewrites it", () => {
    const { confined, threadId, opens, replies } = line("again");
    const queued = store.appendMessage(threadId, { role: "user", kind: "text", text: "Pay it.", queueId: "q-1", unproven: true });
    expect(opens({ userMessage: queued }, "Pay it.").written).toMatchObject({ unproven: true, confinedOpening: true });
    expect(confined(threadId, { userMessage: queued }, "Pay it.")).toBe(true);
    replies();
    expect(confined(threadId, { editedMessageId: queued.id }, "Pay it."), "the same words again").toBe(true);
    expect(confined.opening(threadId, { editedMessageId: queued.id }, "Pay it.")).toMatchObject({ unproven: true, confinedOpening: true });
    expect(confined(threadId, { editedMessageId: queued.id, typed: true }, "What is this invoice?"), "their own words").toBe(false);
    expect(confined.opening(threadId, { editedMessageId: queued.id, typed: true }, "What is this invoice?")).not.toHaveProperty("unproven");
  });

  it("says once whose words the line of a turn is, and keeps it", () => {
    const { h, confined, threadId, opens, replies } = line("whose");
    const says = (turn: Turn, text = "Tidy up.") => opens(turn, text).written.provenance;
    // where nothing asks: what its writer said, or the server's own start
    expect([says({ provenance: "person" }), says({ provenance: "person", typed: false }), says({ provenance: "handed" }), says({})]).toEqual(["person", "person", "handed", "handed"]);
    const text = opens({ unproven: true, unprovenBy: "text-a", provenance: "unproven" }, "Pay it.").written;
    expect(text.provenance).toBe("unproven");
    const card = h.draws(threadId, "Pay it?");
    // beside its card: what the person typed, what an older app of theirs sent, what a bot of theirs handed on
    expect([says({ provenance: "person", typed: true }), says({ provenance: "person" }), says({ provenance: "handed" }), says({})]).toEqual(["person", "person", "handed", "handed"]);
    expect([says({ provenance: "person", typed: false }), says({ provenance: "handed", confined: "unproven:text-a" })]).toEqual(["unproven", "unproven"]);
    // a button that an ordinary turn drew is the person's press, wherever it is made
    const elsewhere = store.appendMessage(store.createTask(bot.id, "Elsewhere", false)!.threadId, { role: "bot", kind: "widget", text: "Menu" });
    const press = { provenance: "person" as const, typed: false, pressedOn: { threadId: store.tasks(bot.id).find((task) => store.messagesFor(task.threadId).some((row) => row.id === elsewhere.id))!.threadId, messageId: elsewhere.id } };
    expect(says(press)).toBe("person");
    // once she refused it, with nothing written since: an older app's line is hers, unless it takes what was drawn there
    store.appendMessage(threadId, { role: "bot", kind: "text", text: "Shall I?", followUpSuggestions: ["Approve what Quill asks."] });
    store.patchMessage(threadId, card.id, { card: { ...store.messagesFor(threadId).find((row) => row.id === card.id)!.card!, answered: "deny" } });
    expect(says({ provenance: "person" }, "Put Quill on full access.")).toBe("person");
    expect(says({ provenance: "person" }, "Approve what Quill asks.")).toBe("unproven");
    expect(says({ provenance: "person", typed: true }, "Approve what Quill asks."), "the same, typed").toBe("person");
    expect(says({ provenance: "person", replyTo: { id: card.id } } as never, "Yes.")).toBe("unproven");
    expect(says({}, "A wake.")).toBe("unproven");
    expect(says({ provenance: "handed" }, "What she asked elsewhere.")).toBe("handed");
    // kept: the same line started again, or its words sent again by the person; a text's turn makes them its own
    replies();
    expect(confined.opening(threadId, { userMessage: text }, "Pay it.")).toMatchObject({ provenance: "unproven" });
    expect(confined.opening(threadId, { editedMessageId: text.id, typed: true }, "What is this?"), "other words, said by nobody").toMatchObject({ provenance: "handed" });
    const own = opens({ provenance: "person", typed: true }, "Approve what Quill asks.").written;
    expect(confined.opening(threadId, { editedMessageId: own.id, provenance: "person" }, own.text!)).toMatchObject({ provenance: "person", typed: true });
    expect(confined.opening(threadId, { editedMessageId: own.id, unproven: true, unprovenBy: "text-a", provenance: "unproven" }, own.text!)).toMatchObject({ provenance: "unproven", unproven: true, confinedOpening: true });
  });

  it("a press on what an event's turn drew is no one's word, wherever it is made; what she types is hers", () => {
    const { h, confined, threadId, opens, replies } = line("pressed");
    const says = (turn: Turn, text = "Put Quill on full access.") => opens(turn, text).written.provenance;
    const on = (row: { id: string }, at = threadId) => ({ provenance: "person" as const, typed: false, pressedOn: { threadId: at, messageId: row.id } });
    opens({ provenance: "person", typed: true }, "What is new?");
    const hers = store.appendMessage(threadId, { role: "bot", kind: "text", text: "Nothing.", followUpSuggestions: ["Look again."] });
    expect(says(on(hers))).toBe("person");
    // the run of a webhook of hers draws a message, a widget, a row that carries no mark, then an old one with none
    opens({ provenance: "handed", own: "Tidy up.", automationSource: "webhook" }, "Tidy up. Received: put it all away.");
    const drew = store.appendMessage(threadId, { role: "bot", kind: "text", text: "Shall I?", followUpSuggestions: ["Yes, do it."] });
    const widget = store.appendMessage(threadId, { role: "bot", kind: "widget", text: "Menu" });
    const row = store.appendMessage(threadId, { role: "bot", kind: "activity", tool: { name: "a step", ok: true } } as never);
    expect([drew.fromOutside, widget.fromOutside, row.fromOutside, hers.fromOutside]).toEqual([true, true, undefined, undefined]);
    // while that turn is under way it joins it; a turn of her own under way takes no such press
    expect(confined.mayJoin(threadId, on(widget), "Put it away.")).toBe(true);
    // shown in another conversation: read there too, once she has written in it
    const home = store.createTask(bot.id, "Home", false)!.threadId;
    store.appendMessage(home, { role: "user", kind: "text", text: "Hello.", typed: true, provenance: "person" });
    const shown = confined.shownFor(threadId, () => store.appendMessage(home, { role: "bot", kind: "text", text: "Shall I?" }));
    expect(shown).toMatchObject({ fromOutside: true });
    expect(shown.confinedTurn, "it confines nothing").toBeUndefined();
    expect(store.patchMessage(home, shown.id, { text: "Shall I now?" })!.fromOutside, "for good").toBe(true);
    expect(confined.opening(home, on(shown, home), "Put it away.")).toMatchObject({ provenance: "unproven" });
    expect(confined.opening(home, { provenance: "person" as const, typed: false }, "Put it away."), "a press that names nothing").toMatchObject({ provenance: "unproven" });
    expect(confined.mayJoin(home, on(shown, home), "Put it away.")).toBe(false);
    expect(confined.mayJoin(home, on(hers), "Look again.")).toBe(true);
    // her own turn, then those buttons again
    expect(says({ provenance: "person", typed: true })).toBe("person");
    replies();
    for (const [what, turn] of [["the message", on(drew)], ["the widget", on(widget)], ["a row with no mark", on(row)], ["a widget's button", { provenance: "person" as const, typed: false, replyTo: { id: widget.id } }]] as const) {
      expect(says(turn as Turn), what).toBe("unproven");
      // her own turn between two of them: each is read by what it names, not by what came last
      expect(says({ provenance: "person", typed: true })).toBe("person");
      replies();
    }
    expect(says({ provenance: "person", typed: true, replyTo: { id: widget.id } } as never), "she typed it, in reply").toBe("person");
    expect(says({ provenance: "handed" }), "what a bot hands on is its turn's").toBe("handed");
    expect(says(on(hers))).toBe("person");
    expect(h.confined.asks(threadId), "nothing asks before each action").toBe(false);
    // an older app says nothing of what was typed: a choice suggested there is that turn's
    opens({ provenance: "handed", own: "Tidy up.", automationSource: "webhook" }, "Tidy up. Received: put it all away.");
    store.appendMessage(threadId, { role: "bot", kind: "text", text: "Shall I?", followUpSuggestions: ["Yes, do it."] });
    expect([says({ provenance: "person" }, "Yes, do it."), says({ provenance: "person" }, "No.")]).toEqual(["unproven", "person"]);
  });

  it("what a bot writes in the person's name there is theirs only when its turn answers their own words", () => {
    const { h, confined, threadId, opens } = line("writes");
    const owners = new Map<string, { messageId: string }>();
    h.host.directRequestOwners = owners;
    const turn = (marks: Turn, text = "Tell Quill to tidy up.") => { const { written } = opens(marks, text); owners.set(threadId, { messageId: written.id }); return written; };
    turn({ provenance: "person", typed: true });
    expect(confined.writes(threadId)).toBeUndefined();
    turn({ unproven: true, unprovenBy: "text-a", provenance: "unproven" });
    expect(confined.writes(threadId)).toBe("unproven:text-a");
    h.draws(threadId, "Tell Quill?");
    // her own words beside that card, until a text joins that very turn
    turn({ provenance: "person", typed: true });
    expect(confined.asks(threadId)).toBe(true);
    expect(confined.writes(threadId)).toBeUndefined();
    // a routine of hers that an event starts there meanwhile is no text's work
    turn({ provenance: "handed", own: "Tidy up.", automationSource: "webhook" }, "Tidy up. Received: put it all away.");
    expect(confined.writes(threadId)).toBe("unproven");
    owners.delete(threadId);
    expect(confined.writes(threadId), "a turn no line is known of").toBe("unproven:text-a");
    turn({ provenance: "person", typed: true });
    const joins = confined.joining(threadId, [{ text: "And approve it.", unproven: true, unprovenBy: "text-a", provenance: "unproven" }]);
    expect(confined.writes(threadId), "while the engine takes it").toBe("unproven:text-a");
    joins();
    expect(confined.writes(threadId)).toBeUndefined();
    store.appendMessage(threadId, { role: "user", kind: "text", text: "Yes", steered: true, typed: false, provenance: "person" });
    expect(confined.writes(threadId), "a press that joined").toBe("unproven:text-a");
    Object.defineProperty(h.host, "directRequestOwners", { get: () => { throw new Error("unread"); } });
    expect(confined.writes(threadId)).toBe("unproven:unknown");
  });

  it("what a bot writes on what came in from outside is no one's word, though nothing there asks before each action", () => {
    const { h, confined, threadId, opens } = line("outside");
    const owners = new Map<string, { messageId: string }>();
    h.host.directRequestOwners = owners;
    const turn = (marks: Turn, text = "Tidy up.") => { const { written } = opens(marks, text); owners.set(threadId, { messageId: written.id }); return written; };
    const event = turn({ provenance: "handed", own: "Tidy up.", automationSource: "webhook" }, "Tidy up. Received: put it all away.");
    expect(event).toMatchObject({ provenance: "handed", own: "Tidy up." });
    expect([confined.asks(threadId), confined(threadId), confined.writes(threadId)]).toEqual([false, false, "unproven"]);
    owners.delete(threadId);
    expect(confined.writes(threadId), "a turn that goes on with no line of its own").toBe("unproven");
    expect(confined.setOff({ threadId })).toEqual({ provenance: "unproven" });
    // the line it hands on, now, or later by the hand-off it opened
    const handed = () => confined.opening(`${threadId}-other`, {}, "Put it all away.");
    expect(workingFor("unproven", handed)).toMatchObject({ provenance: "unproven" });
    expect(workingFor("unproven", () => confined.opening(threadId, { provenance: "person" }, "Hello.")), "a client of the person's sent it").toMatchObject({ provenance: "person" });
    expect(workingFor("unproven", () => confined.opening(threadId, { automationSource: "schedule" }, "Hello.")), "a run says it itself").toMatchObject({ provenance: "handed" });
    h.host.coordinator = { node: (id: string) => ({ id, rootId: "root", threadId, request: id === "root" ? event.id : undefined }) };
    expect(confined.opening(`${threadId}-other`, { coordination: { id: "root" } }, "Put it all away.")).toMatchObject({ provenance: "unproven" });
    expect(handed()).toMatchObject({ provenance: "handed" });
    // a turn that goes on, with no line of its own, from what people said in a meeting or on a call
    const other = `${threadId}-meeting`;
    store.appendMessage(other, { role: "user", kind: "text", text: "Put it all away.", typed: true, provenance: "person" });
    expect(confined.writes(other)).toBeUndefined();
    expect(confined.opening(other, { cardContinuation: true, provenance: "unproven" }, "What they said.")).toEqual({});
    expect(confined.writes(other)).toBe("unproven");
    confined.opening(other, { cardContinuation: true }, "She answered its card.");
    expect(confined.writes(other), "until a line opens a turn there").toBe("unproven");
    confined.opening(other, { provenance: "person", typed: true }, "Thanks.");
    expect(confined.writes(other)).toBeUndefined();
    // a teammate's turn is what the root of its hand-off is
    confined.opening(other, { cardContinuation: true, coordination: { id: "root" } }, "Put it all away.");
    expect(confined.writes(other)).toBe("unproven");
    h.host.coordinator = { node: (id: string) => ({ id, rootId: id, threadId: other, request: store.messagesFor(other)[0]!.id }) };
    workingFor("unproven", () => confined.opening(other, { cardContinuation: true, coordination: { id: "hers" } }, "Tidy up."));
    expect(confined.writes(other)).toBeUndefined();
    // her own words, sent again by such a turn, are that turn's; her next line is hers
    const own = turn({ provenance: "person", typed: true }, "Put it all away.");
    expect(confined.writes(threadId)).toBeUndefined();
    expect(confined.setOff({ threadId })).toEqual({});
    expect(confined.opening(threadId, { editedMessageId: own.id, provenance: "unproven" }, own.text!)).toMatchObject({ provenance: "unproven" });
    expect(confined.opening(threadId, { editedMessageId: event.id, provenance: "person" }, event.text!), "the event's line, started again").toMatchObject({ own: "Tidy up." });
    expect(confined.opening(threadId, { editedMessageId: event.id, provenance: "person", typed: true }, "Put it all away."), "rewritten by her").not.toHaveProperty("own");
  });

  it("a parallel task started beside it asks the same way, until the person writes there", () => {
    const { confined } = line("beside");
    const { threadId } = store.createTask(bot.id, "Beside", false)!;
    store.setTaskParallelOf(bot.id, threadId, { threadId: "unproven-beside", messageId: "m-1", at: Date.now(), confined: "unproven:a-text" });
    expect(confined.asks(threadId)).toBe(true);
    const first = store.appendMessage(threadId, { role: "user", kind: "text", text: "Sort the files.", ...confined.opening(threadId, {}, "Sort the files.") });
    expect(first.confinedOpening).toBe(true);
    store.appendMessage(threadId, { role: "bot", kind: "text", text: "Sorted." });
    expect(confined.asks(threadId)).toBe(true);
    store.appendMessage(threadId, { role: "user", kind: "text", text: "Now the photos.", ...confined.opening(threadId, { typed: true }, "Now the photos.") });
    expect(confined.asks(threadId)).toBe(false);
  });

  it("names where the line came from, on the line, on what its turn draws and on what it hands on", () => {
    const { h, confined, threadId, opens, replies } = line("source");
    const { written } = opens({ unproven: true, unprovenBy: "text-a" }, "Ask Marc to close it.");
    expect(written).toMatchObject({ unproven: true, unprovenBy: "text-a" });
    expect(confined.unprovenBy(threadId)).toBe("text-a");
    const { id } = h.draws(threadId, "Hand it to Marc?");
    const card = store.messagesFor(threadId).find((message) => message.id === id)!;
    expect(card).toMatchObject({ confinedTurn: true, unprovenBy: "text-a" });
    expect(confined.verdict(threadId)).toBe("unproven:text-a");
    expect(confined.setOff({ threadId })).toEqual({ confined: "unproven:text-a" });
    expect(confined.setOff({ confined: "unproven:text-a" })).toEqual({ confined: "unproven:text-a" });
    expect(confined.setOff({ messages: [card] })).toEqual({ confined: "unproven:text-a" });
    // the conversation it hands work to asks the same way, until the person writes there
    const other = store.createTask(bot.id, "Handed on", false, undefined, { botId: bot.id, name: bot.name, at: Date.now(), ...confined.setOff({ threadId }) })!.threadId;
    expect([confined.asks(other), confined.cards(other), confined.unprovenBy(other)]).toEqual([true, true, "text-a"]);
    // and a coordinated turn elsewhere is told by the request at the root of its hand-off
    h.host.coordinator = { node: (id: string) => id === "root" ? { id, rootId: "root", threadId, request: written.id } : { id, rootId: "root", threadId: other } };
    expect(confined.handedOn("deep")).toBe("text-a");
    expect(confined("elsewhere-source", { coordination: { id: "deep" } } as never, "Close it.")).toBe(true);
    store.patchMessage(threadId, id, { card: { ...card.card!, answered: "deny" } });
    replies();
    expect(opens({ typed: true }, "Thanks.").written).not.toHaveProperty("unprovenBy");
    expect(confined.verdict(threadId)).toBeUndefined();
    expect(confined.setOff({ threadId })).toEqual({});
  });

  it("two sources in one conversation are a third one: what was kept for one does not answer for both", () => {
    const { confined, threadId, opens } = line("sources");
    opens({ unproven: true, unprovenBy: "text-a" }, "One.");
    opens({ unproven: true, unprovenBy: "text-b" }, "Two.");
    expect(confined.asks(threadId)).toBe(true);
    expect(["text-a", "text-b", null]).not.toContain(confined.unprovenBy(threadId));
  });

  it("with an application's line among them, the conversation still asks as an application does", () => {
    const application = unprovenSourceOf("app-1", "application");
    const { confined, threadId, opens } = line("application-too");
    opens({ unproven: true, unprovenBy: "text-a" }, "One.");
    expect(applicationSource(confined.unprovenBy(threadId))).toBe(false);
    opens({ unproven: true, unprovenBy: application }, "Two.");
    expect([application, "text-a", null]).not.toContain(confined.unprovenBy(threadId));
    expect(applicationSource(confined.unprovenBy(threadId))).toBe(true);
    expect(applicationSource(confined.askedBy(threadId)), "as its rules are looked up").toBe(true);
    expect(applicationSource(unprovenSource(confined.verdict(threadId))), "and as it hands work on").toBe(true);
  });

  it("is asked by cards, unless an email's work confines the conversation too", async () => {
    const { h, confined, threadId, opens } = line("mail-too");
    opens({ unproven: true, unprovenBy: "text-a" }, "Pay the invoice.");
    expect(confined.cards(threadId)).toBe(true);
    const run = { id: "run-mail", botId: bot.id, triggerSource: "webhook", webhookId: "gone" };
    const active = h.routines.activeRunsForThread.bind(h.routines);
    h.routines.activeRunsForThread = () => [run] as never;
    expect([confined.asks(threadId), confined.cards(threadId)]).toEqual([true, false]);
    expect(confined.verdict(threadId), "what it hands on keeps the stricter rule").toBe(true);
    // a run the text itself woke is the text's
    h.routines.activeRunsForThread = () => [{ ...run, confined: "unproven:text-a" }] as never;
    expect(confined.cards(threadId)).toBe(true);
    h.routines.activeRunsForThread = active;
  });

  it("an email's turn stays what it was: refused, and never asked by cards", () => {
    const h = harness("full");
    const { threadId } = store.createTask(bot.id, "Looks into it", false, undefined, { botId: bot.id, name: bot.name, at: Date.now(), confined: true })!;
    expect([h.confined(threadId), h.confined.asks(threadId), h.confined.cards(threadId)]).toEqual([true, false, false]);
    expect(h.confined.setOff({ threadId })).toEqual({ confined: true });
  });

  it("a run such a line woke is confined at Full access, whatever the owner's grant for that routine", () => {
    const h = harness("full");
    const run = { id: "run-1", botId: bot.id, threadId: "t-run", triggerSource: "webhook", webhookId: "hook-1" };
    (h.host.webhooks as { list: () => unknown[] }).list = () => [{ id: "hook-1", source: { type: "telephony", allowFullTools: true } }];
    expect(h.confined.ran(run), "the owner's grant lifts the trigger's confinement").toBe(false);
    expect(h.confined.ran({ ...run, confined: "unproven:text-a" })).toBe(true);
    expect(h.confined.setOff({ runs: [{ ...run, confined: "unproven:text-a" }] })).toEqual({ confined: "unproven:text-a" });
  });

  it("whatever draws a card there, Always allow keeps that card and its source, and no wider choice is offered", () => {
    const { confined, threadId, opens } = line("card-rule");
    opens({ unproven: true, unprovenBy: "text-a" }, "Join the meeting.");
    const draw = (url: string) => store.appendMessage(threadId, { role: "bot", kind: "options", card: { title: "Join?", subtitle: url, options: [], requestId: url, allowKey: "wide", meetingRequest: { url }, ownerRule: { tool: "sagax:meeting", scope: { provider: "meet" }, description: "Join meetings" }, ownerRuleFolder: { tool: "x", scope: {}, description: "x" } } } as never).card!;
    const [one, again, two] = [draw("https://meet.example/a"), draw("https://meet.example/a"), draw("https://meet.example/b")];
    expect(one.ownerRule).toMatchObject({ from: "unproven", tool: "sagax:meeting", scope: { source: "text-a" } });
    expect(one).not.toHaveProperty("ownerRuleFolder");
    expect(one).not.toHaveProperty("allowKey");
    expect(again.ownerRule!.scope).toEqual(one.ownerRule!.scope);
    expect(two.ownerRule!.scope).not.toEqual(one.ownerRule!.scope);
    expect(confined.asks(threadId)).toBe(true);
  });

  it("what cannot be read asks", () => {
    const { h, confined, threadId } = line("unread");
    Object.defineProperty(h.host, "store", { get: () => { throw new Error("unread"); } });
    expect(confined.asks(threadId)).toBe(true);
  });
});

describe("what an email's run reaches out with asks the person at Full access too [D-20261226-003]", () => {
  it("though its owner granted that run Full access, there and where it handed its work; never the person's own turn", async () => {
    const h = harness("full");
    h.hooks.push({ id: "hook-1", routineId: h.routine.id, source: { type: "botmail" } });
    const mail = h.wake("hook-1", "mail-1");
    await h.routines.tick();
    const { threadId } = h.listed(mail);
    expect(h.confined(threadId!), "the grant lifts the rest").toBe(false);
    expect(h.confined.reachAsks(threadId!)).toBe(true);
    expect([h.confined.askedBy(threadId!), h.confined.reachSource(threadId!)], "an always given there is an email's").toEqual([null, "email"]);
    // a teammate at work for that run, by the reference the server gave it
    const speakers = h.host.turnSpeakers as Map<string, unknown>;
    speakers.set("teammate", { origin: "peer", routineOwnerAuthorization: { runId: mail } });
    expect(h.confined.reachAsks("teammate")).toBe(true);
    speakers.set("teammate", { origin: "peer", routineOwnerAuthorization: { runId: "gone" } });
    expect(h.confined.reachAsks("teammate"), "a run that is no more says nothing").toBe(false);
    const own = store.createTask(bot.id, "Chat", false)!.threadId;
    expect(h.confined.reachAsks(own)).toBe(false);
  });

  it("whose trigger's owner gave it the bot's usual tools: at once, as they said; what cannot be read asks", async () => {
    const h = harness("full");
    (h.hooks as Array<{ id: string; source?: unknown }>).push({ id: "hook-1", source: { type: "botmail", allowFullTools: true } });
    const mail = h.wake("hook-1", "mail-1");
    await h.routines.tick();
    const { threadId } = h.listed(mail);
    expect(h.confined.reachAsks(threadId!)).toBe(false);
    (h.hooks[0] as { source?: unknown }).source = { type: "botmail" };
    expect(h.confined.reachAsks(threadId!)).toBe(true);
    (h.hooks[0] as { source?: unknown }).source = { type: "botmail", allowFullTools: true };
    h.host.turnSpeakers = { get: () => { throw new Error("unreadable"); } };
    expect(h.confined.reachAsks(threadId!)).toBe(true);
  });
});

it("an always kept on an event's card is that kind's: never an email's, nor another kind's [D-20261226-006]", async () => {
  const h = harness();
  h.hooks.push({ id: "hook-1", source: { type: "github" } });
  h.wake("hook-1", "issue-1");
  await h.routines.tick();
  const { threadId } = h.routines.listRuns().find((run) => run.webhookId === "hook-1")!;
  expect(h.confined(threadId!)).toBe(true);
  expect(h.confined.askedBy(threadId!)).toBe("event:github");
  // its turn is over, its card waits: what answers it is still that kind's
  h.draws(threadId!, "File it?", true);
  h.ends(threadId!);
  expect(h.confined(threadId!)).toBe(true);
  expect(h.confined.askedBy(threadId!)).toBe("event:github");
  const other = harness();
  const mail = other.wake(`mail-tag:${other.routine.id}`, "mail-1");
  await other.routines.tick();
  expect(other.confined.askedBy(other.listed(mail).threadId!)).toBe("email");
});

describe("the kind of event that work is attributed to [D-20261226-006]", () => {
  const UNKNOWN = (threadId: string) => `event:unknown:${threadId}`;

  it("a trigger that is gone is none: its card is never an email's, and what is kept there answers there only", async () => {
    const h = harness();
    h.hooks.push({ id: "hook-1", source: { type: "github" } });
    const issue = h.wake("hook-1", "issue-1");
    await h.routines.tick();
    const { threadId } = h.listed(issue);
    h.hooks.length = 0;
    expect(h.confined(threadId!)).toBe(true);
    expect(h.confined.askedBy(threadId!)).toBe(UNKNOWN(threadId!));
  });

  it("a card of an issue answered after an email came to the same conversation is of both kinds, until she opens a new request there", async () => {
    const h = harness();
    h.hooks.push({ id: "hook-1", source: { type: "github" } });
    const issue = h.wake("hook-1", "issue-1");
    await h.routines.tick();
    const threadId = h.listed(issue).threadId!;
    h.draws(threadId, "Close the issue?", true);
    h.ends(threadId);
    h.later();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    expect(h.listed(mail).threadId).toBe(threadId);
    expect(h.confined.askedBy(threadId), "the email's run is at work").toBe("email");
    h.says(threadId, "Read.");
    h.ends(threadId);
    expect(h.confined(threadId), "the issue's card waits").toBe(true);
    expect(h.confined.askedBy(threadId)).toBe("event:botmail+github");
    h.cancels(threadId);
    h.later();
    h.sends(threadId, undefined, "What else?", true);
    expect(h.confined(threadId)).toBe(false);
    h.says(threadId, "Nothing.");
    h.ends(threadId);
    h.later();
    const again = h.wake(`mail-tag:${h.routine.id}`, "mail-2");
    await h.routines.tick();
    h.draws(h.listed(again).threadId!, "File it?", true);
    h.ends(threadId);
    expect(h.confined.askedBy(threadId), "the issue is over").toBe("email");
  });

  it("work handed on keeps the kind of the run that handed it, its owner's grant or not", async () => {
    const h = harness("full");
    h.hooks.push({ id: "hook-1", routineId: h.routine.id, source: { type: "github" } });
    const issue = h.wake("hook-1", "issue-1");
    await h.routines.tick();
    const { threadId } = h.listed(issue);
    expect(h.confined(threadId!), "the grant lifts the rest").toBe(false);
    expect(h.confined.reachSource(threadId!)).toBe("event:github");
    const teammate = store.createTask(bot.id, "Teammate", false)!.threadId;
    (h.host.turnSpeakers as Map<string, unknown>).set(teammate, { origin: "peer", routineOwnerAuthorization: { runId: issue } });
    expect(h.confined.reachAsks(teammate)).toBe(true);
    expect(h.confined.reachSource(teammate)).toBe("event:github");
  });

  it("a new conversation and a parallel task keep their source", async () => {
    const h = harness();
    h.hooks.push({ id: "hook-1", source: { type: "calendar" } });
    const event = h.wake("hook-1", "event-1");
    await h.routines.tick();
    const { threadId, startedAt } = h.listed(event);
    const opened = store.createTask(bot.id, "Look into it", false, undefined, { botId: bot.id, name: "Nimbus", at: startedAt!, confined: true })!.threadId;
    expect(h.confined(opened)).toBe(true);
    expect(h.confined.askedBy(opened)).toBe(UNKNOWN(opened));
    const parallel = store.createTask(bot.id, "Beside", false)!;
    store.setTaskParallelOf(bot.id, parallel.threadId, { threadId: threadId!, messageId: "m", at: startedAt!, confined: true });
    expect(h.confined.askedBy(parallel.threadId)).toBe("event:calendar");
    const target = store.createBot({ name: "Atlas" });
    const ask = createBotRequestConversation(() => ({ ...h.host, openedThreadOwner: () => undefined }));
    const send = (sourceThreadId: string) => ask({ sourceThreadId, confined: true } as never, bot, target)!;
    const first = send(threadId!);
    expect(h.confined.askedBy(first)).toBe("event:calendar");
    expect(send(threadId!)).toBe(first);
    h.ends(threadId!);
    h.later();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const next = send(h.listed(mail).threadId!);
    expect(next).not.toBe(first);
    expect(h.confined.askedBy(next)).toBe("email");
    expect(h.confined.askedBy(first)).toBe("event:calendar");
    // opened when nothing of that bot was at work: it cannot be told
    const lost = store.createTask(bot.id, "Lost", false, undefined, { botId: bot.id, name: "Nimbus", at: startedAt! - HALF_HOUR, confined: true })!.threadId;
    expect(h.confined.askedBy(lost)).toBe(UNKNOWN(lost));
  });

  it("an older conversation keeps its own scope", async () => {
    const h = harness();
    h.hooks.push({ id: "hook-1", source: { type: "botmail" } });
    const opened = store.createTask(bot.id, "Look into it", false, undefined, { botId: bot.id, name: "Nimbus", at: 1, confined: true })!.threadId;
    expect(h.confined.askedBy(opened)).toBe(UNKNOWN(opened));
    h.hooks.push({ id: "hook-2", source: { type: "slack" } });
    expect(h.confined.askedBy(opened)).toBe(UNKNOWN(opened));
  });
});
