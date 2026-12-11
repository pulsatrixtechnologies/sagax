// A routine limit is decided from the sign-in probe cache without waiting
// (probeEngines.ts). A chat backup waits for that same read first
// (candidates). Holding the failed turn until the read finishes is that
// wait, done once, before any subscriber sees the event.

export interface ProbeStamp {
  at: number;
}

/** Solo only. An empty cache, or one older than the probe's lifetime, is
 * not yet known. An organization server does not use this cache. */
export function engineProbesNeedRead(
  kind: string,
  probes: { size: number; values(): Iterable<ProbeStamp> },
  ttlMs: number,
  now = Date.now(),
): boolean {
  if (kind === "perspicax") return false;
  if (!probes.size) return true;
  for (const probe of probes.values()) {
    if (now - probe.at > ttlMs) return true;
  }
  return false;
}

export interface RoutineProbeHoldDeps {
  /** The thread has a bot run still in progress. A person's chat does not wait here. */
  isRoutine: (threadId: string) => boolean;
  needsRead: () => boolean;
  /** The same probe read a chat backup awaits. Resolves when the cache is fresh. */
  awaitRead: () => Promise<unknown>;
  /** Longer than the screen-app hold: a probe has its own timeout. */
  maxMs: number;
}

/** The failed turn of a running routine, held until the probe cache is fresh.
 * Null when the turn is not that case, or the cache is already known: the
 * event is published at once. `maxMs` is the longest the bus may hold it. */
export function holdRoutineTurnForProbes<E extends { type?: string; ok?: boolean; threadId?: string }>(
  event: E,
  deps: RoutineProbeHoldDeps,
): (Promise<E> & { maxMs: number }) | null {
  if (event.type !== "turn.completed" || event.ok !== false) return null;
  const threadId = event.threadId;
  if (!threadId || !deps.isRoutine(threadId) || !deps.needsRead()) return null;
  const held = deps.awaitRead().then(() => event, () => event) as Promise<E> & { maxMs: number };
  held.maxMs = deps.maxMs;
  return held;
}
