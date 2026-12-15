// @vitest-environment happy-dom
// Settings > Usage names each job under the bot's current name, not the name
// the ledger booked when the job ran: a renamed bot no longer appears under
// its old name, and a bot that is gone keeps the name it was booked under.
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ bots: [] as Array<{ id: string; name: string }> }));

// React keeps its own copy of the dispatcher: without this, the context hooks
// (useContext, useSyncExternalStore) would run the real ones, which need React's
// copy, not this test's.
vi.mock("react", async (original) => ({
  ...await original(),
  // The real hook, which the store's hooks call.
  useDebugValue: (...args: unknown[]) => (original as unknown as { useDebugValue: (...a: unknown[]) => void }).useDebugValue(...args),
}));

const { UsageTraces } = await import("./UsageTraces");
const { StoreSourceContext } = await import("@/state/store-source");
import type { UsageJobTrace, UsageTraceList } from "@/lib/usage-trace";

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

let host: HTMLDivElement;
let root: Root;

// The person's bots come from a published store source, the way the app's
// provider gives them; `null` renders with no store at all, as the gallery
// page does.
async function render(jobs: UsageJobTrace[], bots: Array<{ id: string; name: string }> | null) {
  fixture.bots = bots ?? [];
  const screen = createElement(UsageTraces, { load: () => Promise.resolve(list(jobs)) });
  const source = { getState: () => ({ bots: fixture.bots }), subscribe: () => () => {}, dispatch: vi.fn() };
  const tree = bots ? createElement(StoreSourceContext.Provider, { value: source, children: screen }) : screen;
  await act(async () => { root.render(createElement(StrictMode, null, tree)); });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  fixture.bots = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("Settings > Usage bot names", () => {
  it("shows a renamed bot under its current name, not its booked name", async () => {
    await render([job()], [{ id: "bot_8f3a", name: "Research Lead" }]);
    const text = host.textContent ?? "";
    expect(text).toContain("Research Lead");
    expect(text).not.toContain("Old helper");
  });

  it("keeps the booked name for a bot that is gone", async () => {
    await render([job()], [{ id: "other", name: "Scout" }]);
    expect(host.textContent ?? "").toContain("Old helper");
  });

  it("renders with no store at all (the gallery page), each row under its booked name", async () => {
    await render([job()], null);
    expect(host.textContent ?? "").toContain("Old helper");
  });
});