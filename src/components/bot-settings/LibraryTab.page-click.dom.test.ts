// @vitest-environment happy-dom
// Library row activation and the shell handoff to a bot conversation or the shared reader.
import { act, createElement, Fragment, useCallback, useReducer, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OPEN_ARTIFACT_EVENT } from "@/lib/artifact-events";
import { useStoreGetter } from "@/state/store-selector";
import { setLocale } from "@/lib/i18n";
import { setLibraryPage, useLibraryPage } from "@/lib/library-page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// the Share popover itself (it needs the app's store) as a plain stand-in:
// the test is where the Library draws it
vi.mock("../PageShare", () => ({
  PageSharePopover: ({ page }: { page: { id: string } }) => createElement("div", { "data-page-share-popover": page.id, role: "dialog" }, "share"),
}));

const { EmbeddedLibraryPage } = await import("../EmbeddedLibraryPage");
const { useLibraryNavigation } = await import("@/App.tsx-parts/useLibraryNavigation");
const { captureTranscriptPosition, registerTranscriptPosition } = await import("@/lib/transcript-position");
const { useOpenPage, resetOpenPage } = await import("@/lib/open-page");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { LibraryBody } = await import("./LibraryTab");

import type { Action, Bot } from "@/state/store";

const now = Date.parse("2026-10-26T12:00:00Z");
const page = {
  id: "pageAAAA1111", title: "Weekly KPIs", status: "draft", access: "private", expiresAt: null, currentVersion: null, botId: "bot1", threadId: "t1",
  createdAt: now - 1000, updatedAt: now - 1000, expired: false, versions: [], pinned: false,
};

let root: Root | null = null;
let applyNavigation: ((action: Action) => void) | undefined;
const windowOpen = vi.fn();
const artifactWindowOpen = vi.fn(async () => "created");
beforeEach(() => {
  setLocale("en");
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ linkSharing: true })));
  (window as unknown as { open: unknown }).open = windowOpen;
  (window as unknown as { ogb: unknown }).ogb = { artifactWindow: { open: artifactWindowOpen } };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  applyNavigation = undefined;
  document.body.innerHTML = "";
  setLibraryPage(null);
  resetOpenPage();
  vi.restoreAllMocks();
  windowOpen.mockClear();
  artifactWindowOpen.mockClear();
});

function StageSelection() {
  const selected = useLibraryPage();
  return selected ? createElement("output", { "data-stage-selection": selected.kind }, selected.title) : null;
}

function mount(extra: Record<string, unknown> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const library = createElement(LibraryBody, {
    threadId: "t1",
    files: [],
    list: { artifacts: [], error: false, reload: () => {}, patch: () => {} },
    pages: [page] as never,
    now,
    ...extra,
  });
  act(() => root!.render(createElement(Fragment, null, createElement(StageSelection), library)));
  return host;
}

