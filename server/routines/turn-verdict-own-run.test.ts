// Every turn is judged on the run it was started for. A routine that keeps one conversation can have two runs at work
// there: a run that waits (on the person, on teammates) leaves the conversation free, and the next event's run joins it.
// This composes the real pieces: the routine queue (RoutineManager), the rule that joins a run to its routine's
// conversation (continuedConversation, as readiness-deps.ts wires it), the confinement verdict (botmailConfined), the
// owner's grant (routineOwnerAuthorizationFor) and the hand-off opener (openerForHandoff).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createAwaitsPerson } from "../index-leaves/awaitsPerson.ts";
import { createBotmailConfined, runHandingOn } from "../index-leaves/botmailConfined.ts";
import { openerForHandoff } from "../index-leaves/handoffOpener.ts";
import { createRoutineOwnerAuthorizationFor } from "../index-leaves/routineOwnerAuthorizationFor.ts";
import { routineOwnerAuthorization } from "./routine-authorization.ts";
import { continuedConversation } from "./routine-same-conversation.ts";
import { RoutineManager, type RoutineManagerOptions, type RoutineRun } from "./routines.ts";
import { heldOver, runRecorded, TurnRuns, waitIsAnothers } from "./turn-run.ts";

const OWNER = "ada@example.com";
const BOT = { id: "bot-1", modelSelection: {} };
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function harness(level: "auto" | "full" = "auto") {
  const dir = mkdtempSync(join(tmpdir(), "sagax-turn-verdict-"));
  dirs.push(dir);
  let now = Date.parse("2026-12-21T15:00:00Z");
  let task = 0;
  const tasks = new Set<string>();
  const busy = new Set<string>();
  const asking = new Set<string>();
  // the card open on a conversation (which one, not only its words) and the conversations whose handed-out work is out
  const cards = new Map<string, string>();
  const handedOut = new Set<string>();
  let card = 0;
  let refusal = "";
  const hooks: Array<{ id: string; routineId?: string; source?: { type: string } }> = [];
  const atStart: Array<{ runId: string | undefined; confined: boolean }> = [];
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now, emit: () => {}, botState: () => "ready", goalState: () => "busy",
    createTask: () => { const threadId = `task-${++task}`; tasks.add(threadId); return { threadId }; },
    createGoalTask: () => null,
    startTurn: async (_botId, threadId, _prompt, _runOn, _source, _onError, run) => {
      if (refusal) throw new Error(refusal);
      // what the turn's own preparation reads, before the start is accepted
      atStart.push({ runId: run?.id, confined: confined(threadId) });
      busy.add(threadId);
    },
    startGoal: async () => {}, interruptTurn: async () => {}, interruptGoal: async () => {},
    // the rule of readiness-deps.ts: a routine that keeps one conversation continues its previous run's
    joinConversation: (run) => run.sameConversation
      ? continuedConversation(routines.listRuns(), run, (threadId) => tasks.has(threadId))
      : null,
    threadBusy: (_botId, threadId) => busy.has(threadId),
    awaitsPerson: (threadId) => asking.has(threadId) ? "Waiting for an answer" : null,
    waitId: (threadId) => (asking.has(threadId) && cards.get(threadId)) || "",
    hasPendingDelegations: (threadId) => handedOut.has(threadId),
  };
  const routines = new RoutineManager(options);
  // The host's own read (server/index.ts): the first run listed at work on the conversation.
  const activeRoutineRunForThread = (threadId: string): RoutineRun | null => {
    const run = routines.runForThread(threadId);
    return run && ["running", "waiting"].includes(run.status) ? run : null;
  };
  const host: Record<string, unknown> = {
    routines, activeRoutineRunForThread,
    botForThread: () => BOT, approvalModeFor: () => level, orgDeniesFull: () => false, supportsApprovalMode: () => true,
    webhooks: { list: () => hooks },
    turnSpeakers: new Map(), store: { bot: () => BOT }, effectiveBotOwner: () => OWNER, routineOwnerAuthorization,
  };
  const authorization = createRoutineOwnerAuthorizationFor(() => host) as (bot: typeof BOT, threadId: string, run?: RoutineRun) => { runId: string } | null;
  host.routineOwnerAuthorizationFor = authorization;
  const confined = createBotmailConfined(() => host) as (threadId: string) => boolean;
  const routine = routines.create({
    name: "Inbox digest", prompt: "Read what is new", botId: BOT.id, sameConversation: true,
    schedule: { type: "interval", everyMinutes: 24 * 60, anchorAt: now + 12 * 3_600_000 },
  });
  const event = (threadId: string, type: string, more: Record<string, unknown> = {}) =>
    routines.handleRuntimeEvent({ eventId: type, provider: "fake", threadId, createdAt: new Date(now).toISOString(), type, ok: true, ...more } as never);
  let step = 0;
  const listed = (id: string) => routines.listRuns().find((run) => run.id === id)!;
  return {
    routines, routine, hooks, atStart, confined, authorization, activeRoutineRunForThread, listed,
    later: () => { now += 60_000; },
    refuseStarts: (message: string) => { refusal = message; },
    /** The turn under way on the conversation ends; `waits`: it asked the person something first. */
    endTurn: (threadId: string, waits: boolean) => {
      if (waits) asking.add(threadId); else asking.delete(threadId);
      if (waits && !cards.has(threadId)) cards.set(threadId, `card-${++card}`);
      if (!waits) cards.delete(threadId);
      busy.delete(threadId);
      event(threadId, "turn.completed");
    },
    turnStarted: (threadId: string) => event(threadId, "turn.started"),
    /** The turn under way draws a card of its own, with the same words as any card already open there. */
    drawsCard: (threadId: string) => { asking.add(threadId); cards.set(threadId, `card-${++card}`); },
    /** The turn under way opens a request (a question, an approval) that is still open when it ends. */
    opensRequest: (threadId: string, requestId: string) => event(threadId, "request.opened", { requestId, requestType: "question", summary: "Go on?" }),
    /** The turn under way hands work out to teammates, or that work came back. */
    handsOut: (threadId: string, out: boolean) => { if (out) handedOut.add(threadId); else handedOut.delete(threadId); },
    /** The turn under way runs one tool step to its end. */
    toolStep: (threadId: string) => {
      const itemId = `step-${++step}`;
      event(threadId, "item.started", { itemType: "tool", itemId, title: "read_file" });
      event(threadId, "item.completed", { itemType: "tool", itemId, output: "ok" });
    },
    /** The turn under way says its final words. */
    says: (threadId: string, text: string) => event(threadId, "item.completed", { itemType: "assistant_text", text }),
    /** The queue's own next start (one more turn of a run) has been sent. */
    queueStarts: () => new Promise<void>((resolve) => { setTimeout(resolve, 5); }),
    opener: (threadId: string) => openerForHandoff({ botId: BOT.id, threadId } as never, threadId, {
      activeRoutineRunForThread: (id) => runHandingOn(routines, id, () => activeRoutineRunForThread(id)),
      cloudGuestDriven: () => false, threadPersonKey: () => undefined,
    }),
    /** An event of the routine arrives, as the host queues it. `webhookId` not listed: a tagged email. */
    wake: (webhookId: string, deliveryId: string) => routines.enqueueWebhook({
      webhookId, webhookName: routine.name, prompt: "An event arrived", botId: BOT.id, runOn: "maus",
      deliveryId, receivedAt: now, routineId: routine.id,
    }).id,
  };
}

