// @ts-nocheck
/** The routines zone's pure helpers (run receipt facts, the person's
 * conversations, the runs waiting on the person). Pure move from
 * server/index.ts, host through getHost like the leaves. */
import { openCardIn } from "../turns/person-attention-relay.ts";
import { openRunItems, routineNeedsPerson } from "./routine-needs-person.ts";
import { runTaskModel } from "./run-task-model.ts";
import { routineRunPostsResult } from "../../shared/routine-repeat.ts";

export type Host = Record<string, any>;

export function createRoutineZoneHelpers(getHost: () => Host): any {
  const host = getHost;
  /** #4098: open items of routine runs, read once per burst. */
  let routineRunItemsNow: any;
  /** 2026-11-01: what a start's receipt names (the run_routine answer): the
   * bot that runs it and the conversation its card and report go to. */
  function routineRunReceiptFacts(routine: Pick<Routine, "botId" | "name">, run: RoutineRun): { botName: string; reportsTo: string } {
    const bot = host().store.bot(run.botId);
    const owner = host().routineSourceOwner(run);
    const where = owner?.group ? `the room ${owner.group.name}` : owner ? `the conversation with ${owner.bot.name}` : bot ? `the conversation with ${bot.name}` : "Automations";
    return { botName: bot?.name ?? routine.name, reportsTo: where };
  }

  /** Where a routine without a thread of its own reports: the bot's main
   * thread (server/threads/main-thread.ts), the one a bot with hidden threads opens
   * to (WireBot.mainThreadId). On a Cloud home a conversation someone else
   * opened never counts. */
  function botMainThread(botId: string): string | undefined {
    const bot = host().store.bot(botId);
    return bot ? conversationThreadFor(bot) : undefined;
  }

  /** THE one conversation a person has with a bot (shared/single-stream.ts,
   * the rule the desktop and the phone read too): the newest open segment of
   * their stream. Every path that needs "the person's conversation" reads
   * this one function (WireBot.mainThreadId, a routine's report, a peer's
   * ask, a webhook's news, a call's turns, an AI client's work, a send
   * without a thread), so none of them can land elsewhere again. With a
   * person on an organization server, their own threads only; on a solo
   * server, the bot's; on a Cloud home, never a guest's conversation.
   * Undefined when they have no conversation yet (the caller starts one). */
  function conversationThreadFor(bot: BotRecord, personId?: string): string | undefined {
    const person = personId?.trim().toLowerCase() || undefined;
    const own = host().threadsShownTo(bot, host().store.tasks(bot.id), person);
    return host().conversationThreadId(own);
  }
  /** #4711: the model a bot run's own task starts on: the one the chip of the
   * person's conversation shows (server/routines/run-task-model.ts). */
  function runTaskModelFor(botId: string, run: { model?: string; runAs?: string } | undefined): ModelSelection | undefined {
    const bot = host().store.bot(botId);
    if (!bot) return undefined;
    const conversation = conversationThreadFor(bot, host().privateThreads() && run?.runAs ? run.runAs : undefined);
    return runTaskModel({ routineModel: run?.model, conversation: conversation ? host().store.taskByThread(botId, conversation) : null });
  }
  /** A conversation started for the bot's owner when they have none (every
   * thread archived, confidential or a job): a plain segment, never selected
   * here (the app selects it when it opens the bot). Not on a Cloud home,
   * where who opens a thread matters (the caller keeps its own fallback). */
  function startConversationFor(bot: BotRecord): string | undefined {
    const owner = host().privateThreads() ? host().effectiveBotOwner(bot) : undefined;
    return host().store.createTask(bot.id, undefined, false, undefined, undefined, undefined, owner)?.threadId;
  }
  /** The one conversation of the person a request acts for, else the bot
   * owner's: where a send, a call or a peer's ask lands when it names no
   * thread. Started when there is none. */
  function conversationOrStart(bot: BotRecord, personId?: string): string | undefined {
    return conversationThreadFor(bot, personId) ?? (personId && host().privateThreads() ? host().ensureViewerThread(bot, personId) : startConversationFor(bot));
  }

  /** Routines without a chosen thread used to get an automatic "<name> ·
   * Results" thread. One nobody renamed is that automatic default, not a
   * choice: new runs move to the main thread, and the old thread stays. */
  function legacyResultsThread(routineName: string, task: TaskRecord): boolean {
    return task.title.endsWith(" · Results") || task.title === host().threadTitleFrom(`${routineName} · Results`);
  }

  /** A person's own conversation with a bot on an organization server: the
   * open thread of theirs they last wrote in (main-thread.ts), never a run's
   * task, a results thread, a hidden, confidential, parallel or bot-opened one. */
  function personMainThread(bot: BotRecord, principalId: string): string | undefined {
    return conversationThreadFor(bot, principalId);
  }

  /** Automatic "<name> · Results" threads made before 2026-10-22 get the
   * routineResults mark once: kept, listed with threads shown, but no longer a
   * row under the bot, a stream segment or a dot with threads hidden. */

  function routineSourceThread(run: RoutineRun): string | null {
    return host().routineSourceOwner(run)?.threadId ?? null;
  }

  /** The bot's whole report for a completed run (2026-10-29): its final
   * message in the run's own task, the marker left out. The run's record keeps
   * only its first 2 000 characters; the report posted in the conversation is
   * whole, so the person never opens the run's task to read it. Undefined when
   * that message is not the record's report (nothing else is ever posted). */

  /** An approval or question card in a run's own task waits on the person. */
  function routineRunNeedsPerson(run: RoutineRun): boolean {
    // #3990: a card still open (never one answered, dismissed or expired)
    return Boolean(run.threadId && openCardIn(host().store.messagesFor(run.threadId)));
  }

  /** #4098: the items of routine runs still open, read once for a burst of
   * reads (a listing, a pass of the watch) from the store's index of open
   * waiting rows, never from a transcript. */
  function openRoutineRunItems(): RoutineRunItems {
    if (!routineRunItemsNow) {
      routineRunItemsNow = openRunItems(host().openWaitingRowCandidates() as RoutineOpenRow[], host().personWroteAfter);
      setImmediate(() => { routineRunItemsNow = undefined; });
    }
    return routineRunItemsNow;
  }

  /** #4098: what of this routine waits on the person (Routine.needsPerson),
   * from the facts the chat's row gate reads. */
  function routineNeedsPersonOf(routine: Routine): RoutineNeedsPerson | null {
    if (!host().routines) return null;
    const manager = host().routines;
    return routineNeedsPerson(routine, {
      runsOf: (routineId) => manager.runsOfRoutineAsStored(routineId),
      cardOpen: (run) => routineRunNeedsPerson(run),
      problemToldAt: (target) => manager.problemToldAt({ routineId: target.id }),
      now: () => Date.now(),
    }, openRoutineRunItems());
  }

  /** Whether this run's routine posts its completed results in the conversation
   * (2026-10-22): the routine's own choice, else the installation default
   * (features.routinesInConversation). #3990: the one rule is
   * shared/routine-repeat.ts routineRunPostsResult (a routine that can run
   * several times a day and a proactive wake on a teammate's message, a mail
   * or a calendar event post no result). */
  function routineEffectivePostResults(run: Pick<RoutineRun, "routineId" | "proactive" | "webhookId">): boolean {
    return routineRunPostsResult(run, host().routines?.getRoutine(run.routineId), host().routinesInConversationEnabled(host().cfg));
  }

  /** 2026-10-22 a run works in the background, in its own hidden task.
   * Nothing reaches the person's conversation while it is queued or running,
   * nor when it ends with nothing to report (server/routines/routine-report.ts): no
   * card, no unread, no sidebar bump; the bot's status shows the work and
   * Automations keeps the whole record. A run that has something for the
   * person (its report, a question or approval waiting on them, an error)
   * posts ONE message, upserted in place by run id, and that conversation
   * turns unread. Replaying a transition never adds another message. */


  /** Stop work that may have captured Full/Custom before a fail-closed Ask
   * compensation arrived over Electron's private channel. Cancellation flags
   * are flipped synchronously; the awaited work only drains capabilities and
   * interrupts the already-started provider process. */

  /** #1373: the level each running turn of this bot answers its next tool
   * call at, by thread: its own threads, its routine run and the room turn it
   * speaks in (the level that turn was sent with, roomTurnLevels). */

  /** #1373: Ask, Edits or Auto changed while the bot works (`before` is
   * runningTurnLevels from just before the change). Sagax already answers
   * each request at the live level, but an engine may hold its own copy of
   * the level for the turn (Claude's --permission-mode, an argv flag), and
   * would keep running edits or commands unasked while the app shows Ask. A
   * stricter level goes to the running engine, so the turn's next tool call
   * is decided at it; an engine that cannot take it live has that turn
   * stopped, never left running at the level the person just left. A wider
   * level needs nothing here: the engine still asks, and Sagax answers at
   * the new level. */

  /** The engine running this turn cannot change its level mid-turn: stop the
   * turn, and say why in the conversation. */

  const STRICTER_APPROVAL_STOP_NOTE = "Stopped: this engine cannot change its approval level during a turn. Send your message again to continue at the new level.";

  function stricterApprovalStopError(error: unknown): string {
    return `The approval level changed, but the running turn could not be stopped: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }

  /** Whether the bot is working now: what forceStopBot would interrupt (a
   * turn in one of its threads, its routine run, a room turn). */

  /** An organization admin's "Forcer l'arrêt" (server/org/org-bot-force.ts):
   * every running turn of the bot stops, in its own threads, its routine run
   * and the room it is speaking in. Cancellation flags flip before any await. */

  return {
    STRICTER_APPROVAL_STOP_NOTE,
    stricterApprovalStopError,
    routineRunReceiptFacts,
    botMainThread,
    conversationThreadFor,
    runTaskModelFor,
    startConversationFor,
    conversationOrStart,
    legacyResultsThread,
    personMainThread,
    routineSourceThread,
    routineRunNeedsPerson,
    openRoutineRunItems,
    routineNeedsPersonOf,
    routineEffectivePostResults,
  };
}
