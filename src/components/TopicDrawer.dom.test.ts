// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { setLocale } from "@/lib/i18n";
import { separateTranscripts, singleStreamTurnField } from "@/lib/thread-preferences";
import { BotEditorStore, initialState, threadsReadOnScreen, type Bot, type Task } from "@/state/store";
import { selectLayoutForViewport } from "@/testing/layout-viewport";
import { TopicDrawer } from "./TopicDrawer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const task = (title: string, createdAt: number, extra?: Partial<Task>): Task =>
  ({ title, createdAt, threadId: title, ...extra });
const container = document.createElement("div");
const dispatch = vi.fn();
const close = vi.fn();
let root: ReturnType<typeof createRoot>;

async function draw(tasks: Task[]) {
  setLocale("en");
  selectLayoutForViewport("duet");
  const bot = { id: "primary", chiefOfStaff: true, name: "Main", threadId: "Home", tasks, messages: [] } as unknown as Bot;
  const state = { ...initialState, hydrated: true, config: {}, bots: [bot], selectedId: bot.id };
  root = createRoot(container);
  await act(async () => root.render(createElement(BotEditorStore, { value: { state, dispatch } as never, children: createElement(TopicDrawer, { close }) })));
  return bot;
}

afterEach(async () => {
  await act(async () => root.unmount());
  interfaceLayoutChoice.set("sagax");
  vi.clearAllMocks();
});

it("pins home, lists only shared segments by activity and opens the chosen channel", async () => {
  const bot = await draw([task("Later", 3), task("Private", 4, { confidential: true }), task("Home", 1),
    task("Recent", 2, { updatedAt: 9 }), task("Project", 5, { inProject: true }), task("Old", 6, { archivedAt: 7 })]);
  const buttons = container.querySelectorAll("button");
  expect(Array.from(buttons, button => button.textContent)).toEqual(["New topic", expect.stringContaining("Main conversation"),
    expect.stringContaining("Recent"), expect.stringContaining("Later")]);
  expect(buttons[1]?.getAttribute("aria-current")).toBe("true");
  buttons[2]!.click();
  expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: bot.id, threadId: "Recent" });
  expect(close).toHaveBeenCalledOnce();
  expect(threadsReadOnScreen(bot, "Later")).toEqual(["Later"]);
  expect(separateTranscripts()).toBe(true);
  expect(singleStreamTurnField()).toEqual({ singleStream: true });
  interfaceLayoutChoice.set("sagax");
  expect(separateTranscripts()).toBe(false);
});

it("creates a distinct shared topic even with an empty main conversation", async () => {
  const bot = await draw([task("Home", 1)]);
  expect(container.textContent).toContain("No topics yet.");
  container.querySelector("button")!.click();
  expect(dispatch).toHaveBeenCalledWith({ type: "newTask", botId: bot.id, confidential: false, stream: false });
  expect(close).toHaveBeenCalledOnce();
});

it("keeps the shared date, fallback title and both activity signals visible", async () => {
  const now = Date.now();
  await draw([task("Home", now - 600_000_000), task("   ", now - 5 * 86_400_000, {
    threadId: "other", unread: true, activity: "working",
  })]);
  const row = container.querySelectorAll("button")[2]!;
  expect(row.textContent).toContain("New thread");
  expect(row.querySelector("time")?.textContent).toBe("5 d ago");
  expect(row.querySelector(".bg-unread")).toBeTruthy();
  expect(row.querySelector(".animate-spin")).toBeTruthy();
});
