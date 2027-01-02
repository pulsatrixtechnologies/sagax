// @vitest-environment happy-dom
// The conversation's one "..." button (owner, 2026-10-14): Copy, Export ›
// (owner, 2026-10-16), then the Inspector and the Data window when they are on. It replaces the
// header's separate Share, Inspector, Data and panel buttons.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import en from "@/locales/en.json";
import fr from "@/locales/fr.json";
import type { Message } from "@/state/store";
import { ExportTranscriptMenu } from "./ExportTranscriptMenu";

let root: Root | null = null;
const render = (props: Partial<Parameters<typeof ExportTranscriptMenu>[0]> = {}) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const messages = [{ id: "m1", role: "user", text: "Hello", at: 1 }] as unknown as Message[];
  flushSync(() => root!.render(createElement(ExportTranscriptMenu, { title: "Scout", messages, botName: "Scout", ...props })));
  return container;
};
// The popover portals to document.body (it must draw above the composer dock,
// #8499), so the menu's rows are read from the document, not the render root.
const menuRoot = () => document.body;
const open = (container: HTMLElement) => {
  flushSync(() => container.querySelector<HTMLButtonElement>("[data-conversation-menu]")!.click());
  return [...menuRoot().querySelectorAll<HTMLElement>('[role^="menuitem"]')].map((item) => item.textContent?.trim());
};
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.innerHTML = "";
  setLocale("en");
});

