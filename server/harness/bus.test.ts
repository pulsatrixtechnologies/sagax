// The bus is the seam every client depends on: events must arrive
// stamped with their instanceId, cross-driver leaks must be dropped, and
// neither logging nor a broken listener may take down the stream.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EVENTS_DIR, ensureDirs } from "../config.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { makeFakeDriver } from "../testing/fake-driver.ts";
import { noteFilledSecret, resetFilledSecrets } from "../vault/filled-secret-guard.ts";
import { EventBus, GATE_MAX_MS } from "./bus.ts";

const redactCalls = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock("../redact.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../redact.ts")>();
  return {
    ...actual,
    redactSecrets: (input: unknown, depth?: number) => {
      if (depth === undefined) redactCalls.texts.push(JSON.stringify(input));
      return actual.redactSecrets(input, depth);
    },
  };
});

const QUEUE_LIMIT = 4096;

const testEvent = (over: Partial<RuntimeEvent> = {}): RuntimeEvent =>
  ({
    eventId: "ev-1",
    provider: "fake",
    threadId: "thread-1",
    createdAt: new Date().toISOString(),
    type: "turn.started",
    ...over,
  }) as RuntimeEvent;

async function liveInstance() {
  const fake = makeFakeDriver();
  await fake.driver.create({
    instanceId: "inst-1",
    displayName: undefined,
    environment: {},
    enabled: true,
    config: {},
  });
  return fake.created.get("inst-1")!;
}

