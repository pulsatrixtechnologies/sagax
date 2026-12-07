import { reportBackgroundError } from "../background-error.ts";
// One engine warm per live voice call.
//
// The page says the call started (POST /voice/call). This starts the bot's
// engine then, in parallel with the speech connection, so the first spoken
// turn reuses the process. A second start of the same call does nothing,
// including a keepalive after the warm has finished. A new call on the
// thread waits for the previous warm to finish before it starts, so two
// spawns cannot overwrite the pooled process. That previous warm is not
// aborted: an aborted warm signal means a hangup, and the engine closes the
// process it holds (the new call keeps it, server/voice/voice-turn.ts).
// Hangup aborts the warm and forgets it, so a later start of that call id
// warms again. join still waits until the in-flight run has released the
// thread.

/** How long a call turn waits for the call's warm before it goes on
 * (D-20261206-112: a call turn starts at once). A warm is up about 2.1 s
 * after the call opens: a turn's preparation on the server (1.7 to 1.8 s on
 * the measured call), the launch (0.14 s), the real CLI's boot answer
 * (0.18 s). A first utterance reaches the server 0.6 s after the call opens
 * at the earliest (words, 500 ms of silence, speech to text), so this cap
 * lets it join a warm on time and stops it from waiting on one that is late. */
export const VOICE_TURN_WARM_JOIN_MS = 1_500;

/** What a call turn's wait for the warm came to, for its latency line. */
export interface WarmJoin {
  waitedMs: number;
  /** none: no warm in flight; done: it finished (up, or gave up) within the
   * cap; cap: the turn went on without it */
  outcome: "none" | "done" | "cap";
}

interface WarmJob {
  callId: string;
  controller: AbortController;
  done: Promise<void>;
  settle: () => void;
}

export class VoiceCallWarmup {
  private readonly jobs = new Map<string, WarmJob>();
  /** call id whose warm already finished on this thread */
  private readonly finished = new Map<string, string>();

  /** Register `run` synchronously. The same callId is a no-op, in flight or
   * already finished. A different callId waits for the previous warm before
   * running, and never aborts it: the new call reuses the process it warms. */
  begin(threadId: string, callId: string, run: (signal: AbortSignal) => Promise<void>): void {
    if (this.finished.get(threadId) === callId) return;
    const existing = this.jobs.get(threadId);
    if (existing?.callId === callId) return;
    const controller = new AbortController();
    let settle!: () => void;
    const done = new Promise<void>((resolve) => { settle = resolve; });
    const job: WarmJob = { callId, controller, done, settle };
    this.jobs.set(threadId, job);
    this.finished.delete(threadId);
    const previous = existing;
    void (async () => {
      try {
        if (previous) await previous.done;
        if (controller.signal.aborted) return;
        await run(controller.signal);
      } catch {
        // The run reports its own failure. join must still resolve.
      } finally {
        if (this.jobs.get(threadId) === job) {
          this.jobs.delete(threadId);
          // A hangup aborts. Remembering it would skip the next start.
          if (!controller.signal.aborted) this.finished.set(threadId, callId);
        }
        settle();
      }
    })().catch(reportBackgroundError);
  }

  /** Resolves when the in-flight warm has finished and released the thread.
   * Immediate when this thread has no warm. */
  join(threadId: string): Promise<void> {
    return this.jobs.get(threadId)?.done ?? Promise.resolve();
  }

  /** join, at most `capMs`. Past the cap the warm goes on (never aborted:
   * an abort is a hangup and closes its process) and the turn takes its
   * process over once it is up, through the engine's own reuse. */
  async joinWithin(threadId: string, capMs: number): Promise<WarmJoin> {
    const job = this.jobs.get(threadId);
    if (!job) return { waitedMs: 0, outcome: "none" };
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      job.done.then(() => "done" as const),
      new Promise<"cap">((resolve) => { timer = setTimeout(() => resolve("cap"), Math.max(0, capMs)); }),
    ]);
    clearTimeout(timer);
    return { waitedMs: Date.now() - started, outcome };
  }

  /** Abort that call's warm, or forget one that already finished. False when
   * the callId is neither. The in-flight job stays until the run finishes,
   * so join still waits. */
  cancel(threadId: string, callId: string): boolean {
    const finished = this.finished.get(threadId) === callId;
    if (finished) this.finished.delete(threadId);
    const job = this.jobs.get(threadId);
    if (!job || job.callId !== callId) return finished;
    job.controller.abort();
    return true;
  }
}
