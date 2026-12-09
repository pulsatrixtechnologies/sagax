// @vitest-environment happy-dom
// Library row activation opens the main stage independently of the selected conversation.
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OPEN_ARTIFACT_EVENT } from "@/lib/artifact-events";
import { setLocale } from "@/lib/i18n";
import { setLibraryPage, useLibraryPage } from "@/lib/library-page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// the Share popover itself (it needs the app's store) as a plain stand-in:
// the test is where the Library draws it
vi.mock("../PageShare", () => ({
  PageSharePopover: ({ page }: { page: { id: string } }) => createElement("div", { "data-page-share-popover": page.id, role: "dialog" }, "share"),
}));

const { LibraryBody } = await import("./LibraryTab");

const now = Date.parse("2026-10-26T12:00:00Z");
const page = {
  id: "pageAAAA1111", title: "Weekly KPIs", status: "draft", access: "private", expiresAt: null, currentVersion: null, botId: "bot1", threadId: "t1",
  createdAt: now - 1000, updatedAt: now - 1000, expired: false, versions: [], pinned: false,
};

let root: Root | null = null;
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
  document.body.innerHTML = "";
  setLibraryPage(null);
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
  it("opens the row on the main stage even when its bot has no conversation host", async () => {
    const host = mount();
    await act(async () => { host.querySelector<HTMLElement>("[data-page-open]")!.click(); });
    expect(host.querySelector('[data-stage-selection="page"]')?.textContent).toBe(page.title);
    expect(artifactWindowOpen).not.toHaveBeenCalled();
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("routes Open in the row menu to the same stage", async () => {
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
