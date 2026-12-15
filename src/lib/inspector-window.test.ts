// The Inspector's recent-event window: during a long turn with the panel open,
// the live events of that turn stay in memory only as their last 400 of each
// log kind, so a turn of thousands of streamed deltas does not grow the page
// without bound or slow every re-render.
import { describe, expect, it } from "vitest";
import type { RuntimeEvent } from "../../shared/runtime-events";
import type { InspectorEntry, InspectorPage } from "../../shared/inspector";
import { appendInspectorRuntime, boundInspectorEntries, holdInspectorRuntime, INSPECTOR_WINDOW_LIMIT, mergeInspectorSnapshot, NO_HELD_RUNTIME, releaseInspectorRuntime } from "./inspector-window.ts";

const event = (n: number): RuntimeEvent => ({
  eventId: `e${n}`, provider: "fixture", threadId: "t", createdAt: String(n).padStart(4, "0"), type: "turn.started",
});
const entry = (n: number): InspectorEntry => ({ kind: "runtime", at: String(n).padStart(4, "0"), data: event(n) });
// The page a disk read brings back: one entry of a log, the same shape the
// server sends (server/threads/thread-events.ts).
const readHolding = (n: number): InspectorPage => ({
  entries: [{ kind: "runtime", at: String(n).padStart(4, "0"), data: event(n) }],
  total: { runtime: n + 1, native: 0 },
});
const page = (count: number, over: Partial<InspectorPage> = {}): InspectorPage => ({
  entries: Array.from({ length: count }, (_, n) => entry(n)), total: { runtime: count, native: 0 }, ...over,
});

describe("boundInspectorEntries", () => {
  it("keeps each log kind's last 400, in order, and never changes a smaller list", () => {
    const entries: InspectorEntry[] = [];
    for (let n = 0; n < 500; n++) {
      entries.push(entry(n), { kind: "native", at: String(n).padStart(4, "0"), data: { at: "0", dir: "out", source: "fixture", msg: n } });
    }
    const kept = boundInspectorEntries(entries);
    expect(kept.filter((e) => e.kind === "runtime")).toEqual(Array.from({ length: 400 }, (_, n) => entry(100 + n)));
    expect(kept.filter((e) => e.kind === "native")).toHaveLength(400);
    expect(entries).toHaveLength(1_000);
    expect(boundInspectorEntries(kept)).toBe(kept);
    const small = [entry(1), entry(2)];
    expect(boundInspectorEntries(small)).toBe(small);
  });
});

describe("appendInspectorRuntime", () => {
  it("keeps only the last 400 live events of a long turn and counts them all", () => {
    let current: InspectorPage | null = null;
    for (let start = 0; start < 10_000; start += 200) {
      current = appendInspectorRuntime(current, Array.from({ length: 200 }, (_, n) => event(start + n)));
    }
    expect(current?.entries).toHaveLength(400);
    expect(current?.total).toEqual({ runtime: 10_000, native: 0 });
    expect(current?.entries).toEqual(Array.from({ length: 400 }, (_, n) => entry(9_600 + n)));
  });

  it("ignores a replayed event, twice inside one batch included, without changing the page", () => {
    const current = page(1);
    expect(appendInspectorRuntime(current, [event(0)])).toBe(current);
    const next = appendInspectorRuntime(current, [event(0), event(1), event(1)])!;
    expect(next.entries).toEqual([entry(0), entry(1)]);
    expect(next.total).toEqual({ runtime: 2, native: 0 });
    expect(current.entries).toEqual([entry(0)]);
    expect(appendInspectorRuntime(null, [])).toBeNull();
  });

  it("gives the same page when the page it is given is used twice", () => {
    // The app runs under React StrictMode (src/main.tsx), which calls a page
    // updater twice with the same previous page. A second call that saw the
    // first one's result would take the events as repeats and keep the old
    // page: ten live frames of one batch would leave one row.
    let current: InspectorPage | null = null;
    current = appendInspectorRuntime(current, [event(0), event(1)]);
    const frames = Array.from({ length: 10 }, (_, n) => event(2 + n));
    const once = appendInspectorRuntime(current, frames)!;
    const twice = appendInspectorRuntime(current, frames)!;
    expect(twice).toEqual(once);
    expect(once.entries).toHaveLength(12);
    expect(once.total).toEqual({ runtime: 12, native: 0 });
    // The same again on a full window: the second call still adds what the
    // first added, and the window still ends at the last event.
    let full: InspectorPage | null = null;
    for (let start = 0; start < 450; start += 50) full = appendInspectorRuntime(full, Array.from({ length: 50 }, (_, n) => event(start + n)));
    const tail = Array.from({ length: 10 }, (_, n) => event(450 + n));
    const a = appendInspectorRuntime(full, tail)!;
    const b = appendInspectorRuntime(full, tail)!;
    expect(b).toEqual(a);
    expect(b.entries).toHaveLength(400);
    expect(b.entries.findLast((e) => e.kind === "runtime")?.data.eventId).toBe("e459");
    expect(b.total).toEqual({ runtime: 460, native: 0 });
    // Nothing a page holds changes behind its back.
    expect(full?.entries).toHaveLength(400);
    expect(full?.entries.findLast((e) => e.kind === "runtime")?.data.eventId).toBe("e449");
  });

  it("keeps native records and the window's order when live events push older ones out", () => {
    const withNative = { entries: [entry(1), entry(2)], total: { runtime: 52, native: 12 } };
    const next = appendInspectorRuntime(withNative, [event(3)])!;
    expect(next.entries).toEqual([entry(1), entry(2), entry(3)]);
    expect(next.total).toEqual({ runtime: 53, native: 12 });
    expect(withNative.entries).toEqual([entry(1), entry(2)]);
  });
});

