// Unit test for the SSE backpressure decision (PERF-02). This drives a fake
// response object directly instead of the real HTTP harness index.test.ts
// uses elsewhere: index.ts starts a real server on import, so it can't be
// imported into a unit test, which is why this logic lives in its own file.
import { createServer, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deliverSseFrame,
  encodeSseDataFrame,
  mergeRuntimeDeltaEvents,
  openSseHeartbeat,
  runtimeDeltaStreamKey,
  sseKindSkipsMembershipRecheck,
  SseRuntimeDeltaCoalescer,
  SSE_MAX_BUFFERED_BYTES,
  type SseFanoutClient,
} from "./sse-fanout.ts";

/** A fake client plus a handle on the drain listeners it queued. */
type TestClient = SseFanoutClient & { drains: (() => void)[]; closes: number; aborts: number };

function fakeClient(resOverrides: Partial<SseFanoutClient["res"]> = {}): TestClient {
  const drains: (() => void)[] = [];
  const client: TestClient = {
    backpressured: false,
    drains,
    closes: 0,
    aborts: 0,
    close: () => { client.closes += 1; },
    abort: () => { client.aborts += 1; },
    res: {
      writableLength: 0,
      write: () => true,
      once: (_event: "drain", listener: () => void) => drains.push(listener),
      ...resOverrides,
    },
  };
  return client;
}

describe("encodeSseDataFrame and runtime delta coalesce", () => {
  it("builds one SSE frame string", () => {
    expect(encodeSseDataFrame("s", 3, { kind: "runtime", seq: 3 })).toBe(
      `id: s:3\ndata: ${JSON.stringify({ kind: "runtime", seq: 3 })}\n\n`,
    );
  });

  it("skips membership recheck only for runtime and screen", () => {
    expect(sseKindSkipsMembershipRecheck("runtime")).toBe(true);
    expect(sseKindSkipsMembershipRecheck("screen")).toBe(true);
    expect(sseKindSkipsMembershipRecheck("message")).toBe(false);
    expect(sseKindSkipsMembershipRecheck("bot")).toBe(false);
  });

  it("merges consecutive content.delta payloads on the same stream", () => {
    const first = {
      kind: "runtime",
      event: {
        type: "content.delta",
        threadId: "t1",
        turnId: "turn",
        itemId: "item",
        streamKind: "assistant_text",
        delta: "Hel",
        eventId: "a",
        provider: "claude",
        providerInstanceId: "p",
      },
    };
    const second = {
      kind: "runtime",
      event: { ...first.event, eventId: "b", delta: "lo" },
    };
    expect(runtimeDeltaStreamKey(first.event)).toBe(runtimeDeltaStreamKey(second.event));
    expect(mergeRuntimeDeltaEvents(first, second)).toEqual({
      kind: "runtime",
      event: { ...first.event, delta: "Hello" },
    });
    expect(mergeRuntimeDeltaEvents(first, { ...second, event: { ...second.event, threadId: "other" } })).toBeNull();
  });

  it("coalesces a burst into one flush and keeps order against a later non-delta", async () => {
    vi.useFakeTimers();
    const flushed: Array<Record<string, unknown>> = [];
    const coalescer = new SseRuntimeDeltaCoalescer((payload) => flushed.push(payload), 16);
    const delta = (text: string, eventId: string) => ({
      kind: "runtime",
      event: {
        type: "content.delta",
        threadId: "t1",
        turnId: "turn",
        itemId: "item",
        streamKind: "assistant_text",
        delta: text,
        eventId,
        provider: "claude",
        providerInstanceId: "p",
      },
    });
    // the stream's first text is flushed at once (#1952); the rest coalesces
    expect(coalescer.offer(delta("Hel", "a"))).toBe(true);
    expect(flushed).toHaveLength(1);
    expect((flushed[0]!.event as { delta: string }).delta).toBe("Hel");
    expect(coalescer.offer(delta("lo", "b"))).toBe(true);
    expect(coalescer.offer(delta(" world", "c"))).toBe(true);
    expect(flushed).toHaveLength(1);
    expect(coalescer.offer({ kind: "runtime", event: { type: "turn.completed", threadId: "t1", ok: true } })).toBe(false);
    expect(flushed).toHaveLength(2);
    expect((flushed[1]!.event as { delta: string }).delta).toBe("lo world");
    // after a non-delta frame the next text is a first text again
    expect(coalescer.offer(delta("Next", "d"))).toBe(true);
    expect(flushed).toHaveLength(3);
    vi.useRealTimers();
  });

  it("flushAll before resume publishes held deltas so a reconnect does not lose them (#1971)", () => {
    vi.useFakeTimers();
    const flushed: Array<Record<string, unknown>> = [];
    const coalescer = new SseRuntimeDeltaCoalescer((payload) => flushed.push(payload), 16);
    const delta = (text: string, eventId: string) => ({
      kind: "runtime",
      event: {
        type: "content.delta",
        threadId: "t1",
        turnId: "turn",
        itemId: "item",
        streamKind: "assistant_text",
        delta: text,
        eventId,
        provider: "claude",
        providerInstanceId: "p",
      },
    });
    expect(coalescer.offer(delta("Hel", "a"))).toBe(true);
    expect(coalescer.offer(delta("lo", "b"))).toBe(true);
    expect(flushed).toHaveLength(1);
    // SSE reconnect path: flush before reading the replay buffer.
    coalescer.flushAll();
    expect(flushed).toHaveLength(2);
    expect((flushed[1]!.event as { delta: string }).delta).toBe("lo");
    vi.useRealTimers();
  });
});

