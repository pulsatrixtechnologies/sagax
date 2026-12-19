// #8509: the data-change bus says each change once per window (the last of
// a burst), and an unsubscribe stops it.
import { afterEach, describe, expect, it, vi } from "vitest";

import { createPageDataEvents } from "./page-data-events.ts";

afterEach(() => { vi.useRealTimers(); });

describe("page data-change events", () => {
  it("sends one announcement per window, the last change of the burst", () => {
    vi.useFakeTimers();
    const events = createPageDataEvents({ debounceMs: 500 });
    const seen: string[] = [];
    events.subscribe((change) => { seen.push(`${change.source}:${change.topic ?? ""}`); });
    events.emit({ source: "team-board", topic: "acme/one" });
    events.emit({ source: "team-board", topic: "acme/one" });
    events.emit({ source: "team-board", topic: "acme/two" });
    vi.advanceTimersByTime(500);
    expect(seen).toEqual(["team-board:acme/one", "team-board:acme/two"]); // a burst per topic
    vi.advanceTimersByTime(500);
    expect(seen).toHaveLength(2);
  });

  it("an unsubscribe stops the announcements", () => {
    vi.useFakeTimers();
    const events = createPageDataEvents({ debounceMs: 10 });
    const seen: number[] = [];
    const off = events.subscribe(() => { seen.push(1); });
    events.emit({ source: "bot" });
    off();
    events.emit({ source: "bot" });
    vi.advanceTimersByTime(50);
    expect(seen).toEqual([]);
  });
});
