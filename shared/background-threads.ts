// Background threads (unified chat, 2026-11-05).
//
// A bot has one conversation with its person, as in the reference design's
// unified chat. The machinery that works behind it opens threads of its own:
// a routine's run, a teammate's hand-off ("@Scout · work"), a thread a bot
// opens on itself or on a peer (start_thread, run_with_engine), an AI
// client's conversation over MCP (send_prompt). Those are background
// threads: never rows in the person's thread list, reached from the card
// that reports them, or from the list's "Show background" filter; the
// threads bots opened for the person's work become regular rows once the
// person turns "Person-work threads" on (off by default, #5289,
// D-20261127-040), or "Show Bot threads" on (the earlier gated path). The
// server archives them once they are finished and idle
// (server/threads/background-sweep.ts); nothing is deleted.
//
// One rule, read by the server (the sweep), the desktop (sidebar and the
// header picker) and the phone (CompanionCore BotTask.isBackground, the same
// cases). Pure: no store, no clock.

/** The thread fields the rule reads (WireTask and TaskRecord alike). */
export interface BackgroundTaskFacts {
  routineRunId?: unknown;
  routineResults?: unknown;
  hidden?: unknown;
  openedBy?: { botId?: string; kind?: string } | null;
  /** A person wrote here from an app (server-derived from TaskRecord.askedAt). */
  personWrote?: unknown;
}

/** Where a background thread comes from. */
export type BackgroundOrigin =
  /** A routine's detached execution (reported by its run card). */
  | "routine-run"
  /** An automatic "<routine> · Results" thread from before reports moved to the conversation. */
  | "routine-results"
  /** A person's AI client over MCP (send_prompt, sagax_thread), or #291's hidden conversation. */
  | "ai-client"
  /** A teammate's hand-off: a "work" or "pair" conversation another bot drives. */
  | "handoff"
  /** A thread a bot opened itself (start_thread on itself or a peer, run_with_engine). */
  | "bot-opened"
  /** A hidden thread a bot opened (routine investigation, #5100): stays out of
   * sight and never relays its turns into the chat; only its card does. */
  | "bot-hidden";

/** Why a thread is in the background, or null for one of the person's own
 * conversations. A thread a bot opened stays the person's once they wrote in
 * it themselves (personWrote), except an AI client's: the client writes as
 * the person there, so its lines never make the thread theirs. */
export function backgroundOrigin(task: BackgroundTaskFacts): BackgroundOrigin | null {
  if (task.routineRunId) return "routine-run";
  if (task.routineResults === true) return "routine-results";
  // #291: a bare hidden conversation (no bot opener) is an AI client's.
  // #5100: a hidden thread a bot opened (routine investigation) is not.
  if (task.hidden === true) {
    const opener = task.openedBy;
    if (opener?.botId && opener.kind !== "agent") return "bot-hidden";
    return "ai-client";
  }
  const opener = task.openedBy;
  if (!opener) return null;
  if (opener.kind === "agent") return "ai-client";
  if (task.personWrote === true) return null;
  return opener.kind === "work" || opener.kind === "pair" ? "handoff" : "bot-opened";
}

export function isBackgroundThread(task: BackgroundTaskFacts): boolean {
  return backgroundOrigin(task) !== null;
}

/** The person's thread-list choices (Settings > Appearance > Sidebar) as the
 * lists read them (#5289, D-20261127-040). `personWorkThreads` (off by
 * default): a hand-off or a thread a bot opened is a regular row of the bot's
 * normal list, independent of Show Bot threads. `botThreads` (Show Bot
 * threads, off by default, #5239): the Bot threads section, and the same
 * threads listed (the earlier gated path). A routine run, a results thread
 * and an AI client's conversation never move. `hideSettled` (on by default,
 * #7159): the list hides archived threads and threads a bot closed. */
export interface ThreadListChoice {
  botThreads?: boolean;
  personWorkThreads?: boolean;
  /** Hide archived threads and threads a bot closed. Off keeps today's rows. */
  hideSettled?: boolean;
}

/** Whether either choice lists hand-offs and bot-opened threads as rows. */
export function listsPersonWorkThreads(choice?: ThreadListChoice): boolean {
  return choice?.personWorkThreads === true || choice?.botThreads === true;
}

function listedBotThread(origin: BackgroundOrigin | null, choice?: ThreadListChoice): boolean {
  return listsPersonWorkThreads(choice) && (origin === "handoff" || origin === "bot-opened");
}

/** A thread a bot opened that the person's choice puts in the normal list. */
export function isListedBotThread(task: BackgroundTaskFacts, choice?: ThreadListChoice): boolean {
  return listedBotThread(backgroundOrigin(task), choice);
}

/** The rows as the list draws them. The background sweep archives a finished
 * bot thread after its idle delay (server/threads/background-sweep.ts, marked
 * autoArchived): that is the background rule's housekeeping, not the person's
 * Archive. With Person-work threads or Show Bot threads on, such a thread is
 * drawn as an open row, so a ticket's thread stays in the list; one the
 * person archived themselves (the server then clears autoArchived) stays
 * archived. Nothing is written: only the copy handed to the list loses the
 * sweep's archive. When the person hides archived and closed threads, the
 * sweep's archive stays so the list can fold that row (#7159). The archived
 * view does not use this copy. It classifies the scoped rows, so a thread
 * the sweep archived stays finished when the hide choice is off. */
export function listedRows<T extends BackgroundTaskFacts & { archivedAt?: number; autoArchived?: unknown }>(tasks: readonly T[], choice?: ThreadListChoice): T[] {
  if (!listsPersonWorkThreads(choice) || choice?.hideSettled === true) return [...tasks];
  return tasks.map((task) => task.archivedAt !== undefined && task.autoArchived === true && isListedBotThread(task, choice)
    ? { ...task, archivedAt: undefined, autoArchived: undefined }
    : task);
}

/** One list mode at a time. Choosing Archived while Show background is on
 * opens Archived. Choosing either mode again returns to the default list. */
export type ThreadListMode = "default" | "background" | "archived";

export function nextThreadListMode(mode: ThreadListMode, choice: "background" | "archived"): ThreadListMode {
  const picked = choice === "background" ? "background" : "archived";
  return mode === picked ? "default" : picked;
}

/** The threads a person's thread list shows: their own conversations, plus
 * the one on screen (opened from a card or a link), unless it is a routine
 * run, whose home stays its run card. With Person-work threads or Show Bot
 * threads on, the threads bots opened too (#5289, D-20261127-040). */
export function personThreads<T extends BackgroundTaskFacts & { threadId: string }>(tasks: readonly T[], openThreadId?: string, choice?: ThreadListChoice): T[] {
  return tasks.filter((task) => {
    if (task.routineRunId) return false;
    if (task.threadId === openThreadId) return true;
    const origin = backgroundOrigin(task);
    return origin === null || listedBotThread(origin, choice);
  });
}

/** The "Show background" filter: every background thread except routine
 * runs, whose home is the run history and the run card, and except the
 * threads Person-work threads or Show Bot threads already lists. */
export function backgroundThreads<T extends BackgroundTaskFacts & { threadId: string }>(tasks: readonly T[], choice?: ThreadListChoice): T[] {
  return tasks.filter((task) => {
    const origin = backgroundOrigin(task);
    return origin !== null && origin !== "routine-run" && !listedBotThread(origin, choice);
  });
}