/** A run the person started waits for their answer; an email then wakes the same routine, on the same conversation. */
async function personRunThenMailRun(level: "auto" | "full" = "auto") {
  const h = harness(level);
  const person = h.routines.runNow(h.routine.id, undefined, "person")!;
  await h.routines.tick();
  const threadId = h.listed(person.id).threadId!;
  h.turnStarted(threadId);
  expect(h.confined(threadId), "one run, the person's: not confined").toBe(false);
  h.endTurn(threadId, true);
  expect(h.listed(person.id).status).toBe("waiting");
  expect(h.confined(threadId), "one run, waiting: not confined").toBe(false);
  h.later();
  const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
  await h.routines.tick();
  return { h, person: person.id, mail, threadId };
}

describe("a turn is judged on the run it was started for", () => {
  it("joins the event's run to the conversation its routine's waiting run left free", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    expect(h.listed(mail)).toMatchObject({ status: "running", threadId });
    expect(h.listed(person)).toMatchObject({ status: "waiting", threadId });
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([person, mail]);
    expect(h.activeRoutineRunForThread(threadId)?.id, "the first run listed there is the older one").toBe(person);
  });

  it("confines the turn an email started, whatever older run waits on its conversation", async () => {
    const { h, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    expect(h.routines.turnRunForThread(threadId)?.id).toBe(mail);
    expect(h.confined(threadId)).toBe(true);
    expect(h.atStart.at(-1), "while the turn is prepared, before its start is accepted").toEqual({ runId: mail, confined: true });
  });

  it("confines a turn whose run is not known as soon as one run at work there is confined", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.turnStarted(threadId);
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([person, mail]);
    expect(h.routines.turnRunForThread(threadId), "a second turn: its run is not known").toBeNull();
    expect(h.confined(threadId)).toBe(true);
  });

  it("judges the conversation on the run left at work once the other has ended", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    expect(h.confined(threadId)).toBe(true);
    await h.routines.cancelRun(mail, "stopped");
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([person]);
    expect(h.routines.turnRunForThread(threadId), "a run that ended is never the turn's run").toBeNull();
    expect(h.confined(threadId)).toBe(false);
  });

  it("changes nothing for a conversation with one run", async () => {
    const h = harness();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    const threadId = h.listed(mail).threadId!;
    expect(h.atStart).toEqual([{ runId: mail, confined: true }]);
    h.turnStarted(threadId);
    expect(h.confined(threadId), "its turn under way").toBe(true);
    h.endTurn(threadId, true);
    expect(h.confined(threadId), "waiting, no turn known").toBe(true);
    h.endTurn(threadId, false);
    expect(h.confined(threadId), "ended").toBe(false);
  });

  it("gives the owner's grant to the run the turn was started for, and none when several runs are at work and none is known", async () => {
    const h = harness("full");
    h.hooks.push({ id: "hook-1", routineId: h.routine.id, source: { type: "botmail" } });
    const own = h.wake("hook-1", "delivery-1");
    await h.routines.tick();
    const threadId = h.listed(own).threadId!;
    h.turnStarted(threadId);
    expect(h.authorization(BOT, threadId)?.runId, "one run, the owner's own trigger at the bot's full level").toBe(own);
    expect(h.confined(threadId)).toBe(false);
    h.endTurn(threadId, true);
    expect(h.authorization(BOT, threadId)?.runId, "one run, waiting").toBe(own);
    expect(h.confined(threadId)).toBe(false);
    h.later();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    h.turnStarted(threadId);
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([own, mail]);
    expect(h.routines.turnRunForThread(threadId)?.id).toBe(mail);
    expect(h.authorization(BOT, threadId), "the email's turn has no grant of its own").toBeNull();
    expect(h.confined(threadId)).toBe(true);
    h.turnStarted(threadId);
    expect(h.authorization(BOT, threadId), "two runs at work and the turn's run is not known").toBeNull();
    expect(h.authorization(BOT, threadId, h.listed(own))?.runId, "a caller that names the run").toBe(own);
    expect(h.confined(threadId)).toBe(true);
  });

  it("hands work on as the event's run, never as the older run of the conversation", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    const opener = () => h.opener(threadId);
    h.turnStarted(threadId);
    expect(opener()).toMatchObject({ requester: { runId: mail }, origin: { kind: "outside", source: "webhook" } });
    h.turnStarted(threadId);
    expect(opener(), "no run known: the outside one").toMatchObject({ requester: { runId: mail }, origin: { kind: "outside" } });
    await h.routines.cancelRun(mail, "stopped");
    expect(opener(), "one run left").toMatchObject({ requester: { runId: person }, origin: { kind: "routine" } });
  });
});

