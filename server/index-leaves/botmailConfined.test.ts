// The rule of server/index-leaves/botmailConfined.ts: a conversation is confined while a run a confined trigger
// started (an email, a phone message) is at work or waiting on it, or while a card drawn or rewritten there
// meanwhile still waits for its answer.
// Composed of the real pieces: the routine queue (RoutineManager), the rule that joins a run to its routine's
// conversation (continuedConversation, wired as readiness-deps.ts wires it), the store and the mark it sets on every
// message it writes, the card readers (awaitsPerson and its two readers, the rewrite of a card in place), the
// owner's grant (routineOwnerAuthorizationFor) and the refusal of the secret routes.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { isPersistentQuestionCard } from "../../shared/ask-question.ts";
import { BOTMAIL_CONFINED_PEER_REFUSED, BOTMAIL_CONFINED_SECRET_REFUSED } from "../mail/bot-inbound-mail.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { routineOwnerAuthorization } from "../routines/routine-authorization.ts";
import { continuedConversation } from "../routines/routine-same-conversation.ts";
import { RoutineManager, type RoutineManagerOptions, type RoutineRun } from "../routines/routines.ts";
import { Store } from "../store.ts";
import { replacedAskCard } from "../widgets/ask-choice-keys.ts";
import { createAwaitsPerson } from "./awaitsPerson.ts";
import { createBotmailConfined } from "./botmailConfined.ts";
import { createOpenApprovalCard } from "./openApprovalCard.ts";
import { createOpenQuestionCard } from "./openQuestionCard.ts";
import { createRoutineOwnerAuthorizationFor } from "./routineOwnerAuthorizationFor.ts";

const OWNER = "ada@example.com";
const dirs: string[] = [];
const newStore = () => new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" }), undefined as never, undefined as never, () => "en");
let store = newStore();
const bot = store.createBot({ name: "Nimbus" });
let conversations = 0;
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
afterAll(() => { closeMessageDb(); });

type Confined = ((threadId: string) => boolean) & { mark: Store["confinedCardMark"] };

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
  // what a turn's own preparation reads, before its start is accepted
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
    webhooks: { list: () => hooks }, turnSpeakers: new Map(), effectiveBotOwner: () => OWNER, routineOwnerAuthorization,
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
  const wire = () => { store.confinedCardMark = confined.mark; };
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now, emit: () => {}, botState: () => "ready", goalState: () => "busy",
    createTask: () => { const threadId = `${prefix}-${++task}`; tasks.add(threadId); return { threadId }; },
    createGoalTask: () => null,
    startTurn: async (_botId, threadId) => { atStart.push(confined(threadId)); busy.add(threadId); },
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
    /** A turn the person types there is under way. */
    types: (threadId: string) => { busy.add(threadId); event(threadId, "turn.started"); },
    says: (threadId: string, text: string) => event(threadId, "item.completed", { itemType: "assistant_text", text }),
    toolStep: (threadId: string) => {
      const itemId = `step-${++step}`;
      event(threadId, "item.started", { itemType: "tool", itemId, title: "read_file" });
      event(threadId, "item.completed", { itemType: "tool", itemId, output: "ok" });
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
    /** The person answers the open card (`id`: that one), or cancels it. */
    answers: (threadId: string, id?: string) => {
      const row = id ? cardRows(threadId).find((message) => message.id === id)! : openRow(threadId);
      store.patchMessage(threadId, row.id, { card: { ...row.card!, answered: "Approve" } });
    },
    cancels: (threadId: string) => {
      const row = openRow(threadId);
      store.patchMessage(threadId, row.id, { card: { ...row.card!, answered: "unavailable", dismissed: true } });
    },
    card: (threadId: string, id: string) => cardRows(threadId).find((message) => message.id === id)!.card!,
    marks: (threadId: string) => cardRows(threadId).map((message) => message.card?.confinedTurn === true),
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
    store.confinedCardMark = (_threadId, message) => message;
    h.draws(threadId, "File this message?");
    store.confinedCardMark = h.confined.mark;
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
  it("confines the answer to a card the email's turn drew, whatever became of its run", async () => {
    const { h, person, mail, threadId, own } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.says(threadId, "One question before I file this.");
    const card = h.draws(threadId, "File this message?");
    h.ends(threadId);
    expect(h.marks(threadId), "the person's card was left as it was; the email's turn's card is marked").toEqual([false, true]);
    expect(h.turn(threadId)).toEqual(CONFINED);
    // the person answers their own card first: that turn is still confined
    h.answers(threadId, own);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the email's card still waits").toEqual(CONFINED);
    h.says(threadId, "Noted.");
    h.ends(threadId);
    // no run is left at work there: the card alone holds the conversation
    await h.routines.cancelRun(mail, "stopped");
    await h.routines.cancelRun(person, "stopped");
    expect(h.active(threadId)).toEqual([]);
    expect(h.turn(threadId), "no run left, the card of a confined turn still waits").toEqual(CONFINED);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "a turn the person types there").toEqual(CONFINED);
    h.answers(threadId, card.id);
    expect(h.turn(threadId), "answered: lifted at once").toMatchObject(FREE);
  });

  it("lifts as soon as the card is cancelled", async () => {
    const { h, person, mail, threadId, own } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.draws(threadId, "File this message?");
    h.ends(threadId);
    h.answers(threadId, own);
    await h.routines.cancelRun(mail, "stopped");
    await h.routines.cancelRun(person, "stopped");
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.cancels(threadId);
    expect(h.turn(threadId)).toMatchObject(FREE);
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
    h.draws(threadId, "File this message?", true);
    h.says(threadId, "Asked.");
    h.ends(threadId);
    expect(h.listed(mail).status, "a card raised with wait false holds no run").toBe("completed");
    expect(h.marks(threadId)).toEqual([true, true]);
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.answers(threadId, inserted.id);
    expect(h.turn(threadId), "one of the two still waits").toEqual(CONFINED);
    h.answers(threadId);
    expect(h.turn(threadId)).toMatchObject(FREE);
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
    h.answers(threadId, own);
    expect(h.card(threadId, own).confinedTurn, "an answered card keeps what it was").toBe(true);
    expect(h.turn(threadId), "answered: lifted at once").toMatchObject(FREE);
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
    h.turnStarted(threadId);
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.answers(threadId, card.id);
    expect(h.turn(threadId)).toMatchObject(FREE);
  });

  it("holds through the sweep alone, and through a second card drawn while that work is out", async () => {
    const { h, mail, own, threadId, card } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.says(threadId, "Asked a teammate.");
    h.handsOut(threadId, true);
    h.ends(threadId);
    // the person answers the email's card while the owner's work is out; that turn asks again
    h.answers(threadId, card);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the answer's turn").toEqual(CONFINED);
    h.says(threadId, "One more question.");
    const second = h.draws(threadId, "Under which client?");
    h.ends(threadId);
    h.handsOut(threadId, false);
    await h.routines.tick();
    expect(h.card(threadId, second.id).confinedTurn).toBe(true);
    expect(h.turn(threadId), "the work came back and the sweep ran; the second card waits").toEqual(CONFINED);
    for (const id of [own, mail]) await h.routines.cancelRun(id, "stopped");
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the answer to the second card is still to come").toEqual(CONFINED);
    h.answers(threadId, second.id);
    expect(h.turn(threadId)).toMatchObject(FREE);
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
    h.answers(threadId, card);
    expect(h.turn(threadId)).toMatchObject(FREE);
  });
});

