// Every turn is judged on the run it was started for. A routine that keeps one conversation can have two runs at work
// there: a run that waits (on the person, on teammates) leaves the conversation free, and the next event's run joins it.
// This composes the real pieces: the routine queue (RoutineManager), the rule that joins a run to its routine's
// conversation (continuedConversation, as readiness-deps.ts wires it), the confinement verdict (botmailConfined), the
// owner's grant (routineOwnerAuthorizationFor) and the hand-off opener (openerForHandoff).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createBotmailConfined, runHandingOn } from "../index-leaves/botmailConfined.ts";
import { openerForHandoff } from "../index-leaves/handoffOpener.ts";
import { createRoutineOwnerAuthorizationFor } from "../index-leaves/routineOwnerAuthorizationFor.ts";
import { routineOwnerAuthorization } from "./routine-authorization.ts";
import { continuedConversation } from "./routine-same-conversation.ts";
import { RoutineManager, type RoutineManagerOptions, type RoutineRun } from "./routines.ts";
import { TurnRuns } from "./turn-run.ts";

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
  const hooks: Array<{ id: string; routineId?: string; source?: { type: string } }> = [];
  const atStart: Array<{ runId: string | undefined; confined: boolean }> = [];
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now, emit: () => {}, botState: () => "ready", goalState: () => "busy",
    createTask: () => { const threadId = `task-${++task}`; tasks.add(threadId); return { threadId }; },
    createGoalTask: () => null,
    startTurn: async (_botId, threadId, _prompt, _runOn, _source, _onError, run) => {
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
  const event = (threadId: string, type: "turn.started" | "turn.completed") =>
    routines.handleRuntimeEvent({ eventId: type, provider: "fake", threadId, createdAt: new Date(now).toISOString(), type, ok: true } as never);
  const listed = (id: string) => routines.listRuns().find((run) => run.id === id)!;
  return {
    routines, routine, hooks, atStart, confined, authorization, activeRoutineRunForThread, listed,
    later: () => { now += 60_000; },
    /** The turn under way on the conversation ends; `waits`: it asked the person something first. */
    endTurn: (threadId: string, waits: boolean) => {
      if (waits) asking.add(threadId); else asking.delete(threadId);
      busy.delete(threadId);
      event(threadId, "turn.completed");
    },
    turnStarted: (threadId: string) => event(threadId, "turn.started"),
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
    h.endTurn(threadId, true);
    expect(h.routines.activeRunsForThread(threadId).map((run) => run.id)).toEqual([person, mail]);
    expect(h.routines.turnRunForThread(threadId), "the turn ended: no run is known for the next one").toBeNull();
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
    h.endTurn(threadId, true);
    expect(h.authorization(BOT, threadId), "two runs at work and the turn's run is not known").toBeNull();
    expect(h.authorization(BOT, threadId, h.listed(own))?.runId, "a caller that names the run").toBe(own);
    expect(h.confined(threadId)).toBe(true);
  });

  it("hands work on as the event's run, never as the older run of the conversation", async () => {
    const { h, person, mail, threadId } = await personRunThenMailRun();
    const opener = () => openerForHandoff({ botId: BOT.id, threadId } as never, threadId, {
      activeRoutineRunForThread: (id) => runHandingOn(h.routines, id, () => h.activeRoutineRunForThread(id)),
      cloudGuestDriven: () => false, threadPersonKey: () => undefined,
    });
    h.turnStarted(threadId);
    expect(opener()).toMatchObject({ requester: { runId: mail }, origin: { kind: "outside", source: "webhook" } });
    h.endTurn(threadId, true);
    expect(opener(), "no run known: the outside one").toMatchObject({ requester: { runId: mail }, origin: { kind: "outside" } });
    await h.routines.cancelRun(mail, "stopped");
    expect(opener(), "one run left").toMatchObject({ requester: { runId: person }, origin: { kind: "routine" } });
  });
});

describe("the run a conversation's turn was started for (TurnRuns)", () => {
  it("is known from the accepted start to the turn's end", async () => {
    const turns = new TurnRuns();
    let accept!: () => void;
    const start = turns.around("t", "run-1", () => new Promise<void>((resolve) => { accept = resolve; }));
    expect(turns.runId("t"), "the start is still out").toBeNull();
    accept();
    await start;
    turns.saw("t", "turn.started");
    turns.saw("t", "item.started");
    expect(turns.runId("t")).toBe("run-1");
    turns.saw("t", "turn.completed");
    expect(turns.runId("t")).toBeNull();
  });

  it("forgets a refused start, a start the turn under way outlived, and a run whose conversation began a second turn", async () => {
    const turns = new TurnRuns();
    await expect(turns.around("t", "run-1", async () => { throw new Error("busy"); })).rejects.toThrow("busy");
    expect(turns.runId("t")).toBeNull();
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
