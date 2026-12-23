// @vitest-environment happy-dom
// From an activity's detail in the bot panel (#9867): a listed file opens with
// the chat's own file link, and the conversation shows even where the panel
// covers it. The shell is mocked: nothing is really opened.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BotActivityDetail } from "../../../shared/bot-activity";
import { containsUuid } from "../../../shared/human-id";
import { setLocale, t } from "@/lib/i18n";
import { initialState, type Bot } from "@/state/store";
import { BotEditorStore } from "@/state/store";
import { resetThreadFileLinks } from "@/lib/thread-file-links";
import { ActivityDetailPane } from "./ActivityDetailModal";
import { ActivitySection } from "./ActivitySection";

const PATH = "/home/fixture/project/notes.md";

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
      ? { files: [{ id: "f", messageId: "m", source: "written", path: PATH, name: "notes.md", at: 1, size: 1, available: true }] }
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

// The browser app: no desktop shell, so only what the conversation serves opens.
describe("an activity's files in the browser app", () => {
  const served = (path: string) => ({ id: path, messageId: "m", source: "written", path, name: path.split("/").at(-1), at: 1, size: 1, available: true });
  let finished = false;
  let listed: string[] = [];

  const current = (): BotActivityDetail => ({
    ...detail,
    ...(finished ? {} : { status: "running", endedAt: undefined }),
    files: listed,
    steps: [{ id: "w", name: "Write", at: 1, ...(finished ? { ok: true } : {}), files: listed }],
  } as BotActivityDetail);

  beforeEach(() => {
    finished = false;
    listed = [PATH];
    delete (window as unknown as { ogb?: unknown }).ogb;
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
      const url = String(input);
      // the conversation serves a written file only once its write succeeded
      const body = url.endsWith("/files") ? { files: finished ? listed.map(served) : [] }
        : /\/activity\/item\?/.test(url) ? { item: current() }
        : /\/activity(\?|$)/.test(url) ? { items: [{ ...current(), id: "thread:task", kind: "session", status: "running" }], subagents: [] }
        : /team-work/.test(url) ? { botId: "bot", at: 1, team: [], live: [], doneToday: [] }
        : {};
      return Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
    });
  });
  afterEach(() => { vi.useRealTimers(); });

  // #9867 and D-20261222-047: the panel's own row opens its conversation, so
  // the detail these two watch is the one the history list opens (its title
  // button). Its file is a link once the conversation serves it, and the list
  // is read again without reopening.
  async function openHistory() {
    const value = { state: { ...initialState, bots: [bot], selectedId: bot.id, settingsOpen: true }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    flushSync(() => root.render(createElement(BotEditorStore, { value, children: createElement(ActivitySection, { bot }) })));
    await settle();
    flushSync(() => document.querySelector<HTMLButtonElement>("[data-activity-history]")!.click());
    await settle();
    flushSync(() => document.querySelector<HTMLButtonElement>('[data-activity-history-list] [data-activity-card="thread:task"]')!.click());
    await settle();
  }

  const fileLink = () => document.querySelector<HTMLButtonElement>("[data-task-facts] [data-file-link]");

  it("shows the file of an ongoing activity and links it once written, without reopening", async () => {
    await openHistory();
    expect(document.querySelector("[data-task-facts]")?.getAttribute("data-task-facts")).toBe("closed");
    expect(document.querySelector("[data-task-facts] li")?.textContent).toContain("notes.md");
    expect(fileLink()).toBeNull();
    finished = true;
    // the detail's revision moved, so its list is read again at once
    await vi.waitUntil(async () => fileLink() !== null, { timeout: 6_000, interval: 20 });
    expect(fileLink()?.textContent).toContain("notes.md");
    expect(fileLink()!.getAttribute("title")).toBe(PATH);
    flushSync(() => fileLink()!.click());
    await settle();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("notes.md");
  });

  it("links a listed name the chat's prose filter would leave as words", async () => {
    finished = true;
    listed = ["Makefile"];
    await openHistory();
    flushSync(() => document.querySelector<HTMLButtonElement>("[data-task-facts] > button")!.click());
    await settle();
    expect(fileLink()?.textContent).toContain("Makefile");
  });
});