const HALF_HOUR = 30 * 60_000;

describe("a run stays listed while a card waits on its conversation, as a run alone there does", () => {
  /** The email's turn asks by a card that holds its run, and ends. */
  const mailAsks = (h: ReturnType<typeof harness>, threadId: string) => {
    h.turnStarted(threadId);
    h.says(threadId, "One question before I file this.");
    const card = h.draws(threadId, "File this message?");
    h.ends(threadId);
    return card.id;
  };

  it("one run: the answer to its card, however late, is a turn of that run", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    const card = mailAsks(h, threadId);
    h.later(HALF_HOUR + 10 * 60_000);
    await h.routines.tick();
    expect(h.listed(mail).status).toBe("waiting");
    h.answers(threadId, card);
    expect(h.turn(threadId), "while the answer's turn is prepared").toEqual(CONFINED);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the answer's turn").toEqual(CONFINED);
  });

  it("beside the person's waiting run: the same, when the answer comes after more than thirty minutes", async () => {
    const { h, person, mail, threadId, own } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    h.later(10 * 60_000);
    await h.routines.tick();
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.later(HALF_HOUR);
    await h.routines.tick();
    expect(h.listed(mail), "its card waits: the run waits with it, it is not lost").toMatchObject({ status: "waiting" });
    expect(h.listed(mail).error).toBeUndefined();
    expect(h.active(threadId)).toEqual([person, mail].sort());
    h.answers(threadId, card);
    expect(h.turn(threadId), "while the answer's turn is prepared").toEqual(CONFINED);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the answer's turn").toEqual(CONFINED);
    h.says(threadId, "Filed.");
    h.ends(threadId);
    expect(h.listed(person), "the person's own card, drawn before the email, still waits").toMatchObject({ status: "waiting" });
    // no card of a confined turn waits and nothing works there any more: the email's run ends after the usual time
    h.later(HALF_HOUR - 60_000);
    await h.routines.tick();
    expect(h.turn(threadId)).toEqual(CONFINED);
    h.later(2 * 60_000);
    await h.routines.tick();
    expect(h.listed(mail).status).toBe("failed");
    expect(h.active(threadId)).toEqual([person]);
    h.answers(threadId, own);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the person's answer to their own card: no confined run, no card of a confined turn").toMatchObject(FREE);
  });

  it("is still listed when the queue passes between the answer to the last card and the answer's turn", async () => {
    const { h, person, mail, threadId, own } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    h.later(HALF_HOUR + 60_000);
    await h.routines.tick();
    // the cards wait a long time, a pass of the queue now and then; a turn the person types is under way for part of it
    h.later(HALF_HOUR - 60_000);
    await h.routines.tick();
    h.types(threadId);
    h.later(HALF_HOUR - 60_000);
    await h.routines.tick();
    h.later(2 * 60_000);
    await h.routines.tick();
    h.ends(threadId);
    h.later(HALF_HOUR - 60_000);
    h.answers(threadId, own);
    h.answers(threadId, card);
    await h.routines.tick();
    expect(h.active(threadId), "both cards answered, the turn of the answer not started yet").toEqual([person, mail].sort());
    expect(h.turn(threadId), "while the answer's turn is prepared").toEqual(CONFINED);
  });

  it("stays through a stop of the server while it waits with the card", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    const card = mailAsks(h, threadId);
    h.later(HALF_HOUR + 60_000);
    await h.routines.tick();
    await h.stops();
    h.back();
    expect(h.active(threadId)).toEqual([person, mail].sort());
    h.later(HALF_HOUR + 60_000);
    await h.routines.tick();
    h.answers(threadId, card);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the answer's turn, after the stop").toEqual(CONFINED);
  });

  it("beside the owner's own run whose teammates' work came back: no grant for the late answer's turn", async () => {
    const { h, own, mail, threadId } = await ownerRunThenMailRun(true);
    const card = mailAsks(h, threadId);
    h.handsOut(threadId, false);
    h.turnStarted(threadId);
    h.says(threadId, "The teammate's result.");
    h.ends(threadId);
    await h.routines.tick();
    h.later(HALF_HOUR + 10 * 60_000);
    await h.routines.tick();
    expect(h.active(threadId)).toEqual([own, mail].sort());
    h.answers(threadId, card);
    expect(h.turn(threadId), "while the answer's turn is prepared").toEqual(CONFINED);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the answer's turn").toEqual(CONFINED);
  });

  it("a failure that names no run ends no run of a shared conversation while a card waits there", async () => {
    const { h, mail, own, threadId, card } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.says(threadId, "Asked a teammate.");
    h.handsOut(threadId, true);
    h.ends(threadId);
    h.handsOut(threadId, false);
    h.turnStarted(threadId);
    h.routines.failThread(threadId, "The engine stopped");
    expect(h.active(threadId)).toEqual([mail, own].sort());
    expect(h.listed(mail)).toMatchObject({ status: "waiting" });
    h.answers(threadId, card);
    expect(h.turn(threadId), "while the answer's turn is prepared").toEqual(CONFINED);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the answer's turn").toEqual(CONFINED);
  });

  it("a turn that fails beside a run waiting on its card ends neither", async () => {
    const { h, mail, own, threadId, card } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.breaks(threadId);
    expect(h.active(threadId)).toEqual([mail, own].sort());
    expect(h.listed(mail)).toMatchObject({ status: "waiting" });
    h.later(HALF_HOUR + 10 * 60_000);
    await h.routines.tick();
    h.answers(threadId, card);
    expect(h.turn(threadId), "while the answer's turn is prepared").toEqual(CONFINED);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "during the answer's turn").toEqual(CONFINED);
  });

  it("a failure on a conversation one run has still fails that run", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    mailAsks(h, threadId);
    h.turnStarted(threadId);
    h.breaks(threadId);
    expect(h.listed(mail).status).toBe("failed");
  });

  it("work another run handed out, come back with no turn, does not end the run a card holds", async () => {
    const { h, mail, own, threadId, card } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.says(threadId, "Asked a teammate.");
    h.handsOut(threadId, true);
    h.ends(threadId);
    h.handsOut(threadId, false);
    await h.routines.tick();
    expect(h.listed(mail), "the card still holds it").toMatchObject({ status: "waiting" });
    expect(h.active(threadId)).toEqual([mail, own].sort());
    h.answers(threadId, card);
    h.turnStarted(threadId);
    expect(h.turn(threadId), "the answer's turn").toEqual(CONFINED);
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
    h.answers(threadId, card.id);
    expect(h.turn(threadId)).toMatchObject(FREE);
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
    } finally { store.messagesFor = read; }
    expect(h.confined(threadId)).toBe(false);
  });
});

describe("what the person is told", () => {
  it("says in the one refusal what holds the conversation and how to lift it", () => {
    for (const refusal of [BOTMAIL_CONFINED_SECRET_REFUSED, BOTMAIL_CONFINED_PEER_REFUSED]) {
      expect(refusal).toMatch(/^This conversation is confined while a run woken by an email or a phone message works in it, or while a card drawn meanwhile waits for an answer: /);
      expect(refusal).toMatch(/It lifts as soon as that run has ended and that card is answered or cancelled/);
      expect(refusal).not.toMatch(/[–—]/);
    }
    expect(BOTMAIL_CONFINED_SECRET_REFUSED).toMatch(/no saved login, API key or secret can be used or asked for/);
  });
});
