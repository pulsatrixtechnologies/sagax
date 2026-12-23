// @vitest-environment happy-dom
// #9867: the activity list a person can open (bot panel, Activity tab).
// A file named on the row opens like a file name in the chat (the conversation
// serves it, or a visible error). The row itself opens that conversation,
// including the one already on screen. The shell is mocked.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotActivityItem, BotActivityList } from "../../../shared/bot-activity";
import type { ThreadFile } from "@/lib/chat-files";

const dispatchMock = vi.fn();
const list: { value: BotActivityList } = { value: { items: [], subagents: [] } };
vi.mock("@/lib/use-bot-activity-feed", () => ({
  useBotActivityFeed: () => ({
    list: list.value, error: false, refresh: vi.fn(async () => {}), stop: vi.fn(), stopping: new Set(), now: NOW,
    live: { visible: () => true, fading: () => false }, deepLinked: null, clearDeepLink: vi.fn(),
  }),
}));
vi.mock("@/state/store-selector", () => ({ useStoreDispatch: () => dispatchMock, useStoreGetter: () => () => ({ routineRuns: [], bots: [], connected: true }) }));
vi.mock("@/lib/code-branches", () => ({ loadArchivedBranches: vi.fn(async () => []), setBranchArchived: vi.fn(async () => []), deleteJobBranches: vi.fn(async () => {}) }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false }));

const NOW = Date.UTC(2026, 11, 22, 15, 0);
const bot = { id: "osprey", name: "Osprey", color: "blue", threadId: "chat", tasks: [] } as never;

const chat: BotActivityItem = {
  id: "thread:chat", kind: "session", botId: "osprey", botName: "Osprey", title: "Write the notes", status: "running",
  startedAt: NOW - 60_000, updatedAt: NOW, threadId: "chat", currentStep: "Write",
};

const report: ThreadFile = {
  id: "f1", messageId: "m1", source: "written", path: "report.txt", name: "report.txt", at: 1, size: 12, available: true,
};

let threadFiles: ThreadFile[] = [];
let openLocalFile: ReturnType<typeof vi.fn>;
let host: HTMLDivElement;
let root: Root;

const { setLocale } = await import("@/lib/i18n");
const { resetThreadFileLinks } = await import("@/lib/thread-file-links");
const { ActivitySection } = await import("./ActivitySection");

async function flush() {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function mount() {
  flushSync(() => root.render(createElement(ActivitySection, { bot })));
}

beforeEach(() => {
  setLocale("en");
  resetThreadFileLinks();
  dispatchMock.mockReset();
  threadFiles = [];
  openLocalFile = vi.fn(async () => "opened");
  (window as unknown as { ogb: unknown }).ogb = { platform: "darwin", openLocalFile, localFilesExist: vi.fn(async () => []) };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo) => {
    const url = String(input);
    if (url.includes("/files/") && !url.endsWith("/files")) {
      return new Response("", { status: 200, headers: { "content-type": "text/plain" } });
    }
    if (url.includes("/files")) return new Response(JSON.stringify({ files: threadFiles }), { status: 200, headers: { "content-type": "application/json" } });
    throw new TypeError("network");
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  delete (window as unknown as { ogb?: unknown }).ogb;
  vi.unstubAllGlobals();
});

describe("activity list gestures", () => {
  it("opens the conversation already on screen when its row is clicked", () => {
    list.value = { items: [chat], subagents: [] };
    mount();
    const card = host.querySelector<HTMLElement>('[data-activity-card="thread:chat"]')!;
    expect(card).not.toBeNull();
    flushSync(() => card.querySelector<HTMLButtonElement>("[data-coding-open]")!.click());
    expect(dispatchMock).toHaveBeenCalledWith(expect.objectContaining({ type: "switchTask", botId: "osprey", threadId: "chat" }));
    expect(document.querySelector("[data-activity-detail]")).toBeNull();
  });

  it("opens a relative file through the conversation, not the desktop bridge", async () => {
    threadFiles = [report];
    list.value = { items: [{ ...chat, files: ["report.txt"] }], subagents: [] };
    mount();
    await flush();
    const link = host.querySelector<HTMLButtonElement>("[data-file-link]");
    expect(link?.textContent).toContain("report.txt");
    flushSync(() => link!.click());
    await flush();
    expect(openLocalFile).not.toHaveBeenCalled();
    const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("/api/threads/chat/files/f1"))).toBe(true);
  });

  it("says when a named file cannot be opened", async () => {
    list.value = { items: [{ ...chat, files: ["gone.txt"] }], subagents: [] };
    mount();
    await flush();
    const button = host.querySelector<HTMLButtonElement>('[data-activity-file="gone.txt"]');
    expect(button).not.toBeNull();
    flushSync(() => button!.click());
    expect(host.textContent).toContain("This file is no longer there.");
    expect(openLocalFile).not.toHaveBeenCalled();
  });

  it("still opens a coding session in the chat when the row, not the file, is clicked", () => {
    const coding: BotActivityItem = { ...chat, id: "thread:job", threadId: "job", coding: true, files: ["report.txt"], title: "Fix the column" };
    list.value = { items: [coding], subagents: [] };
    mount();
    const card = host.querySelector<HTMLElement>('[data-activity-card="thread:job"]')!;
    flushSync(() => card.querySelector<HTMLButtonElement>("[data-coding-open]")!.click());
    expect(dispatchMock).toHaveBeenCalledWith(expect.objectContaining({ type: "openCodingChat", target: expect.objectContaining({ threadId: "job" }) }));
  });
});
