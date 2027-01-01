import { showCapacityWait } from "../index-leaves/noteSandboxClusterWait.ts";

type Request = {
  person: string;
  threadId: string;
  current(): boolean;
  paused(): boolean;
  waiting(value: boolean): void;
};
type Release = () => void;
/** A working turn held inside a call until the turn of another thread (or a
 * person, no thread) answers. `returned`: when that turn gave its place back. The
 * caller is then about to go on and counts again, before the next one is let in. */
type Wait = { caller?: Request; threadId?: string; returned?: number };
/** How long a caller may take to see that answer. Still waiting after it: the
 * awaited turn handed its work further, and that work needs the place. */
const ANSWER_SEEN_MS = 3_000;
type Pending = { request: Request; resolve(value?: Release): void };

/** One queue per server. Claims already own their normal thread or room,
 * so Stop and Steer still address the original turn. Only count runnable
 * work: an open approval or a child turn can be what frees its parent. */
export class GlobalTurnLimit {
  private readonly running = new Set<Request>();
  private readonly line = new Map<string, Pending[]>();
  private readonly waits = new Set<Wait>();
  private last?: string;
  private timer?: ReturnType<typeof setInterval>;

  private readonly limit: () => number | undefined;

  constructor(limit: () => number | undefined) { this.limit = limit; }

  /** Counts the turn now running on a thread as waiting, until the returned
   * function runs. That turn only: a later one there is not waiting. */
  hold(callerThreadId: string, wait: Wait): Release {
    for (const request of this.running) if (request.threadId === callerThreadId) wait.caller = request;
    if (!wait.caller) return () => {};
    this.waits.add(wait);
    return () => { this.waits.delete(wait); };
  }

  private awaits(caller: Request): boolean {
    for (const wait of this.waits) if (wait.caller === caller && (wait.returned === undefined || performance.now() - wait.returned >= ANSWER_SEEN_MS)) return true;
    return false;
  }

  private mark(threadId: string, returned: boolean) {
    for (const wait of this.waits) if (wait.threadId === threadId) wait.returned = returned ? performance.now() : undefined;
  }

  enter(request: Request): Release | Promise<Release | undefined> {
    // The awaited turn, or the one that takes it over, now needs a place.
    this.mark(request.threadId, false);
    if (!this.line.size && this.available()) return this.start(request);
    request.waiting(true);
    return new Promise(resolve => {
      const list = this.line.get(request.person) ?? [];
      list.push({ request, resolve });
      this.line.set(request.person, list);
      // Recheck live claims, approvals and config even without a completion.
      this.timer ??= setInterval(() => this.drain(), 100);
      this.drain();
    });
  }

  private available() {
    const cap = this.limit();
    if (cap === undefined || this.running.size < cap) return true;
    let used = 0;
    for (const r of this.running) if (!r.paused() && !this.awaits(r) && ++used >= cap) return false;
    return true;
  }

  private start(request: Request): Release {
    this.running.add(request);
    this.last = request.person;
    return () => {
      if (!this.running.delete(request)) return;
      // Its callers go on before anyone in line takes the place.
      this.mark(request.threadId, true);
      if (this.line.size) this.drain();
    };
  }

  drain() {
    for (const [person, list] of this.line) {
      const live = list.filter(({ request, resolve }) => {
        if (request.current()) return true;
        request.waiting(false);
        resolve();
        return false;
      });
      if (live.length) this.line.set(person, live);
      else this.line.delete(person);
    }
    while (this.line.size && this.available()) {
      // Rotate a person to the back after each grant, never their individual requests.
      const people = this.line.keys();
      let person = people.next().value!;
      if (this.line.size > 1 && person === this.last) person = people.next().value!;
      const list = this.line.get(person)!;
      const next = list.shift()!;
      this.line.delete(person);
      if (list.length) this.line.set(person, list);
      next.request.waiting(false);
      next.resolve(this.start(next.request));
    }
    if (!this.line.size && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}

const servers = new WeakMap<object, GlobalTurnLimit>();

/** A call of a working turn that blocks until another thread's turn answers:
 * the caller gives its place back meanwhile. Never for a call that returns at
 * once (a hand-off, a comparison): its caller goes on working. No caller
 * thread: nothing here waits (an external runtime, a person's own client). */
export function awaitedTurn(store: object, callerThreadId: string | undefined, threadId?: string) {
  const wait: Wait = { threadId };
  const begin = (): Release => (callerThreadId && servers.get(store)?.hold(callerThreadId, wait)) || (() => {});
  return {
    begin,
    /** One sleep of a polling call; what the wait saw is kept for the next. */
    async pause(ms: number) {
      const end = begin();
      try { await new Promise<void>(resolve => setTimeout(resolve, ms)); } finally { end(); }
    },
  };
}

/** The same for a card asked from inside a call, which a person answers. */
export async function awaitedPerson<T>(store: object, callerThreadId: string | undefined, answer: Promise<T>): Promise<T> {
  const end = awaitedTurn(store, callerThreadId).begin();
  try { return await answer; } finally { end(); }
}

export function enterGlobalTurn(host: Record<string, any>, threadId: string, generation: string, current: () => boolean) {
  let queue = servers.get(host.store);
  if (!queue) {
    queue = new GlobalTurnLimit(() => host.cfg.threads?.maxGlobalTurns);
    servers.set(host.store, queue);
  }
  let hide: Release | undefined, resumeRun: Release | undefined;
  return queue.enter({
    threadId,
    person: host.turnSpeakerPrincipals.get(threadId) || host.joinPerson(threadId) || "local",
    current,
    // A dispatched assignment can outlive its requester or run alongside it.
    // Only a wait belonging to this generation yields the slot.
    paused: () => host.watchdog.peek(threadId)?.waitingOnHuman ||
      host.coordinator.node(generation)?.status === "waiting",
    waiting(value) {
      if (value) {
        hide = showCapacityWait(host, threadId, generation);
        resumeRun = host.routines?.holdRunLimit(threadId);
      } else {
        hide?.();
        resumeRun?.();
      }
      for (const ask of host.awaitedAsks) {
        if (ask.threadId === threadId) ask.capacityWait?.(value);
      }
    },
  });
}
