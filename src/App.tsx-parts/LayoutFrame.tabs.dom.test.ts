// @vitest-environment happy-dom
// Interface layouts, lot D4b (M-20261217-036, #8349): under `under: "tabs"`
// (Claude Duet) the frame draws the tab bar under the column. The
// conversation stays mounted while another view shows; Library is the main
// bot's finished work; opening a
// conversation or another screen brings the conversation back. The other
// layouts draw no tab bar. Lot D4c (#8350): Tasks sits between them and
// shows the Tasks view; a row it opens brings the conversation back. Over a
// page that keeps the whole window (the review of #8360), the tab bar's own
// views stay in the centred column.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotEditorStore, initialState, type Action, type AppState, type Bot } from "@/state/store";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUTS, interfaceLayoutChoice } from "@/lib/interface-layout";
import { selectLayoutForViewport } from "@/testing/layout-viewport";
import { setLocale } from "@/lib/i18n";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async (url: string) => {
    if (url === "/api/threads/research/files") return { files: [{ id: "result", name: "Sources.csv", source: "link", available: true, at: 6 }] };
    if (url === "/api/threads/writing/files") return { files: [{ id: "result", name: "Report.md", source: "attachment", available: true, at: 7 }] };
    if (!url.endsWith("/files")) return new Promise(() => {});
    return { files: [{ id: "other", name: "Unrelated.md", source: "link", available: true, at: 8 }] };
  }),
}));
vi.mock("@/components/bot-settings/FilesSection", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/bot-settings/FilesSection")>(),
  useThreadFiles: (bot: Bot) => ({ threadId: bot.threadId, files: bot.id === "nova" ? [
    { id: "csv", name: "Data.csv", source: "link", available: true, at: 0 },
    { id: "code", name: "Demo.py", source: "link", available: true, at: 0 },
    { id: "old", name: "Brief.pdf", source: "link", available: true, at: 1 },
    { id: "guide", name: "Guide.md", source: "attachment", available: true, at: 2 },
    { id: "input", name: "Input.md", source: "upload", available: true, at: 3 },
    { id: "draft", name: "Draft.md", source: "written", available: true, at: 4 },
    { id: "gone", name: "Missing.md", source: "attachment", available: false, at: 5 },
  ] : [] }),
}));
// Exercise the shared editor's textarea while its optional core is loading.
vi.mock("@/components/markdown/MarkdownEditorCore", () => { throw new Error("offline"); });
vi.mock("@/components/TasksView", () => ({
  TasksView: ({ onOpen }: { onOpen: () => void }) => createElement("button", { type: "button", "data-test-tasks": "", onClick: onOpen }),
}));

const { LayoutFrame } = await import("./LayoutFrame");
const { resetPrimaryBotLaunchForTests } = await import("@/lib/primary-bot-launch");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string, name: string, patch: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false,
  modelSelection: { instanceId: "test", model: "m" }, messages: [], ...patch,
} as Bot);

let root: Root;
let container: HTMLDivElement;
let dispatched: Action[];

async function draw(state: Partial<AppState> = {}, fullWidth = false, topicRevision = 0) {
  const value = {
    state: { ...initialState, connected: true, hydrated: true, selectedId: "nova", bots: [bot("atlas", "Atlas"), bot("nova", "Nova", { chiefOfStaff: true })], config: { profile: { name: "Sample Person" } }, ...state } as AppState,
    dispatch: (action: Action) => { dispatched.push(action); },
    flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
  };
  const frame = createElement(LayoutFrame, { botId: "nova", botListOpen: false, topicRevision, onOpenBotList: () => {}, fullWidth, children: createElement("main", { "data-test-main": "" }) });
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: frame })); });
}
const tab = (index: number) => container.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]!;
const chatPanel = () => container.querySelector<HTMLElement>("[data-test-main]")!.parentElement!;

beforeEach(() => {
  setLocale("en");
  dispatched = [];
  resetPrimaryBotLaunchForTests();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  interfaceLayoutChoice.set("sagax");
  vi.unstubAllGlobals();
});