describe("Library page activation", () => {
  it("requests the named page even when its bot has no mounted conversation host", async () => {
    const host = mount();
    await act(async () => { host.querySelector<HTMLElement>("[data-page-open]")!.click(); });
    expect(host.querySelector('[data-stage-selection="page"]')?.textContent).toBe(page.title);
    expect(artifactWindowOpen).not.toHaveBeenCalled();
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("routes Open in the row menu to the same Library request", async () => {
    const host = mount({ openMenus: true });
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((entry) => entry.textContent === "Open");
    await act(async () => { item!.click(); });
    expect(host.querySelector('[data-stage-selection="page"]')?.textContent).toBe(page.title);
  });

  it("opens a page shared by another person through the Library reader", async () => {
    const host = mount({ pages: [{ ...page, sharedBy: "Ada", url: "https://example.test/pages/view/example-report" }] });
    await act(async () => { host.querySelector<HTMLElement>("[data-page-open]")!.click(); });
    expect(host.querySelector('[data-stage-selection="reader"]')?.textContent).toBe(page.title);
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("reserves the docked artifact panel for the explicit Open beside action", async () => {
    const beside = vi.fn();
    window.addEventListener(OPEN_ARTIFACT_EVENT, beside);
    try {
      const artifact = { id: "art_0000001", botId: "bot1", title: "Queue overview", favorite: false, popped: false, createdAt: now, updatedAt: now, rev: 1, refresh: { state: "idle", failures: 0 } };
      const host = mount({ openMenus: true, list: { artifacts: [artifact], error: false, reload: () => {}, patch: () => {} } });
      await act(async () => { host.querySelector<HTMLElement>("[data-artifact-row] button")!.click(); });
      expect(beside).not.toHaveBeenCalled();
      expect(host.querySelector('[data-stage-selection="artifact"]')?.textContent).toBe(artifact.title);

      const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((entry) => entry.textContent?.includes("Open on the side"));
      await act(async () => { item!.click(); });
      expect(beside).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener(OPEN_ARTIFACT_EVENT, beside);
    }
  });

  it("Share… draws its popover outside the row's open button and list frame (#3184)", async () => {
    const host = mount({ openMenus: true });
    const share = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) => item.textContent?.includes("Share…"));
    await act(async () => { share!.click(); });
    const popover = document.querySelector<HTMLElement>("[data-page-share-popover]");
    expect(popover).not.toBeNull();
    expect(popover!.closest("[data-page-open]")).toBeNull();
    expect(popover!.closest("ul")).toBeNull();
    await act(async () => { popover!.click(); });
    expect(host.querySelector("[data-stage-selection]")).toBeNull();
  });
});


const testBot = (id: string, threadId: string, name: string): Bot => ({
  id, threadId, name, title: "", description: "", color: "green",
  notifications: true, unread: false, messages: [], modelSelection: { instanceId: "test", model: "m" },
});
const bots = [testBot("bot1", "t1", "Scout"), testBot("bot2", "t2", "Atlas")];
const artifact = { id: "art_0000001", botId: "bot2", threadId: "t2", title: "Queue overview", favorite: false, popped: false, createdAt: now, updatedAt: now, rev: 1, refresh: { state: "idle", failures: 0 } } as const;

function MainConversation({ state, dispatch, showThreads, rows }: {
  state: typeof initialState;
  dispatch: (action: Action) => void;
  showThreads: boolean;
  rows: ReturnType<typeof createElement>;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const selected = state.bots.find((candidate) => candidate.id === state.selectedId);
  const getState = useStoreGetter();
  const { fallback, close } = useLibraryNavigation({
    dispatch, showThreads, state, bot: selected, getState,
    group: undefined, noEngines: false, org: null, localVmWorkspaceBotId: null,
  }, shellRef);
  const open = useOpenPage();
  const scroller = useCallback((element: HTMLDivElement | null) => {
    if (element) return registerTranscriptPosition(element, {
      capture: () => ({ key: selected!.id, start: 0, end: null, following: false, top: element.scrollTop }),
      restore: ({ key, top }) => {
        if (key !== selected!.id) return false;
        element.scrollTop = top;
        return true;
      },
    });
  }, [selected?.id]);
  return createElement("div", { ref: shellRef },
    createElement("section", { "data-split-workspace": "" },
      createElement("button", { "data-chat-pill": "", type: "button" }, selected?.name),
      createElement("div", { key: selected?.id, ref: scroller, "data-transcript-viewport": "", "data-virtual-root": "" }),
      open && selected && open.botId === selected.id && open.threadId === selected.threadId
        ? createElement(EmbeddedLibraryPage, {
          title: open.title,
          onClose: open.onReturn!,
          children: createElement("div", { "data-target": open.threadId, "data-kind": open.artifact ? "artifact" : "page" }),
        })
        : null,
    ),
    rows,
    fallback ? createElement(EmbeddedLibraryPage, {
      title: fallback.title,
      onClose: close,
      children: createElement("div", { "data-fallback": fallback.kind }),
    }) : null,
  );
}

function mountNavigation({ pages = [page], withArtifact = false, selectedId = "bot1", showThreads = false, availableBots = bots, openMenus = false } = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const rows = createElement(LibraryBody, {
    threadId: "t1", files: [], now, pages: pages as never, openMenus,
    list: { artifacts: withArtifact ? [artifact] : [], error: false, reload: () => {}, patch: () => {} },
  });
  function Harness() {
    const [state, dispatch] = useReducer(reducer, { ...initialState, selectedId, bots: availableBots });
    applyNavigation = dispatch;
    const value = { state, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
    return createElement(BotEditorStore, { value, children: createElement(MainConversation, { state, dispatch, showThreads, rows }) });
  }
  act(() => root!.render(createElement(Harness)));
  return host;
}

const frames = () => act(async () => {
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => { resolve(); })));
});

describe("Library conversation navigation", () => {
  it("opens a click in the current bot's chat and gives focus back to the row", async () => {
    const host = mountNavigation();
    const row = host.querySelector<HTMLButtonElement>("[data-page-open]")!;
    row.focus();
    await act(async () => { row.click(); });
    expect(host.querySelector("[data-target=t1][data-kind=page]")).not.toBeNull();
    const close = host.querySelector<HTMLButtonElement>("[data-page-close]")!;
    expect(document.activeElement).toBe(close);
    await act(async () => { close.click(); });
    await frames();
    expect(document.activeElement).toBe(row);
    expect(host.querySelector("[data-target]")).toBeNull();
  });

  it("switches to the artifact's bot through Open and restores the originating transcript on Escape", async () => {
    const host = mountNavigation({ pages: [], withArtifact: true, openMenus: true });
    const original = host.querySelector<HTMLElement>("[data-virtual-root]")!;
    original.scrollTop = 127;
    expect(captureTranscriptPosition(original)?.top).toBe(127);
    const open = [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((item) => item.textContent === "Open")!;
    await act(async () => { open.click(); });
    expect(host.querySelector("[data-chat-pill]")?.textContent).toBe("Atlas");
    expect(host.querySelector("[data-target=t2][data-kind=artifact]")).not.toBeNull();
    await act(async () => {
      host.querySelector("[data-page-close]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await frames();
    expect(host.querySelector("[data-chat-pill]")?.textContent).toBe("Scout");
    expect(host.querySelector<HTMLElement>("[data-virtual-root]")?.scrollTop).toBe(127);
  });

  it("routes a page from another bot to that bot's accessible thread", async () => {
    const host = mountNavigation({ pages: [{ ...page, botId: "bot2", threadId: "t2" }], showThreads: true });
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-open]")!.click(); });
    expect(host.querySelector("[data-target=t2][data-kind=page]")).not.toBeNull();
  });

  it("waits for the named thread to arrive and falls back if the switch is rejected", async () => {
    const atlas = { ...bots[1]!, tasks: [{ threadId: "chapter-other" }] } as Bot;
    const host = mountNavigation({
      pages: [{ ...page, botId: atlas.id, threadId: "chapter-other" }],
      availableBots: [bots[0]!, atlas],
      showThreads: true,
    });
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-open]")!.click(); });
    expect(host.querySelector("[data-target], [data-fallback]")).toBeNull();
    await act(async () => { applyNavigation!({ type: "switchTaskFailed", botId: atlas.id, threadId: "chapter-other" }); });
    expect(host.querySelector("[data-fallback=page]")).not.toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-close]")!.click(); });
    expect(host.querySelector("[data-chat-pill]")?.textContent).toBe("Scout");

    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-open]")!.click(); });
    await act(async () => { applyNavigation!({ type: "taskSwitched", bot: { ...atlas, threadId: "chapter-other" } }); });
    expect(host.querySelector("[data-target=chapter-other][data-kind=page]")).not.toBeNull();
  });

  it("keeps a shared reader and a page with a missing bot on the main fallback", async () => {
    const host = mountNavigation({ pages: [
      { ...page, sharedBy: "Ada", url: "https://example.test/pages/view/example-report" } as typeof page,
      { ...page, id: "pageBBBB2222", title: "Offline report", botId: "gone", threadId: "gone-thread" },
    ] });
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-library-shared-page] [data-page-open]")!.click(); });
    expect(host.querySelector("[data-fallback=reader]")).not.toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-page-close]")!.click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-library-page="pageBBBB2222"] [data-page-open]')!.click(); });
    expect(host.querySelector("[data-fallback=page]")).not.toBeNull();
    expect(host.querySelector("[data-chat-pill]")?.textContent).toBe("Scout");
  });
});
