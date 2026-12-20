// @vitest-environment happy-dom
// Interface presets, lot D2 (M-20261217-036): the recents of a layout's
// column (Claude's, lot D3a), every bot's threads by day, each drawn by the
// sidebar's own thread row with its bot's mascot, and View all opening the
// palette, whose empty search lists the recents first.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, Task } from "@/state/store";

const fixture = vi.hoisted(() => ({ state: {} as Partial<AppState>, dispatch: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    api: vi.fn(() => new Promise(() => {})),
    useStore: () => ({ state: { ...original.initialState, ...fixture.state }, dispatch: fixture.dispatch }),
  };
});

import { OPEN_PALETTE_EVENT } from "@/lib/command-palette-open";
import { RecentThreads } from "./RecentThreads";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour, 0, 0).getTime();
const task = (threadId: string, title: string, updatedAt: number, extra: Partial<Task> = {}): Task => ({ threadId, title, createdAt: 0, updatedAt, ...extra }) as Task;
const bot = (id: string, name: string, color: string, tasks: Task[]): Bot => ({ id, name, color, threadId: tasks[0]!.threadId, tasks, messages: [] }) as unknown as Bot;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at(17, 15));
  fixture.dispatch.mockReset();
  fixture.state = {
    selectedId: "ada",
    pendingQueued: {},
    bots: [
      bot("ada", "Ada", "blue", [task("a1", "Weekly report", at(17, 9)), task("a2", "Backups", at(15))]),
      // Nimbus is on its Printers thread: Invoices is another of its threads
      bot("nimbus", "Nimbus", "red", [task("n2", "Printers", at(16)), task("n1", "Invoices", at(17, 11)), task("n3", "Pinned plan", at(17), { pinned: true })]),
    ],
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const render = () => act(() => root.render(createElement(RecentThreads)));
const threadRows = () => [...host.querySelectorAll<HTMLElement>("[data-sidebar-thread-row]")].map((row) => row.dataset.sidebarThreadRow);

describe("RecentThreads", () => {
  it("draws every bot's threads by day, newest first, each with its bot's mascot; pinned ones stay in Pinned", () => {
    render();
    expect([...host.querySelectorAll("[data-recent-day-label]")].map((head) => head.textContent)).toEqual(["Today", "Yesterday", expect.any(String)]);
    expect(threadRows()).toEqual(["n1", "a1", "n2", "a2"]);
    expect([...host.querySelectorAll<HTMLElement>("[data-thread-owner]")].map((mascot) => mascot.dataset.threadOwner)).toEqual(["nimbus", "ada", "nimbus", "ada"]);
  });

  it("opens a thread of another bot through that bot's own switch, and the open one by selecting its bot", () => {
    render();
    act(() => { host.querySelector<HTMLElement>('[data-sidebar-thread-row="n1"]')!.click(); });
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "switchTask", botId: "nimbus", threadId: "n1" });
    act(() => { host.querySelector<HTMLElement>('[data-sidebar-thread-row="a1"]')!.click(); });
    expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "select", id: "ada" });
  });

  it("lights the thread on screen", () => {
    render();
    expect(host.querySelector('[data-sidebar-thread-row="a1"]')!.getAttribute("aria-current")).toBe("page");
    expect(host.querySelector('[data-sidebar-thread-row="n1"]')!.getAttribute("aria-current")).toBeNull();
  });

  it("View all opens the palette", () => {
    const palette = vi.fn();
    window.addEventListener(OPEN_PALETTE_EVENT, palette);
    render();
    act(() => { host.querySelector<HTMLElement>("[data-recent-view-all]")!.click(); });
    window.removeEventListener(OPEN_PALETTE_EVENT, palette);
    expect(palette).toHaveBeenCalledTimes(1);
  });

  it("draws nothing without a thread", () => {
    fixture.state = { ...fixture.state, bots: [] };
    render();
    expect(host.innerHTML).toBe("");
  });
});
