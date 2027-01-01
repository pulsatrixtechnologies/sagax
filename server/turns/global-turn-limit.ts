import { showCapacityWait } from "../index-leaves/noteSandboxClusterWait.ts";

type Request = {
  person: string;
  current(): boolean;
  paused(): boolean;
  waiting(value: boolean): void;
};
type Release = () => void;
type Pending = { request: Request; resolve(value?: Release): void };

/** One queue per server. Claims already own their normal thread or room,
 * so Stop and Steer still address the original turn. Only count runnable
 * work: an open approval or a child turn can be what frees its parent. */
export class GlobalTurnLimit {
  private readonly running = new Set<Request>();
  private readonly line = new Map<string, Pending[]>();
  private last?: string;
  private timer?: ReturnType<typeof setInterval>;

  private readonly limit: () => number | undefined;

  constructor(limit: () => number | undefined) { this.limit = limit; }

  enter(request: Request): Release | Promise<Release | undefined> {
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
    for (const r of this.running) if (!r.paused() && ++used >= cap) return false;
    return true;
  }

  private start(request: Request): Release {
    this.running.add(request);
    this.last = request.person;
    return () => {
      if (this.running.delete(request) && this.line.size) this.drain();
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

export function enterGlobalTurn(host: Record<string, any>, threadId: string, generation: string, current: () => boolean) {
  let queue = servers.get(host.store);
  if (!queue) {
    queue = new GlobalTurnLimit(() => host.cfg.threads?.maxGlobalTurns);
    servers.set(host.store, queue);
  }
  let hide: Release | undefined;
  return queue.enter({
    person: host.turnSpeakerPrincipals.get(threadId) || host.joinPerson(threadId) || "local",
    current,
    // A dispatched assignment can outlive its requester or run alongside it.
    // Only a wait belonging to this generation yields the slot.
    paused: () => host.watchdog.peek(threadId)?.waitingOnHuman ||
      [...host.awaitedAsks].some(ask => ask.callerGeneration === generation) ||
      host.coordinator.node(generation)?.status === "waiting",
    waiting(value) {
      if (value) hide = showCapacityWait(host, threadId, generation);
      else hide?.();
      for (const ask of host.awaitedAsks) {
        if (ask.threadId === threadId) ask.capacityWait?.(value);
      }
    },
  });
}
