// The desktop bridge's job runner and its local_model tasks (#5742, #5925),
// a leaf beside desktop-bridge.mjs: the slot pool, one job from lease to
// result, and the tasks that run beside the bridge loop.

/** How many local_model tasks (a chat answer, an image, a spoken phrase, a
 * transcription) this computer runs at once, beside the bridge loop: a long
 * local answer (up to 10 minutes) never holds the person's other actions,
 * which still run one at a time. The local media plan's number (#5742); it
 * also leaves two of Chromium's six connections to one loopback server for
 * the 15 s probe. */
export const LOCAL_MODEL_CONCURRENCY = 4;

/** At most `limit` tasks at once; the others wait their turn, in order. A
 * wait ends when its signal aborts (the turn ended, the app quit), and the
 * function it resolves to frees the slot once. */
export function createTaskSlots(limit) {
  let running = 0;
  const waiting = [];
  const take = () => {
    running++;
    let freed = false;
    return () => {
      if (freed) return;
      freed = true;
      running--;
      waiting.shift()?.();
    };
  };
  return {
    acquire(signal) {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (running < limit) return Promise.resolve(take());
      return new Promise((resolve, reject) => {
        const turn = () => { signal?.removeEventListener("abort", stop); resolve(take()); };
        const stop = () => {
          const index = waiting.indexOf(turn);
          if (index >= 0) waiting.splice(index, 1);
          reject(signal.reason);
        };
        signal?.addEventListener("abort", stop, { once: true });
        waiting.push(turn);
      });
    },
  };
}

/** One job, from its first lease to its one result, under its own id: `slots`,
 * for a local_model task, is where it waits its turn. `execute(operation,
 * jobSignal, progress, hold)` runs the operation (`hold(control)` keeps a
 * host control to release at the end); `fail(operation, error)` makes its
 * error result. */
export async function runBridgeJob({ job, slots, signal, call, env, activity, describe, execute, fail }) {
  const operation = job.operation;
  const jobAbort = new AbortController();
  const jobSignal = AbortSignal.any([signal, jobAbort.signal]);
  const heartbeat = setInterval(() => {
    void call("lease", { jobId: job.id }).then(answer => { if (!answer?.active) jobAbort.abort(); }, () => jobAbort.abort());
  }, 2000);
  let result;
  let control;
  let release = null;
  // Progress for the turn (Local VM creation): best effort, bounded.
  let progressSent = 0;
  const progress = message => {
    if (progressSent++ >= 50) return;
    void call("progress", { jobId: job.id, message: String(message).slice(0, 300) }).catch(() => {});
  };
  try {
    // A turn that ends, or the app quitting, while it waits: it never starts.
    if (slots) release = await slots.acquire(jobSignal);
    const postChunk = async (chunk) => {
      jobSignal.throwIfAborted();
      const ack = await call("progress", { jobId: job.id, localModelChunk: chunk });
      if (ack?.ok !== true) throw new Error("The local chat stream is no longer active.");
    };
    result = await execute(operation, jobSignal, progress, held => { control = held; }, postChunk);
  } catch (error) {
    result = fail(operation, error);
  } finally {
    clearInterval(heartbeat);
    release?.();
    await control?.release?.().catch(() => {});
  }
  activity.record({ env, action: operation.action, detail: describe(operation), ok: result?.isError !== true, error: result?.isError ? result?.content?.[0]?.text : undefined });
  // Never retried: a result that cannot be delivered is lost, and
  // the server says the outcome is unknown. The job's id rides a
  // header too: the server sizes what it reads (a local model's
  // image or speech is larger than any other result) before the body.
  await call("result", { jobId: job.id, result }, { "x-sagax-bridge-job": job.id }).catch(() => {});
}

/** The local_model tasks of one registration, by job id, running beside the
 * loop (LOCAL_MODEL_CONCURRENCY at once, the rest wait a slot). */
export function createLocalTasks(runJob) {
  const tasks = new Map();
  const slots = createTaskSlots(LOCAL_MODEL_CONCURRENCY);
  return {
    has: id => tasks.has(id),
    start: job => { tasks.set(job.id, runJob(job, slots).catch(() => {}).finally(() => tasks.delete(job.id))); },
    /** The tasks this registration took answer to it first: the next
     * registration drops this one's jobs on the server. A server that is
     * gone ends their leases, which stops them. */
    settled: () => Promise.allSettled(tasks.values()),
  };
}
