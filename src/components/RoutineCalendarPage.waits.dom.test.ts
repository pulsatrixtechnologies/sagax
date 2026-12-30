// @vitest-environment happy-dom
// #9814: the calendar shows what bots are waiting for and their promised
// check-backs, at the time each is due, and drops the ones cancelled.
import { act, createElement, useReducer, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/routines-calendar-availability", () => ({ ROUTINES_CALENDAR_ENABLED: true }));

const fixture = vi.hoisted(() => ({ calls: [] as unknown[], waits: [] as { id: string; botId: string; label: string; kind: "wait" | "check_back"; at: number }[] }));
vi.mock("./routines/CalendarSidebar", () => ({ CalendarSidebar: () => null }));
vi.mock("@/hooks/use-modal-dialog", () => ({ useModalDialog: () => {} }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async (path: string) => path === "/api/calendar-calls" ? { calls: fixture.calls, waits: [...fixture.waits] } : {}),
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { host: {}, dictation: { available: false } }, ready: true }),
}));

const { RoutinesPage } = await import("./RoutineCalendarPage");
const { CalendarWaitCard, CalendarWaitMenuRow } = await import("./routines/CalendarWaitCard");
const { RoutinesProfileCalendar } = await import("./routines/RoutinesProfileCalendar");
const { ConfirmProvider } = await import("@/components/ConfirmProvider");
const { BotEditorStore, initialState } = await import("@/state/store");
const { reducer } = await import("@/state/store/reducer");
const { BOT_TASKS_EVENT } = await import("@/lib/bot-task-events");
const { t } = await import("@/lib/i18n");
type AppState = import("@/state/store").AppState;

const bot = { id: "atlas", threadId: "atlas-thread", name: "Atlas", title: "", description: "", color: "blue", notifications: true, unread: false, busy: false, messages: [], modelSelection: { instanceId: "test", model: "test" } } as unknown as import("@/state/store").Bot;
const start: AppState = reducer({ ...initialState, bots: [bot], routinesFocus: { section: "schedule", view: "calendar", nonce: 1 } } as AppState, { type: "routinesHydrated", routines: [], runs: [] });

function Host({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, start);
  return createElement(BotEditorStore, { value: { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} }, children });
}

const WAIT = { id: "w-file", botId: "atlas", label: "the export file", kind: "wait" as const };
const CHECK = { id: "w-check", botId: "atlas", label: "the report", kind: "check_back" as const };

let root: Root;
let container: HTMLDivElement;
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const cards = () => [...container.querySelectorAll("[data-event-card]")].map((card) => card.textContent ?? "");

