// @vitest-environment happy-dom
// The Inspector during a long turn: its Events lens keeps the last 400 live
// events of the turn, not every one of them, and still follows the tail and
// counts them all. A row a person has open, and the rows they scrolled up to
// read, stay in the lens while the turn goes on.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot } from "@/state/store";
import type { InspectorPage } from "../../shared/inspector";
import type { RuntimeEvent } from "../../shared/runtime-events";
import type { LiveFrameListener } from "@/lib/live-events";

const fixture = vi.hoisted(() => ({ page: null as unknown, listeners: [] as LiveFrameListener[], apiCalls: [] as string[] }));

vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  api: vi.fn(async (path: string) => { fixture.apiCalls.push(path); return fixture.page; }),
  useStore: () => ({ state: { bots: [], groups: [] }, dispatch: vi.fn(), flushBotPatches: () => Promise.resolve() }),
}));
vi.mock("./DesktopCapabilities", async (original) => ({
  ...await original<typeof import("./DesktopCapabilities")>(),
  useCaptionChrome: () => ({ padClass: "", dragProps: {} }),
  useMacInsetChrome: () => ({ macInset: false, browser: true }),
}));
vi.mock("@/lib/live-events", () => ({
  listenLiveFrames: (listener: LiveFrameListener) => {
    fixture.listeners.push(listener);
    return () => { fixture.listeners.splice(fixture.listeners.indexOf(listener), 1); };
  },
}));

await import("@/lib/i18n");
const { InspectorPanel } = await import("./InspectorPanel");

const bot = { id: "b", threadId: "t-b", name: "Bot", color: "green", messages: [], tasks: [] } as unknown as Bot;
// Events at one-second steps, so each row shows a different time: the first
// and last rows of the window are read back from what the person sees.
const at = (n: number) => new Date(Date.UTC(2026, 11, 15, 9, 0, 0) + n * 1_000).toISOString();
const runtime = (n: number): RuntimeEvent => ({
  eventId: `e${String(n).padStart(5, "0")}`, provider: "claudeAgent", threadId: "t-b", createdAt: at(n), type: "turn.started",
});
const snapshot = (count: number): InspectorPage => ({
  entries: Array.from({ length: count }, (_, n) => ({ kind: "runtime" as const, at: at(n), data: runtime(n) })),
  total: { runtime: count, native: 0 },
});
const frame = (event: RuntimeEvent) => ({ kind: "runtime", event }) as const;

// The list is a 600px window over rows of 20px, a real viewport at 1/30:
// scrolling up leaves room below (scrollTop stays above zero), and the tail
// is back at the bottom once the view sits at the end again.
const ROW_HEIGHT = 20;
const VIEWPORT = 600;
const viewport = (element: HTMLElement, rowCount: () => number) => {
  Object.defineProperties(element, {
    scrollHeight: { configurable: true, get: () => rowCount() * ROW_HEIGHT },
    clientHeight: { configurable: true, get: () => VIEWPORT },
    scrollTop: {
      configurable: true,
      get() { return (this as { top?: number }).top ?? 0; },
      set(top: number) { (this as { top?: number }).top = Math.max(0, Math.min(top, rowCount() * ROW_HEIGHT - VIEWPORT)); },
    },
  });
};
const scroll = (element: HTMLElement, top: number) => { element.scrollTop = top; };

let host: HTMLDivElement;
let root: Root;
const settle = () => new Promise((done) => setTimeout(done, 0));
const rows = () => host.querySelectorAll('[role="tabpanel"] button');
const countLine = () => [...host.querySelectorAll("span")].find((span) => span.className.includes("text-[11px]"))?.textContent;

beforeEach(() => {
  fixture.page = snapshot(0);
  fixture.listeners = [];
  fixture.apiCalls = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  act(() => root.unmount());
  host.remove();
});

