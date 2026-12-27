/**
 * POST /api/bots/:id/interrupt (#1388 B3).
 * Never imports server/index.ts.
 */
import { pinVoiceInterrupt } from "../voice/voice-call-duplex.ts";
import { noteTurnStopped } from "../insights/interaction-events.ts";
import type { BotsMessagesRouteDeps } from "./bots-messages-deps.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

async function handleInterrupt(deps: BotsMessagesRouteDeps, ctx: RouteContext): Promise<typeof PASS | void> {
  const { req, res, path, method, auth, json, readBody } = ctx;
  const {
    activeGroupTurnForBot, botForThread, cancelDirectTurnDispatch, cancelGroupTurnOperations, closeOpenApprovals,
    directTurnDispatchClaims, idleThreads, liveVoiceUtteranceByThread, registry, requirePinnedClientThread, revokeInternalCapabilitiesForThread,
    routeThreadId, routines, scopedThreadViewer, stopDirectThreadByPerson, store, threadBusy, videoGenerations, viewerBotLevel,
  } = deps;
  let m: RegExpMatchArray | null = null;
  // #3300: a Stop that cancels a routine run frees its conversation too when
  // the run's setup never returns (server/host/idle-threads.ts).
  const cancelRoutineRun = async (runId: string, botId: string, threadId: string) => {
    const free = idleThreads.stopping(botId, threadId);
    await routines!.cancelRun(runId);
    free();
  };

  m = path.match(/^\/api\/bots\/([\w-]+)\/interrupt$/);
  if (m && method === "POST") {
    const bot = store.bot(m[1]);
    if (!bot) return json(res, 404, { error: "no such bot" });
    const rawBody = await readBody(req);
    if (rawBody !== null && (typeof rawBody !== "object" || Array.isArray(rawBody))) {
      return json(res, 400, { error: "body must be a JSON object" });
    }
    const body = rawBody ?? {};
    // The product event counts the stop of a running turn only, so whether
    // one runs is read before the stop.
    const turnRuns = (threadId: string, run?: { threadId?: string; status: string } | null): boolean =>
      threadBusy(bot.id, threadId) || (run?.threadId === threadId && run.status === "running");
    const noteStop = (ran: boolean) => { if (ran) void noteTurnStopped({ botId: bot.id, auth }); };
    requirePinnedClientThread(auth, req, bot.id, body.threadId);
    // Work review may pause only an explicit direct task. Never fall back
    // to stopping the bot, its room or a schedule that just took the thread.
    if (body.mainOnly === true) {
      const thread = body.threadId;
      if (typeof thread !== "string" || !/^[\w-]+$/.test(thread)) return json(res, 400, { error: "a thread is required" });
      const task = store.taskByThread(bot.id, thread);
      if (!task || task.routineRunId || task.routineResults || task.parallelOf || routines!.activeBotRunForBot(bot.id)?.threadId === thread) {
        return json(res, 409, { error: "the main task is no longer running here" });
      }
    }
    if (body.expectedUtteranceId !== undefined && (typeof body.expectedUtteranceId !== "string" || !/^[\w-]+$/.test(body.expectedUtteranceId))) {
      return json(res, 400, { error: "expectedUtteranceId must be an utterance id" });
    }
    const expectedUtteranceId = typeof body.expectedUtteranceId === "string" ? body.expectedUtteranceId : undefined;
    // Organization server: a person stops their own thread only, never
    // the bot's work for someone else (another person's thread, a room,
    // the owner's routine). The owner keeps the whole-bot stop.
    const stopper = scopedThreadViewer();
    if (stopper && !(viewerBotLevel(auth, bot) === "owner")) {
      const own = routeThreadId(bot, body.threadId);
      // a named thread that is not this bot's comes back as written: never stopped from here
      if (!store.taskByThread(bot.id, own)) return json(res, 409, { error: "the bot switched tasks before it could be interrupted" });
      if (expectedUtteranceId && pinVoiceInterrupt({
        expectedUtteranceId,
        liveUtteranceId: liveVoiceUtteranceByThread.get(own),
      }) === "skip") {
        return json(res, 200, { ok: true, skipped: true });
      }
      const run = routines!.activeBotRunForBot(bot.id);
      const ran = turnRuns(own, run);
      if (run?.threadId === own) await cancelRoutineRun(run.id, bot.id, own);
      else await stopDirectThreadByPerson(bot.id, own, expectedUtteranceId);
      noteStop(ran);
      return json(res, 200, { ok: true });
    }
    if (stopper && body.threadId !== undefined) routeThreadId(bot, body.threadId);
    const expectedThreadId = body.threadId;
    if (expectedThreadId !== undefined && (typeof expectedThreadId !== "string" || !/^[\w-]+$/.test(expectedThreadId))) {
      return json(res, 400, { error: "threadId must be a task id" });
    }
    if (expectedUtteranceId && pinVoiceInterrupt({
      expectedUtteranceId,
      liveUtteranceId: liveVoiceUtteranceByThread.get(typeof expectedThreadId === "string" ? expectedThreadId : bot.threadId),
    }) === "skip") {
      return json(res, 200, { ok: true, skipped: true });
    }
    // Explicit thread targets never fall through to another routine or
    // channel just because it belongs to the same bot.
    if (typeof expectedThreadId === "string" && store.taskByThread(bot.id, expectedThreadId)) {
      const routine = routines!.activeBotRunForBot(bot.id);
      const ran = turnRuns(expectedThreadId, routine);
      if (routine?.threadId === expectedThreadId) await cancelRoutineRun(routine.id, bot.id, expectedThreadId);
      else await stopDirectThreadByPerson(bot.id, expectedThreadId, expectedUtteranceId);
      noteStop(ran);
      return json(res, 200, { ok: true });
    }
    const directClaim = directTurnDispatchClaims.get(bot.threadId);
    const routineRun = routines!.activeBotRunForBot(bot.id);
    if (routineRun) {
      if (expectedThreadId !== undefined && routineRun.threadId !== expectedThreadId) {
        return json(res, 409, { error: "this bot is running a routine in another conversation" });
      }
      const ran = routineRun.threadId ? turnRuns(routineRun.threadId, routineRun) : routineRun.status === "running";
      // read before the dispatch claim goes
      const free = routineRun.threadId ? idleThreads.stopping(bot.id, routineRun.threadId) : () => {};
      cancelDirectTurnDispatch(bot.id, routineRun.threadId ?? expectedThreadId);
      if (routineRun.threadId) {
        revokeInternalCapabilitiesForThread(routineRun.threadId);
      }
      await routines!.cancelRun(routineRun.id);
      free();
      noteStop(ran);
      return json(res, 200, { ok: true });
    }
    const instance = registry.get((botForThread(bot.id, expectedThreadId ?? bot.threadId) ?? bot).modelSelection.instanceId);
    // a bot busy in a ROOM is running on the room's thread — stopping it
    // from its own chat must reach that turn, not just the 1:1 thread
    const busyGroup = activeGroupTurnForBot(bot.id);
    if (busyGroup) {
      if (expectedThreadId !== undefined && busyGroup.threadId !== expectedThreadId) {
        return json(res, 409, { error: `this bot is working in channel ${busyGroup.group.name}` });
      }
      videoGenerations.cancelThread(busyGroup.threadId, bot.id);
      cancelGroupTurnOperations(busyGroup.group.id, busyGroup.threadId);
      revokeInternalCapabilitiesForThread(busyGroup.threadId);
      await instance?.adapter.interruptTurn(busyGroup.threadId).catch(() => {});
      closeOpenApprovals(busyGroup.threadId);
      noteStop(true);
      return json(res, 200, { ok: true });
    }
    if (
      expectedThreadId !== undefined &&
      !busyGroup &&
      bot.threadId !== expectedThreadId &&
      directClaim?.threadId !== expectedThreadId
    ) {
      return json(res, 409, { error: "the bot switched tasks before it could be interrupted" });
    }
    const ran = turnRuns(expectedThreadId ?? bot.threadId);
    await stopDirectThreadByPerson(bot.id, expectedThreadId ?? bot.threadId, expectedUtteranceId);
    noteStop(ran);
    return json(res, 200, { ok: true });
  }
  return PASS;
}

export function createBotsMessagesInterruptRoutes(deps: BotsMessagesRouteDeps): RouteHandler {
  return (ctx) => handleInterrupt(deps, ctx);
}