/** An email's run waits on its conversation; the owner's own trigger, at the bot's full level, then starts a run there. */
async function mailRunThenOwnerRun() {
  const h = harness("full");
  h.hooks.push({ id: "hook-1", routineId: h.routine.id, source: { type: "botmail" } });
  const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
  await h.routines.tick();
  const threadId = h.listed(mail).threadId!;
  h.turnStarted(threadId);
  h.endTurn(threadId, true);
  expect(h.listed(mail).status).toBe("waiting");
  h.later();
  const own = h.wake("hook-1", "delivery-1");
  await h.routines.tick();
  expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([mail, own]);
  return { h, mail, own, threadId };
}

describe("the careful answer reads every run at work, in either order", () => {
  it("confines a turn whose run is not known when the confined run is the older one", async () => {
    const { h, mail, own, threadId } = await mailRunThenOwnerRun();
    expect(h.atStart.at(-1), "while the newer run's turn is prepared").toEqual({ runId: own, confined: true });
    h.turnStarted(threadId);
    expect(h.routines.turnRunForThread(threadId)?.id).toBe(own);
    expect(h.confined(threadId), "the owner's own turn, known as such").toBe(false);
    h.turnStarted(threadId);
    expect(h.routines.turnRunForThread(threadId), "a second turn: its run is not known").toBeNull();
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([mail, own]);
    expect(h.confined(threadId), "the older run is confined, the newer is not").toBe(true);
    expect(h.authorization(BOT, threadId)).toBeNull();
    expect(h.opener(threadId)).toMatchObject({ requester: { runId: mail }, origin: { kind: "outside" } });
  });
});