describe("the conversation's ... menu", () => {
  it("offers Split right and Split down when the conversation can open in a section (#1504)", () => {
    const onSplit = vi.fn();
    const container = render({ onSplit });
    expect(open(container)).toEqual(["Copy as Markdown", "Download as .md", "Split right", "Split down"]);
    flushSync(() => menuRoot().querySelector<HTMLButtonElement>('[data-conversation-split="bottom"]')!.click());
    expect(onSplit).toHaveBeenCalledWith("bottom");
    expect(container.querySelector("[data-conversation-menu]")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("offers Split even before the first message", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    flushSync(() => root!.render(createElement(ExportTranscriptMenu, { title: "Scout", messages: [], onSplit: vi.fn() })));
    expect(open(container)).toEqual(["Split right", "Split down"]);
  });

  it("is one round button named More options, not a Share icon", () => {
    const container = render();
    const button = container.querySelector<HTMLButtonElement>("[data-conversation-menu]")!;
    expect(button.getAttribute("aria-label")).toBe("More options");
    expect(button.querySelector("svg.lucide-ellipsis, svg.lucide-more-horizontal")).not.toBeNull();
  });

  it("lists Copy, then Export › (the .md and the bot zip), then the Inspector and Data when given", () => {
    const onExportBot = vi.fn();
    const onToggleInspector = vi.fn();
    const onOpen = vi.fn();
    const container = render({ onExportBot, onToggleInspector, inspectorOpen: true, data: { label: "Open the Data window", onOpen } });
    expect(open(container)).toEqual(["Copy as Markdown", "Export", "Inspector", "Open the Data window"]);
    // one divider, before the tools; no headings
    expect(menuRoot().querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect(container.textContent).not.toContain("Export the conversation");
    expect(menuRoot().querySelector("[data-conversation-inspector]")!.getAttribute("aria-checked")).toBe("true");
    const trigger = menuRoot().querySelector<HTMLButtonElement>("[data-export-submenu]")!;
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    flushSync(() => trigger.click());
    const choices = menuRoot().querySelector("[data-export-choices]")!;
    expect([...choices.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent?.trim())).toEqual(["Download as .md", "Export the bot (.zip)"]);
    flushSync(() => choices.querySelector<HTMLButtonElement>("[data-export-bot-zip]")!.click());
    expect(onExportBot).toHaveBeenCalledOnce();
    flushSync(() => menuRoot().querySelector<HTMLButtonElement>("[data-conversation-menu]")!.click());
    flushSync(() => menuRoot().querySelector<HTMLButtonElement>("[data-data-window-button]")!.click());
    expect(onOpen).toHaveBeenCalledOnce();
  });

  // Review of #8546: the panel draws inside the chat column, which is
  // `isolate`, so a menu drawn there could never rise above the composer dock
  // (#8499). The portal to the body is the fix: it must be provable from the
  // DOM, not just from queries that an in-column menu would also answer.
  it("portals the open menu to the body, above the chat column and its dock", () => {
    const container = render({ onExportBot: vi.fn() });
    open(container);
    const panel = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(panel.parentElement).toBe(document.body);
    expect(container.contains(panel)).toBe(false);
    // the last child of the body: it paints over everything of the column,
    // the composer dock included, as a fixed layer above it
    expect(document.body.lastElementChild).toBe(panel);
    const classes = (panel.getAttribute("class") ?? "").split(/\s+/);
    expect(classes).toContain("fixed");
    expect(classes.some((name) => /^z-\d+$/.test(name))).toBe(true);
  });

  it("opens the Export submenu whole, portaled out of the scrolling panel", () => {
    const container = render({ onExportBot: vi.fn() });
    open(container);
    flushSync(() => menuRoot().querySelector<HTMLButtonElement>("[data-export-submenu]")!.click());
    const sub = menuRoot().querySelector("[data-export-choices]")!;
    // the panel scrolls a tall menu (overflow-y computes overflow-x to
    // auto), which would cut a side submenu drawn inside it: the submenu is
    // a direct child of the body, placed fixed, so every row shows
    expect(sub.parentElement).toBe(document.body);
    const classes = (sub.getAttribute("class") ?? "").split(/\s+/);
    expect(classes).toContain("fixed");
    // the panel keeps its scroll for a tall menu
    expect((document.querySelector('[role="menu"]')!.getAttribute("class") ?? "")).toContain("overflow-y-auto");
  });

  // The menu closes over a short exit pop: give the removal its deadline.
  const settled = () => new Promise((done) => setTimeout(done, 200));

  it("focuses the first row on open, and gives focus back to the trigger on Escape", async () => {
    const container = render({ onExportBot: vi.fn() });
    open(container);
    const first = menuRoot().querySelector<HTMLElement>('[role^="menuitem"]')!;
    expect(document.activeElement).toBe(first);
    flushSync(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.activeElement).toBe(container.querySelector("[data-conversation-menu]"));
    await settled();
    expect(menuRoot().querySelector('[role="menu"]')).toBeNull();
  });

  it("gives focus back to the trigger on an outside click", async () => {
    const container = render({ onExportBot: vi.fn() });
    open(container);
    flushSync(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    expect(document.activeElement).toBe(container.querySelector("[data-conversation-menu]"));
    await settled();
    expect(menuRoot().querySelector('[role="menu"]')).toBeNull();
  });

  it("closes the submenu with the left arrow and gives focus back to Export", () => {
    const container = render({ onExportBot: vi.fn() });
    open(container);
    const trigger = menuRoot().querySelector<HTMLButtonElement>("[data-export-submenu]")!;
    flushSync(() => trigger.click());
    const choice = menuRoot().querySelector<HTMLButtonElement>("[data-export-choices] [role=menuitem]")!;
    choice.focus();
    flushSync(() => choice.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(menuRoot().querySelector("[data-export-choices]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("leaves out what is off: no Inspector in Simple mode, no Data without the experiment", () => {
    expect(open(render())).toEqual(["Copy as Markdown", "Download as .md"]);
  });

  it("says it in French", () => {
    setLocale("fr");
    const container = render({ onToggleInspector: vi.fn() });
    expect(container.querySelector("[data-conversation-menu]")!.getAttribute("aria-label")).toBe("Plus d'options");
    expect(open(container)).toEqual(["Copier en Markdown", "Télécharger en .md", "Inspecteur"]);
  });
});

it("offers History for a bot's runs (#9816)", async () => {
  const onOpenHistory = vi.fn();
  const container = render({ history: { onOpen: onOpenHistory } });
  expect(open(container)).toContain("Run logs");
  flushSync(() => menuRoot().querySelector<HTMLButtonElement>('[data-conversation-history]')!.click());
  expect(onOpenHistory).toHaveBeenCalledTimes(1);
  // The menu closes over a short exit pop: give the removal its deadline.
  await new Promise((done) => setTimeout(done, 200));
  expect(menuRoot().querySelector('[role="menu"]')).toBeNull();
});

it("says History in French (#9816)", () => {
  setLocale("fr");
  const container = render({ history: { onOpen: vi.fn() } });
  expect(open(container)).toContain("Journaux d'exécution");
});

// Review of #10014: a second key with the same English and French as
// routines.logs. The row reads the shared label, and the catalogs have no copy.
it("uses the shared run-log label, with no second key (#10014)", () => {
  expect(Object.hasOwn(en, "chat.runLogs")).toBe(false);
  expect(Object.hasOwn(fr, "chat.runLogs")).toBe(false);
  setLocale("en");
  expect(open(render({ history: { onOpen: vi.fn() } }))).toContain(en["routines.logs"]);
  root?.unmount();
  document.body.innerHTML = "";
  setLocale("fr");
  expect(open(render({ history: { onOpen: vi.fn() } }))).toContain(fr["routines.logs"]);
});

it.each(["en", "fr"] as const)("sets and clears a thread follow-up in %s", (locale) => {
  setLocale(locale);
  const save = vi.fn();
  const container = render({ followUp: { minutes: 15, save } });
  expect(open(container)).toContain(locale === "fr" ? "Relance après 15 min" : "Follow up after 15 min");
  flushSync(() => menuRoot().querySelector<HTMLButtonElement>("[data-follow-up]")!.click());
  const form = menuRoot().querySelector("form")!;
  const input = form.querySelector("input")!;
  expect(input.value).toBe("15");
  input.value = "45";
  flushSync(() => form.requestSubmit());
  expect(save).toHaveBeenCalledWith(45);
  open(container);
  flushSync(() => menuRoot().querySelector<HTMLButtonElement>("[data-follow-up]")!.click());
  flushSync(() => menuRoot().querySelector<HTMLButtonElement>('form button[type="button"]')!.click());
  expect(save).toHaveBeenLastCalledWith(0);
});

const historyPage = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());
const copy = vi.hoisted(() => vi.fn(async (_text: string) => true));
vi.mock("@/state/store/api", async (original) => ({
  ...await original<typeof import("@/state/store/api")>(), api: historyPage,
}));
vi.mock("@/lib/export-transcript", async (original) => ({
  ...await original<typeof import("@/lib/export-transcript")>(),
  downloadMarkdownTranscript: save, copyTranscriptToClipboard: copy,
}));

describe("Markdown from a paged conversation", () => {
  const line = (id: string, parentId?: string) => ({ id, parentId, role: "user", kind: "text", text: id, at: 1 } as Message);
  function select(download: boolean) {
    const messages = [line("tail", "middle")];
    const source = { messages, activeLeafId: "tail", threadId: "selected", hasMore: true };
    open(render({ messages, source, confidential: true }));
    const label = download ? en["chat.export.download"] : en["chat.export.copy"];
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent === label);
    flushSync(() => item!.click());
  }

  it.each([true, false])("reads back to the root of the selected branch, download=%s", async (download) => {
    historyPage.mockReset().mockResolvedValueOnce({ messages: [line("other"), line("middle", "root")], hasMore: true })
      .mockResolvedValueOnce({ messages: [line("root")], hasMore: false });
    save.mockClear();
    copy.mockClear();
    select(download);
    const output = () => download ? save.mock.calls[0]?.[1] : copy.mock.calls[0]?.[0];
    await vi.waitFor(() => expect(output()).toBeDefined());
    expect(output()).toMatch(/root[\s\S]*middle[\s\S]*tail/);
    expect(output()).not.toContain("other");
    expect(output()).toContain("🔒");
    expect(historyPage.mock.calls.map(([url]) => new URL(url, "https://example.org").searchParams.get("before"))).toEqual(["tail", "other"]);
  });

  it.each(["loading", "failed"])("leaves %s with the previous thread", async status => {
    let finish = (_value: unknown) => {};
    historyPage.mockReset().mockImplementationOnce(() => status === "loading" ? new Promise(resolve => { finish = resolve; }) : Promise.reject(new Error("offline")));
    save.mockClear();
    select(true);
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toBe(en[status === "loading" ? "botPanel.loading" : "sideThread.loadFailed"]));
    const messages = [line("next")];
    const source = { messages, threadId: "other", hasMore: false, activeLeafId: "next" };
    flushSync(() => root!.render(createElement(ExportTranscriptMenu, { title: "Next", messages, source })));
    expect(document.querySelector('[role="status"]')).toBeNull();
    flushSync(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent === en["chat.export.download"])!.click());
    expect(save.mock.calls[0]?.[1]).toContain("next");
    if (status !== "loading") return;
    // the first read ends by itself, and leaves nothing behind for its conversation
    finish({ messages: [line("older")], hasMore: false });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  });

  it("shares a read with another view without closing a different thread on completion", async () => {
    let finish!: (value: unknown) => void;
    historyPage.mockReset().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    save.mockClear();
    const messages = [line("tail")];
    const menu = (key: string, threadId: string) => createElement(ExportTranscriptMenu, {
      key, title: threadId, messages, source: { threadId, messages, activeLeafId: "tail", hasMore: true },
    });
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const show = (thread: string) => flushSync(() => root!.render([menu("first", thread), menu("second", "shared")]));
    show("shared");
    for (const button of host.querySelectorAll<HTMLButtonElement>("[data-conversation-menu]")) flushSync(() => button.click());
    const downloads = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].filter(button => button.textContent === en["chat.export.download"]);
    for (const button of downloads) flushSync(() => button.click());
    expect(historyPage).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(2);
    show("another");
    finish({ messages: [line("older")], hasMore: false });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(host.querySelector("[data-conversation-menu]")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("finds its read again after a visit to another conversation, and saves one file", async () => {
    let finish!: (value: unknown) => void;
    historyPage.mockReset().mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    save.mockClear();
    const messages = [line("tail")];
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const show = (threadId: string) => flushSync(() => root!.render(createElement(ExportTranscriptMenu, {
      title: threadId, messages, source: { threadId, messages, activeLeafId: "tail", hasMore: true },
    })));
    const download = () => {
      if (!document.querySelector('[role="menuitem"]')) flushSync(() => host.querySelector<HTMLButtonElement>("[data-conversation-menu]")!.click());
      flushSync(() => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent === en["chat.export.download"])!.click());
    };
    show("long");
    download();
    show("elsewhere");
    expect(document.querySelector('[role="status"]')).toBeNull();
    show("long");
    expect(document.querySelector('[role="status"]')?.textContent).toBe(en["botPanel.loading"]);
    download();
    expect(historyPage).toHaveBeenCalledTimes(1);
    finish({ messages: [line("older")], hasMore: false });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  });

  it("starts the WebKit clipboard write during the press and supplies the complete text later", async () => {
    const write = vi.fn(async (_items: { data: Record<string, Promise<Blob>> }[]) => {});
    vi.stubGlobal("navigator", { userAgent: "AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", clipboard: { write } });
    vi.stubGlobal("ClipboardItem", class { constructor(public data: Record<string, Promise<Blob>>) {} });
    try {
      historyPage.mockReset().mockResolvedValueOnce({ messages: [line("middle")], hasMore: false });
      select(false);
      expect(write).toHaveBeenCalledTimes(1);
      const blob = await write.mock.calls[0]![0][0]!.data["text/plain"]!;
      expect(await blob.text()).toMatch(/middle[\s\S]*tail/);
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps a failed page visible and never downloads a partial file", async () => {
    historyPage.mockReset().mockRejectedValueOnce(new Error("offline"));
    save.mockClear();
    select(true);
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')?.textContent).toBe(en["sideThread.loadFailed"]));
    expect(save).not.toHaveBeenCalled();
  });
});
