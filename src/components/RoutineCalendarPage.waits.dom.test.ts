// @vitest-environment happy-dom
// #9814: the calendar shows what bots are waiting for and their promised
// check-backs, at the time each is due, and drops the ones cancelled.
import { act, createElement, useReducer, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/routines-calendar-availability", () => ({ ROUTINES_CALENDAR_ENABLED: true }));

const fixture = vi.hoisted(() => ({ waits: [] as { id: string; botId: string; label: string; kind: "wait" | "check_back"; at: number }[] }));
vi.mock("@/hooks/use-modal-dialog", () => ({ useModalDialog: () => {} }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async (path: string) => path === "/api/calendar-calls" ? { calls: [], waits: [...fixture.waits] } : {}),
}));
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { host: {}, dictation: { available: false } }, ready: true }),
}));

const { RoutinesPage } = await import("./RoutineCalendarPage");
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

beforeEach(async () => {
  const today = new Date();
  today.setHours(10, 0, 0, 0);
  fixture.waits = [{ ...WAIT, at: today.getTime() }, { ...CHECK, at: today.getTime() + 3_600_000 }];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(ConfirmProvider, null, createElement(Host, null, createElement(RoutinesPage, { fill: true, onBack: () => {}, onOpenRoom: () => {} }))));
  });
  await flush();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("waits and check-backs on the routine calendar", () => {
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