describe("EventBus", () => {
  beforeEach(() => {
    rmSync(EVENTS_DIR, { recursive: true, force: true });
    ensureDirs();
  });

  it("stamps events from an attached adapter with the instanceId", async () => {
    const { instance, emit } = await liveInstance();
    const bus = new EventBus();
    bus.attach([instance]);
    const seen: RuntimeEvent[] = [];
    bus.subscribe((e) => seen.push(e));

    emit(testEvent());
    expect(seen).toHaveLength(1);
    expect(seen[0].providerInstanceId).toBe("inst-1");
    await bus.flush();
  });

  it("drops events claiming a different driver kind (cross-driver invariant)", async () => {
    const { instance, emit } = await liveInstance();
    const bus = new EventBus();
    bus.attach([instance]);
    const seen: RuntimeEvent[] = [];
    bus.subscribe((e) => seen.push(e));

    emit(testEvent({ provider: "impostor" }));
    expect(seen).toHaveLength(0);
  });

  it("tees every published event to the per-thread NDJSON log", async () => {
    const bus = new EventBus();
    bus.publish(testEvent({ threadId: "log-me" }));
    await bus.flush();

    const logged = readFileSync(join(EVENTS_DIR, "log-me.ndjson"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(logged).toHaveLength(1);
    expect(logged[0].type).toBe("turn.started");
  });

  it("redacts credential-shaped content before writing the NDJSON log", async () => {
    const key = `sk-ant-api03-${"abcdefghijklmnopqrstuvwxyz0123456789"}`;
    const bus = new EventBus();
    bus.publish(testEvent({
      threadId: "redacted-log",
      type: "runtime.error",
      message: `provider returned ${key}`,
    }));
    await bus.flush();

    const logged = readFileSync(join(EVENTS_DIR, "redacted-log.ndjson"), "utf8");
    expect(logged).not.toContain(key);
    expect(logged).toContain("«redacted");
  });

  it("redacts and serializes each event once on its way to the log (port de l'amont)", async () => {
    const key = "sk-ant-api03-" + "z".repeat(48);
    const bus = new EventBus();
    redactCalls.texts.length = 0;
    bus.publish(testEvent({ threadId: "once-log", type: "runtime.error", message: `login failed with ${key}` } as Partial<RuntimeEvent>));
    await bus.flush();
    expect(redactCalls.texts.filter((text) => text.includes("login failed"))).toHaveLength(1);
    const logged = readFileSync(join(EVENTS_DIR, "once-log.ndjson"), "utf8");
    expect(logged).toContain("login failed with");
    expect(logged).not.toContain(key);
  });

  it("redacts a content.delta on the hot log path without keeping the key", async () => {
    const key = "sk-ant-api03-" + "y".repeat(48);
    const bus = new EventBus();
    bus.publish(testEvent({
      threadId: "delta-log",
      type: "content.delta",
      streamKind: "assistant_text",
      delta: `token ${key} more`,
      turnId: "t1",
      itemId: "i1",
    } as Partial<RuntimeEvent>));
    await bus.flush();
    const logged = readFileSync(join(EVENTS_DIR, "delta-log.ndjson"), "utf8");
    expect(logged).not.toContain(key);
    expect(logged).toContain("«redacted");
  });

  it("reports an incomplete log once while continuing live delivery", async () => {
    rmSync(EVENTS_DIR, { recursive: true, force: true });
    const bus = new EventBus();
    const seen: RuntimeEvent[] = [];
    bus.subscribe((e) => seen.push(e));

    bus.publish(testEvent());
    bus.publish(testEvent({ eventId: "ev-2", type: "turn.completed", ok: true }));
    expect(seen.map((event) => event.eventId)).toEqual(["ev-1", "ev-2"]);
    await bus.flush();

    expect(seen).toHaveLength(3);
    expect(seen[2]).toMatchObject({
      type: "runtime.error",
      threadId: "thread-1",
      message: expect.stringContaining("event history is incomplete"),
    });
    expect(seen.filter((event) => event.type === "runtime.error")).toHaveLength(1);
    expect(existsSync(EVENTS_DIR)).toBe(false);
  });

  it("writes the incomplete marker before the first event after logging recovers", async () => {
    let failing = true;
    const writes: string[] = [];
    const append = vi.fn((_path: string, data: string) => {
      if (failing) throw new Error("disk full");
      writes.push(data);
    });
    const bus = new EventBus(append);
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));

    bus.publish(testEvent());
    await bus.flush();
    failing = false;
    bus.publish(testEvent({ eventId: "ev-2", type: "turn.completed", ok: true }));
    await bus.flush();
    bus.publish(testEvent({ eventId: "ev-3" }));
    await bus.flush();

    const recovered = writes[0].trim().split("\n").map((line) => JSON.parse(line));
    expect(recovered.map((event) => event.type)).toEqual(["runtime.error", "turn.completed"]);
    expect(recovered[0].message).toContain("event history is incomplete");
    expect(writes[1].trim()).toContain('"eventId":"ev-3"');
    expect(seen.filter((event) => event.type === "runtime.error")).toHaveLength(1);
  });

  it("a throwing listener does not starve the others", async () => {
    const bus = new EventBus();
    const seen: RuntimeEvent[] = [];
    bus.subscribe(() => {
      throw new Error("bad listener");
    });
    bus.subscribe((e) => seen.push(e));

    bus.publish(testEvent());
    expect(seen).toHaveLength(1);
    await bus.flush();
  });

  it("unsubscribe and detachAll stop delivery", async () => {
    const { instance, emit } = await liveInstance();
    const bus = new EventBus();
    bus.attach([instance]);
    const seen: RuntimeEvent[] = [];
    const unsub = bus.subscribe((e) => seen.push(e));

    emit(testEvent());
    unsub();
    emit(testEvent());
    expect(seen).toHaveLength(1);

    const seenAfterDetach: RuntimeEvent[] = [];
    bus.subscribe((e) => seenAfterDetach.push(e));
    bus.detachAll();
    emit(testEvent());
    expect(seenAfterDetach).toHaveLength(0);
    await bus.flush();
  });

  it("batches adjacent lines in publish order and flushes them on a terminal event", async () => {
    const writes: string[] = [];
    const append = vi.fn((_path: string, data: string) => {
      writes.push(data);
    });
    const bus = new EventBus(append);
    bus.publish(testEvent({ eventId: "a" }));
    bus.publish(testEvent({ eventId: "b" }));
    bus.publish(testEvent({ eventId: "c", type: "turn.completed", ok: true }));
    await bus.flush();

    expect(append).toHaveBeenCalledTimes(1);
    const ids = writes[0].trim().split("\n").map((line) => JSON.parse(line).eventId as string);
    expect(ids).toEqual(["a", "b", "c"]);
  });

  it("keeps later lines behind an append that is still in flight", async () => {
    let release: (() => void) | undefined;
    const writes: string[] = [];
    const append = vi.fn((_path: string, data: string) => {
      if (!release) {
        return new Promise<void>((resolve) => {
          release = () => {
            writes.push(data);
            resolve();
          };
        });
      }
      writes.push(data);
    });
    const bus = new EventBus(append);
    bus.publish(testEvent({ eventId: "a" }));
    bus.publish(testEvent({ eventId: "b" }));
    await Promise.resolve();
    expect(append).toHaveBeenCalledTimes(1);
    bus.publish(testEvent({ eventId: "c" }));
    release?.();
    await bus.flush();

    const ids = writes.flatMap((chunk) => chunk.trim().split("\n").map((line) => JSON.parse(line).eventId as string));
    expect(ids).toEqual(["a", "b", "c"]);
  });

  it("stops queueing once the log buffer is full and warns once", async () => {
    const writes: string[] = [];
    const append = vi.fn((_path: string, data: string) => {
      writes.push(data);
    });
    const bus = new EventBus(append);
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));
    for (let i = 0; i < QUEUE_LIMIT + 4; i++) bus.publish(testEvent({ eventId: `e${i}` }));
    await bus.flush();

    expect(seen.filter((event) => event.type === "runtime.error")).toHaveLength(1);
    const lines = writes.flatMap((chunk) => chunk.trim().split("\n").map((line) => JSON.parse(line) as { eventId: string; type: string }));
    const kept = lines.filter((line) => /^e\d+$/.test(line.eventId)).map((line) => line.eventId);
    expect(kept).toEqual(Array.from({ length: QUEUE_LIMIT }, (_, i) => `e${i}`));
    expect(lines.some((line) => line.type === "runtime.error")).toBe(true);
    expect(kept).not.toContain(`e${QUEUE_LIMIT}`);
  });

  it("logs large tool results from bots working together on a healthy disk, without a gap warning", async () => {
    const bus = new EventBus();
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));
    const output = "x".repeat(320_000);
    for (let i = 0; i < 5; i++) {
      bus.publish(testEvent({ eventId: `result-${i}`, threadId: `worker-${i}`, type: "item.completed", item: { id: `tool-${i}`, kind: "tool", output } } as Partial<RuntimeEvent>));
    }
    await bus.flush();

    expect(seen.filter((event) => event.type === "runtime.error")).toEqual([]);
    for (let i = 0; i < 5; i++) {
      expect(readFileSync(join(EVENTS_DIR, `worker-${i}.ndjson`), "utf8")).toContain(`"eventId":"result-${i}"`);
    }
  });

  it("keeps publication order in the log when a listener publishes from inside delivery", async () => {
    const writes: string[] = [];
    const bus = new EventBus((_path: string, data: string) => { writes.push(data); });
    const seen: string[] = [];
    bus.subscribe((event) => {
      seen.push(event.eventId);
      if (event.eventId === "a") bus.publish(testEvent({ eventId: "nested", type: "runtime.notice", message: "from a listener" } as Partial<RuntimeEvent>));
    });
    bus.publish(testEvent({ eventId: "a" }));
    bus.publish(testEvent({ eventId: "b" }));
    await bus.flush();

    const ids = writes.flatMap((chunk) => chunk.trim().split("\n").map((line) => JSON.parse(line).eventId as string));
    expect(ids).toEqual(["a", "nested", "b"]);
    expect(seen).toEqual(["a", "nested", "b"]);
  });

  it("never drops a turn's end when the log buffer is full, and marks the gap right before it", async () => {
    const writes: string[] = [];
    const bus = new EventBus((_path: string, data: string) => { writes.push(data); });
    for (let i = 0; i < QUEUE_LIMIT + 4; i++) bus.publish(testEvent({ eventId: `e${i}` }));
    bus.publish(testEvent({ eventId: "done", type: "turn.completed", ok: true } as Partial<RuntimeEvent>));
    // Another thread's end, with nothing of its own lost, lands unmarked.
    bus.publish(testEvent({ eventId: "other-done", threadId: "thread-2", type: "turn.completed", ok: true } as Partial<RuntimeEvent>));
    bus.publish(testEvent({ eventId: "error-end", threadId: "thread-3", type: "runtime.error", message: "boom", terminal: true } as Partial<RuntimeEvent>));
    await bus.flush();

    const lines = writes.flatMap((chunk) => chunk.trim().split("\n").map((line) => JSON.parse(line) as { eventId: string; threadId: string; type: string; message?: string }));
    const first = lines.filter((line) => line.threadId === "thread-1");
    expect(first.slice(0, QUEUE_LIMIT).map((line) => line.eventId)).toEqual(Array.from({ length: QUEUE_LIMIT }, (_, i) => `e${i}`));
    expect(first.slice(QUEUE_LIMIT).map((line) => line.type)).toEqual(["runtime.error", "turn.completed"]);
    expect(first.at(-1)!.eventId).toBe("done");
    expect(lines.filter((line) => line.threadId === "thread-2").map((line) => line.eventId)).toEqual(["other-done"]);
    expect(lines.filter((line) => line.threadId === "thread-3").map((line) => line.eventId)).toEqual(["error-end"]);
  });

  it("bounds the shutdown flush and says when the log did not finish", async () => {
    const stuck = new EventBus(() => new Promise<void>(() => {}));
    stuck.publish(testEvent({ eventId: "never" }));
    await expect(stuck.flushWithin(20)).resolves.toBe(false);

    const writes: string[] = [];
    const healthy = new EventBus((_path: string, data: string) => { writes.push(data); });
    healthy.publish(testEvent({ eventId: "landed" }));
    await expect(healthy.flushWithin(1_000)).resolves.toBe(true);
    expect(writes.join("")).toContain('"eventId":"landed"');
  });

  it("keeps the overflow marker before newly accepted events after the gap", async () => {
    const writes: string[] = [];
    let release!: () => void;
    const bus = new EventBus((_path, data) => {
      writes.push(data);
      if (writes.length === 1) return new Promise<void>(resolve => { release = resolve; });
    });
    for (let i = 0; i < QUEUE_LIMIT + 4; i++) bus.publish(testEvent({ eventId: `e${i}` }));
    await Promise.resolve(); // The active batch frees room for another event.
    bus.publish(testEvent({ eventId: "after-gap" }));
    release();
    await bus.flush();
    const lines = writes.flatMap(chunk => chunk.trim().split("\n").map(line => JSON.parse(line)));
    expect(lines.slice(0, QUEUE_LIMIT).map(event => event.eventId)).toEqual(Array.from({ length: QUEUE_LIMIT }, (_, i) => `e${i}`));
    expect(lines[QUEUE_LIMIT].type).toBe("runtime.error");
    expect(lines[QUEUE_LIMIT + 1].eventId).toBe("after-gap");
  });

  it("does not put an overflow marker before accepted events already in the active batch", async () => {
    const writes: string[] = [];
    let release!: () => void;
    const bus = new EventBus((_path, data) => {
      writes.push(data);
      if (writes.length === 1) return new Promise<void>(resolve => { release = resolve; });
    });
    bus.publish(testEvent({ threadId: "other", eventId: "blocking" }));
    bus.publish(testEvent({ eventId: "before-gap" }));
    await Promise.resolve();
    for (let i = 0; i < QUEUE_LIMIT; i++) bus.publish(testEvent({ threadId: "other", eventId: `e${i}` }));
    bus.publish(testEvent({ eventId: "dropped" }));
    bus.publish(testEvent({ eventId: "done", type: "turn.completed", ok: true }));
    release();
    await bus.flush();
    const lines = writes.flatMap(chunk => chunk.trim().split("\n").map(line => JSON.parse(line)))
      .filter(event => event.threadId === "thread-1");
    expect(lines.map(event => event.type)).toEqual(["turn.started", "runtime.error", "turn.completed"]);
    expect(lines[0].eventId).toBe("before-gap");
  });

  it("does not report a successful shutdown flush after an append fails", async () => {
    let failing = true;
    const writes: string[] = [];
    const bus = new EventBus((_path, data) => {
      if (failing) throw new Error("disk full");
      writes.push(data);
    });
    bus.publish(testEvent());
    await expect(bus.flushWithin(1_000)).resolves.toBe(false);
    await expect(bus.flushWithin(1_000)).resolves.toBe(false);
    failing = false;
    bus.publish(testEvent({ eventId: "recovered" }));
    await expect(bus.flushWithin(1_000)).resolves.toBe(true);
    expect(writes.join("")).toContain("event history is incomplete");
  });

  it("flushes queued lines when an instance detaches", async () => {
    const bus = new EventBus();
    bus.publish(testEvent({ threadId: "detach-me", eventId: "d1" }));
    bus.detach("missing");
    await bus.flush();

    const logged = readFileSync(join(EVENTS_DIR, "detach-me.ndjson"), "utf8");
    expect(logged).toContain('"eventId":"d1"');
  });
});

