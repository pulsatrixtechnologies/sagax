// @vitest-environment happy-dom
// M-20261216-012, lots L1b and L1d: with the switch on, a Library click shows
// the page in the bot panel (one bar: Back, title, X) beside the conversation,
// which stays mounted and unswitched; Back returns to the list and the panel's
// own width, Escape goes back too, the X closes the page and the panel. A
// claude.ai artifact reads in the same place. A reading opened while the panel
// is closed (a chat card) opens the panel. Off, the click opens as today.
import { act, createElement, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { editBotFixture } from "@/gallery/edit-bot-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("../DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "cua-driver-unavailable", message: "" } }, ready: true }),
}));

class FixtureEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(readonly url: string) {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

const fixture = editBotFixture(false);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const pageBase = {
  id: "pageAAAA1111", title: "Rapport mensuel", status: "draft", access: "private", expiresAt: null, currentVersion: null,
  createdAt: Date.parse("2026-12-16T12:00:00Z") - 1000, updatedAt: Date.parse("2026-12-16T12:00:00Z") - 1000, expired: false, versions: [], pinned: false,
};
const { StoreProvider, useStore } = await import("@/state/store");
const { useStoreGetter } = await import("@/state/store-selector");
const { useLibraryNavigation } = await import("@/App.tsx-parts/useLibraryNavigation");
const { currentOpenPage, currentSideArtifact, openPagePanel, openSideArtifact, registerBotPanelHost, resetOpenPage } = await import("@/lib/open-page");
const { useSideReaderHost } = await import("@/lib/side-reading");
const { LibraryBody } = await import("./LibraryTab");
const { BotSettingsDialog } = await import("../BotSettingsDialog");

let send: ((action: Action) => void) | null = null;
let settingsOpen: boolean | null = null;
let pageOfBot: (typeof pageBase & { botId: string; threadId: string }) | null = null;

function Shell() {
  const { state, dispatch } = useStore();
  const getState = useStoreGetter();
  send = dispatch as (action: Action) => void;
  const shellRef = useRef<HTMLDivElement>(null);
  const { bot, neighbours } = fixture;
  useEffect(() => {
    send!({ type: "hydrate", bots: [bot, ...neighbours], groups: [], sections: [], computerControl: {} } as never);
    send!({ type: "select", id: bot.id } as never);
    send!({ type: "toggleSettings", open: true } as never);
    pageOfBot = { ...pageBase, botId: bot.id, threadId: bot.threadId };
  }, []);
  const current = state.bots.find((candidate) => candidate.id === bot.id);
  settingsOpen = state.settingsOpen;
  useLibraryNavigation({ dispatch, getState, showThreads: false, state, bot: current, group: undefined, noEngines: false, org: null, localVmWorkspaceBotId: null }, shellRef);
  if (!current) return null;
  return createElement("div", { ref: shellRef, style: { display: "flex" } },
    createElement("div", { "data-conversation": "", "data-selected": state.selectedId ?? "" }, current.name),
    createElement("div", { "data-our-library": "" },
      createElement(LibraryBody, { threadId: current.threadId, files: [], now: pageBase.createdAt, pages: (pageOfBot ? [pageOfBot] : []) as never, list: { artifacts: [], error: false, reload: () => {}, patch: () => {} } })),
    createElement(BotSettingsDialog, { bot: current }),
  );
}

let host: HTMLDivElement;
let root: Root;
const settle = async () => { for (let i = 0; i < 12; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
// a close the Library row armed fades its reader out first (morph-transition)
const fadeOut = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); }); await settle(); };

beforeAll(() => {
  setLocale("en");
  setAdvancedMode(true);
  vi.stubGlobal("EventSource", FixtureEventSource);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    return Promise.resolve(fixture.answer(url.pathname) ?? json({ error: "not in this gallery" }, 404));
  });
  if (!("checkVisibility" in Element.prototype)) Object.defineProperty(Element.prototype, "checkVisibility", { configurable: true, value: () => true });
  if (!("scrollIntoView" in Element.prototype)) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
});
beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  send = null;
  settingsOpen = null;
  pageOfBot = null;
  resetOpenPage();
});

const render = async () => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
  await settle();
};

const clickRow = async () => {
  const row = host.querySelector<HTMLElement>("[data-our-library] [data-page-open]");
  expect(row, "the Library row").not.toBeNull();
  await act(async () => { row!.click(); });
  await settle();
};

const selected = () => host.querySelector("[data-conversation]")?.getAttribute("data-selected");
const panel = () => host.querySelector("[data-panel-bot]") as HTMLElement;
const reader = () => host.querySelector("[data-side-reader]");

