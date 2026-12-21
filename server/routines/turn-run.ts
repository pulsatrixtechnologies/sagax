// Several runs can be at work on one conversation (a routine that keeps one
// conversation, a follow-up in the chat it was asked in). A turn is judged on
// the run it was started for, never on another run of its conversation.

/** The run each conversation's turn under way was started for. Known from the
 * moment the start is accepted until that turn ends; anything unsure (a start
 * still out, a second turn, a restart) is "not known", and the reader then
 * judges on every run at work there. */
export class TurnRuns {
  private readonly byThread = new Map<string, { runId: string; accepted: boolean; turns: number }>();

  /** Start a run's turn. A start that is refused leaves nothing behind. */
  async around(threadId: string, runId: string | undefined, start: () => Promise<void>): Promise<void> {
    if (!runId) return start();
    const entry = { runId, accepted: false, turns: 0 };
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
   * out is that start's turn. */
  saw(threadId: string, type: string): string | null {
    const entry = this.byThread.get(threadId);
    if (!entry) return null;
    if (type === "turn.started" && entry.turns++ > 0) {
      this.byThread.delete(threadId);
      return null;
    }
    if (type === "turn.completed") this.byThread.delete(threadId);
    return entry.accepted || type === "turn.started" ? entry.runId : null;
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