describe("Inspector during a long turn", () => {
  it("keeps the last 400 live events of the turn, not every one", async () => {
    act(() => root.render(createElement(InspectorPanel, { bot })));
    await act(async () => { await settle(); });
    expect(fixture.apiCalls[0]).toBe("/api/threads/t-b/events?limit=400");
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());

    // A turn of 1,000 events, delivered while a disk refresh is in flight so
    // they arrive in batches.
    let release!: () => void;
    fixture.page = new Promise<InspectorPage>((resolve) => { release = () => resolve(snapshot(0)); }) as unknown as InspectorPage;
    // A first event opens a refresh (a read of its own) and keeps the rest of
    // the turn buffered while it runs.
    const refresh = new Promise<unknown>((resolve) => {
      fixture.page = new Promise<InspectorPage>((done) => { resolve(done); });
    });
    fixture.listeners[0].onFrame?.(frame(runtime(0)));
    await act(async () => { await settle(); });
    for (let start = 0; start < 1_000; start += 100) {
      await act(async () => {
        for (let n = start; n < start + 100; n++) fixture.listeners[0].onFrame?.(frame(runtime(n)));
        await settle();
      });
    }
    release();
    await act(async () => { await refresh; await settle(); });

    const labels = [...rows()].map((row) => row.textContent);
    expect(labels).toHaveLength(400);
    // Any timezone: the row of event 600 and the row of event 999, by time.
    expect(labels[0]).toMatch(/^(..):10:00\.\d{3}/);
    expect(labels.at(-1)).toMatch(/^(..):16:39\.\d{3}/);
    expect(countLine()).toContain("400");
  });

  it("keeps the row a person has open through 450 more live events", async () => {
    act(() => root.render(createElement(InspectorPanel, { bot })));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    await act(async () => {
      for (let n = 0; n < 100; n++) fixture.listeners[0].onFrame?.(frame(runtime(n)));
      await settle();
    });
    const list = host.querySelector<HTMLElement>('[role="tabpanel"] div');
    viewport(list!, () => rows().length);
    // The person opens the first row of the turn.
    act(() => rows()[0].click());
    const open = rows()[0].closest("div")!.querySelector("pre");
    expect(open?.textContent).toContain("turn.started");

    // 450 more events of the turn, in batches.
    for (let start = 100; start < 550; start += 50) {
      await act(async () => {
        for (let n = start; n < start + 50; n++) fixture.listeners[0].onFrame?.(frame(runtime(n)));
        await settle();
      });
    }
    expect(rows()).toHaveLength(400);
    const still = [...rows()][0].closest("div")!.querySelector("pre");
    expect(still?.textContent).toContain("turn.started");
    expect(countLine()).toContain("400");
    // Scrolled up, at a row, among 450 newer ones: the list stays where it is.
    expect(list!.scrollTop).toBe(0);
    expect(open).toBe(still);
  });

  it("holds new live events while a person reads above the tail, then follows again", async () => {
    act(() => root.render(createElement(InspectorPanel, { bot })));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    await act(async () => {
      for (let n = 0; n < 100; n++) fixture.listeners[0].onFrame?.(frame(runtime(n)));
      await settle();
    });
    const list = host.querySelector<HTMLElement>('[role="tabpanel"] div');
    viewport(list!, () => rows().length);
    expect(list!.scrollTop).toBe(100 * ROW_HEIGHT - VIEWPORT);
    // The person scrolls up to read earlier events.
    act(() => { scroll(list!, 400); list!.dispatchEvent(new Event("scroll")); });

    for (let start = 100; start < 550; start += 50) {
      await act(async () => {
        for (let n = start; n < start + 50; n++) fixture.listeners[0].onFrame?.(frame(runtime(n)));
        await settle();
      });
    }
    // Nothing newer was added under their reading: the last row is still
    // event 99, where they left it.
    expect(rows().at(-1)?.textContent).toMatch(/^(..):11:39\.\d{3}/);

    // Back to the tail: the held events arrive, and the lens follows again.
    await act(async () => {
      scroll(list!, list!.scrollHeight);
      list!.dispatchEvent(new Event("scroll"));
      await settle();
    });
    expect(rows()).toHaveLength(400);
    expect(rows().at(-1)?.textContent).toMatch(/^(..):19:09\.\d{3}/);
    expect(list!.scrollTop).toBe(400 * ROW_HEIGHT - VIEWPORT);
    expect(countLine()).toContain("550");
  });
});