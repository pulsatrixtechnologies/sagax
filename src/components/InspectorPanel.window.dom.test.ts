// @vitest-environment happy-dom
// The Inspector during a long turn: its Events lens keeps the last 400 live
// events of the turn, not every one of them, and still follows the tail and
// counts them all. A row a person has open, and the rows they scrolled up to
// read, stay in the lens while the turn goes on; only a scroll above the tail
// holds the stream, and what it held goes in, in order, before newer events.
import { act, createElement, StrictMode } from "react";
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
const viewport = (element: HTMLElement) => {
  // The height comes from what is drawn, as in a browser: the panel reads it
  // right after a page update, while React holds the new rows.
  let drawn = 0;
  Object.defineProperties(element, {
    scrollHeight: { configurable: true, get: () => drawn * ROW_HEIGHT },
    clientHeight: { configurable: true, get: () => VIEWPORT },
    scrollTop: {
      configurable: true,
      get() { return (this as { top?: number }).top ?? 0; },
      set(top: number) { (this as { top?: number }).top = Math.max(0, Math.min(top, drawn * ROW_HEIGHT - VIEWPORT)); },
    },
  });
  const measure = () => { drawn = element.querySelectorAll(":scope > div > button").length; };
  new MutationObserver(measure).observe(element, { childList: true, subtree: true });
  measure();
};
const scroll = (element: HTMLElement, top: number) => { element.scrollTop = top; };
// The time a row shows: the event's, in the local zone (the row shows
// getHours, not UTC), so a test reads it back whatever zone it runs in.
const pad = (n: number) => String(n).padStart(2, "0");
const local = (n: number) => {
  const d = new Date(at(n));
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

let host: HTMLDivElement;
let root: Root;
// One macrotask, then the animation frames a browser runs before the next
// paint: the panel follows the tail in a frame, not in the same task.
const settle = async () => {
  await new Promise((done) => setTimeout(done, 0));
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined))));
};
const rows = () => [...host.querySelectorAll<HTMLElement>('[role="tabpanel"] button')];
// The time each row shows, top to bottom, against the events' own times.
const times = () => rows().map((row) => row.textContent?.slice(0, 8));
const timesOf = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, n) => local(from + n));
const send = (from: number, to: number) => { for (let n = from; n <= to; n++) fixture.listeners[0].onFrame?.(frame(runtime(n))); };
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
  it("stays at the bottom through successive evictions from a full live window", async () => {
    fixture.page = snapshot(400);
    act(() => root.render(createElement(InspectorPanel, { bot })));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    const list = host.querySelector<HTMLElement>('[role="tabpanel"] div')!;
    viewport(list);
    await settle();
    expect(list.scrollTop).toBe(list.scrollHeight - list.clientHeight);

    for (const n of [400, 401]) {
      act(() => send(n, n));
      // happy-dom has no layout. Chrome keeps the visible row in place
      // when the first row leaves unless the scroller opts out of anchoring.
      if (!list.classList.contains("[overflow-anchor:none]")) {
        act(() => {
          list.scrollTop -= ROW_HEIGHT;
          list.dispatchEvent(new Event("scroll"));
        });
      }
      await settle();
      expect(rows()).toHaveLength(400);
      expect(times().at(-1)).toBe(local(n));
      expect(list.scrollTop).toBe(list.scrollHeight - list.clientHeight);
    }
  });

  it("keeps the reading window across a turn reload until the reader returns to the tail", async () => {
    fixture.page = snapshot(400);
    act(() => root.render(createElement(InspectorPanel, { bot })));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    const list = host.querySelector<HTMLElement>('[role="tabpanel"] div')!;
    viewport(list);
    await settle();
    act(() => { scroll(list, list.scrollTop - 900); list.dispatchEvent(new Event("scroll")); });
    const firstVisible = () => times()[list.scrollTop / ROW_HEIGHT];
    const reading = firstVisible();

    act(() => send(400, 438));
    expect(firstVisible()).toBe(reading);
    const next = snapshot(440);
    next.entries = next.entries.slice(-400);
    fixture.page = next;
    await act(async () => {
      fixture.listeners[0].onFrame?.(frame({ ...runtime(439), type: "turn.completed", ok: true }));
      await new Promise((resolve) => setTimeout(resolve, 450));
      await settle();
    });
    expect(fixture.apiCalls).toHaveLength(2);
    expect(firstVisible()).toBe(reading);
    expect(times()[0]).toBe(local(0));

    act(() => { scroll(list, list.scrollHeight); list.dispatchEvent(new Event("scroll")); });
    await settle();
    expect(times()).toEqual(timesOf(40, 439));
    expect(list.scrollTop).toBe(list.scrollHeight - VIEWPORT);
  });

  it("keeps a scroll made between a live event and the next paint", async () => {
    fixture.page = snapshot(60);
    act(() => root.render(createElement(InspectorPanel, { bot })));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    const list = host.querySelector<HTMLElement>('[role="tabpanel"] div')!;
    viewport(list);
    await settle();
    expect(list.scrollTop).toBe(60 * ROW_HEIGHT - VIEWPORT);

    act(() => send(60, 60));
    act(() => { scroll(list, 200); list.dispatchEvent(new Event("scroll")); });
    await settle();
    expect(rows()).toHaveLength(61);
    expect(list.scrollTop).toBe(200);
  });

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
    expect(labels[0]).toMatch(new RegExp(`^${local(600)}\\.\\d{3}`));
    expect(labels.at(-1)).toMatch(new RegExp(`^${local(999)}\\.\\d{3}`));
    expect(countLine()).toContain("400");
  });

  it("keeps the row a person has open through 450 more live events", async () => {
    act(() => root.render(createElement(InspectorPanel, { bot })));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    // The turn already ran 500 events: the lens holds its last 400 (100 to
    // 499).
    for (let start = 0; start < 500; start += 100) {
      await act(async () => {
        for (let n = start; n < start + 100; n++) fixture.listeners[0].onFrame?.(frame(runtime(n)));
        await settle();
      });
    }
    expect(rows()).toHaveLength(400);
    const list = host.querySelector<HTMLElement>('[role="tabpanel"] div');
    viewport(list!);
    // The person scrolls up to the first row (event 100) and opens it.
    act(() => { scroll(list!, 0); list!.dispatchEvent(new Event("scroll")); });
    act(() => rows()[0].click());
    const open = rows()[0].closest("div")?.querySelector("pre");
    expect(open?.textContent).toContain("turn.started");

    // 450 more events of the turn, in batches.
    for (let start = 500; start < 950; start += 50) {
      await act(async () => {
        for (let n = start; n < start + 50; n++) fixture.listeners[0].onFrame?.(frame(runtime(n)));
        await settle();
      });
    }
    expect(rows()).toHaveLength(400);
    const still = rows()[0].closest("div")?.querySelector("pre");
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
    viewport(list!);
    await settle();
    expect(list!.scrollHeight).toBe(100 * ROW_HEIGHT);
    // The person scrolls up to read earlier events.
    act(() => { scroll(list!, 400); list!.dispatchEvent(new Event("scroll")); });
    await settle();
    expect(list!.scrollTop).toBe(400);

    for (let start = 100; start < 550; start += 50) {
      await act(async () => {
        for (let n = start; n < start + 50; n++) fixture.listeners[0].onFrame?.(frame(runtime(n)));
        await settle();
      });
    }
    // Nothing newer was added under their reading: the last row is still
    // event 99, where they left it.
    expect(rows().at(-1)?.textContent).toMatch(new RegExp(`^${local(99)}\\.\\d{3}`));

    // Back to the tail: the held events arrive, and the lens follows again.
    await act(async () => {
      scroll(list!, list!.scrollHeight);
      list!.dispatchEvent(new Event("scroll"));
      await settle();
    });
    expect(rows()).toHaveLength(400);
    expect(rows().at(-1)?.textContent).toMatch(new RegExp(`^${local(549)}\\.\\d{3}`));
    expect(list!.scrollTop).toBe(400 * ROW_HEIGHT - VIEWPORT);
    expect(countLine()).toContain("550");
    // The held events went in before any newer one: the next event is last.
    await act(async () => { send(550, 550); await settle(); });
    expect(times()).toEqual(timesOf(151, 550));
  });

  it("at the tail, an open row does not hold the stream, and the rows stay in order once it closes", async () => {
    // Under StrictMode, as the app runs (src/main.tsx), on a list too short to
    // scroll: no scroll event ever comes.
    act(() => root.render(createElement(StrictMode, null, createElement(InspectorPanel, { bot }))));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    await act(async () => { send(0, 4); await settle(); });
    expect(times()).toEqual(timesOf(0, 4));

    // The person opens the last row, at the tail, and three events come.
    act(() => rows()[4].click());
    await act(async () => { send(5, 7); await settle(); });
    expect(times()).toEqual(timesOf(0, 7));
    expect(rows()[4].closest("div")?.querySelector("pre")).toBeTruthy();

    // They close it; the next event goes after the others.
    act(() => rows()[4].click());
    await act(async () => { send(8, 8); await settle(); });
    expect(times()).toEqual(timesOf(0, 8));
  });

  it("keeps a row open at the tail through 450 more live events while the lens follows the stream", async () => {
    act(() => root.render(createElement(StrictMode, null, createElement(InspectorPanel, { bot }))));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    for (let start = 0; start < 500; start += 100) await act(async () => { send(start, start + 99); await settle(); });
    const list = host.querySelector<HTMLElement>('[role="tabpanel"] div');
    viewport(list!);
    // At the tail, the person opens the last row (event 499).
    act(() => rows().at(-1)!.click());
    const open = rows().at(-1)!.closest("div")?.querySelector("pre");
    expect(open?.textContent).toContain("e00499");

    for (let start = 500; start < 950; start += 50) await act(async () => { send(start, start + 49); await settle(); });
    // The lens followed the stream to event 949, and the open row stayed,
    // ahead of the last 400.
    expect(times()).toEqual([local(499), ...timesOf(550, 949)]);
    expect(rows()[0].closest("div")?.querySelector("pre")).toBe(open);
    expect(list!.scrollTop).toBe(401 * ROW_HEIGHT - VIEWPORT);
  });

  it("a Reload during a read keeps that read's live events, and later ones wait for the newer read's answer", async () => {
    fixture.page = snapshot(2);
    act(() => root.render(createElement(StrictMode, null, createElement(InspectorPanel, { bot }))));
    await act(async () => { await settle(); });
    act(() => host.querySelector<HTMLElement>("#inspector-tab-events")!.click());
    expect(times()).toEqual(timesOf(0, 1));
    const reload = () => host.querySelector<HTMLElement>("button.ui-icon-button")!.click();

    // A first read, and an event of the turn during its flight.
    let answerFirst!: (page: InspectorPage) => void;
    fixture.page = new Promise<InspectorPage>((done) => { answerFirst = done; });
    act(() => reload());
    send(2, 2);
    // A second read replaces it; the first one's answer comes after that.
    let answerSecond!: (page: InspectorPage) => void;
    fixture.page = new Promise<InspectorPage>((done) => { answerSecond = done; });
    act(() => reload());
    await act(async () => { answerFirst(snapshot(2)); await settle(); });
    // The second read is still in flight: a new event waits for its answer.
    await act(async () => { send(3, 3); await settle(); });
    expect(times()).toEqual(timesOf(0, 1));

    // The disk has not written the live events yet: they all go after it.
    await act(async () => { answerSecond(snapshot(2)); await settle(); });
    expect(times()).toEqual(timesOf(0, 3));
  });
});