describe("the one more turn the queue starts for a run whose turn ended without its final message", () => {
  it("is the turn of the run whose turn ended: an email's run stays confined beside an older run", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.toolStep(threadId);
    // the older run's card was settled meanwhile; the email's turn ends on tool steps, no final words
    h.endTurn(threadId, false);
    await h.queueStarts();
    expect(h.atStart.at(-1), "one more turn, started for the email's run").toEqual({ runId: mail, confined: true });
    h.turnStarted(threadId);
    expect(h.routines.turnRunForThread(threadId)?.id).toBe(mail);
    expect(h.confined(threadId), "during the one more turn").toBe(true);
    expect(h.authorization(BOT, threadId)).toBeNull();
    expect(h.opener(threadId)).toMatchObject({ requester: { runId: mail }, origin: { kind: "outside", source: "webhook" } });
    expect(h.listed(person), "the older run is left as it was").toMatchObject({ status: "waiting" });
    expect(h.listed(mail)).toMatchObject({ status: "running", finalMessageContinued: true });
    expect(h.listed(person).finalMessageContinued).toBeUndefined();
  });

  it("is confined when the turn that ended was not known as a run's and one run at work there is confined", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.turnStarted(threadId);
    expect(h.routines.turnRunForThread(threadId), "a second turn: its run is not known").toBeNull();
    h.toolStep(threadId);
    h.endTurn(threadId, false);
    await h.queueStarts();
    expect(h.atStart.at(-1), "one more turn, prepared confined").toMatchObject({ confined: true });
    h.turnStarted(threadId);
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([person, mail]);
    expect(h.routines.turnRunForThread(threadId), "the one more turn is not known as a run's either").toBeNull();
    expect(h.confined(threadId), "during the one more turn").toBe(true);
    expect(h.authorization(BOT, threadId)).toBeNull();
    expect(h.opener(threadId)).toMatchObject({ requester: { runId: mail }, origin: { kind: "outside" } });
  });

  it("keeps what the owner's own run may do, beside an older confined run", async () => {
    const { h, mail, own, threadId } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.toolStep(threadId);
    h.endTurn(threadId, false);
    await h.queueStarts();
    expect(h.atStart.at(-1)?.runId, "one more turn, started for the owner's run").toBe(own);
    h.turnStarted(threadId);
    expect(h.routines.turnRunForThread(threadId)?.id, "known as the owner's run").toBe(own);
    expect(h.confined(threadId)).toBe(false);
    expect(h.authorization(BOT, threadId)?.runId).toBe(own);
    expect(h.listed(mail)).toMatchObject({ status: "waiting" });
  });
});

