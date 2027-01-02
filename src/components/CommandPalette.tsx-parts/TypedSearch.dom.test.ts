// @vitest-environment happy-dom
// The Claude layout's search window (#10941): what it lists for each kind,
// and the keys its foot says.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaletteItem, PaletteSection } from "@/lib/palette-commands";
import type { AttentionThread } from "../SidebarBotActivity";

const fixture = vi.hoisted(() => ({ threads: [] as unknown[] }));
vi.mock("../RecentThreads", () => ({ useRecentDays: () => [{ day: "d", at: 1, entries: fixture.threads }] }));
vi.mock("@/lib/page-catalog", () => ({ fetchPageCatalog: async () => [{ id: "p1", title: "Shelf colours", botId: "nova", threadId: "t", updatedAt: 5 }] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { TypedSearch, typedSections } = await import("./TypedSearch");
(await import("@/lib/i18n")).setLocale("en");

const thread = (id: string, title: string, over: object = {}): AttentionThread => ({ kind: "bot", botId: "nova", botName: "Nova", task: { threadId: id, title, createdAt: 1, queued: false, ...over } }) as unknown as AttentionThread;
const item = (id: string, label: string, action: object, group = "navigation"): PaletteItem => ({ id, label, group, words: [], action }) as unknown as PaletteItem;
const base = [
  { group: "bots", label: "Bots", items: [item("bot:nova", "Nova", { kind: "bot", bot: { id: "nova" } }, "bots")] },
  { group: "navigation", label: "Navigation", items: [item("new", "New conversation", { kind: "newConversation" })] },
] as PaletteSection[];
const state = { bots: [{ id: "nova", name: "Nova", threadId: "t", projects: [{ id: "s", name: "Shelf move", project: {} }] }], routines: [{ id: "r", name: "Shelf count", botId: "nova", schedule: { type: "daily", time: "08:00", weekdays: [1, 2, 3, 4, 5] } }] } as never;
const input = { query: "", threads: [thread("a", "Plain"), thread("b", "Waiting", { activity: "waiting-on-you" }), thread("c", "Unread", { unread: true })], pages: [], base, state, projects: true, viewerId: "local-owner" };
const shape = (over: object) => typedSections({ ...input, type: "all", ...over }).map((section) => [section.label, section.rows.map((row) => row.label)]);

describe("what the window lists", () => {
  it("starts with what waits for the person, the approval first, then the recents and the actions", () => {
    expect(shape({})).toEqual([["Needs attention", ["Waiting", "Unread"]], ["Recents", ["Plain"]], ["Actions", ["New conversation"]]]);
  });
  it("finds every kind while the person types, and one kind under its tab", () => {
    const pages = [{ id: "p", title: "Shelf colours", botId: "nova", updatedAt: 1 }] as never;
    expect(shape({ query: "shelf", pages })).toEqual([["Pages", ["Shelf colours"]], ["Projects", ["Shelf move"]], ["Scheduled", ["Shelf count"]]]);
    expect(shape({ query: "shelf", pages, type: "scheduled" })).toEqual([["Scheduled", ["Shelf count"]]]);
    expect(shape({ type: "projects", projects: false })).toEqual([]);
  });
});

describe("the window", () => {
  let host: HTMLDivElement;
  let root: Root;
  const activate = vi.fn();
  const close = vi.fn();
  const key = (name: string) => act(async () => { host.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
  const selected = () => host.querySelector("[aria-selected='true']")!.textContent;
  beforeEach(async () => {
    fixture.threads = input.threads;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(TypedSearch, { dialogRef: { current: null }, query: "", onQuery: () => {}, base, searching: false, state, projects: true, viewerId: "local-owner", onActivate: activate, onClose: close })));
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  it("moves with the arrows, opens with Enter and closes with its button", async () => {
    expect(selected()).toContain("Waiting");
    await key("ArrowDown");
    expect(selected()).toContain("Unread");
    expect(host.querySelector("input")!.getAttribute("aria-activedescendant")).toBe(host.querySelector("[aria-selected='true']")!.id);
    await key("Enter");
    expect(activate).toHaveBeenCalledWith(expect.objectContaining({ id: "thread:nova:c" }));
    await act(async () => { host.querySelector<HTMLElement>("[data-palette-close]")!.click(); });
    expect(close).toHaveBeenCalled();
  });

  it("shows the found words of a message, whatever stands before them (#10941)", async () => {
    const snippet = "The weekly sheets of the north warehouse were read before the shelf was moved";
    const hit = { snippet, matchStart: snippet.indexOf("shelf"), matchLength: 5, name: "Nova" };
    const messages = [{ group: "messages", label: "Messages", items: [item("m1", "", { kind: "message", hit }, "messages")] }] as PaletteSection[];
    await act(async () => root.render(createElement(TypedSearch, { dialogRef: { current: null }, query: "shelf", onQuery: () => {}, base: messages, searching: false, state: { bots: [], routines: [] } as never, projects: true, viewerId: "local-owner", onActivate: activate, onClose: close })));
    const row = host.querySelector("[data-palette-row='m1']")!;
    expect(row.querySelector("mark")!.textContent).toBe("shelf");
    expect(row.querySelector("mark")!.parentElement!.textContent).toBe("\u2026were read before the shelf was moved".replace("were ", ""));
  });

  it("draws no mark for a match the words hide, and cuts around its place (#11262)", async () => {
    const snippet = "The weekly sheets of the north warehouse are in the docs today";
    const hit = { snippet, matchStart: snippet.indexOf("docs"), matchLength: 0, name: "Nova" };
    const messages = [{ group: "messages", label: "Messages", items: [item("m1", "", { kind: "message", hit }, "messages")] }] as PaletteSection[];
    await act(async () => root.render(createElement(TypedSearch, { dialogRef: { current: null }, query: "e.test", onQuery: () => {}, base: messages, searching: false, state: { bots: [], routines: [] } as never, projects: true, viewerId: "local-owner", onActivate: activate, onClose: close })));
    const row = host.querySelector("[data-palette-row='m1']")!;
    expect(row.querySelector("mark")).toBeNull();
    expect(row.textContent).toContain("\u2026are in the docs today");
  });

  it("keeps the chosen type in sight in the strip (#10941)", async () => {
    const seen = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { if (this.dataset.searchType) inSight.push(this.dataset.searchType); });
    const inSight: string[] = [];
    try { await key("ArrowLeft"); expect(inSight).toEqual(["scheduled"]); } finally { seen.mockRestore(); }
  });

  it("changes type with the left and right arrows, around the ends", async () => {
    const type = () => host.querySelector<HTMLElement>("[data-search-type][aria-pressed='true']")!.dataset.searchType;
    await key("ArrowRight");
    expect(type()).toBe("pages");
    expect(selected()).toContain("Shelf colours");
    await key("ArrowLeft");
    await key("ArrowLeft");
    expect(type()).toBe("scheduled");
  });
});

it("keeps every matching action accessible without a dedicated tab", () => {
  const items = Array.from({ length: 10 }, (_, i) => item(String(i), "Settings " + i, { kind: "newConversation" }));
  expect(shape({ query: "settings", base: [{ ...base[1], items }] })).toEqual([["Actions", items.map(row => row.label)]]);
});