// A provider streams a reply as many small text deltas. The bus publishes
// them merged, at most one per thread every 50 ms, so the log, the listeners
// and every connected client handle a few frames per second instead of one
// per token. Nothing else is delayed, and nothing changes order.
describe("EventBus streamed text", () => {
  const delta = (text: string, over: Partial<RuntimeEvent> = {}): RuntimeEvent =>
    testEvent({ type: "content.delta", streamKind: "assistant_text", delta: text, turnId: "turn-1", ...over } as Partial<RuntimeEvent>);
  const logged = (threadId: string) =>
    readFileSync(join(EVENTS_DIR, `${threadId}.ndjson`), "utf8").trim().split("\n").map((line) => JSON.parse(line) as RuntimeEvent);
  const summary = (events: RuntimeEvent[]) =>
    events.map((event) => (event.type === "content.delta" ? `${event.threadId}:${event.streamKind}:${event.delta}` : `${event.threadId}:${event.type}`));

  beforeEach(() => {
    rmSync(EVENTS_DIR, { recursive: true, force: true });
    ensureDirs();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("publishes a stream's first text at once, then merges the deltas that arrive within 50 ms", async () => {
    const bus = new EventBus();
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));

    // the first word is not held: the person sees the reply start (#1952)
    bus.publish(delta("Hel", { eventId: "d1" }));
    expect(summary(seen)).toEqual(["thread-1:assistant_text:Hel"]);
    expect(seen[0]).toMatchObject({ eventId: "d1", turnId: "turn-1" });
    bus.publish(delta("lo, ", { eventId: "d2" }));
    vi.advanceTimersByTime(30);
    bus.publish(delta("world", { eventId: "d3" }));
    expect(seen).toHaveLength(1);

    vi.advanceTimersByTime(20);
    expect(summary(seen)).toEqual(["thread-1:assistant_text:Hel", "thread-1:assistant_text:lo, world"]);
    expect(seen[1]).toMatchObject({ eventId: "d2", turnId: "turn-1" });
    await bus.flush();
    // The log wrote one line per published text ("Hel", then "lo, world"). It now writes a line of text once that
    // line has ended, so a secret that arrives in two texts is never written in two halves (the tests below): the
    // same words, on one line, under the id of the text that finished them.
    expect(summary(logged("thread-1"))).toEqual(["thread-1:assistant_text:Hello, world"]);
    expect(logged("thread-1")[0]).toMatchObject({ eventId: "d2" });

    bus.publish(delta("!", { eventId: "d4" }));
    expect(seen).toHaveLength(2);
    vi.advanceTimersByTime(50);
    expect(summary(seen)).toEqual(["thread-1:assistant_text:Hel", "thread-1:assistant_text:lo, world", "thread-1:assistant_text:!"]);
    await bus.flush();
  });

  it("flushPendingText publishes held deltas at once without waiting for the merge timer (#1971)", async () => {
    const bus = new EventBus();
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));
    bus.publish(delta("Hel", { eventId: "d1" }));
    bus.publish(delta("lo", { eventId: "d2" }));
    expect(seen).toHaveLength(1);
    bus.flushPendingText();
    expect(summary(seen)).toEqual(["thread-1:assistant_text:Hel", "thread-1:assistant_text:lo"]);
    await bus.flush();
  });

  it("publishes the text that resumes after another event at once", async () => {
    const bus = new EventBus();
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));

    bus.publish(delta("Let me look"));
    bus.publish(delta(" closer"));
    bus.publish(testEvent({ eventId: "tool", type: "item.started", itemType: "tool", title: "Read", turnId: "turn-1" }));
    bus.publish(delta("Found it"));
    expect(summary(seen)).toEqual(["thread-1:assistant_text:Let me look", "thread-1:assistant_text: closer", "thread-1:item.started", "thread-1:assistant_text:Found it"]);
    bus.publish(delta(", here"));
    expect(seen).toHaveLength(4);
    vi.advanceTimersByTime(50);
    expect(summary(seen).at(-1)).toBe("thread-1:assistant_text:, here");
    await bus.flush();
  });

  it("publishes the waiting text before any other event on that thread", async () => {
    const bus = new EventBus();
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));

    bus.publish(delta("Let me check"));
    bus.publish(testEvent({ eventId: "tool", type: "item.started", itemType: "tool", title: "Read", turnId: "turn-1" }));
    bus.publish(delta("Done"));
    bus.publish(testEvent({ eventId: "text", type: "item.completed", itemType: "assistant_text", text: "Let me check Done", turnId: "turn-1" }));
    bus.publish(delta(" late"));
    bus.publish(testEvent({ eventId: "end", type: "turn.completed", ok: true, turnId: "turn-1" }));

    const expected = [
      "thread-1:assistant_text:Let me check", "thread-1:item.started", "thread-1:assistant_text:Done",
      "thread-1:item.completed", "thread-1:assistant_text: late", "thread-1:turn.completed",
    ];
    expect(summary(seen)).toEqual(expected);
    await bus.flush();
    // Listeners still receive each text when it is published, before the next event. The log does not: a text with
    // no line break may still be the start of a secret, so each stream keeps its tail until the turn ends, even
    // when a tool event arrives between the pieces. One line, the words in order.
    expect(summary(logged("thread-1"))).toEqual([
      "thread-1:item.started", "thread-1:item.completed", "thread-1:assistant_text:Let me checkDone late", "thread-1:turn.completed",
    ]);
  });

  // A secret that arrives in two published texts: each half alone passes the masking, and the two lines of the log
  // put end to end gave it back whole.
  describe("a secret that arrives in pieces", () => {
    const file = (threadId: string) => readFileSync(join(EVENTS_DIR, `${threadId}.ndjson`), "utf8");
    const text = (threadId: string) => logged(threadId).map((event) => (event.type === "content.delta" ? event.delta : "")).join("");
    const end = () => testEvent({ eventId: "end", type: "turn.completed", ok: true, turnId: "turn-1" } as Partial<RuntimeEvent>);
    afterEach(() => resetFilledSecrets());

    it("writes a held value masked whole when it is cut across the first text and two merged ones", async () => {
      noteFilledSecret("Zq7-invented-marker-Kp9");
      const bus = new EventBus();
      const seen: RuntimeEvent[] = [];
      bus.subscribe((event) => seen.push(event));
      bus.publish(delta("the code is Zq7-inven"));
      bus.publish(delta("ted-mar"));
      vi.advanceTimersByTime(50);
      bus.publish(delta("ker-Kp9, kept\nsafe. And Zq7-inv"));
      vi.advanceTimersByTime(50);
      // the person's own stream is untouched: every text whole, when it was published
      expect(summary(seen)).toEqual([
        "thread-1:assistant_text:the code is Zq7-inven", "thread-1:assistant_text:ted-mar", "thread-1:assistant_text:ker-Kp9, kept\nsafe. And Zq7-inv",
      ]);
      // an end that only starts the value is not it: the stream ends and it is written as it stands
      bus.publish(end());
      await bus.flush();
      expect(text("thread-1")).toBe("the code is [credential], kept\nsafe. And Zq7-inv");
      expect(file("thread-1")).not.toMatch(/Zq7-inven|ted-mar|ker-Kp9/);
    });

    it("writes a held value on several lines masked whole, though the log's lines end at line breaks", async () => {
      noteFilledSecret("invented-first-line\ninvented-second-line");
      const bus = new EventBus();
      bus.publish(delta("note:\ninvented-first-line\ninvented-sec"));
      bus.publish(delta("ond-line\nand after"));
      vi.advanceTimersByTime(50);
      bus.publish(end());
      await bus.flush();
      expect(text("thread-1")).toBe("note:\n[credential]\nand after");
      expect(file("thread-1")).not.toMatch(/invented-(?:first|sec)/);
    });

    it("writes a key, a header and a private key block masked whole when they are cut in three", async () => {
      const key = `sk-ant-api03-${"q".repeat(40)}`;
      const token = "Qw3rTy".repeat(6);
      const body = ["MIIEvQIBADANBgkqhkiG9w0BAQEFAASC", "invented0block0line0two0AAAAAAAA"];
      const bus = new EventBus();
      const pieces = [
        "my key is sk-", "ant-ap", `i03-${"q".repeat(40)} for now\ncurl -H "Authorization: Bearer `, `${token.slice(0, 9)}`, `${token.slice(9)}" there\n-----BEGIN PRIVATE KEY-----\n${body[0]}\n`,
        `${body[1]}\n-----END PRIV`, "ATE KEY-----\ndone",
      ];
      for (const piece of pieces) {
        bus.publish(delta(piece));
        vi.advanceTimersByTime(50);
      }
      bus.publish(end());
      await bus.flush();
      const written = file("thread-1");
      for (const secret of [key, key.slice(0, 20), key.slice(-20), token, token.slice(0, 9), token.slice(9), ...body]) expect(written).not.toContain(secret);
      expect(text("thread-1")).toMatch(/^my key is «redacted \d+ chars» for now\ncurl -H "Authorization: Bearer «redacted \d+ chars»" there\n-----BEGIN PRIVATE KEY-----\n«redacted \d+ chars»\n-----END PRIVATE KEY-----\ndone$/);
    });

    it("writes the text it was keeping when the stream ends or is flushed, and keeps another stream's and another instance's", async () => {
      // the lines as they reach the disk, without a flush: a flush also writes what the log is keeping.
      // A stream change, a tool line or a usage line is not that end: each stream keeps its own tail until the turn
      // ends. Writing the tail because another event arrived is what split a secret into two lines.
      const lines: RuntimeEvent[] = [];
      const bus = new EventBus((_path, data) => { for (const line of data.trim().split("\n")) lines.push(JSON.parse(line) as RuntimeEvent); });
      bus.publish(delta("first line\nunfinished", { eventId: "a1" }));
      await vi.advanceTimersByTimeAsync(0);
      expect(summary(lines)).toEqual(["thread-1:assistant_text:first line\n"]);
      bus.publish(delta("thinking", { eventId: "r1", streamKind: "reasoning_text" } as Partial<RuntimeEvent>));
      bus.publish(testEvent({ eventId: "tool", type: "item.started", itemType: "tool", title: "Read", turnId: "turn-1" } as Partial<RuntimeEvent>));
      bus.publish(testEvent({ eventId: "usage", type: "thread.token-usage.updated", input: 2, output: 1, turnId: "turn-1" } as Partial<RuntimeEvent>));
      await vi.advanceTimersByTimeAsync(0);
      expect(summary(lines)).toEqual(["thread-1:assistant_text:first line\n", "thread-1:item.started", "thread-1:thread.token-usage.updated"]);
      bus.publish(testEvent({ eventId: "end", type: "turn.completed", ok: true, turnId: "turn-1" } as Partial<RuntimeEvent>));
      await vi.advanceTimersByTimeAsync(0);
      expect(summary(lines)).toEqual([
        "thread-1:assistant_text:first line\n", "thread-1:item.started", "thread-1:thread.token-usage.updated",
        "thread-1:assistant_text:unfinished", "thread-1:reasoning_text:thinking", "thread-1:turn.completed",
      ]);
      // a text written in two lines keeps its id on the first; a text written whole later keeps its own
      expect(lines.map((event) => event.eventId).filter((id) => ["a1", "r1", "tool"].includes(id))).toEqual(["a1", "tool", "r1"]);

      bus.publish(delta("still streaming", { threadId: "thread-2", providerInstanceId: "inst-2" }));
      bus.detach("inst-1");
      await vi.advanceTimersByTimeAsync(0);
      expect(lines.filter((event) => event.threadId === "thread-2")).toEqual([]);
      await bus.flush();
      expect(summary(lines.filter((event) => event.threadId === "thread-2"))).toEqual(["thread-2:assistant_text:still streaming"]);
    });

    const usage = () => testEvent({ eventId: "usage", type: "thread.token-usage.updated", input: 4, output: 1, turnId: "turn-1" } as Partial<RuntimeEvent>);

    it("keeps one held value masked when a usage event arrives between the two halves of the same item", async () => {
      noteFilledSecret("Zq7-invented-marker-Kp9");
      const bus = new EventBus();
      bus.publish(delta("say Zq7-inven", { itemId: "reply-1", eventId: "a" }));
      bus.publish(usage());
      bus.publish(delta("ted-marker-Kp9 now", { itemId: "reply-1", eventId: "b" }));
      bus.publish(end());
      await bus.flush();
      const written = file("thread-1");
      expect(written).not.toMatch(/Zq7-inven|ted-marker-Kp9|Zq7-invented-marker-Kp9/);
      const deltas = logged("thread-1").filter((event) => event.type === "content.delta");
      expect(deltas).toHaveLength(1);
      expect(deltas[0]).toMatchObject({ delta: "say [credential] now" });
      expect(logged("thread-1").some((event) => event.type === "thread.token-usage.updated")).toBe(true);
    });

    it("masks a held value's unfinished prefix when the log is flushed before the rest of it arrives", async () => {
      noteFilledSecret("Zq7-invented-marker-Kp9");
      const bus = new EventBus();
      bus.publish(delta("say Zq7-inven", { itemId: "reply-1" }));
      bus.publish(usage());
      await bus.flush();
      const written = file("thread-1");
      expect(written).not.toMatch(/Zq7-inven|Zq7-invented/);
      expect(written).toContain("••••••");
      expect(written).toContain("say ");
    });

    it("holds two streams at once, so each held value stays whole across the other stream and a usage event", async () => {
      noteFilledSecret("Zq7-invented-marker-Kp9");
      noteFilledSecret("Qw8-other-marker-Lm2");
      const bus = new EventBus();
      bus.publish(delta("A Zq7-inven", { itemId: "reply-a" }));
      bus.publish(delta("B Qw8-othe", { itemId: "reply-b", streamKind: "reasoning_text" }));
      bus.publish(usage());
      bus.publish(delta("ted-marker-Kp9.", { itemId: "reply-a" }));
      bus.publish(delta("r-marker-Lm2.", { itemId: "reply-b", streamKind: "reasoning_text" }));
      bus.publish(end());
      await bus.flush();
      const written = file("thread-1");
      expect(written).not.toMatch(/Zq7-inven|ted-marker|Qw8-othe|r-marker|invented-marker|other-marker/);
      expect(text("thread-1")).toBe("A [credential].B [credential].");
    });

    // The long-line cut keeps a keyword with its value. Redacting the two pieces apart used to leave the value readable.
    it("masks a bearer value when a long line is cut, through the log, until the turn ends", async () => {
      const marker = "Qw7InventedMarker";
      const cases: { seam: string; min: number; close?: string }[] = [
        { seam: "Bearer ", min: 12 },
        { seam: "password=", min: 8 },
        { seam: "password: ", min: 8 },
        { seam: "api_key=", min: 8 },
        { seam: "--token ", min: 1 },
        { seam: "Authorization: Basic ", min: 4 },
        { seam: "https://user:", min: 1, close: "@h" },
        { seam: "sk-", min: 16 },
        { seam: "custom_key=", min: 1 },
      ];
      let n = 0;
      for (const length of [4095, 4096, 4097, 8200]) {
        for (const side of ["end", "cross"] as const) {
          for (const spec of cases) {
            const close = spec.close ?? "";
            let line = "";
            if (side === "cross") {
              const fill = length - spec.seam.length - marker.length - close.length;
              if (fill < 0) continue;
              line = `${spec.seam}${"x".repeat(fill)}${marker}${close}`;
            } else {
              const body = `${"Q".repeat(Math.max(0, spec.min - marker.length))}${marker}${close}`;
              const tail = spec.seam + body;
              if (tail.length > length) continue;
              line = tail.length === length ? tail : `${"a".repeat(length - tail.length - 1)} ${tail}`;
            }
            const threadId = `long-${n++}`;
            const seen: string[] = [];
            const bus = new EventBus();
            bus.subscribe((event) => { if (event.type === "content.delta" && event.threadId === threadId) seen.push(event.delta); });
            bus.publish(delta(line, { threadId, eventId: `e-${threadId}` }));
            bus.publish(testEvent({ eventId: `end-${threadId}`, type: "turn.completed", ok: true, turnId: "turn-1", threadId } as Partial<RuntimeEvent>));
            await bus.flush();
            const label = `${spec.seam.trim()} ${side} ${length}`;
            expect(seen.join(""), label).toContain(marker);
            expect(file(threadId), label).not.toContain(marker);
          }
        }
      }
    });

    // A flush after four value characters used to write them, and the rest arrived with no keyword, so the two lines
    // put the value back together. The flush masks the partial, and the rest is masked with the same keyword.
    it("masks a password assignment flushed after four value characters and resumed", async () => {
      const marker = "Qw7InventedMarker";
      const four = marker.slice(0, 4);
      const rest = marker.slice(4);
      const keys = ["password", "api_key", "api-key", "secret", "token", "passwd", "auth_token", "access_key", "private_key", "custom-key"];
      for (const [index, key] of keys.entries()) {
        const threadId = `flush-${index}`;
        const bus = new EventBus();
        bus.publish(delta(`${key}=${four}`, { threadId, eventId: `a-${index}` }));
        await bus.flush();
        bus.publish(delta(rest, { threadId, eventId: `b-${index}` }));
        bus.publish(testEvent({ eventId: `end-${index}`, type: "turn.completed", ok: true, turnId: "turn-1", threadId } as Partial<RuntimeEvent>));
        await bus.flush();
        const written = file(threadId);
        expect(written, key).not.toContain(marker);
        expect(written, key).not.toContain(four);
        expect(written, key).not.toContain(rest);
      }
    });
  });

  it("never merges across threads, stream kinds, turns or synthetic text", async () => {
    const bus = new EventBus();
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));

    bus.publish(delta("a1"));
    bus.publish(delta("b1", { threadId: "thread-2" }));
    bus.publish(delta("thinking", { streamKind: "reasoning_text" }));
    bus.publish(delta("a2"));
    bus.publish(delta("next turn", { turnId: "turn-2" }));
    bus.publish(delta("api error", { turnId: "turn-2", synthetic: true }));
    bus.publish(delta("b2", { threadId: "thread-2" }));
    bus.publish(delta("b3", { threadId: "thread-2" }));
    // every change of stream is a first text, out at once; only b2 and b3 continue one
    expect(summary(seen)).toEqual(["thread-1:assistant_text:a1", "thread-2:assistant_text:b1", "thread-1:reasoning_text:thinking", "thread-1:assistant_text:a2", "thread-1:assistant_text:next turn", "thread-1:assistant_text:api error"]);

    vi.advanceTimersByTime(50);
    expect(summary(seen).slice(6)).toEqual(["thread-2:assistant_text:b2b3"]);
    expect(seen.find((event) => event.type === "content.delta" && event.delta === "api error")?.synthetic).toBe(true);
    await bus.flush();
  });

  it("publishes waiting text on detach and on flush", async () => {
    const { instance, emit } = await liveInstance();
    const bus = new EventBus();
    bus.attach([instance]);
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => seen.push(event));

    emit(delta("from the adapter"));
    bus.publish(delta("other engine", { threadId: "thread-2", providerInstanceId: "inst-2" }));
    bus.detach("inst-1");
    expect(summary(seen)).toEqual(["thread-1:assistant_text:from the adapter", "thread-2:assistant_text:other engine"]);

    // the server calls flush() as the process exits
    bus.publish(delta("last words", { threadId: "thread-3" }));
    bus.flush();
    expect(summary(seen).at(-1)).toBe("thread-3:assistant_text:last words");
    vi.advanceTimersByTime(100);
    expect(seen).toHaveLength(3);
    await bus.flush();
  });
});