describe("what a turn does is recorded on the run it was started for", () => {
  it("ends the email's run with its own turn and leaves the older run waiting on its card", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    expect(h.listed(person).status, "another run's turn does not resume it").toBe("waiting");
    h.says(threadId, "Two new messages, nothing to do.");
    // the older run's card is still open when the email's turn ends
    h.endTurn(threadId, true);
    expect(h.listed(mail).status).toBe("completed");
    expect(h.listed(person)).toMatchObject({ status: "waiting" });
    expect(h.listed(person).output).toBeUndefined();
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([person]);
    expect(h.confined(threadId), "the email's run ended with its turn: the owner's next turn is not confined").toBe(false);
  });

  it("fails the run of the turn under way, and ties a card it drew to that run", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.routines.recordRoomCard(threadId, { threadId: "room-1", messageId: "card-1" });
    expect(h.listed(mail).roomCards).toEqual([{ threadId: "room-1", messageId: "card-1" }]);
    expect(h.listed(person).roomCards).toBeUndefined();
    h.routines.failThread(threadId, "The engine stopped");
    expect(h.listed(mail).status).toBe("failed");
    expect(h.listed(person).status).toBe("waiting");
    h.routines.failThread(threadId, "A late word of the start that failed", {}, mail);
    expect(h.listed(person).status, "a named run that has ended fails no other run").toBe("waiting");
  });

  it("records nothing on a run that has ended, even one known as the turn's", () => {
    const ended = { id: "a", threadId: "t", status: "completed" };
    const older = { id: "b", threadId: "t", status: "waiting" };
    const newer = { id: "c", threadId: "t", status: "running" };
    expect(runRecorded([ended, older, newer], "t", "c")).toBe(newer);
    expect(runRecorded([ended, older, newer], "t", "a"), "the oldest at work there").toBe(older);
    expect(runRecorded([ended, older, newer], "t", null)).toBe(older);
    expect(runRecorded([ended], "t", "a")).toBeUndefined();
  });

  it("fails the run whose start was refused, never an older run of the conversation it joins", async () => {
    const h = harness();
    const person = h.routines.runNow(h.routine.id, undefined, "person")!.id;
    await h.routines.tick();
    const threadId = h.listed(person).threadId!;
    h.turnStarted(threadId);
    h.endTurn(threadId, true);
    h.refuseStarts("The engine is not signed in");
    h.later();
    const mail = h.wake(`mail-tag:${h.routine.id}`, "mail-1");
    await h.routines.tick();
    expect(h.listed(mail)).toMatchObject({ status: "failed", threadId });
    expect(h.listed(person).status).toBe("waiting");
  });
});

