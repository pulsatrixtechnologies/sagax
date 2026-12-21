// Several runs can be at work on one conversation (a routine that keeps one
// conversation, a follow-up in the chat it was asked in). A turn is judged on
// the run it was started for, never on another run of its conversation.

/** The run each conversation's turn under way was started for. Known from the
 * moment the start is accepted until that turn ends; anything unsure (a start
 * still out, a second turn, a restart) is "not known", and the reader then
 * judges on every run at work there. */
export class TurnRuns {
  private readonly byThread = new Map<string, { runId: string; accepted: boolean; turns: number; waited: string }>();
  private readonly held = new Map<string, Set<string>>();
  /** Whether the turn `saw` last answered for left a wait of its own: what waits on its conversation at its end (a
   * card, teammates' work) is not what waited there when the turn was started. */
  leftWait = false;
  /** The run the turn `saw` last answered for is recorded on when no run is known for it: the run that turn resumes
   * (its teammates' work came back), from that turn's start to its end. Never the run the turn is judged on. */
  resumes: string | null = null;
  private readonly resuming = new Map<string, string>();

  /** What a conversation waits on now, by identity: the same answer twice means nothing new waits. */
  private readonly waits: (threadId: string) => string;

  constructor(waits: (threadId: string) => string = () => "") {
    this.waits = waits;
  }

  /** Start a run's turn. A start that is refused leaves nothing behind. */
  async around(threadId: string, runId: string | undefined, start: () => Promise<void>): Promise<void> {
    if (!runId) return start();
    const entry = { runId, accepted: false, turns: 0, waited: this.waits(threadId) };
    this.byThread.set(threadId, entry);
    try {
      await start();
    } catch (error) {
      if (this.byThread.get(threadId) === entry) this.byThread.delete(threadId);
      throw error;
    }
    if (this.byThread.get(threadId) === entry) entry.accepted = true;
  }

  /** A runtime event of the conversation: the turn's end, or a second turn, ends what was known. Answers the id of
   * the run this event's turn was started for, or null when not known. A turn that begins while a start is still
   * out is that start's turn. `resumed`: asked when a turn no run is known for begins, the run that turn resumes. */
  saw(threadId: string, type: string, resumed: () => string | undefined = () => undefined): string | null {
    const known = this.knownAt(threadId, type);
    const resumes = known === null && type === "turn.started" ? resumed() : this.resuming.get(threadId);
    if (resumes && known === null && type !== "turn.completed") this.resuming.set(threadId, resumes);
    else this.resuming.delete(threadId);
    this.resumes = known === null ? resumes ?? null : null;
    return known;
  }

  private knownAt(threadId: string, type: string): string | null {
    const entry = this.byThread.get(threadId);
    this.leftWait = false;
    if (!entry) return null;
    if (type === "turn.started" && entry.turns++ > 0) {
      this.byThread.delete(threadId);
      return null;
    }
    if (type === "turn.completed") {
      this.byThread.delete(threadId);
      this.leftWait = entry.accepted && this.waits(threadId) !== entry.waited;
    }
    return entry.accepted || type === "turn.started" ? entry.runId : null;
  }

  /** A run took a wait at the end of its own turn, or kept one through a restart: it holds it until that wait is
   * over. */
  holds(threadId: string, runId: string): void {
    const ids = this.held.get(threadId) ?? new Set<string>();
    this.held.set(threadId, ids.add(runId));
  }

  /** Nothing waits on the conversation any more: the runs that held a wait there, told once. */
  released(threadId: string): string[] {
    const ids = [...(this.held.get(threadId) ?? [])];
    this.held.delete(threadId);
    return ids;
  }

  /** The id of the run the conversation's turn under way was started for, or null when not known. */
  runId(threadId: string): string | null {
    const entry = this.byThread.get(threadId);
    return entry?.accepted ? entry.runId : null;
  }
}

