// Per-client delivery decision for the SSE broadcast fan-out in index.ts.
// Pulled into its own file — not just its own function — because index.ts
// starts the real HTTP server as an import-time side effect (see the bottom
// of index.ts: `server.listen(...)` runs unconditionally on import), so it
// can never be imported from a plain unit test. This one function has no
// dependency on that module and can be driven directly with a fake response.

import { streamRecordText, withoutRecordLinks } from "../../shared/record-cards.ts";

/** Shape broadcast() needs from an SSE client: a writable response, and the
 * one flag that survives across frames — whether its socket already told us
 * it can't keep up. */
export interface SseFanoutClient {
  res: {
    write(chunk: Buffer): boolean;
    writableLength: number;
    once(event: "drain", listener: () => void): unknown;
  };
  backpressured: boolean;
  /** Leaves the fan-out and stops the heartbeat before ending the response. */
  close(): void;
  /** Leaves the fan-out and stops the heartbeat before destroying the response and its queued output. */
  abort(): void;
}

/** Past this many buffered bytes, the client isn't draining on any useful
 * timeframe: cut it loose rather than let Node's per-connection write buffer
 * grow without bound. Its own EventSource reconnects and replays via
 * Last-Event-ID (server/index.ts's existing replayBuffer/cursorSeq). */
// ponytail: fixed byte bound, not adaptive. Retune from real writableLength
// telemetry (see the audit's validation step) if it trips too eager or late.
export const SSE_MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

export type SseFanoutOutcome = "sent" | "dropped" | "disconnected";

/** One SSE data frame. Broadcast builds this once and hands the same string
 * to every client that receives the unfiltered payload. */
export function encodeSseDataFrame(streamId: string, seq: number, payload: unknown): string {
  return `id: ${streamId}:${seq}\ndata: ${JSON.stringify(payload)}\n\n`;
}

/** High-frequency kinds that must not re-check email membership on every
 * token or screen capture. Membership still runs on durable frames. */
export function sseKindSkipsMembershipRecheck(kind: string): boolean {
  return kind === "runtime" || kind === "screen";
}

type RuntimeDeltaEvent = {
  type?: unknown;
  threadId?: unknown;
  turnId?: unknown;
  itemId?: unknown;
  streamKind?: unknown;
  delta?: unknown;
  synthetic?: unknown;
  eventId?: unknown;
  provider?: unknown;
  providerInstanceId?: unknown;
};

/** Stable key for one streamed text lane (same identity the bus merges on). */
export function runtimeDeltaStreamKey(event: RuntimeDeltaEvent): string | null {
  if (event.type !== "content.delta" || typeof event.threadId !== "string") return null;
  if (typeof event.delta !== "string") return null;
  return [
    event.threadId,
    String(event.provider ?? ""),
    String(event.providerInstanceId ?? ""),
    String(event.turnId ?? ""),
    String(event.itemId ?? ""),
    String(event.streamKind ?? ""),
    event.synthetic === true ? "1" : "0",
  ].join("\0");
}

/** Merge two runtime content.delta payloads that share a stream. Returns
 * null when they cannot share one frame. Wire shape stays a content.delta
 * with concatenated text; eventId stays the first one's. */
