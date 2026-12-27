// @vitest-environment happy-dom
// The library of the Claude layout (#10941): My apps' page with its tabs, its
// search, a grid or a list, New, and what each row and each menu does.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Action, AppState, Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({ pages: [] as unknown[] }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/perspicax-org", () => ({ usePerspicaxOrg: () => null }));
vi.mock("@/lib/page-catalog", async (original) => ({ ...await original<typeof import("@/lib/page-catalog")>(), fetchPageCatalog: async () => fixture.pages }));
vi.mock("./WidgetFrame", async (original) => ({ ...await original<typeof import("./WidgetFrame")>(), useWidgetTheme: () => ({ scheme: "light", css: "", tokens: {} }) }));
vi.mock("@/state/store", async (original) => ({ ...await original<typeof import("@/state/store")>(), api: async (path: string) => path.endsWith("/samples") ? { samples: [] } : {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { PublishedPagesPage } = await import("./PublishedPagesPage");
const { libraryLook, libraryTab } = await import("./LibraryView");
const { BotEditorStore, initialState } = await import("@/state/store");
const { interfaceLayoutChoice } = await import("@/lib/interface-layout");
const { setLocale } = await import("@/lib/i18n");
setLocale("en");

const page = (id: string, title: string, status = "draft") => ({ id, title, status, access: "private", expiresAt: null, currentVersion: 1, botId: "nova", threadId: "one", createdAt: 1, updatedAt: 2, expired: false, versions: [] });
const nova = { projects: [{ id: "p", name: "Nimbus", project: { updatedAt: 1 } }], id: "nova", threadId: "one", name: "Nova", title: "", color: "green", messages: [], modelSelection: { instanceId: "test", model: "m" }, tasks: [{ threadId: "one", title: "Shelf count", projectId: "p", createdAt: 1, updatedAt: 3 }] } as unknown as Bot;
const routine = { id: "r1", name: "Morning summary", botId: "nova", enabled: true, schedule: { type: "daily", time: "08:00", weekdays: [1, 2, 3, 4, 5] } };
let host: HTMLDivElement;
let root: Root;
let actions: Action[];
const q = (selector: string) => host.querySelector<HTMLElement>(selector);
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const click = async (selector: string) => { await act(async () => { (q(selector) ?? document.querySelector<HTMLElement>(selector))!.click(); }); };
const type = async (text: string) => {
  const field = q("[data-library-search]") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const escape = (target: Element) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

beforeEach(async () => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  actions = [];
  fixture.pages = [page("guidebook", "Front desk guide"), page("board", "Score board", "published")];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const state = { ...initialState, hydrated: true, activeView: "pages", selectedId: "nova", bots: [nova], routines: [routine] } as unknown as AppState;
  await act(async () => { interfaceLayoutChoice.set("claude"); libraryTab.set("pages"); libraryLook.set("grid"); });
  await act(async () => { root.render(createElement(BotEditorStore, { value: { state, dispatch: (action: Action) => { actions.push(action); } } as never, children: createElement(PublishedPagesPage) })); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
});
afterEach(() => {
  act(() => { root.unmount(); interfaceLayoutChoice.set("sagax"); });
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("lists the recents, the pages, the conversations and what is scheduled, one tab each, by the mouse and the arrows", async () => {
  expect(q("h1")!.textContent).toBe("Library");
  expect(all("[role=tab]").map((tab) => [tab.textContent, tab.getAttribute("aria-selected")])).toEqual([["Recents", "false"], ["Pages", "true"], ["Conversations", "false"], ["Scheduled", "false"]]);
  await act(async () => { q("[data-library-tab=pages]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); });
  expect(q("[aria-selected=true]")!.textContent).toBe("Recents");
  expect(document.activeElement).toBe(q("[data-library-tab=recents]"));
  expect(all("[data-library-row]").map((row) => row.textContent)).toEqual([expect.stringContaining("Shelf count"), expect.stringContaining("Front desk guide"), expect.stringContaining("Score board")]);
  await click("[data-library-tab=chats]");
  expect(all("[data-library-conversations] [data-sidebar-thread-row]").map((row) => row.dataset.sidebarThreadRow)).toEqual(["one"]);
  await click("[data-library-tab=scheduled]");
  await click("[data-library-row]");
  expect(actions.at(-1)).toEqual({ type: "showRoutines", routineId: "r1", botId: "nova" });
});

it("draws the pages as a grid or a list, and finds them by name; without a match it says so, not that nothing is online", async () => {
  expect(q("[data-library-look]")!.dataset.libraryLook).toBe("grid");
  await click("[data-library-view=list]");
  expect(q("[data-library-look]")!.dataset.libraryLook).toBe("list");
  await type("guide");
  expect(all("[data-page-app]").map((tile) => tile.dataset.pageApp)).toEqual(["guidebook"]);
  expect(q("[data-library-make]")).toBeNull();
  await type("nowhere");
  expect(q("[data-library-no-match]")!.textContent).toBe("No results");
  expect(all("[data-pages-section]")).toEqual([]);
});

it("starts a page from New or its tile; Escape closes New's menu and stays in the library", async () => {
  expect(q("[data-library-new] button")!.textContent).toBe("New");
  expect(all("[data-library-make-kind]").map((tile) => tile.dataset.libraryMakeKind)).toEqual(["markdown", "presentation", "design"]);
  await click("[data-library-new] button");
  expect(document.querySelector("[data-menu-key='create-markdown']")).not.toBeNull();
  await escape(document.querySelector("[data-menu-key='create-markdown']")!);
  expect(actions).toEqual([]);
  await click("[data-library-make-kind=design]");
  expect(actions.map((action) => action.type)).toEqual(["select", "newTask"]);
});

it("offers a page a place in one of the column's sections, from its own menu", async () => {
  const asked = vi.fn();
  window.addEventListener("sagax-places-move", asked);
  await click("[data-page-app=guidebook] [data-page-tile-more]");
  await click("[data-page-tile-action=section]");
  window.removeEventListener("sagax-places-move", asked);
  expect((asked.mock.calls[0]![0] as CustomEvent).detail).toBe("file:guidebook");
});

it("renders the page itself as an inert preview", async () => {
  await act(async () => { q("[data-page-app=guidebook] img")?.dispatchEvent(new Event("error")); });
  expect(q("[data-page-app=guidebook] [data-page-thumb-frame]")?.tabIndex).toBe(-1);
});

it.each(["tile", "menu"])("returns focus after cancelling a project from the %s", async (source) => {
  const { projectsSwitch } = await import("@/lib/project-view");
  const sidebar = document.createElement("div");
  sidebar.setAttribute("data-places-organize", "");
  sidebar.append(document.createElement("button"));
  document.body.prepend(sidebar);
  try {
    await act(async () => { projectsSwitch.set("on"); });
    const selector = source === "tile" ? "[data-library-make-kind=project]" : "[data-library-new] button";
    const trigger = q(selector)!;
    trigger.focus();
    await click(selector);
    if (source === "menu") await click("[data-menu-key=create-project]");
    expect(document.querySelector("[data-project-dialog]")).not.toBeNull();
    await escape(document.querySelector("[data-project-name-field]")!);
    expect(document.querySelector("[data-project-dialog]")).toBeNull();
    expect(document.activeElement === trigger).toBe(true);
  } finally {
    await act(async () => { projectsSwitch.set("off"); });
  }
});

it("finds a project's pages and opens its conversations and creations from Recents", async () => {
  const { projectsSwitch } = await import("@/lib/project-view");
  await type("nImBuS");
  expect(all("[data-page-app]")).toHaveLength(0);
  try {
    act(() => projectsSwitch.set("on"));
    expect(all("[data-page-app]")).toHaveLength(2);
    expect(q("[data-library-project]")?.textContent).toContain("Nimbus");
    expect(q("[data-library-no-match]")).toBeNull();
    await click("[data-library-tab=recents]");
    await type("Nimbus");
    await click("[data-library-project]");
    expect(actions.at(-1)).toEqual({ type: "showProjects", botId: "nova", projectId: "p" });
  } finally {
    act(() => projectsSwitch.set("off"));
  }
});