describe("record addresses in streamed text (#4507)", () => {
  const delta = (text: string, eventId: string) => ({
    kind: "runtime",
    event: { type: "content.delta", threadId: "t1", turnId: "turn", itemId: "item", streamKind: "assistant_text", delta: text, eventId, provider: "claude", providerInstanceId: "p" },
  });
  const textOf = (flushed: Array<Record<string, unknown>>) => flushed.map((payload) => (payload.event as { delta: string }).delta).join("");

  it("never sends a record address, even when a link is split across three chunks", () => {
    vi.useFakeTimers();
    const flushed: Array<Record<string, unknown>> = [];
    const coalescer = new SseRuntimeDeltaCoalescer((payload) => flushed.push(payload), 16);
    coalescer.offer(delta("Le billet [#4815", "a"));
    coalescer.offer(delta("16](sagax://rec", "b"));
    coalescer.offer(delta("ord/nimbus_desk/ticket/481516) est fermé.", "c"));
    vi.advanceTimersByTime(20);
    coalescer.offer({ kind: "runtime", event: { type: "turn.completed", threadId: "t1", ok: true } });
    const sent = flushed.map((payload) => (payload.event as { delta?: string }).delta ?? "");
    for (const chunk of sent) expect(chunk).not.toMatch(/sagax:/i);
    expect(textOf(flushed.filter((payload) => (payload.event as { type: string }).type === "content.delta"))).toBe("Le billet #481516 est fermé.");
    vi.useRealTimers();
  });

  it("does not hold ordinary text, a bracket that cannot start a record link, or a web link", () => {
    vi.useFakeTimers();
    const flushed: Array<Record<string, unknown>> = [];
    const coalescer = new SseRuntimeDeltaCoalescer((payload) => flushed.push(payload), 16);
    coalescer.offer(delta("Bonjour", "a"));
    expect(textOf(flushed)).toBe("Bonjour");
    coalescer.offer(delta(", voir [la doc](https://desk.example/a) et [x] ici", "b"));
    vi.advanceTimersByTime(16);
    expect(textOf(flushed)).toBe("Bonjour, voir [la doc](https://desk.example/a) et [x] ici");
    // a bracket that could still open a record link waits, a few bytes only, and goes out once it cannot
    coalescer.offer(delta(" puis [not", "c"));
    vi.advanceTimersByTime(16);
    expect(textOf(flushed)).toBe("Bonjour, voir [la doc](https://desk.example/a) et [x] ici puis ");
    coalescer.offer(delta("e](https://desk.example/n).", "d"));
    vi.advanceTimersByTime(16);
    expect(textOf(flushed)).toBe("Bonjour, voir [la doc](https://desk.example/a) et [x] ici puis [note](https://desk.example/n).");
    vi.useRealTimers();
  });
});