export function mergeRuntimeDeltaEvents(
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> | null {
  if (current.kind !== "runtime" || next.kind !== "runtime") return null;
  const a = current.event as RuntimeDeltaEvent | undefined;
  const b = next.event as RuntimeDeltaEvent | undefined;
  if (!a || !b) return null;
  const keyA = runtimeDeltaStreamKey(a);
  const keyB = runtimeDeltaStreamKey(b);
  if (!keyA || keyA !== keyB) return null;
  return {
    ...current,
    event: { ...a, delta: `${String(a.delta)}${String(b.delta)}` },
  };
}

/** How long a broadcast may hold consecutive content.delta frames for one
 * stream before flushing one shared SSE frame to every client. */
export const SSE_DELTA_COALESCE_MS = 16;

/** #4507: the longest a streamed part that could still become a record link
 * waits for its next chunk before it goes out as it is (address removed). */
export const RECORD_LINK_HOLD_MS = 1_500;

/** Holds consecutive content.delta runtime payloads and flushes one shared
 * serialized frame per stream. Used by broadcast so 20 SSE clients do not
 * each pay a stringify, and so a token burst becomes one write per client. */
export class SseRuntimeDeltaCoalescer {
  private pending = new Map<string, { payload: Record<string, unknown>; timer: ReturnType<typeof setTimeout> }>();
  /** Per thread: the stream key whose text last went out, so the first
   * delta of a new stream is flushed at once (#1952). Forgotten on the
   * thread's next non-delta runtime frame. */
  private lastStreamed = new Map<string, string>();
  private readonly flush: (payload: Record<string, unknown>) => void;
  private readonly coalesceMs: number;
  /** #4507: per stream, the text held back while it could still become a
   * record link (`[#481516](sagax://record/...)` split across chunks), so no
   * client ever draws a record address a bot typed. Only a part that starts
   * like one waits; ordinary text never does. */
  private held = new Map<string, { text: string; template: Record<string, unknown>; threadId: string; timer: ReturnType<typeof setTimeout> }>();

  constructor(flush: (payload: Record<string, unknown>) => void, coalesceMs = SSE_DELTA_COALESCE_MS) {
    this.flush = flush;
    this.coalesceMs = coalesceMs;
  }

  /** Queue or merge a runtime frame. Returns true when this call owns it
   * (caller must not fan it out itself). */
  offer(payload: Record<string, unknown>): boolean {
    if (payload.kind !== "runtime" || !payload.event || typeof payload.event !== "object") return false;
    const event = payload.event as RuntimeDeltaEvent;
    const key = runtimeDeltaStreamKey(event);
    if (!key) {
      this.flushAll();
      if (typeof event.threadId === "string") {
        this.releaseHeld(event.threadId);
        this.lastStreamed.delete(event.threadId);
      }
      return false;
    }
    const threadOf = String(event.threadId);
    // another stream of this thread starts: what the last one held goes out
    this.releaseHeld(threadOf, key);
    const before = this.held.get(key);
    if (before) clearTimeout(before.timer);
    const split = streamRecordText(before?.text ?? "", String(event.delta));
    if (split.held) {
      const timer = setTimeout(() => this.releaseHeld(threadOf), RECORD_LINK_HOLD_MS);
      timer.unref?.();
      this.held.set(key, { text: split.held, template: payload, threadId: threadOf, timer });
    } else {
      this.held.delete(key);
    }
    if (!split.ready) return true;
    payload = { ...payload, event: { ...event, delta: split.ready } };
    const existing = this.pending.get(key);
    if (existing) {
      const merged = mergeRuntimeDeltaEvents(existing.payload, payload);
      if (merged) {
        existing.payload = merged;
        return true;
      }
      this.release(key);
    }
    // The first text of a stream goes out at once; what follows coalesces.
    const threadId = String(event.threadId);
    if (this.lastStreamed.get(threadId) !== key) {
      this.lastStreamed.set(threadId, key);
      this.flush(payload);
      return true;
    }
    const timer = setTimeout(() => this.release(key), this.coalesceMs);
    timer.unref?.();
    this.pending.set(key, { payload, timer });
    return true;
  }

  flushAll(): void {
    while (this.pending.size > 0) {
      const key = this.pending.keys().next().value;
      if (key === undefined) break;
      this.release(key);
    }
  }

  /** Send what this thread's streams held (every stream but `keep`), each
   * after its own pending text, with any record address removed. */
  private releaseHeld(threadId: string, keep?: string): void {
    for (const [key, entry] of this.held) {
      if (entry.threadId !== threadId || key === keep) continue;
      this.held.delete(key);
      clearTimeout(entry.timer);
      this.release(key);
      const text = withoutRecordLinks(entry.text);
      if (!text) continue;
      const event = entry.template.event as Record<string, unknown>;
      this.flush({ ...entry.template, event: { ...event, delta: text } });
    }
  }

  private release(key: string): void {
    const entry = this.pending.get(key);
    if (!entry) return;
    this.pending.delete(key);
    clearTimeout(entry.timer);
    this.flush(entry.payload);
  }
}

/** One client's fate for one frame.
 *
 * Screen captures are replaceable: once a client is backpressured, skip them
 * until it drains, since the next capture supersedes whatever was dropped.
 * Durable events (messages, bot/group state, config, ...) are never
 * silently dropped here — they're written regardless of the backpressure
 * flag. The only way a durable event goes missing is the bound below, which
 * disconnects the client outright so its next reconnect replays what it
 * missed instead of silently losing it. */
export function deliverSseFrame(client: SseFanoutClient, kind: string, frame: string): SseFanoutOutcome {
  if (client.res.writableLength > SSE_MAX_BUFFERED_BYTES) {
    client.abort();
    return "disconnected";
  }
  if (client.backpressured && kind === "screen") return "dropped";
  try {
    // A string can cross the HTTP byte threshold without reaching the socket's character threshold for drain.
    const writable = client.res.write(Buffer.from(frame));
    if (client.res.writableLength > SSE_MAX_BUFFERED_BYTES) {
      client.abort();
      return "disconnected";
    }
    if (!writable && !client.backpressured) {
      // write() returns false as soon as buffered bytes pass the socket's
      // 16 KB highWaterMark, which a single screen frame clears on its own —
      // so this says "hasn't drained yet", not "is a slow client". Without
      // the drain listener the flag latches on for the life of the
      // connection and screen streaming never resumes. One listener per
      // transition into backpressure, never one per frame.
      client.backpressured = true;
      client.res.once("drain", () => {
        client.backpressured = false;
      });
    }
    return "sent";
  } catch {
    client.abort();
    return "disconnected";
  }
}

/** What the heartbeat needs from a response (a ServerResponse in practice). */
export interface SseHeartbeatStream {
  write(chunk: string): boolean;
  end(): void;
  destroy(): void;
  writableLength: number;
  writableEnded: boolean;
  destroyed: boolean;
  on(event: "error", listener: (error: Error) => void): unknown;
}

export interface SseLifecycle {
  (): void;
  abort(): void;
}

const SSE_HEARTBEAT_FRAME = `: keepalive\n\ndata: ${JSON.stringify({ kind: "ping" })}\n\n`;

const heartbeats = new Map<number, { timer: ReturnType<typeof setInterval>; ticks: Set<() => void> }>();

export function subscribeHeartbeat(delayMs: number, tick: () => void): () => void {
  // Node substitutes a 1 ms timer for out-of-range delays.
  const everyMs = delayMs >= 1 && delayMs <= 2_147_483_647 ? Math.floor(delayMs) : 15_000;
  let group = heartbeats.get(everyMs);
  if (!group) {
    const ticks = new Set<() => void>();
    const timer = setInterval(() => {
      // A callback can register a replacement stream. It starts next tick.
      const current = [...ticks];
      for (const beat of current) {
        if (!ticks.has(beat)) continue;
        try { beat(); } catch { /* One broken stream must not interrupt the others. */ }
      }
    }, everyMs);
    timer.unref?.();
    group = { timer, ticks };
    heartbeats.set(everyMs, group);
  }
  group.ticks.add(tick);
  return () => {
    if (!group.ticks.delete(tick) || group.ticks.size) return;
    clearInterval(group.timer);
    heartbeats.delete(everyMs);
  };
}

/** The callable lifecycle ends a live response gently. `abort` destroys the
 * transport even if that gentle close has begun, so a full write queue is
 * dropped instead of staying in memory. Both stop the heartbeat and run
 * `onClose` once. `onBeat` runs after a frame that fit.
 *
 * Node reports a failed write (one after end(), say) as an asynchronous
 * `error` event on the response. Without a listener that event is an
 * uncaught exception and the whole server exits, so the stream listens for
 * it here, once, and destroys the transport. */
export function openSseHeartbeat(
  res: SseHeartbeatStream,
  options: { everyMs: number; live: () => boolean; onClose: () => void; onBeat?: () => void },
): SseLifecycle {
  let open = true;
  let unsubscribe = () => {};
  const finish = () => {
    if (!open) return;
    open = false;
    unsubscribe();
    options.onClose();
  };
  const close = Object.assign(() => {
    if (!open) return;
    try { finish(); } finally {
      if (!res.writableEnded && !res.destroyed) {
        try { res.end(); } catch { /* already gone */ }
      }
    }
  }, {
    abort() {
      try { finish(); } finally {
        if (!res.destroyed) {
          try { res.destroy(); } catch { /* already gone */ }
        }
      }
    },
  });
  unsubscribe = subscribeHeartbeat(options.everyMs, () => {
    if (res.writableEnded || res.destroyed || !options.live()) return close();
    if (res.writableLength > SSE_MAX_BUFFERED_BYTES) return close.abort();
    try {
      res.write(SSE_HEARTBEAT_FRAME);
      if (res.writableLength > SSE_MAX_BUFFERED_BYTES) close.abort();
      else options.onBeat?.();
    } catch {
      close.abort();
    }
  });
  res.on("error", close.abort);
  return close;
}