// A workspace file's row: the person reads the folder, the id stays on the
// tooltip and Copy path, the name stays one run, and a missing file says so
// on its own line (the row is a column, not a squeezed flex sibling).
const BOT_UUID = "5752d21c-e77c-4a83-84f0-66048216a5df";
const THREAD_UUID = "d4eb1f10-ceef-428a-afdd-d53d1194c2e7";
const WORKSPACE_FILE = `/Users/ann/Library/Application Support/Sagax/task-workspaces/${BOT_UUID}/${THREAD_UUID}/notes.md`;

function textRuns(root: Element): string[] {
  const runs: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (node.textContent) runs.push(node.textContent);
    node = walker.nextNode();
  }
  return runs;
}

describe("a workspace file row stays readable when the file is gone", () => {
  async function openDetail(locale: "en" | "fr") {
    setLocale(locale);
    openLocalFile.mockImplementation(async () => "missing");
    const item = { ...detail, files: [WORKSPACE_FILE] } as BotActivityDetail;
    vi.stubGlobal("fetch", (input: RequestInfo | URL) => Promise.resolve(new Response(JSON.stringify(
      String(input).includes("/files")
        ? { files: [{ id: "f", messageId: "m", source: "written", path: WORKSPACE_FILE, name: "notes.md", at: 1, size: 1, available: true }] }
        : { item },
    ), { headers: { "content-type": "application/json" } })));
    vi.stubGlobal("matchMedia", () => ({ matches: false, media: "", addEventListener() {}, removeEventListener() {} }));
    const state = { ...initialState, bots: [bot], selectedId: bot.id, settingsOpen: true };
    const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    flushSync(() => root.render(createElement(BotEditorStore, {
      value,
      children: createElement(ActivityDetailPane, { item, wide: true, onClose: () => {}, onChanged: () => {} }),
    })));
    await settle();
    flushSync(() => document.querySelector<HTMLButtonElement>("[data-task-facts] > button")!.click());
    await settle();
  }

  afterEach(() => { setLocale("en"); });

  async function shownRow(locale: "en" | "fr") {
    await openDetail(locale);
    const link = document.querySelector<HTMLButtonElement>("[data-task-facts] [data-file-link]")!;
    const label = `${t("folder.conversation")}/notes.md`;
    expect(link.textContent).toBe(label);
    expect(containsUuid(link.textContent ?? "")).toBe(false);
    expect(link.getAttribute("title")).toBe(WORKSPACE_FILE);
    const name = link.querySelector("span")!;
    expect(name.className).toContain("break-words");
    expect(name.className).not.toContain("break-all");
    expect(textRuns(name)).toContain("notes.md");
    expect(name.querySelector("wbr")).not.toBeNull();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    flushSync(() => { link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 8, clientY: 8 })); });
    await settle();
    const copy = [...document.querySelectorAll<HTMLButtonElement>('[data-file-link-menu] [role="menuitem"]')]
      .find((item) => item.textContent === t("fileLink.copyPath"));
    flushSync(() => copy!.click());
    await settle();
    expect(writeText).toHaveBeenCalledWith(WORKSPACE_FILE);
    flushSync(() => link.click());
    await settle();
    const status = document.querySelector<HTMLElement>("[data-task-facts] [role='status']")!;
    const row = status.closest("li")!;
    expect(status.textContent).toBe(t("fileLink.missing"));
    expect(status.parentElement).toBe(link.parentElement);
    expect(status.parentElement).not.toBe(row);
    expect(status.parentElement?.className).toContain("flex-col");
  }

  it("names the folder in English and puts the missing note on its own line", async () => {
    await shownRow("en");
  });

  it("names the folder in French and puts the missing note on its own line", async () => {
    await shownRow("fr");
  });
});