describe("a page read in the bot panel", () => {
  it("off: a Library click opens as today and the panel draws no reading", async () => {
    await render();
    await clickRow();
    expect(reader()).toBeNull();
    expect(currentOpenPage()?.place).toBeUndefined();
    expect(panel().hasAttribute("data-side-reading")).toBe(false);
    expect(selected()).not.toBe("");
  });

  it("on: a Library click reads the page in the panel; Back returns to the list and the person's width", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    await render();
    const kept = selected();
    const width = panel().style.width;
    await clickRow();
    expect(currentOpenPage()?.place).toBe("side");
    const pushed = reader();
    expect(pushed, "the page reads in the panel").not.toBeNull();
    expect(pushed!.querySelector("[data-page-header]")?.textContent).toContain(pageBase.title);
    expect(pushed!.querySelector("[data-page-surface]")).not.toBeNull();
    // one bar: Back first, the page's X last
    expect(pushed!.querySelectorAll("[data-page-header]")).toHaveLength(1);
    expect(pushed!.querySelector("[data-page-header] [data-side-reader-back]")).not.toBeNull();
    expect(pushed!.querySelector("[data-panel-page-header]"), "no second header").toBeNull();
    // the panel widens while it reads; its stored width stays the person's
    expect(panel().hasAttribute("data-side-reading")).toBe(true);
    expect(panel().className).toContain("lg:min-w-[min(560px,45vw)]");
    expect(panel().style.width).toBe(width);
    expect(selected()).toBe(kept);
    await act(async () => { pushed!.querySelector<HTMLElement>("[data-side-reader-back]")!.click(); });
    await fadeOut();
    expect(reader()).toBeNull();
    expect(panel().hasAttribute("data-side-reading")).toBe(false);
    expect(panel().className).not.toContain("min-w-[min(560px");
    expect(host.querySelector("[data-our-library] [data-page-open]"), "the list is back").not.toBeNull();
    expect(selected()).toBe(kept);
    expect(settingsOpen).toBe(true);
  });

  it("on: Escape goes back one level and the X closes the page and the panel", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    await render();
    const kept = selected();
    await clickRow();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await fadeOut();
    expect(reader(), "Escape went back").toBeNull();
    expect(settingsOpen).toBe(true);
    await clickRow();
    await act(async () => { reader()!.querySelector<HTMLElement>("[data-page-close]")!.click(); });
    await fadeOut();
    expect(reader()).toBeNull();
    expect(currentOpenPage()).toBeNull();
    expect(settingsOpen, "the X closed the panel").toBe(false);
    expect(selected()).toBe(kept);
  });

  it("on: a claude.ai artifact reads in the same place; Back closes it", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    await render();
    const { bot } = fixture;
    expect(openSideArtifact({ url: "https://claude.ai/artifact/AbCdEf123456", title: "Quarter plan", botId: bot.id, threadId: bot.threadId })).toBe(true);
    await settle();
    expect(reader()?.querySelector("[data-claude-artifact-reader]")).not.toBeNull();
    expect(panel().hasAttribute("data-side-reading")).toBe(true);
    await act(async () => { reader()!.querySelector<HTMLElement>("[data-side-reader-back]")!.click(); });
    await settle();
    expect(reader()).toBeNull();
    expect(currentSideArtifact()).toBeNull();
  });
});

describe("a reading opened while the panel is closed", () => {
  function Host({ botId, panelDrawn }: { botId: string; panelDrawn: boolean }) {
    const dispatch = useRef(vi.fn()).current;
    opened = dispatch;
    useEffect(() => (panelDrawn ? registerBotPanelHost(botId) : undefined), [botId, panelDrawn]);
    useSideReaderHost(botId, true, dispatch);
    return null;
  }
  let opened: ReturnType<typeof vi.fn> | null = null;

  it("on: the conversation opens its panel for its own reading, once per opening", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => { root.render(createElement(Host, { botId: "b1", panelDrawn: false })); });
    expect(opened).not.toHaveBeenCalled();
    await act(async () => { openPagePanel({ pageId: "pageBBBB2222", botId: "b2", threadId: "t2", title: "Other", place: "side" }); });
    expect(opened, "another bot's reading is not this panel's").not.toHaveBeenCalled();
    await act(async () => { openPagePanel({ pageId: "pageAAAA1111", botId: "b1", threadId: "t1", title: "Bilan", place: "side" }); });
    expect(opened).toHaveBeenCalledExactlyOnceWith({ type: "toggleSettings", open: true, botId: "b1" });
    await act(async () => { root.render(createElement(Host, { botId: "b1", panelDrawn: false })); });
    expect(opened).toHaveBeenCalledOnce();
  });

  it("on: a panel already drawn for the bot is not opened again", async () => {
    localStorage.setItem("sagax.sidePanelLibrary.v1", "on");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => { root.render(createElement(Host, { botId: "b1", panelDrawn: true })); });
    await act(async () => { openPagePanel({ pageId: "pageAAAA1111", botId: "b1", threadId: "t1", title: "Bilan", place: "side" }); });
    expect(opened).not.toHaveBeenCalled();
  });
});