/** The run a conversation's turn is recorded on: the run that turn was started for when known (`known`: its id),
 * else the oldest at work there. */
export function runRecorded<Run extends { id: string; threadId?: string; status: string }>(
  runs: readonly Run[],
  threadId: string,
  known: string | null | undefined,
): Run | undefined {
  const active = runs.filter((run) => run.threadId === threadId && (run.status === "running" || run.status === "waiting"));
  return (known && active.find((run) => run.id === known)) || active[0];
}

/** The run a turn no run is known for resumes, when it begins: the one run that waits there on teammates' work, once
 * that work is no longer out (`out`) and no run of the conversation is at work on a turn. Otherwise none: the turn is
 * recorded on the oldest run at work there. */
export function resumedRun<Run extends { id: string; threadId?: string; status: string; waitingOn?: string }>(
  runs: readonly Run[],
  threadId: string,
  out: boolean,
): string | undefined {
  const active = runs.filter((run) => run.threadId === threadId && (run.status === "running" || run.status === "waiting"));
  const waiting = active.filter((run) => run.status === "waiting" && run.waitingOn === "teammates");
  return !out && waiting.length === 1 && active.every((run) => run.status === "waiting") ? waiting[0]!.id : undefined;
}

/** Whether a run ends with its own turn instead of taking the wait of its conversation: another run there already
 * waits, and the turn left no wait of its own (`leftWait`: something new waits since it started; `asks`: requests
 * it opened that are still open). A wait the turn left is its run's, as for a run alone on its conversation. */
export function waitIsAnothers<Run extends { threadId?: string; status: string }>(
  runs: readonly Run[],
  run: Run,
  leftWait: boolean,
  asks: number | undefined,
): boolean {
  return !leftWait && !asks && runs.some((other) => other !== run && other.threadId === run.threadId && other.status === "waiting");
}

/** The runs that still hold a wait of a conversation where nothing waits any more, beside `run` whose turn just
 * ended there: their wait is over with it, and they are handed back at work, to be settled like a run whose turn
 * ended (one whose final message is missing goes on for it). A run that waits on teammates' work is settled by
 * that work. */
export function heldOver<Run extends { id: string; threadId?: string; status: string; waitingOn?: string }>(
  runs: readonly Run[],
  run: Run,
  held: readonly string[],
): Run[] {
  const over = runs.filter((other) => other !== run && held.includes(other.id) && other.threadId === run.threadId
    && other.status === "waiting" && other.waitingOn !== "teammates");
  for (const other of over) other.status = "running";
  return over;
}

/** What a manager answers about the runs of one conversation. */
export interface ThreadRuns<Run> {
  turnRunForThread(threadId: string): Run | null;
  activeRunsForThread(threadId: string): Run[];
}

/** The runs a conversation's turn is judged on: the run that turn was started
 * for, else every run at work there. A reader that grants answers yes only
 * when all of them do; a reader that restricts answers yes when one does. */
export function runsJudged<Run>(
  routines: Partial<ThreadRuns<Run>> | null | undefined,
  threadId: string,
  oldest: () => Run | null | undefined,
): Run[] {
  if (!routines?.activeRunsForThread || !routines.turnRunForThread) {
    const run = oldest();
    return run ? [run] : [];
  }
  const own = routines.turnRunForThread(threadId);
  return own ? [own] : routines.activeRunsForThread(threadId);
}

/** The one run that hands work on from a conversation's turn: the turn's own
 * run, else a run an outside event started before any other (its work stays
 * outside the person's lineage), else the oldest. */
export function runHandingOn<Run extends { triggerSource?: string }>(
  routines: Partial<ThreadRuns<Run>> | null | undefined,
  threadId: string,
  oldest: () => Run | null | undefined,
): Run | null {
  const runs = runsJudged(routines, threadId, oldest);
  return runs.find((run) => run.triggerSource === "webhook") ?? runs[0] ?? null;
}
