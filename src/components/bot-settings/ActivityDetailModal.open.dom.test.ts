// @vitest-environment happy-dom
// From an activity's detail in the bot panel (#9867): a listed file opens with
// the chat's own file link, and the conversation shows even where the panel
// covers it. The shell is mocked: nothing is really opened.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BotActivityDetail } from "../../../shared/bot-activity";
import { initialState, type Bot } from "@/state/store";
import { BotEditorStore } from "@/state/store";
import { resetThreadFileLinks } from "@/lib/thread-file-links";
import { ActivityDetailPane } from "./ActivityDetailModal";

const PATH = "/home/fixture/project/notes.txt";

const bot = {
  id: "bot", threadId: "thread", name: "Fixture", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages: [], modelSelection: { instanceId: "fake", model: "m" },
  tasks: [{ threadId: "thread", title: "Thread", createdAt: 1, approvalMode: "ask" }],
} as unknown as Bot;

const detail: BotActivityDetail = {
  id: "thread:thread", botId: "bot", botName: "Fixture", threadId: "thread", title: "Write the notes",
  kind: "chat", status: "done", startedAt: 1, endedAt: 2, steps: [], stepsTruncated: false,
  files: [PATH], children: [], canStop: false,
} as unknown as BotActivityDetail;

let root: Root;
let openLocalFile: ReturnType<typeof vi.fn>;
const dispatch = vi.fn();
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };

async function mount(narrow = false) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: narrow && query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {} }));
  const state = { ...initialState, bots: [bot], selectedId: bot.id, settingsOpen: true };
  const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  flushSync(() => root.render(createElement(BotEditorStore, {
    value,
    children: createElement(ActivityDetailPane, { item: detail, wide: true, onClose: () => {}, onChanged: () => {} }),
  })));
  await settle();
  flushSync(() => document.querySelector<HTMLButtonElement>("[data-task-facts] > button")!.click());
  await settle();
}

beforeEach(() => {
  dispatch.mockClear();
  resetThreadFileLinks();
  openLocalFile = vi.fn(async () => "opened");
  (window as unknown as { ogb: unknown }).ogb = { platform: "darwin", openLocalFile, localFilesExist: async (paths: string[]) => paths };
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => Promise.resolve(new Response(JSON.stringify(
    String(input).includes("/files")
      ? { files: [{ id: "f", messageId: "m", source: "written", path: PATH, name: "notes.txt", at: 1, size: 1, available: true }] }
      : { item: detail },
  ), { headers: { "content-type": "application/json" } })));
});

afterEach(() => {
  root.unmount();
  document.body.replaceChildren();
  delete (window as unknown as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
});

describe("an activity's detail opens what it is about", () => {
  it("opens a listed file with the chat's file link", async () => {
    await mount();
    const link = document.querySelector<HTMLButtonElement>("[data-task-facts] [data-file-link]");
    expect(link?.textContent).toBe(PATH);
    flushSync(() => link!.click());
    expect(openLocalFile).toHaveBeenCalledWith(PATH);
  });

  it("closes the covering panel so the conversation shows on a narrow window", async () => {
    await mount(true);
    flushSync(() => document.querySelector<HTMLButtonElement>("[data-activity-open-thread]")!.click());
    expect(dispatch).toHaveBeenCalledWith({ type: "toggleSettings", open: false });
  });

  it("keeps the panel beside the conversation on a wide window", async () => {
    await mount(false);
    flushSync(() => document.querySelector<HTMLButtonElement>("[data-activity-open-thread]")!.click());
    expect(dispatch).not.toHaveBeenCalledWith({ type: "toggleSettings", open: false });
  });
});