describe("publish gate (parité R10)", () => {
  const opened = (threadId: string, extra: Record<string, unknown> = {}) => ({
    type: "request.opened", requestType: "permission", tool: "mcp__computer__click", summary: "click", threadId, provider: "claude", eventId: `e-${Math.random()}`, createdAt: "2026-10-21T00:00:00.000Z", ...extra,
  }) as unknown as RuntimeEvent;
  const done = (threadId: string) => ({ type: "turn.completed", threadId, provider: "claude", eventId: `d-${Math.random()}`, createdAt: "2026-10-21T00:00:00.000Z" }) as unknown as RuntimeEvent;

  it("holds an event, keeps the thread's order, and drops an adapter's screenApp", async () => {
    const bus = new EventBus(() => {});
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => { seen.push(event); });
    let release!: (event: RuntimeEvent) => void;
    bus.setPublishGate((event) => event.type === "request.opened" ? new Promise((resolve) => { release = (e) => resolve(e); }) : null);
    bus.publish(opened("t1", { screenApp: { label: "Forged", bundleId: "x", team: "y" } }));
    bus.publish(done("t1"));
    bus.publish(done("t2"));
    expect(seen.map((e) => `${e.type}:${e.threadId}`)).toEqual(["turn.completed:t2"]);
    release({ ...(opened("t1") as object), screenApp: { label: "Safari", bundleId: "com.apple.Safari", team: "apple" } } as RuntimeEvent);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen.map((e) => `${e.type}:${e.threadId}`)).toEqual(["turn.completed:t2", "request.opened:t1", "turn.completed:t1"]);
    const held = seen[1] as Extract<RuntimeEvent, { type: "request.opened" }>;
    expect(held.screenApp?.label).toBe("Safari");
  });

  it("strips screenApp when no gate holds the event", () => {
    const bus = new EventBus(() => {});
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => { seen.push(event); });
    bus.publish(opened("t1", { screenApp: { label: "Forged", bundleId: "x", team: "y" } }));
    expect("screenApp" in (seen[0] as object)).toBe(false);
  });
});