describe("mergeInspectorSnapshot", () => {
  it("takes a snapshot that has not caught up as is", () => {
    const snapshot = page(4, { total: { runtime: 4, native: 0 } });
    expect(mergeInspectorSnapshot(null, snapshot)).toEqual(snapshot);
    // A read of a log still being counted comes back short: the panel keeps
    // what it holds until the next read counts the log.
    const kept = mergeInspectorSnapshot(page(4), { ...snapshot, total: { runtime: 2, native: 0 } });
    expect(kept.entries).toEqual([entry(0), entry(1), entry(2), entry(3)]);
    expect(kept.total).toEqual({ runtime: 2, native: 0 });
    expect(mergeInspectorSnapshot(kept, snapshot).total).toEqual({ runtime: 4, native: 0 });
  });

  it("keeps live events the snapshot has not written yet, once", () => {
    const current = appendInspectorRuntime(page(2, { total: { runtime: 52, native: 12 } }), [event(2)])!;
    const stale = page(2, { total: { runtime: 52, native: 10 } });
    const merged = mergeInspectorSnapshot(current, stale);
    expect(merged.entries).toEqual([entry(0), entry(1), entry(2)]);
    expect(merged.total).toEqual({ runtime: 53, native: 10 });
    // The same read again: event(2) is kept, its second sighting is a
    // repeat, so the panel's count of the log does not rise again.
    const again = mergeInspectorSnapshot(merged, stale);
    expect(again.entries).toEqual([entry(0), entry(1), entry(2)]);
    expect(again.total).toEqual({ runtime: 53, native: 10 });
    // A read that does hold it takes over as it is.
    const caughtUp: InspectorPage = { entries: [entry(0), entry(1), entry(2)], total: { runtime: 53, native: 10 } };
    expect(mergeInspectorSnapshot(again, caughtUp)).toEqual(caughtUp);
  });

  it("drops live events a snapshot already holds, and repeats of one it counted", () => {
    const first = event(1);
    const live = appendInspectorRuntime(null, [first])!;
    const held = readHolding(1);
    const acknowledged: InspectorPage | null = mergeInspectorSnapshot(live, held);
    expect(mergeInspectorSnapshot(acknowledged, readHolding(2))).toEqual(readHolding(2));
  });

  it("does not bring back old rows once the window has moved past them", () => {
    expect(mergeInspectorSnapshot(page(2), page(4, { total: { runtime: 4, native: 0 } }))).toEqual(page(4, { total: { runtime: 4, native: 0 } }));
  });
});

describe("holdInspectorRuntime", () => {
  it("holds no more live events than the window keeps, and counts the ones it drops", () => {
    let held = NO_HELD_RUNTIME;
    for (let n = 0; n < 1_000; n++) held = holdInspectorRuntime(held, [event(n)]);
    expect(held.events).toHaveLength(INSPECTOR_WINDOW_LIMIT);
    expect(held.events[0].eventId).toBe("e600");
    expect(held.events.at(-1)?.eventId).toBe("e999");
    expect(held.dropped).toBe(600);
    // What it is given is only read.
    expect(NO_HELD_RUNTIME).toEqual({ events: [], dropped: 0 });
  });

  it("goes in as the same page every live event would have left, its total counting each one", () => {
    let held = NO_HELD_RUNTIME;
    for (let n = 100; n < 1_100; n++) held = holdInspectorRuntime(held, [event(n)]);
    const released = releaseInspectorRuntime(page(100), held)!;
    const appended = appendInspectorRuntime(page(100), Array.from({ length: 1_000 }, (_, n) => event(n + 100)))!;
    expect(released).toEqual(appended);
    expect(released.total.runtime).toBe(1_100);
  });
});
