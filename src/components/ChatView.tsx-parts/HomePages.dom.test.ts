// @vitest-environment happy-dom
// The latest pages under the box of a new conversation (Claude's layout, #10941).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PublishedPageSummary } from "../../../shared/published-pages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ pages: [] as unknown[], opened: vi.fn(), dispatch: vi.fn() }));
vi.mock("@/lib/page-catalog", async (original) => ({ ...await original<typeof import("@/lib/page-catalog")>(), fetchPageCatalog: async () => fixture.pages }));
vi.mock("@/lib/library-page", async (original) => ({ ...await original<typeof import("@/lib/library-page")>(), setLibraryPage: fixture.opened }));
vi.mock("@/state/store-selector", async (original) => ({ ...await original<typeof import("@/state/store-selector")>(), useStoreDispatch: () => fixture.dispatch }));

const { HomePages } = await import("./HomePages");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const page = (id: string, updatedAt: number) => ({ id, title: `Page ${id}`, botId: "nova", threadId: "one", status: "draft", currentVersion: 1, versions: [], updatedAt }) as unknown as PublishedPageSummary;
let host: HTMLDivElement;
let root: Root;
const draw = () => act(async () => { root.render(createElement(HomePages)); });
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); vi.clearAllMocks(); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("draws the three latest, newest first; each opens its page and View all opens the library", async () => {
  fixture.pages = [page("old", 1), page("new", 4), page("mid", 3), page("second", 2)];
  await draw();
  const cards = [...host.querySelectorAll<HTMLElement>("[data-home-page]")];
  expect(cards.map((card) => card.dataset.homePage)).toEqual(["new", "mid", "second"]);
  act(() => cards[1]!.click());
  expect(fixture.opened).toHaveBeenCalledWith(expect.objectContaining({ kind: "page", pageId: "mid" }));
  act(() => host.querySelector<HTMLElement>("[data-home-pages-all]")!.click());
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "showPublishedPages" });
});

it("draws nothing while there is no page", async () => {
  fixture.pages = [];
  await draw();
  expect(host.querySelector<HTMLElement>("[data-home-pages]")!.hidden).toBe(true);
});

it("omits View all while the Pages tab is hidden and keeps the cards", async () => {
  const { getUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");
  const { hideInZone } = await import("@/lib/ui-layout/draft");
  const saved = getUiLayout();
  try {
    setUiLayout(hideInZone(saved, "library", "pages"));
    fixture.pages = [page("one", 1)];
    await draw();
    expect(host.querySelector("[data-home-page]")).toBeTruthy();
    expect(host.querySelector("[data-home-pages-all]")).toBeNull();
  } finally {
    act(() => setUiLayout(saved));
  }
});

it("selects Pages even when the last library visit ended on Chats", async () => {
  const { libraryTab } = await import("../library-tabs");
  libraryTab.set("chats");
  fixture.pages = [page("one", 1)];
  await draw();
  act(() => host.querySelector<HTMLElement>("[data-home-pages-all]")!.click());
  expect(libraryTab.get()).toBe("pages");
});