describe("the tab bar under the column (under: tabs)", () => {
  it("is drawn under the column, the conversation first", async () => {
    selectLayoutForViewport("duet");
    await draw();
    const bar = container.querySelector<HTMLElement>("[data-layout-tabs]")!;
    expect(bar).not.toBeNull();
    const column = container.querySelector<HTMLElement>("[data-layout-column]")!;
    expect(column.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tab(0).getAttribute("aria-selected")).toBe("true");
    expect(chatPanel().className).not.toContain("hidden");
  });

  it("Library shows the main bot's finished work and keeps the conversation mounted", async () => {
    selectLayoutForViewport("duet");
    await draw({ selectedId: "atlas" });
    const library = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.dataset.layoutTab === "library")!;
    await act(async () => { library.click(); });
    const panel = container.querySelector("[data-layout-library]")!;
    expect(panel.querySelector("h2")?.textContent).toBe("Guide");
    expect(panel.textContent).not.toMatch(/Input|Draft|Missing/);
    expect([...panel.querySelectorAll("a")].map(link => link.download).sort()).toEqual(["Data.csv", "Demo.py"]);
    expect(panel.querySelectorAll("button")[1]?.textContent).toContain("Brief");
    expect(container.querySelector("[data-test-main]")).not.toBeNull();
    expect(chatPanel().className).toContain("hidden");
    expect(panel.querySelector("button")?.textContent).toBe("Review and edit");
    expect(panel.querySelector("[data-layout-library-pages]")).toBeNull();
    await act(async () => { panel.querySelector("button")!.click(); });
    expect(fetch).toHaveBeenCalledWith("/api/threads/t-nova/files/guide", expect.objectContaining({ signal: expect.anything() }));
  });

  it("reviews deliveries from both parallel tasks in Duet using their own file URLs", async () => {
    selectLayoutForViewport("duet");
    const parallelOf = { threadId: "t-nova", messageId: "request", at: 1 };
    await draw({ bots: [bot("nova", "Nova", { tasks: [
      { threadId: "research", title: "Research", createdAt: 1, parallelOf },
      { threadId: "writing", title: "Writing", createdAt: 2, parallelOf },
      { threadId: "other", title: "Other", createdAt: 3 },
    ] })] });
    await act(async () => tab(2).click());
    const panel = container.querySelector("[data-layout-library]")!;
    expect(panel.querySelector("h2")?.textContent).toBe("Report");
    expect(panel.textContent).toContain("Writing");
    expect(panel.textContent).toContain("Guide");
    expect(panel.textContent).not.toContain("Unrelated");
    expect(panel.querySelector('a[download="Sources.csv"]')?.getAttribute("href")).toBe("/api/threads/research/files/result");
    await act(async () => panel.querySelector("button")!.click());
    expect(fetch).toHaveBeenCalledWith("/api/threads/writing/files/result", expect.objectContaining({ signal: expect.anything() }));
  });

  it("includes a work handoff from a parallel task but excludes another job", async () => {
    selectLayoutForViewport("duet");
    const openedBy = { botId: "nova", name: "Nova", kind: "work" as const, threadId: "research", at: 2 };
    await draw({ bots: [
      bot("nova", "Nova", { chiefOfStaff: true, tasks: [
        { threadId: "research", title: "Research", createdAt: 1, parallelOf: { threadId: "t-nova", messageId: "request", at: 1 } },
      ] }),
      bot("atlas", "Atlas", { tasks: [
        { threadId: "writing", title: "Writing", createdAt: 2, openedBy },
        { threadId: "other", title: "Other", createdAt: 3, openedBy: { ...openedBy, threadId: "elsewhere" } },
      ] }),
    ] });
    await act(async () => tab(2).click());
    const panel = container.querySelector("[data-layout-library]")!;
    expect(panel.textContent).toContain("Report");
    expect(panel.textContent).toContain("Sources");
    expect(panel.textContent).not.toContain("Unrelated");
  });

  it("keeps edits across Escape, Close and tab changes and exports the edited bytes", async () => {
    selectLayoutForViewport("duet");
    const original = "# Guide\n**Start** [here](https://example.com)";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(original)));
    await draw();
    await act(async () => tab(2).click());
    const panel = () => container.querySelector("[data-layout-library]")!;
    expect(panel().querySelector("p")?.textContent).toContain("Start here");
    const open = () => panel().querySelector<HTMLButtonElement>("button.bg-accent")!;
    const origin = open();
    await act(async () => origin.click());
    const field = () => panel().querySelector("textarea")!;
    expect(document.activeElement).toBe(field());
    const revised = original + "\nUpdated";
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), revised);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(origin);
    await act(async () => open().click());
    expect(field().value).toBe(revised);
    await act(async () => panel().querySelector<HTMLButtonElement>(".ui-button")!.click());
    expect(document.activeElement).toBe(origin);
    await act(async () => open().click());
    await act(async () => tab(0).click());
    await act(async () => tab(2).click());
    await act(async () => open().click());
    expect(field().value).toBe(revised);
    const blob = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:copy");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await act(async () => open().click());
      expect(await (blob.mock.calls[0]![0] as Blob).text()).toBe(revised);
      expect(click.mock.instances[0]).toMatchObject({ download: "Guide.md" });
    } finally {
      blob.mockRestore();
      click.mockRestore();
    }
  });

  it("shows an empty state when the conversation has no deliveries", async () => {
    selectLayoutForViewport("duet");
    await draw({ selectedId: "atlas", bots: [bot("atlas", "Atlas")] });
    await act(async () => { tab(2).click(); });
    expect(container.querySelector("[data-layout-library]")?.textContent).toContain("Files delivered");
  });

  it("Tasks sits between the conversation and Library and keeps the conversation mounted", async () => {
    selectLayoutForViewport("duet");
    await draw();
    expect([...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].map((button) => button.dataset.layoutTab)).toEqual(["chat", "tasks", "library"]);
    await act(async () => { tab(1).click(); });
    expect(tab(1).getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("[data-test-tasks]")).not.toBeNull();
    expect(chatPanel().className).toContain("hidden");
    // a row the view opens (even the bot already selected) brings the conversation back
    await act(async () => { container.querySelector<HTMLButtonElement>("[data-test-tasks]")!.click(); });
    expect(tab(0).getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("[data-test-tasks]")).toBeNull();
    expect(chatPanel().className).not.toContain("hidden");
  });

  it("opening another conversation brings the conversation's tab back", async () => {
    selectLayoutForViewport("duet");
    await draw();
    const library = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.dataset.layoutTab === "library")!;
    await act(async () => { library.click(); });
    await draw({ selectedId: "atlas" });
    expect(tab(0).getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("[data-layout-library]")).toBeNull();
  });

  it("over a page that keeps the whole window, Library still sits in the centred column", async () => {
    selectLayoutForViewport("duet");
    await draw({}, true);
    const column = () => container.querySelector<HTMLElement>("[data-layout-column]")!.getAttribute("data-layout-column");
    expect(column()).toBe("full");
    const library = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((button) => button.dataset.layoutTab === "library")!;
    await act(async () => { library.click(); });
    expect(column()).toBe("centered");
  });

  it("every layout without tabs draws none", async () => {
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => INTERFACE_LAYOUTS[layout].under !== "tabs")) {
      interfaceLayoutChoice.set(id);
      await draw();
      expect(container.querySelector("[data-layout-tabs]"), id).toBeNull();
      expect(container.querySelector('[data-layout-tab="tasks"]'), id).toBeNull();
    }
  });
});

it("keeps the current tab on menu open and returns to chat even when choosing the same topic", async () => {
  selectLayoutForViewport("duet");
  await draw();
  for (const index of [1, 2]) {
    await act(async () => tab(index).click());
    await act(async () => container.querySelector<HTMLButtonElement>("[data-rounds-menu]")!.click());
    expect(tab(index).getAttribute("aria-selected")).toBe("true");
    await draw({}, false, index);
    expect(tab(0).getAttribute("aria-selected")).toBe("true");
  }
});

it("names the active topic and announces other topics on the menu", async () => {
  selectLayoutForViewport("duet");
  await draw({ bots: [bot("nova", "Nova", { chiefOfStaff: true, threadId: "second", tasks: [
    { threadId: "first", title: "Home", createdAt: 1, unread: true, busy: true },
    { threadId: "second", title: "Museum hours", createdAt: 2 },
  ] })] });
  expect(container.querySelector("[data-rounds-header]")?.textContent).toContain("Museum hours");
  expect(container.querySelector("[data-rounds-menu]")?.getAttribute("aria-label")).toBe("Topics · Unread · Working");
});