describe("deliverSseFrame", () => {
  it("writes multibyte messages as bytes so a slow screen can resume on drain", () => {
    const client = fakeClient({ write: () => false });
    const write = vi.spyOn(client.res, "write");
    const frame = `data: ${"été".repeat(16_000)}\n\n`;
    expect(deliverSseFrame(client, "message", frame)).toBe("sent");
    const chunk = write.mock.calls[0]?.[0];
    expect(Buffer.isBuffer(chunk)).toBe(true);
    expect(chunk?.toString()).toBe(frame);
    expect(deliverSseFrame(client, "screen", "before")).toBe("dropped");
    client.drains[0]!();
    expect(deliverSseFrame(client, "screen", "after")).toBe("sent");
  });

  it("sends normally while write() returns true", () => {
    const client = fakeClient();
    expect(deliverSseFrame(client, "message", "frame-a")).toBe("sent");
    expect(client.backpressured).toBe(false);
  });

  it("marks the client backpressured when write() returns false, without dropping that frame", () => {
    const client = fakeClient({ write: () => false });
    expect(deliverSseFrame(client, "message", "frame-a")).toBe("sent");
    expect(client.backpressured).toBe(true);
  });

  it("drops a replaceable screen frame once backpressured, but never drops a durable event", () => {
    const written: string[] = [];
    const client = fakeClient({
      write: (chunk) => {
        written.push(chunk.toString());
        return false; // stays backpressured for every subsequent frame
      },
    });

    // First screen frame: not backpressured yet, so it's sent — and that
    // write's false return is what sets the flag.
    expect(deliverSseFrame(client, "screen", "screen-1")).toBe("sent");
    expect(client.backpressured).toBe(true);

    // Now backpressured: the next screen capture is replaceable, so it's
    // dropped rather than queued behind the stalled socket.
    expect(deliverSseFrame(client, "screen", "screen-2")).toBe("dropped");

    // A durable event is not droppable — it still goes out even while
    // backpressured.
    expect(deliverSseFrame(client, "message", "message-1")).toBe("sent");

    expect(written).toEqual(["screen-1", "message-1"]);
  });

  it("cuts a client off once buffered bytes exceed the bound, even for a durable event", () => {
    // The assertion changed: a gentle end left the stalled socket's queued
    // bytes in memory. Past the bound the transport is destroyed instead.
    const client = fakeClient({ writableLength: SSE_MAX_BUFFERED_BYTES + 1 });
    expect(deliverSseFrame(client, "message", "message-1")).toBe("disconnected");
    expect(client.aborts).toBe(1);
    expect(client.closes).toBe(0);
  });

  it("destroys the transport when the write itself crosses the bound", () => {
    const client = fakeClient();
    let buffered = SSE_MAX_BUFFERED_BYTES;
    Object.defineProperty(client.res, "writableLength", { configurable: true, get: () => buffered });
    client.res.write = () => {
      buffered += 1;
      return true;
    };
    expect(deliverSseFrame(client, "message", "message-1")).toBe("disconnected");
    expect(client.aborts).toBe(1);
    expect(client.closes).toBe(0);
  });

  it("resumes screen frames once the socket drains", () => {
    // A single screen frame is bigger than the 16 KB highWaterMark, so a
    // perfectly healthy client's write() returns false too. If the flag
    // latched on for the life of the connection, that client would never see
    // another screen frame.
    let full = true;
    const client = fakeClient({ write: () => !full });

    expect(deliverSseFrame(client, "screen", "screen-1")).toBe("sent");
    expect(client.backpressured).toBe(true);
    expect(deliverSseFrame(client, "screen", "screen-2")).toBe("dropped");
    expect(client.drains).toHaveLength(1);

    full = false;
    for (const drain of client.drains) drain();

    expect(client.backpressured).toBe(false);
    expect(deliverSseFrame(client, "screen", "screen-3")).toBe("sent");
  });

  it("queues one drain listener per backpressure episode, not per frame", () => {
    const client = fakeClient({ write: () => false });

    deliverSseFrame(client, "message", "message-1");
    deliverSseFrame(client, "message", "message-2");
    deliverSseFrame(client, "message", "message-3");

    expect(client.backpressured).toBe(true);
    expect(client.drains).toHaveLength(1);
  });

  it("treats a throwing write() as a dead connection", () => {
    const client = fakeClient({
      write: () => {
        throw new Error("socket hang up");
      },
    });
    expect(deliverSseFrame(client, "message", "message-1")).toBe("disconnected");
    expect(client.aborts).toBe(1);
    expect(client.closes).toBe(0);
  });
});