describe("a wait the turn itself left is its run's, beside a run that already waits", () => {
  it("holds the email's run on the card its turn drew, so the answer's turn is confined as for a run alone", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.toolStep(threadId);
    // same words as the older run's open card: told apart by which card it is
    h.drawsCard(threadId);
    h.endTurn(threadId, true);
    await h.queueStarts();
    expect(h.listed(mail), "it waits on its card, and is sent no turn for a final message meanwhile").toMatchObject({ status: "waiting" });
    expect(h.listed(mail).finalMessageContinued).toBeUndefined();
    expect(h.atStart).toHaveLength(2);
    expect(h.listed(person).status).toBe("waiting");
    expect(h.confined(threadId), "the turn the answer to that card starts").toBe(true);
    // that card is answered; the older run's card is still open
    h.turnStarted(threadId);
    expect(h.confined(threadId)).toBe(true);
    h.says(threadId, "Done as you said.");
    h.endTurn(threadId, true);
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id), "a wait is still open: both hold").toEqual([person, mail]);
    expect(h.confined(threadId)).toBe(true);
    // the last card is answered: nothing waits there any more
    h.turnStarted(threadId);
    h.says(threadId, "All settled.");
    h.endTurn(threadId, false);
    expect(h.listed(person).status).toBe("completed");
    expect(h.listed(mail).status, "its wait is over too: it goes on for its final message, never left waiting").toBe("running");
    await h.queueStarts();
    expect(h.atStart.at(-1), "that turn is confined").toMatchObject({ confined: true });
    h.turnStarted(threadId);
    h.says(threadId, "Nothing else.");
    h.endTurn(threadId, false);
    expect(h.routines.activeRunsForThread(threadId), "no run is left at work on the conversation").toEqual([]);
  });

  it("holds the run on a request its turn opened that is still open at its end", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    h.turnStarted(threadId);
    h.opensRequest(threadId, "request-1");
    expect(h.listed(person).status, "the request is the turn's run's").toBe("waiting");
    h.endTurn(threadId, true);
    expect(h.listed(mail).status).toBe("waiting");
    expect(h.confined(threadId)).toBe(true);
  });

  it("keeps the owner's run waiting on the work it handed out, beside a run that waits on a card", async () => {
    const { h, mail, own, threadId } = await mailRunThenOwnerRun();
    h.turnStarted(threadId);
    h.says(threadId, "Asked a teammate.");
    h.handsOut(threadId, true);
    h.endTurn(threadId, true);
    expect(h.listed(own)).toMatchObject({ status: "waiting", waitingOn: "teammates" });
    h.handsOut(threadId, false);
    await h.routines.tick();
    expect(h.listed(own).status, "settled by that work").toBe("completed");
    expect(h.listed(mail).status).toBe("waiting");
  });

  it("tells the cards open on a conversation apart by which they are, never by their words", () => {
    const messages: Array<{ kind: string; approval?: boolean; card: { requestId: string; subtitle: string; answered?: boolean } }> = [];
    const awaits = createAwaitsPerson(() => ({
      redactSecretsInText: (text: string) => text,
      openQuestionCard: () => messages.findLast((message) => !message.approval && !message.card.answered)?.card,
      openApprovalCard: () => messages.findLast((message) => message.approval && !message.card.answered)?.card,
    })) as ((threadId: string) => string | null) & { cards: (threadId: string) => string };
    expect(awaits.cards("t")).toBe("/");
    messages.push({ kind: "options", card: { requestId: "ask-1", subtitle: "Go on?" } });
    const first = awaits.cards("t");
    messages.push({ kind: "options", card: { requestId: "ask-2", subtitle: "Go on?" } });
    expect(awaits("t"), "the same words").toBe("Waiting for your answer: Go on?");
    expect(awaits.cards("t"), "another card").not.toBe(first);
    const second = awaits.cards("t");
    messages.push({ kind: "options", approval: true, card: { requestId: "approve-1", subtitle: "Run it" } });
    expect(awaits.cards("t"), "an approval card beside an open question").not.toBe(second);
  });

  it("ends a run with its own turn only when another run waits and the turn left nothing of its own", () => {
    const waiting = { id: "a", threadId: "t", status: "waiting" };
    const run = { id: "b", threadId: "t", status: "running" };
    expect(waitIsAnothers([waiting, run], run, false, 0)).toBe(true);
    expect(waitIsAnothers([waiting, run], run, true, 0), "something new waits since the turn started").toBe(false);
    expect(waitIsAnothers([waiting, run], run, false, 1), "a request it opened is still open").toBe(false);
    expect(waitIsAnothers([run], run, false, 0), "no other run waits").toBe(false);
    expect(waitIsAnothers([{ ...waiting, threadId: "u" }, run], run, false, 0), "another conversation's run").toBe(false);
  });

  it("ends the waits held beside the run whose turn ended, back at work first, and no other", () => {
    const run = { id: "a", threadId: "t", status: "running" };
    const held = { id: "b", threadId: "t", status: "waiting" };
    const teammates = { id: "c", threadId: "t", status: "waiting", waitingOn: "teammates" };
    const notHeld = { id: "d", threadId: "t", status: "waiting" };
    const elsewhere = { id: "e", threadId: "u", status: "waiting" };
    expect(heldOver([run, held, teammates, notHeld, elsewhere], run, ["a", "b", "c", "e"])).toEqual([held]);
    expect(held.status).toBe("running");
    expect([teammates.status, notHeld.status, elsewhere.status]).toEqual(["waiting", "waiting", "waiting"]);
  });
});

