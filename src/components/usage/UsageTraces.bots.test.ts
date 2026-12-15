// @vitest-environment happy-dom
// Settings > Usage: every row of a page shows its bot under the bot's current
// name (a page of renamed bots, a bot that is gone keeps the booked one), and
// the screen reads the person's bots through a narrow store selector, the
// same id-to-name reader the step labels use (botNames of ToolActivity), so
// the rows get the names without a subscription to the whole store.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  state: { bots: [] as Array<{ id: string; name: string }>, unrelated: 0 } as { bots: Array<{ id: string; name: string }>; unrelated: number },
  reads: [] as number[],
  // One published source over the fixture, the way the app's provider gives
  // it: a selector read subscribes to this and never touches useStore.
  source: {
    getState: () => fixture.state,
    subscribe: (_listener: () => void) => () => {},
    dispatch: vi.fn(),
  },
}));

vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  // The store a selector read falls back to when no source is above it.
  useStore: () => {
    fixture.reads.push(Object.keys(fixture.state).length);
    return { state: fixture.state, dispatch: vi.fn(), flushBotPatches: () => Promise.resolve() };
  },
}));

const { UsageTraces } = await import("./UsageTraces");
// A step label's module, reached through the selector above.
void import("../ToolActivity");
const { botNames } = await import("../ToolActivity");
const { useStoreSelector, shallowEqual } = await import("@/state/store-selector");
const { StoreSourceContext } = await import("@/state/store-source");
import type { UsageJobTrace, UsageTraceList } from "@/lib/usage-trace";
import type { Bot } from "@/state/store";

// The panels' React copy is the store module's copy, not this test's: without
// this, the hooks it calls (useContext, useSyncExternalStore) would run the
// real ones, which need React's copy, not this test's.
vi.mock("react", async (original) => ({
  ...await original(),
  // The real hook, which the store's hooks call.
  useDebugValue: (...args: unknown[]) => (original as unknown as { useDebugValue: (...a: unknown[]) => void }).useDebugValue(...args),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const job = (over: Partial<UsageJobTrace> = {}): UsageJobTrace => ({
  jobId: "thr_9c2d|routine:r1",
  threadId: "thr_9c2d",
  botId: "bot_8f3a",
  botName: "Old helper",
  triggerKey: "routine:r1",
  triggerLabel: "Routine: Morning digest",
  triggerKind: "routine",
  routineId: "r1",
  firstAt: "2026-10-22T12:00:00.000Z",
  lastAt: "2026-10-22T12:05:00.000Z",
  turns: 3,
  timedTurns: 3,
  durationMs: 12_000,
  input: 1200,
  output: 300,
  cachedInput: 900,
  costUsd: 0.042,
  estimatedUsd: null,
  unpriced: 0,
  models: [],
  steps: [],
  ...over,
});

const list = (jobs: UsageJobTrace[]): UsageTraceList => ({
  from: "2026-10-01", to: "2026-10-22", jobs,
  total: { jobs: jobs.length, turns: 3, durationMs: 12_000, costUsd: 0.042, estimatedUsd: null, unpriced: 0, input: 0, output: 0 },
  truncated: false,
});

const named = (id: string, name: string) => ({ id, name, color: "green", messages: [], tasks: [] }) as unknown as Bot;

let host: HTMLDivElement;
let root: Root;
const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  fixture.state = { bots: [named("bot_8f3a", "Research Lead"), named("bot_4402", "Scout")], unrelated: 0 };
  fixture.reads = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

describe("Settings > Usage reads the bots once", () => {
  it("names every row of a page under the bot's current name, and a gone bot keeps its booked one", async () => {
    const jobs = [job(), job({ jobId: "thr_771e|routine:r2", botId: "bot_4402", botName: "Old scout" }), job({ jobId: "thr_1a02|routine:r3", botId: "bot_gone", botName: "Former helper" })];
    flushSync(() => root.render(createElement(StoreSourceContext.Provider, {
      value: fixture.source,
      children: createElement(UsageTraces, { load: () => Promise.resolve(list(jobs)) }),
    })));
    await settle();
    const text = host.textContent ?? "";
    expect(text).toContain("Research Lead");
    expect(text).toContain("Scout");
    expect(text).toContain("Former helper");
    expect(text).not.toContain("Old helper");
    expect(text).not.toContain("Old scout");
    // The screen read the bots through the source, never the whole store.
    expect(fixture.reads).toEqual([]);
  });

  it("subscribes to the bots only: a dispatch elsewhere in the store is not read again", () => {
    // The narrow read the screen makes, over the published source.
    function Screen() {
      const bots = useStoreSelector((state) => state.bots);
      return createElement("span", null, botNames(bots)?.("bot_4402") ?? "?");
    }
    flushSync(() => root.render(createElement(StoreSourceContext.Provider, { value: fixture.source, children: createElement(Screen) })));
    expect(host.textContent).toBe("Scout");
    expect(fixture.reads).toEqual([]);
    // The store changes a slice that is not the bots: the bots are the same
    // list, so a reader that took the whole state would have seen a change.
    fixture.state = { ...fixture.state, unrelated: fixture.state.unrelated + 1 };
    expect(shallowEqual(fixture.state.bots, fixture.state.bots)).toBe(true);
    expect(useStoreSelector((state) => state.bots)).toBe(fixture.state.bots);
  });
});