describe("openSseHeartbeat", () => {
  const opened: { close(): void }[] = [];
  afterEach(() => {
    for (const each of opened.splice(0)) each.close();
  });

  /** A response whose client never reads, so ending it leaves bytes queued
   * and the request never sees "close". */
  async function stalledStream() {
    const server = createServer();
    const response = new Promise<ServerResponse>((resolve) => server.once("request", (_req, res) => resolve(res)));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const socket: Socket = connect((server.address() as AddressInfo).port, "127.0.0.1");
    opened.push({ close: () => { socket.destroy(); server.closeAllConnections(); server.close(); } });
    socket.pause();
    socket.write("GET /api/events HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n");
    const res = await response;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${"x".repeat(16 * 1024 * 1024)}\n\n`);
    const errors: Error[] = [];
    const writesAfterEnd: string[] = [];
    const write = res.write.bind(res) as (chunk: string) => boolean;
    res.write = ((chunk: string) => {
      if (res.writableEnded) writesAfterEnd.push(chunk);
      return write(chunk);
    }) as typeof res.write;
    // A paused socket's real queue is up to the OS. These tests report a
    // chosen length so a liveness check is not cut off by the bound.
    let buffered = 0;
    Object.defineProperty(res, "writableLength", { configurable: true, get: () => buffered });
    return {
      res,
      errors,
      writesAfterEnd,
      setBuffered: (bytes: number) => { buffered = bytes; },
      recordErrors: () => res.on("error", (error) => errors.push(error)),
    };
  }

  it("stops, and leaves, before ending the response when the session stops being live", async () => {
    const stream = await stalledStream();
    let live = true;
    const beats = vi.fn();
    const onClose = vi.fn(() => expect(stream.res.writableEnded).toBe(false));
    openSseHeartbeat(stream.res, { everyMs: 10, live: () => live, onClose, onBeat: beats });
    stream.recordErrors();
    await sleep(35);
    expect(beats).toHaveBeenCalled();
    live = false;
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    await sleep(60);
    expect(stream.res.writableEnded).toBe(true);
    expect(stream.res.writableFinished).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
    expect(stream.writesAfterEnd).toEqual([]);
    expect(stream.errors).toEqual([]);
  });

  it("never writes after another path ended the response while its socket stayed open", async () => {
    const stream = await stalledStream();
    const onClose = vi.fn();
    openSseHeartbeat(stream.res, { everyMs: 10, live: () => true, onClose });
    stream.recordErrors();
    await sleep(25);
    stream.res.end();
    await sleep(60);
    expect(stream.res.writableFinished).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
    expect(stream.writesAfterEnd).toEqual([]);
    expect(stream.errors).toEqual([]);
  });

  it("keeps the process up when a write after end fails", async () => {
    // No listener of the test's own: without the heartbeat's, the async
    // 'error' event here would be an uncaught exception.
    const stream = await stalledStream();
    const onClose = vi.fn();
    const close = openSseHeartbeat(stream.res, { everyMs: 1000, live: () => true, onClose });
    stream.res.end();
    stream.res.write("late frame\n\n");
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    close();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("destroys a client past the buffer bound only after it left the fan-out and its heartbeat stopped", async () => {
    const stream = await stalledStream();
    const fanout = new Set<SseFanoutClient>();
    let liveChecks = 0;
    const onClose = vi.fn(() => fanout.delete(client));
    const atDestroy: { inFanout: boolean; closes: number; liveChecks: number }[] = [];
    const destroy = stream.res.destroy.bind(stream.res);
    stream.res.destroy = ((error?: Error) => {
      atDestroy.push({ inFanout: fanout.has(client), closes: onClose.mock.calls.length, liveChecks });
      return destroy(error);
    }) as typeof stream.res.destroy;
    const lifecycle = openSseHeartbeat(stream.res, { everyMs: 10, live: () => ++liveChecks > 0, onClose });
    const client: SseFanoutClient = {
      res: stream.res,
      backpressured: false,
      close: lifecycle,
      abort: () => lifecycle.abort(),
    };
    fanout.add(client);
    stream.recordErrors();
    await vi.waitFor(() => expect(liveChecks).toBeGreaterThan(1));
    stream.setBuffered(SSE_MAX_BUFFERED_BYTES + 1);

    expect(deliverSseFrame(client, "message", "data: durable\n\n")).toBe("disconnected");

    expect(atDestroy).toEqual([{ inFanout: false, closes: 1, liveChecks }]);
    expect(stream.res.destroyed).toBe(true);
    const checksAtEnd = liveChecks;
    client.close();
    client.close();
    await sleep(60);
    expect(atDestroy).toHaveLength(1);
    expect(onClose).toHaveBeenCalledOnce();
    expect(liveChecks).toBe(checksAtEnd);
    expect(stream.writesAfterEnd).toEqual([]);
    expect(stream.errors).toEqual([]);
  });

  it("still destroys the transport after a gentle close has started", async () => {
    const stream = await stalledStream();
    const onClose = vi.fn();
    const close = openSseHeartbeat(stream.res, { everyMs: 60_000, live: () => true, onClose });
    close();
    expect(stream.res.writableEnded).toBe(true);
    expect(stream.res.destroyed).toBe(false);
    close.abort();
    expect(stream.res.destroyed).toBe(true);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

// Both cadence tests need the same stream contract, including backpressure and teardown.
function openTestHeartbeat(everyMs: number) {
  const write = vi.fn(() => true);
  const close = openSseHeartbeat({
    write, end: vi.fn(), destroy: vi.fn(), writableLength: 0, destroyed: false, writableEnded: false, on: vi.fn(),
  }, { everyMs, live: () => true, onClose: vi.fn() });
  return { write, close };
}

it("only schedules heartbeat delays that Node can represent in whole milliseconds", () => {
  vi.useFakeTimers();
  const interval = vi.spyOn(globalThis, "setInterval");
  try {
    for (const [everyMs, expected] of [[2 ** 31, 15_000], [0.4, 15_000], [1, 1], [27.8, 27], [2 ** 31 - 1, 2 ** 31 - 1]] as const) {
      const { close } = openTestHeartbeat(everyMs);
      close();
      expect(interval.mock.calls.at(-1)?.[1]).toBe(expected);
    }
  } finally {
    interval.mockRestore();
    vi.useRealTimers();
  }
});

it("shares an interval per cadence until the last stream closes", () => {
  vi.useFakeTimers();
  const a = openTestHeartbeat(32), b = openTestHeartbeat(32), c = openTestHeartbeat(64);
  try {
    expect(vi.getTimerCount()).toBe(2);
    vi.advanceTimersByTime(32);
    a.close();
    vi.advanceTimersByTime(32);
    expect(a.write).toHaveBeenCalledTimes(1);
    expect(b.write).toHaveBeenCalledTimes(2);
    expect(c.write).toHaveBeenCalledTimes(1);
    b.close();
    expect(vi.getTimerCount()).toBe(1);
    c.close();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    a.close();
    b.close();
    c.close();
    vi.useRealTimers();
  }
});