describe("the run a conversation's turn was started for (TurnRuns)", () => {
  it("tells a turn that left a wait of its own from a turn that found one", async () => {
    let waits = "card-1";
    const turns = new TurnRuns(() => waits);
    await turns.around("t", "run-1", async () => {});
    turns.saw("t", "turn.started");
    expect(turns.saw("t", "turn.completed")).toBe("run-1");
    expect(turns.leftWait, "the same card waits as when it started").toBe(false);
    await turns.around("t", "run-2", async () => {});
    waits = "card-2";
    expect(turns.saw("t", "item.started")).toBe("run-2");
    expect(turns.leftWait).toBe(false);
    turns.saw("t", "turn.completed");
    expect(turns.leftWait, "another card waits at its end").toBe(true);
    expect(turns.saw("t", "turn.completed"), "a turn whose run is not known").toBeNull();
    expect(turns.leftWait).toBe(false);
    turns.holds("t", "run-1");
    turns.holds("t", "run-2");
    expect(turns.released("t")).toEqual(["run-1", "run-2"]);
    expect(turns.released("t"), "told once").toEqual([]);
  });

  it("is known from the accepted start to the turn's end", async () => {
    const turns = new TurnRuns();
    let accept!: () => void;
    const start = turns.around("t", "run-1", () => new Promise<void>((resolve) => { accept = resolve; }));
    expect(turns.runId("t"), "the start is still out").toBeNull();
    accept();
    await start;
    expect(turns.saw("t", "turn.started"), "each event names the run of its turn").toBe("run-1");
    expect(turns.saw("t", "item.started")).toBe("run-1");
    expect(turns.runId("t")).toBe("run-1");
    expect(turns.saw("t", "turn.completed"), "the turn's end is still that run's").toBe("run-1");
    expect(turns.runId("t")).toBeNull();
    expect(turns.saw("t", "item.completed"), "nothing known after the end").toBeNull();
  });

  it("names the run for the turn a start still out began, and for nothing else until the start is accepted", async () => {
    const turns = new TurnRuns();
    let accept!: () => void;
    const start = turns.around("t", "run-1", () => new Promise<void>((resolve) => { accept = resolve; }));
    expect(turns.saw("t", "item.completed"), "an earlier turn's event").toBeNull();
    expect(turns.saw("t", "turn.started")).toBe("run-1");
    expect(turns.saw("t", "item.started")).toBeNull();
    accept();
    await start;
    expect(turns.saw("t", "item.started")).toBe("run-1");
    expect(turns.saw("t", "turn.started"), "a second turn is not known").toBeNull();
    expect(turns.saw("t", "turn.completed")).toBeNull();
  });

  it("forgets a refused start, a start the turn under way outlived, and a run whose conversation began a second turn", async () => {
    const turns = new TurnRuns();
    await expect(turns.around("t", "run-1", async () => { throw new Error("busy"); })).rejects.toThrow("busy");
    expect(turns.runId("t")).toBeNull();
    expect(turns.saw("t", "turn.started"), "the next turn there is not the refused start's").toBeNull();
    // another run's turn ends while this start is out: the start is not known as the next turn's
    let accept!: () => void;
    const late = turns.around("t", "run-2", () => new Promise<void>((resolve) => { accept = resolve; }));
    turns.saw("t", "turn.completed");
    accept();
    await late;
    expect(turns.runId("t")).toBeNull();
    await turns.around("t", "run-3", async () => {});
    turns.saw("t", "turn.started");
    expect(turns.runId("t")).toBe("run-3");
    turns.saw("t", "turn.started");
    expect(turns.runId("t")).toBeNull();
    await turns.around("u", undefined, async () => {});
    expect(turns.runId("u")).toBeNull();
  });
});