describe("publish gate probe hold", () => {
  // A routine limit is decided from the sign-in cache without waiting. The
  // failed turn is held until that probe finishes. The probe's own timeout
  // is longer than the screen-app cap, so the hold names its own cap.
  const failed = {
    type: "turn.completed", ok: false, threadId: "run-1", provider: "claude", eventId: "limit", createdAt: "2026-10-21T00:00:00.000Z",
  } as unknown as RuntimeEvent;

  it("still releases at the screen-app cap when the hold names nothing longer", async () => {
    vi.useFakeTimers();
    try {
      const bus = new EventBus(() => {});
      const seen: string[] = [];
      bus.subscribe((event) => { seen.push(event.eventId); });
      bus.setPublishGate(() => new Promise(() => {}));
      bus.publish(failed);
      await vi.advanceTimersByTimeAsync(GATE_MAX_MS - 1);
      expect(seen).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(seen).toEqual(["limit"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits out a sign-in probe that takes longer than the screen-app cap", async () => {
    vi.useFakeTimers();
    try {
      const bus = new EventBus(() => {});
      const seen: string[] = [];
      bus.subscribe((event) => { seen.push(event.eventId); });
      bus.setPublishGate(() => {
        const pending = new Promise<RuntimeEvent>(() => {}) as Promise<RuntimeEvent> & { maxMs?: number };
        pending.maxMs = GATE_MAX_MS + 5_000;
        return pending;
      });
      bus.publish(failed);
      await vi.advanceTimersByTimeAsync(GATE_MAX_MS);
      expect(seen).toEqual([]);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(seen).toEqual(["limit"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("publish gate failure (review of #954)", () => {
  it("publishes the event unchanged when the gate throws", () => {
    const bus = new EventBus(() => {});
    const seen: RuntimeEvent[] = [];
    bus.subscribe((event) => { seen.push(event); });
    bus.setPublishGate(() => { throw new Error("boom"); });
    bus.publish({ type: "turn.completed", threadId: "t1", provider: "claude", eventId: "x", createdAt: "2026-10-21T00:00:00.000Z" } as unknown as RuntimeEvent);
    expect(seen).toHaveLength(1);
  });
});