const draw = async () => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(ConfirmProvider, null, createElement(Host, null, createElement(RoutinesPage, { fill: true, onBack: () => {}, onOpenRoom: () => {} }))));
  });
  await flush();
};
beforeEach(async () => {
  fixture.calls = [];
  const today = new Date();
  today.setHours(10, 0, 0, 0);
  fixture.waits = [{ ...WAIT, at: today.getTime() }, { ...CHECK, at: today.getTime() + 3_600_000 }];
  await draw();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("waits and check-backs on the routine calendar", () => {
  it.each([["calendarWaits", CHECK], ["calendarCheckBacks", WAIT]] as const)("hides only %s without cancelling anything", async (piece, kept) => {
    const key = `sagax.${piece}.v1`;
    try {
      await act(async () => {
        localStorage.setItem(key, "off");
        window.dispatchEvent(new StorageEvent("storage", { key }));
      });
      expect(cards()).toHaveLength(1);
      expect(cards()[0]).toContain(kept.label);
    } finally {
      await act(async () => {
        localStorage.removeItem(key);
        window.dispatchEvent(new StorageEvent("storage", { key }));
      });
    }
    expect(cards()).toHaveLength(2);
  });

  it("draws each with what it is and whose it is", () => {
    expect(cards()).toHaveLength(2);
    expect(cards()[0]).toContain("the export file");
    expect(cards()[0]).toContain(t("routineCalendar.waiting"));
    expect(cards()[0]).toContain("Atlas");
    expect(cards()[1]).toContain("the report");
    expect(cards()[1]).toContain(t("routineCalendar.checkBack"));
  });

  it.each([[WAIT, CHECK], [CHECK, WAIT]])("leaves only the other once $id is cancelled", async (cancelled, kept) => {
    fixture.waits = fixture.waits.filter((wait) => wait.id !== cancelled.id);
    await act(async () => { window.dispatchEvent(new CustomEvent(BOT_TASKS_EVENT, { detail: { botId: "atlas" } })); });
    await flush();
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toContain(kept.label);
    expect(cards()[0]).not.toContain(cancelled.label);
  });
});

describe("reading a wait's details", () => {
  const card = () => container.querySelector<HTMLElement>("[data-calendar-wait]")!;
  const tip = () => document.querySelector<HTMLElement>("[data-calendar-wait-details]");
  const expectDetails = () => {
    for (const text of [WAIT.label, t("routineCalendar.waiting"), "Atlas"]) expect(tip()?.textContent).toContain(text);
  };

  it("shows them when the card is focused, and drops them on leaving", async () => {
    expect(card().tagName).toBe("BUTTON");
    await act(async () => { card().focus(); });
    expectDetails();
    await act(async () => { card().blur(); });
    expect(tip()).toBeNull();
  });

  it("shows them on a tap", async () => {
    await act(async () => { card().click(); });
    expectDetails();
  });

  it("closes them on Escape without passing the key on", async () => {
    await act(async () => { card().focus(); });
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    await act(async () => { card().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    document.removeEventListener("keydown", outside);
    expect(tip()).toBeNull();
    expect(outside).not.toHaveBeenCalled();
  });
});

describe("a week that is busy at one time", () => {
  it("keeps both calls side by side and puts the wait in a +N row under them", async () => {
    act(() => root.unmount());
    container.remove();
    const noon = new Date().setHours(13, 0, 0, 0);
    fixture.calls = ["a", "b"].map((id) => ({ id, name: `call ${id}`, description: "", botIds: ["atlas"], schedule: { type: "once", at: noon }, durationMinutes: 30, attachments: [], nextRunAt: noon, createdAt: 0, updatedAt: 0 }));
    fixture.waits = [{ ...WAIT, at: noon - 13 * 60_000 }];
    await draw();
    expect(cards().join(" ")).toContain("call a");
    expect(cards().join(" ")).toContain("call b");
    expect(container.querySelector("[data-calendar-wait]")).toBeNull();
    const marker = container.querySelector<HTMLElement>("div[data-slot-more]")!;
    expect(marker.textContent).toContain("+1");
    expect(marker.style.width).toContain("100% - 4px");
    // 1:30 PM in a 64px hour: just under the two calls
    expect(marker.style.top).toBe("864px");
  });
});

describe("the details when the calendar scrolls", () => {
  const card = () => container.querySelector<HTMLElement>("[data-calendar-wait]")!;
  const rect = (element: Element, top: number, bottom: number) => { element.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }); };
  const scroll = () => act(async () => { container.querySelector("[data-calendar-scroll]")!.dispatchEvent(new Event("scroll")); });

  it("stay while their card is in view and close once it is scrolled out", async () => {
    rect(container.querySelector("[data-calendar-scroll]")!, 0, 500);
    rect(container.querySelector('[data-calendar-scroll] [role="columnheader"]')!, 0, 40);
    rect(card(), 200, 220);
    await act(async () => { card().focus(); });
    await scroll();
    expect(document.querySelector("[data-calendar-wait-details]")).not.toBeNull();
    rect(card(), 10, 30); // under the day names
    await scroll();
    expect(document.querySelector("[data-calendar-wait-details]")).toBeNull();
  });
});

describe("the narrow places a wait is drawn", () => {
  let host: HTMLDivElement;
  let drawn: Root;
  const draw = (node: ReactNode) => act(() => drawn.render(node));
  beforeEach(() => { host = document.createElement("div"); drawn = createRoot(host); });
  afterEach(() => act(() => drawn.unmount()));
  const long = { ...WAIT, label: "the export file that the finance team sends at the end of each month", at: Date.now() };

  it("puts the name, time, kind and bot on one line in a half-hour card", async () => {
    await draw(createElement(CalendarWaitCard, { wait: long, at: long.at, botName: "Atlas", column: 0, columns: 1, reserveRight: 0, hourHeight: 40, titleOnly: false }));
    const line = host.querySelector("[data-calendar-wait-line]")!;
    expect(line.className).not.toContain("flex-col");
    expect([...line.children].map((child) => child.textContent)).toEqual([long.label, expect.stringContaining(t("routineCalendar.waiting"))]);
    expect(line.textContent).toContain("Atlas");
  });

  it("draws a +N row as plain text, with its kind and bot under the whole name", async () => {
    await draw(createElement(CalendarWaitMenuRow, { wait: long, at: long.at, botName: "Atlas" }));
    const row = host.querySelector<HTMLElement>('[role="menuitem"]')!;
    expect(row.tagName).toBe("DIV");
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(row.className).not.toContain("hover:");
    const [name, meta] = [...row.querySelectorAll("[data-calendar-wait-row-text] > span")];
    expect(name.textContent).toBe(long.label);
    expect(name.className).not.toContain("truncate");
    expect(meta.textContent).toContain(t("routineCalendar.waiting"));
    expect(meta.textContent).toContain("Atlas");
  });

  it("lets a long name wrap in the agenda", async () => {
    const today = new Date().setHours(0, 0, 0, 0);
    const m = {
      state: { bots: [bot], groups: [] }, viewDays: 7, rangeStart: today, markers: [], upcoming: [], botsOpen: false,
      items: [{ kind: "wait", id: "wait:w-file", at: long.at, durationMinutes: 30, wait: long }],
      openGridItem: () => {}, openCreate: () => {}, setAnchor: () => {}, goToday: () => {},
    } as unknown as Parameters<typeof RoutinesProfileCalendar>[0]["m"];
    await draw(createElement(RoutinesProfileCalendar, { m, CalendarGrid: () => null, query: "", loading: false, error: false }));
    const name = [...host.querySelectorAll("[data-calendar-agenda] span")].find((span) => span.textContent === long.label)!;
    expect(name.className).toContain("break-words");
    expect(name.className).not.toContain("truncate");
  });
});
