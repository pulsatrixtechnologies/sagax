// @vitest-environment happy-dom
// Memory inside My profile (#6183, lot L11 of #6129): nothing the page offers is lost. Each test is a row of the
// Memory part of the redesign's inventory table (page x action, and where the approved mock-up puts it), found where
// the mock-up puts it: "+ New note", the segment, the "All notes" chip that replaces the sources rail, the toolbar's
// search and "⋯", the bulk bar on the first tick, Approve and Deny on a proposal's row, a row's "⋯", and the note's
// page. One click on a note opens its page: the side preview is gone (D-20261202-022).
import { act, createElement, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../DesktopCapabilities", () => ({
  useDesktopCapabilities: () => ({ capabilities: { windowChrome: "default", host: { label: "Test" } } }),
  useCaptionChrome: () => ({ dragProps: {}, noDragStyle: undefined, controlsShiftStyle: undefined, padClass: "" }),
  useMacInsetChrome: () => ({ macInset: false, browser: false }),
}));

const confirmAsync = vi.fn(async () => true);
vi.mock("../ConfirmProvider", () => ({
  confirmAsync: (...args: unknown[]) => confirmAsync(...(args as [])),
  useConfirm: () => vi.fn(async () => true),
  discardConfirmRequest: (body?: string) => ({ title: "Discard", body }),
}));

// The markdown renderer and editor are the chat's: plain stand-ins keep this suite on the page.
vi.mock("../ChatMarkdown", () => ({
  ChatMarkdown: ({ text }: { text: string }) => createElement("div", { "data-chat-markdown": "" }, text),
}));
vi.mock("../markdown/MarkdownEditor", () => ({
  MarkdownEditor: ({ value, onChange }: { value: string; onChange: (next: string) => void }) => createElement("textarea", { "data-editor": "", value, onChange: (event: { target: { value: string } }) => onChange(event.target.value) }),
}));
vi.mock("../panel-slot", () => ({
  usePanelSlot: () => null,
  PanelSlotProvider: ({ children }: { children: unknown }) => children,
}));

const calls: Array<{ path: string; method: string; body?: string }> = [];
const now = Date.now();
const DAY = 86_400_000;
const iso = (ago: number) => new Date(now - ago).toISOString();
const decided = new Set<string>();

vi.mock("@/state/store", async () => {
  const actual = await vi.importActual<typeof import("@/state/store")>("@/state/store");
  return {
    ...actual,
    api: vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : undefined });
      if (path === "/api/me/memory-records") return { kinds: [], me: null, migration: { state: "done" } };
      if (path.startsWith("/api/me/memory-records/")) return {
        records: [], hits: [], sources: [],
        notes: [{ botId: "atlas", botName: "Atlas", path: "memory/dining.md", title: "Dining" }],
      };
      if (path === "/api/memory-manager/sources") {
        return {
          sources: [
            { id: "bot:atlas", kind: "bot", name: "Atlas", detail: "Bot memory", mayWrite: true, botId: "atlas", linked: true },
            { id: "team:general", kind: "team", name: "General", detail: "2 team notes", mayWrite: true, section: "" },
            { id: "perspicax", kind: "perspicax", name: "Perspicax", mayWrite: true, mayManage: true, scope: "me" },
          ],
          perspicax: { available: true },
        };
      }
      if (path.startsWith("/api/bots/atlas/memory/journal")) return { entries: [] };
      if (path.includes("/memory/file")) return { path: "memory/dining.md", text: "# Dining\n\nSee [[Travel]].\n", hash: "abc", exists: true };
      if (path.startsWith("/api/bots/atlas/memory")) {
        return {
          botId: "atlas", workspacePath: "/tmp",
          index: { lines: 0, bytes: 0, maxLines: 200, maxBytes: 24000, loadedLines: 0, loadedBytes: 0, truncated: false, hash: "h" },
          topics: [{ path: "memory/dining.md", name: "Dining.md", bytes: 12, modifiedAt: now - 3_600_000 }, { path: "memory/travel.md", name: "Travel.md", bytes: 8, modifiedAt: now - 7_200_000 }],
          logs: [{ path: "memory/logs/run-1.md", name: "run-1.md", bytes: 5, modifiedAt: now - DAY }],
        };
      }
      const review = /^\/api\/me\/memory\/reviews\/([^/?]+)/.exec(path);
      if (review && init?.method === "POST") { decided.add(review[1]!); return {}; }
      if (review) return { id: review[1], kind: "new", target: "team:ops", topic: "runbooks", title: "Patch window", tags: [], author_name: "Atlas", source: "bot", state: "pending", risky: false, created: iso(3_600_000), body: "# Patch window\n\nFirst Tuesday.\n", lang: "en", provenance: [{ kind: "bot", ref: "Atlas" }] };
      if (path.startsWith("/api/team-memory")) {
        if (init?.method && init.method !== "GET") { decided.add("tm2"); return {}; }
        return { entries: [
          { id: "tm1", kind: "place", name: "Lab", detail: "The shared lab.", status: "accepted", updatedAt: now - 2 * DAY, source: { botId: "atlas", botName: "Atlas", threadId: "t", at: now - 3 * DAY } },
          ...(decided.has("tm2") ? [] : [{ id: "tm2", kind: "decision", name: "Friday backups", detail: "Back up every Friday.", status: "proposed", updatedAt: now - 1000, source: { botId: "atlas", botName: "Atlas", threadId: "t", at: now - 1000 } }]),
        ] };
      }
      if (path.startsWith("/api/me/memory/tree")) {
        return { tiers: [
          { scope: "me", kind: "me", name: "Personal", may_write: true, may_manage: true, trashed: 1, archived: 1, edit_mode: "direct", topics: [
            { topic: "notes", count: 2, entries: [
              { id: "n1", title: "Brief", topic: "notes", tags: ["work", "area:plan"], excerpt: "Keep every claim with its source.", author_name: "Dana Reyes", created: iso(5 * DAY), updated: iso(7_200_000), links: 2 },
              { id: "n3", title: "Agenda", topic: "notes", tags: [], excerpt: "Monday", author_name: "Dana Reyes", updated: iso(9 * DAY) },
            ] },
            { topic: "templates", count: 1, entries: [{ id: "t1", title: "Meeting notes", topic: "templates", tags: [], excerpt: "Attendees, decisions.", author_name: "Dana Reyes", updated: iso(20 * DAY) }] },
          ] },
          {
            scope: "team:ops", kind: "team", name: "Ops", may_write: true, may_manage: false, trashed: 0, archived: 0, edit_mode: "review",
            pending: decided.has("r1") ? [] : [{ review_id: "r1", title: "Patch window", topic: "runbooks", may_decide: true, kind: "new", risky: false, mine: false, created: iso(3_600_000) }],
            topics: [{ topic: "runbooks", count: 1, entries: [{ id: "n2", title: "Runbook", topic: "runbooks", tags: ["work"], excerpt: "Restore one VM each month.", author_name: "Sam Okafor", updated: iso(DAY) }] }],
          },
        ] };
      }
      if (path.startsWith("/api/me/memory/tags")) return { namespaces: [] };
      if (path.startsWith("/api/me/memory/archived")) return { notes: [{ scope: "me", id: "a1", title: "Old onboarding", topic: "notes", tags: [], archived_at: iso(40 * DAY), author_name: "Dana Reyes", may_restore: true }] };
      if (path.startsWith("/api/me/memory/trash")) return { notes: [{ id: "old", title: "Old draft", scope: "me", topic: "notes", tags: [], may_manage: true, deleted_at: iso(2 * DAY), author_name: "Dana Reyes" }], days: 30 };
      if (path.startsWith("/api/me/memory/entry")) {
        if (init?.method === "PUT") return { ...JSON.parse(String(init.body)), version: 2 };
        const id = new URLSearchParams(path.split("?")[1]).get("id") ?? "n1";
        return {
          id, scope: "me", topic: "notes", title: id === "n3" ? "Agenda" : "Brief", body: "# Brief\n\nKeep every claim with its source.\n", tags: ["work"], may_edit: true, version: 1,
          author_name: "Dana Reyes", created: iso(5 * DAY), updated: iso(7_200_000), source: "person", provenance: [{ kind: "console", reference: "" }], versions: 3, edit_mode: "direct",
          links_out: [{ scope: "me", id: "n3", title: "Agenda" }], backlinks: [{ scope: "team:ops", id: "n2", title: "Runbook", context: "Read the Brief first." }],
        };
      }
      if (path === "/api/me/memory/collections") return { collections: [{ id: "c1", scope: "me", title: "Onboarding book", description: "Read in order", author_name: "Dana Reyes", item_count: 1, may_edit: true }] };
      if (path.startsWith("/api/me/memory/collections/")) return { id: "c1", scope: "me", title: "Onboarding book", description: "Read in order", item_count: 1, may_edit: true, items: [{ note_scope: "me", note_id: "n1", rank: 0, title: "Brief", topic: "notes", readable: true }] };
      if (path.startsWith("/api/me/memory/bulk")) return { done: 1, batch: "b1" };
      return {};
    }),
  };
});

import { resetAchievementsForTests } from "@/lib/achievements";
import { setLocale } from "@/lib/i18n";
import { BotEditorStore, initialState, reducer, type AppState } from "@/state/store";
import { MyProfileHost } from "../my-profile/MyProfileHost";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const settle = async () => { await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); }); };
const wait = async (ms = 20) => { await act(async () => { await new Promise((done) => setTimeout(done, ms)); }); };

let state: AppState;
let send: (action: Parameters<typeof reducer>[1]) => void;

/** Memory in the profile's frame, on a store that follows the profile's views. */
function Harness() {
  const [current, dispatch] = useReducer(reducer, undefined, (): AppState => ({
    ...initialState,
    config: { profile: { name: "Sam Rivera" } } as unknown as AppState["config"],
    activeView: "memory",
    memoryManagerOpen: true,
    profileView: { view: "memory", nonce: 1 },
  }));
  state = current;
  send = dispatch;
  const value = { state: current, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  return createElement(BotEditorStore, {
    value: value as never,
    children: createElement(MyProfileHost, { organization: true, onRoutinesBack: () => {}, onOpenRoom: () => {} }),
  });
}

describe("Memory in My profile: the inventory", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    calls.length = 0;
    decided.clear();
    confirmAsync.mockClear();
    setLocale("en");
    resetAchievementsForTests({ status: "unavailable" });
    window.localStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => { root.render(createElement(Harness)); });
    // The first case opens the real lazy Memory slot. Let its import settle before polling the rows.
    await act(async () => { await vi.dynamicImportSettled(); });
    await vi.waitFor(() => expect(host.querySelector("[data-memory-views-menu]")).not.toBeNull());
    await click("[data-memory-views-menu] summary");
    await click('[data-memory-open-view="notes"]');
    await vi.waitFor(async () => {
      await settle();
      expect(host.querySelector('[data-memory-row-key="perspicax|me/n1"]')).not.toBeNull();
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    resetAchievementsForTests();
    host.remove();
    document.querySelectorAll("[data-anchored-menu]").forEach((menu) => menu.remove());
  });

  /** The Notes list on screen (it stays mounted, hidden, under a note or a form). */
  const notes = () => host.querySelector<HTMLElement>("[data-memory-notes]")!;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
  const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
  const click = async (target: string | Element | null | undefined) => {
    const element = typeof target === "string" ? find(target) : target;
    expect(element, typeof target === "string" ? target : "element").toBeTruthy();
    await act(async () => { (element as HTMLElement).click(); });
    await settle();
    await wait();
    await settle();
  };
  const row = (key: string) => `[data-memory-notes] [data-memory-row-key="${key}"]`;
  const titles = () => all("[data-memory-notes] [data-memory-row-open], [data-memory-notes] [data-memory-note-row] > div.flex-1").map((entry) => entry.textContent ?? "");
  const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
  };
  const choose = async (select: HTMLSelectElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
  };
  const place = async (selector: string) => click(`[data-memory-notes] [data-memory-sources-menu] ${selector}`);
  const backKey = async (target: Element, key = "Escape") => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, metaKey: key === "[", ctrlKey: key === "[" }));
    });
    await settle();
  };
  const sent = (method: string, part: string) => calls.filter((call) => call.method === method && call.path.includes(part));

  it.each(["search", "list"])("restores the opening %s and scroll after reading a bot note", async (mode) => {
    await click("[data-memory-home]");
    if (mode === "list") await click('[data-record-tile="notes"]');
    else {
      await type(find<HTMLInputElement>("[data-memory-search]")!, "Dining");
      await wait(250);
    }
    const frame = find("[data-profile-frame-scroll]")!;
    frame.scrollTop = 340;
    await click("[data-card-row-open]");
    expect(find("[data-memory-note]")).toBeTruthy();
    frame.scrollTop = 80;
    await click("[data-profile-frame-back]");
    expect(find<HTMLInputElement>("[data-memory-search]")?.value).toBe(mode === "search" ? "Dining" : "");
    expect(find("[data-card-row-open]")?.textContent).toContain("Dining");
    expect(frame.scrollTop).toBe(340);
  });

  it("keeps the note switcher shortcut on the opening page", async () => {
    await click("[data-memory-home]");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, metaKey: true }));
    });
    await settle();
    expect(find("[data-memory-switcher]")).not.toBeNull();
  });

  it.each(["map", "tags", "quality"])("opens %s from the overview and returns to it", async (view) => {
    await click("[data-memory-home]");
    await click("[data-memory-views-menu] summary");
    await click(`[data-memory-open-view="${view}"]`);
    expect(state.profileView.view).toBe("memory-" + view);
    expect(find(`[data-memory-profile="${view}"]`)).not.toBeNull();
    await click("[data-memory-home]");
    expect(find('[data-memory-profile="home"]')).not.toBeNull();
  });

  it("draws the page in the profile's frame with the shared title row: the title, the count and one primary action", () => {
    expect(host.querySelector("[data-profile-frame]")).not.toBeNull();
    const header = notes().querySelector('[data-memory-header][data-page-look="profile"]')!;
    expect(header.querySelector("h1")!.textContent).toBe("Memory");
    expect(header.querySelector("[data-memory-count]")!.textContent).toBe("10 notes · What your bots remember");
    expect(header.querySelectorAll("[data-page-actions] .ui-button-primary").length).toBe(1);
    // the rail and its strip are gone: the chip replaces them
    expect(host.querySelector("[data-memory-explorer-show], [data-right-rail], [data-memory-nav-list]")).toBeNull();
  });

  it("New note, New note here, From a template, New folder, New collection: the + New note menu", async () => {
    const menu = () => notes().querySelector("[data-memory-new]")!;
    expect(menu().querySelector("summary")!.textContent).toBe("New note");
    // All notes: "New note" already writes there, so there is no second entry for the place
    expect(menu().querySelector("[data-memory-new-here]")).toBeNull();
    for (const item of ["[data-memory-new-note]", "[data-memory-from-template]", "[data-memory-new-folder]", "[data-memory-new-collection]"]) expect(menu().querySelector(item), item).not.toBeNull();
    await click(menu().querySelector("[data-memory-from-template]"));
    expect(menu().querySelector("[data-memory-templates]")!.textContent).toBe("Meeting notes");

    await place('[data-memory-folder]');
    expect(menu().querySelector("[data-memory-new-here]")!.textContent).toBe("New note in notes");
    await click(menu().querySelector("[data-memory-new-here]"));
    expect(host.querySelector<HTMLInputElement>("[data-memory-create-form] [data-memory-create-folder]")!.value).toBe("notes");
    await click(Array.from(host.querySelectorAll("[data-memory-create-form] button")).find((button) => button.textContent === "Cancel"));
    expect(host.querySelector("[data-memory-create-form]")).toBeNull();
    expect(notes().hidden).toBe(false);

    await click(menu().querySelector("[data-memory-new-folder]"));
    expect(host.querySelector("[data-memory-create-form] h2")!.textContent).toBe("New folder");
    await click(Array.from(host.querySelectorAll("[data-memory-create-form] button")).find((button) => button.textContent === "Cancel"));

    await click(menu().querySelector("[data-memory-new-collection]"));
    expect(host.querySelector("[data-memory-collection-form]")).not.toBeNull();
  });

  it("opens the new collection form when a collection is already open", async () => {
    await place('[data-memory-nav="collections"]');
    await click("[data-memory-collection-row]");
    expect(find("[data-memory-collection-items]")).not.toBeNull();

    const newCollection = all("[data-memory-new-collection]").find((button) => !button.closest("[hidden]"));
    await click(newCollection);
    expect(find("[data-memory-collection-items]")).toBeNull();
    expect(find("[data-memory-collection-form]")).not.toBeNull();
  });

  it("Notes, Map, Tags, Quality: the toolbar segment; the three other tabs open today's views in the frame", async () => {
    const tab = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("[data-memory-views] button")).find((button) => !button.closest("[hidden]") && button.textContent === label)!;
    expect(Array.from(notes().querySelectorAll("[data-memory-views] button")).map((button) => button.textContent)).toEqual(["Notes", "Map", "Tags", "Quality"]);
    await click(tab("Map"));
    expect(state.profileView.view).toBe("memory-map");
    expect(host.querySelector("[data-memory-map-view]")).not.toBeNull();
    await click(tab("Quality"));
    expect(state.profileView.view).toBe("memory-quality");
    expect(host.querySelector("[data-memory-quality-view]")).not.toBeNull();
    await click(tab("Tags"));
    expect(state.profileView.view).toBe("memory-tags");
    // Tags: a click on a tag opens Notes filtered
    await click(Array.from(host.querySelectorAll<HTMLButtonElement>("[data-memory-tags-view] button")).find((button) => button.textContent?.includes("work")));
    expect(state.profileView.view).toBe("memory");
    expect(notes().querySelector<HTMLInputElement>("[data-memory-search]")!.value).toBe("tag:work");
    expect(titles().sort()).toEqual(["BriefMy memory / notes · Keep every claim with its source.", "RunbookOps / runbooks · Restore one VM each month."]);

    const search = notes().querySelector<HTMLInputElement>("[data-memory-search]")!;
    await type(search, "Agenda");
    expect(titles()).toEqual(["AgendaMy memory / notes · Monday"]);
    await click(tab("Tags"));
    await click(find('[data-memory-tags-top] button[title="work"]'));
    expect(notes().querySelector("[data-memory-search]")).toBe(search);
    expect(search.value).toBe("tag:work");
    expect(titles().sort()).toEqual(["BriefMy memory / notes · Keep every claim with its source.", "RunbookOps / runbooks · Restore one VM each month."]);
  });

  it("the sources rail's lists, tiers, bot folders, teams and organization, each with its count: the All notes chip", async () => {
    const chip = notes().querySelector("[data-memory-sources-menu]")!;
    expect(chip.querySelector("[data-memory-scope-label]")!.textContent).toBe("All notes");
    const counted = (selector: string) => chip.querySelector(`${selector} [data-memory-source-count]`)?.textContent;
    // the lists, then Tidy up's
    expect(["all", "teams", "pinned", "recent", "review", "collections", "archived", "trash"].map((id) => [id, counted(`[data-memory-nav="${id}"]`)])).toEqual([
      ["all", "10"], ["teams", "3"], ["pinned", "0"], ["recent", "7"], ["review", "2"], ["collections", "1"], ["archived", "1"], ["trash", "1"],
    ]);
    // Import is an action of "⋯", not a source
    expect(chip.querySelector('[data-memory-nav="import"]')).toBeNull();
    // the tiers and every folder under them
    expect(counted('[data-memory-tier="mine"]')).toBe("7");
    expect(counted('[data-memory-folder="me/notes"]')).toBe("2");
    expect(counted('[data-memory-folder="me/templates"]')).toBe("1");
    expect(counted('[data-memory-source="bot:atlas"]')).toBe("4");
    expect(counted('[data-memory-folder="bot:atlas/topics"]')).toBe("2");
    expect(counted('[data-memory-folder="bot:atlas/logs"]')).toBe("1");
    expect(counted('[data-memory-tier="team:general"]')).toBe("2");
    expect(counted('[data-memory-folder="team:general/place"]')).toBe("1");
    expect(counted('[data-memory-tier="perspicax:team:ops"]')).toBe("1");
    expect(counted('[data-memory-folder="team:ops/runbooks"]')).toBe("1");

    // a folder picked: the chip names it and the list shows its notes; All notes clears the scope
    await place('[data-memory-folder="team:ops/runbooks"]');
    expect(notes().querySelector("[data-memory-scope-label]")!.textContent).toBe("Ops / runbooks");
    expect(all("[data-memory-notes] [data-memory-note-row]").length).toBe(1);
    await place('[data-memory-nav="all"]');
    expect(notes().querySelector("[data-memory-scope-label]")!.textContent).toBe("All notes");
    expect(all("[data-memory-notes] [data-memory-note-row]").length).toBe(10);
  });

  it("the folder menu (New note in the folder, Rename, Delete folder), Tidy up and Open a note: the bottom of the chip", async () => {
    const chip = () => notes().querySelector("[data-memory-sources-menu]")!;
    // no place shown: nothing to rename or delete; Open a note is always there, with its shortcut
    expect(chip().querySelector("[data-memory-place-actions]")).toBeNull();
    expect(chip().querySelector("[data-memory-switcher-open]")!.textContent).toMatch(/^Open a note(⌘O|Ctrl\+O)$/);
    expect(chip().textContent).toContain("Tidy up");

    await place('[data-memory-folder="me/notes"]');
    const actions = () => chip().querySelector("[data-memory-place-actions]")!;
    expect(Array.from(actions().querySelectorAll("button")).map((button) => button.textContent)).toEqual(["New note in notes", "Rename notes", "Delete folder…"]);
    expect(actions().querySelector("[data-memory-folder-menu-line]")!.textContent).toBe("Not linked to any bot.");
    await click(actions().querySelector('[data-memory-row-action="rename"]'));
    const field = actions().querySelector<HTMLInputElement>("[data-memory-folder-rename]")!;
    expect(field.value).toBe("notes");
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await click(actions().querySelector('[data-memory-folder-menu-item="delete"]'));
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    expect(sent("POST", "/api/me/memory/bulk")[0]!.body).toContain('"action":"delete"');

    // a folder a bot is linked to cannot be deleted: the entry is not listed, the line says what it is linked to
    await place('[data-memory-source="bot:atlas"]');
    expect(actions().querySelector('[data-memory-folder-menu-item="delete"]')).toBeNull();
    expect(actions().querySelector("[data-memory-folder-menu-line]")!.textContent).toBe("Linked to Atlas");
    expect(actions().querySelector('[data-memory-row-action="new"]')!.textContent).toBe("New note in Atlas");

    await click(chip().querySelector("[data-memory-switcher-open]"));
    expect(notes().querySelector("[data-memory-switcher] [data-memory-switcher-input]")).not.toBeNull();
    await click(notes().querySelector("[data-memory-switcher-hit]"));
    expect(state.profileView.view).toBe("memory-note");
  });

  it("Refresh, Proposals to review, Import, Trash; the named view, Tier, Tags, Author, Changed, Order, Clear the filters: the toolbar's ⋯", async () => {
    const menu = () => notes().querySelector("[data-memory-menu]")!;
    expect(menu().querySelector("summary")!.getAttribute("aria-label")).toBe("More");
    expect(Array.from(menu().querySelectorAll("[data-memory-list-view] option")).map((option) => option.textContent)).toEqual(["Active notes", "All, archived included", "Archived", "Aging notes"]);
    expect(Array.from(menu().querySelectorAll("[data-memory-filter-tiers] label")).map((label) => label.textContent)).toEqual(["My memory7", "General2", "Ops1"]);
    expect(menu().querySelector("[data-memory-filter-tags]")!.textContent).toContain("work 2");
    expect(menu().querySelector("[data-memory-filter-authors]")!.textContent).toContain("Dana Reyes3");
    expect(Array.from(menu().querySelectorAll("[data-memory-filter-age] option")).length).toBe(4);
    expect(Array.from(menu().querySelectorAll("[data-memory-list-sort] option")).map((option) => option.textContent)).toEqual(["Changed", "Title", "Manual"]);
    expect(menu().querySelector("[data-memory-menu-proposals]")!.textContent).toBe("Proposals to review2");

    for (const control of ["[data-memory-list-view]", "[data-memory-filter-age]", "[data-memory-list-sort]", "[data-memory-filter-authors] legend"]) {
      expect(menu().contains(menu().querySelector(control)!.closest('[class*="overflow-y-auto"]'))).toBe(false);
    }

    // a filter narrows the list, counts on the button, and Clear the filters shows only then
    expect(menu().querySelector("[data-memory-filter-clear]")).toBeNull();
    await click(menu().querySelector('[data-memory-filter-tags] button'));
    expect(menu().querySelector("[data-memory-filter-clear]")).not.toBeNull();
    expect(menu().querySelector("summary")!.textContent).toBe("1");
    expect(notes().querySelector("[data-memory-list-count]")!.textContent).toMatch(/of 10$/);
    await click(menu().querySelector("[data-memory-filter-clear]"));
    expect(all("[data-memory-notes] [data-memory-note-row]").length).toBe(10);
    await choose(menu().querySelector<HTMLSelectElement>("[data-memory-list-sort]")!, "title");
    expect(titles()[0]).toContain("Agenda");
    await choose(menu().querySelector<HTMLSelectElement>("[data-memory-list-view]")!, "all");
    expect(notes().textContent).toContain("Old onboarding");

    const before = sent("GET", "/api/me/memory/tree").length;
    await click(menu().querySelector("[data-memory-refresh]"));
    expect(sent("GET", "/api/me/memory/tree").length).toBe(before + 1);
    await click(menu().querySelector("[data-memory-import-open]"));
    expect(document.querySelector("[data-memory-import]")).not.toBeNull();
    await click(menu().querySelector("[data-memory-menu-trash]"));
    expect(notes().querySelector("[data-memory-scope-label]")!.textContent).toBe("Trash");
    await click(menu().querySelector("[data-memory-menu-proposals]"));
    expect(notes().querySelector("[data-memory-scope-label]")!.textContent).toBe("Review");
  });

  it("the search with its operators: the toolbar's search, the operators in its tooltip; Escape clears it first", async () => {
    const search = notes().querySelector<HTMLInputElement>("[data-page-search] [data-memory-search]")!;
    expect(search.title).toBe("Search (tag:, folder:, author:, tier:, has:)");
    await type(search, "folder:runbooks");
    expect(all("[data-memory-notes] [data-memory-note-row]").length).toBe(1);
    await act(async () => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(search.value).toBe("");
    expect(state.profileView.view).toBe("memory");
    // nothing matches: the dashed empty state, with the way out
    await type(search, "nothing-like-this");
    expect(notes().querySelector("[data-memory-list-empty] [data-page-empty-title]")!.textContent).toBe("No note matches.");
    await click(notes().querySelector("[data-memory-list-empty] button"));
    expect(all("[data-memory-notes] [data-memory-note-row]").length).toBe(10);
  });

  it("Select, Select all, bulk Move, Add to collection, Approve, Deny, Restore, Delete, Clear: tick boxes and the bulk bar, on the first tick", async () => {
    expect(notes().querySelector("[data-memory-bulk]")).toBeNull();
    await click(`${row("perspicax|me/n1")} [data-memory-row-pick]`);
    const bar = () => notes().querySelector("[data-memory-bulk]")!;
    expect(bar().textContent).toContain("1 selected");
    for (const control of ["[data-memory-select-all]", "[data-memory-bulk-move]", "[data-memory-bulk-collection]", "[data-memory-bulk-delete]", "[data-memory-bulk-clear]"]) expect(bar().querySelector(control), control).not.toBeNull();
    expect(bar().querySelector("[data-memory-bulk-approve], [data-memory-bulk-restore]")).toBeNull();

    await click(bar().querySelector("[data-memory-bulk-collection]"));
    await click(Array.from(document.querySelectorAll("[data-anchored-menu] button")).find((button) => button.textContent === "Onboarding book"));
    expect(sent("PUT", "/api/me/memory/collections/c1")[0]!.body).toContain('"id":"n1"');

    await click(bar().querySelector("[data-memory-select-all]"));
    expect(bar().textContent).toContain("10 selected");
    // a selection across sources cannot be moved: Move is not offered
    expect(bar().querySelector("[data-memory-bulk-move]")).toBeNull();
    await click(bar().querySelector("[data-memory-bulk-clear]"));
    expect(notes().querySelector("[data-memory-bulk]")).toBeNull();

    await click(`${row("perspicax|me/n1")} [data-memory-row-pick]`);
    await click(bar().querySelector("[data-memory-bulk-move]"));
    expect(host.querySelector("[data-memory-move] [data-memory-move-folder]")).not.toBeNull();
    await click(host.querySelector("[data-memory-move-submit]"));
    expect(sent("POST", "/api/me/memory/bulk").at(-1)!.body).toContain('"action":"move"');

    await click(`${row("perspicax|me/n3")} [data-memory-row-pick]`);
    await click(bar().querySelector("[data-memory-bulk-delete]"));
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    expect(sent("POST", "/api/me/memory/bulk").at(-1)!.body).toContain('"action":"delete"');

    // Review: Approve and Deny for the ticked proposals; Trash: Restore
    await place('[data-memory-nav="review"]');
    await click(`${row("team:general|tm2")} [data-memory-row-pick]`);
    expect(bar().querySelector("[data-memory-bulk-approve]")).not.toBeNull();
    await click(bar().querySelector("[data-memory-bulk-deny]"));
    expect(sent("DELETE", "/api/team-memory/tm2").length).toBe(1);
    await place('[data-memory-nav="trash"]');
    await click("[data-memory-notes] [data-memory-row-pick]");
    await click(bar().querySelector("[data-memory-bulk-restore]"));
    expect(sent("POST", "/api/me/memory/bulk").at(-1)!.body).toContain('"action":"restore"');
  });

  it("proposals: the banner with Review, and Approve and Deny on each proposal's row", async () => {
    const banner = notes().querySelector("[data-memory-proposals]")!;
    expect(banner.textContent).toContain("2 proposals to review");
    // a proposal listed among the notes carries its two buttons there too, and no "⋯"
    const proposed = find(row("team:general|tm2"))!;
    expect(proposed.textContent).toContain("To review");
    expect(proposed.querySelector("[data-memory-row-approve]")).not.toBeNull();
    expect(proposed.querySelector("[data-memory-row-more]")).toBeNull();

    await click(banner.querySelector("[data-memory-proposals-review]"));
    expect(notes().querySelector("[data-memory-scope-label]")!.textContent).toBe("Review");
    expect(notes().querySelector("[data-memory-proposals]")).toBeNull();
    expect(all("[data-memory-notes] [data-memory-row-approve]").length).toBe(2);
    await click(`${row("perspicax-review|r1")} [data-memory-row-approve]`);
    expect(sent("POST", "/api/me/memory/reviews/r1/approve").length).toBe(1);
    await click(`${row("team:general|tm2")} [data-memory-row-deny]`);
    expect(sent("DELETE", "/api/team-memory/tm2").length).toBe(1);
  });

  it("a row's open, edit, pin, move, add to collection, show on the map, delete: the row's ⋯; Restore on an archived row", async () => {
    expect(find(row("perspicax|me/n1"))!.textContent).toContain("My memory / notes");
    const more = async () => click(`${row("perspicax|me/n1")} [data-memory-row-more]`);
    const item = (name: string) => find(`[data-anchored-menu] [data-memory-row-menu="${name}"]`);
    await more();
    expect(all("[data-anchored-menu] [data-memory-row-menu]").map((entry) => entry.getAttribute("data-memory-row-menu"))).toEqual(["open", "edit", "pin", "move", "map", "delete"]);
    expect(find("[data-anchored-menu] [data-memory-collection-choices]")!.textContent).toBe("Add to collectionOnboarding book");
    await click(item("pin"));
    expect(find(`${row("perspicax|me/n1")} [data-memory-row-pinned]`)).not.toBeNull();
    await more();
    expect(item("pin")!.textContent).toBe("Unpin");
    await click(item("move"));
    expect(host.querySelector("[data-memory-move]")).not.toBeNull();
    await click(Array.from(host.querySelectorAll("[data-memory-move] button")).find((button) => button.textContent === "Cancel"));
    await more();
    await click(item("map"));
    expect(state.profileView.view).toBe("memory-map");
    await act(async () => { send({ type: "showProfile", view: "memory" }); });
    await settle();
    await more();
    await click(item("edit"));
    expect(state.profileView.view).toBe("memory-note");
    expect(host.querySelector("[data-memory-note] [data-memory-rename]")).not.toBeNull();
    await act(async () => { send({ type: "profileBack" }); });
    await settle();
    await more();
    await click(item("delete"));
    expect(confirmAsync).toHaveBeenCalledTimes(1);

    // a bot's note: no Move and no collection (neither works there)
    await click(`${row("bot:atlas|memory/dining.md")} [data-memory-row-more]`);
    expect(all("[data-anchored-menu] [data-memory-row-menu]").map((entry) => entry.getAttribute("data-memory-row-menu"))).toEqual(["open", "edit", "pin", "map", "delete"]);
    expect(find("[data-anchored-menu] [data-memory-collection-choices]")).toBeNull();
    await click(item("open"));
    expect(state.profileView).toMatchObject({ view: "memory-note", noteId: "bot:atlas|memory/dining.md" });

    await act(async () => { send({ type: "profileBack" }); });
    await settle();
    await place('[data-memory-nav="archived"]');
    const archived = find("[data-memory-notes] [data-memory-note-row]")!;
    expect(archived.querySelector("[data-memory-row-open], [data-memory-row-more]")).toBeNull();
    await click(archived.querySelector("[data-memory-row-restore]"));
    expect(sent("POST", "/api/me/memory/bulk").at(-1)!.body).toContain('"action":"restore"');
  });

  it("Escape dismisses the row menu and keeps the Memory view", async () => {
    const trigger = find(`${row("perspicax|me/n1")} [data-memory-row-more]`)!;
    await click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await backKey(trigger);
    expect(state.profileView.view).toBe("memory");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(find("[data-anchored-menu]")).toBeNull();
  });

  it("Escape closes the switcher and Cmd+[ leaves either form in Notes", async () => {
    await click("[data-memory-switcher-open]");
    await backKey(find("[data-memory-switcher-hit]")!);
    expect(state.profileView.view).toBe("memory");
    expect(find("[data-memory-switcher]")).toBeNull();

    await click(notes().querySelector("[data-memory-new-note]"));
    const field = find("[data-memory-create-form] input")!;
    await backKey(field);
    expect(find("[data-memory-create-form]")).not.toBeNull();
    await backKey(find("[data-memory-create-form] button")!, "[");
    expect(notes().hidden).toBe(false);

    await click(`${row("perspicax|me/n1")} [data-memory-row-more]`);
    await click('[data-anchored-menu] [data-memory-row-menu="move"]');
    await backKey(find("[data-memory-move] button")!);
    expect(notes().hidden).toBe(false);
    expect(state.profileView.view).toBe("memory");
  });

  it("Cmd+[ cancels Edit before leaving the note", async () => {
    await click(`${row("perspicax|me/n1")} [data-memory-row-open]`);
    await click("[data-memory-note-edit]");
    const title = find<HTMLInputElement>("[data-memory-rename]")!;
    await type(title, "Draft title");
    await backKey(title);
    expect(find("[data-memory-rename]")).not.toBeNull();
    await backKey(title, "[");
    expect(state.profileView.view).toBe("memory-note");
    expect(find("[data-memory-note] h1")!.textContent).toBe("Brief");
    expect(find("[data-memory-rename]")).toBeNull();
    await backKey(find("[data-profile-frame]")!, "[");
    expect(state.profileView.view).toBe("memory");
  });

  it("back from Map, then from a note, keeps the Notes search", async () => {
    const search = notes().querySelector<HTMLInputElement>("[data-memory-search]")!;
    await type(search, "Brief");
    await click("[data-memory-views] button:nth-of-type(2)");
    expect(state.profileView.view).toBe("memory-map");
    await click("[data-memory-views]:not([hidden] *) button:first-of-type");
    expect(notes().querySelector<HTMLInputElement>("[data-memory-search]")!.value).toBe("Brief");
    await click(`${row("perspicax|me/n1")} [data-memory-row-open]`);
    await backKey(find("[data-profile-frame]")!, "[");
    expect(state.profileView.view).toBe("memory");
    expect(notes().querySelector<HTMLInputElement>("[data-memory-search]")!.value).toBe("Brief");
  });

  it("one click on a note opens its page; there is no side preview; back finds the list as it was", async () => {
    const search = notes().querySelector<HTMLInputElement>("[data-memory-search]")!;
    await type(search, "Brief");
    expect(notes().querySelector("[data-memory-list-hint]")!.textContent).toMatch(/^1 note · click to open/);
    await click(`${row("perspicax|me/n1")} [data-memory-row-open]`);
    expect(state.profileView).toMatchObject({ view: "memory-note", noteId: "perspicax|me/n1" });
    expect(host.querySelector('[data-profile-frame]')!.getAttribute("data-profile-view")).toBe("memory-note");
    expect(host.querySelector("[data-memory-note]")).not.toBeNull();
    expect(host.querySelector("[data-memory-preview], [data-memory-preview-panel]")).toBeNull();
    expect(notes().hidden).toBe(true);
    await click("[data-profile-frame-back]");
    expect(state.profileView.view).toBe("memory");
    expect(notes().hidden).toBe(false);
    expect(notes().querySelector<HTMLInputElement>("[data-memory-search]")!.value).toBe("Brief");
  });

  it("the note: Edit, Save, Cancel, Pin, Move, Delete, Neighbourhood, links and backlinks, and everything the preview offered: the note's page", async () => {
    await click(`${row("perspicax|me/n1")} [data-memory-row-open]`);
    const page = () => host.querySelector<HTMLElement>("[data-memory-note]")!;
    const header = () => page().querySelector('[data-memory-note-header][data-page-look="profile"]')!;
    expect(header().querySelector("h1")!.textContent).toBe("Brief");
    expect(header().querySelector("[data-memory-note-line]")!.textContent).toBe("My memory / notes · changed 2 h ago by Dana Reyes · an edit is saved at once");
    // ONE primary action: Edit
    expect(Array.from(header().querySelectorAll("[data-page-actions] button")).map((button) => button.textContent)).toEqual(["Edit"]);
    expect(page().querySelector("[data-memory-note-chips]")!.textContent).toBe("My memorywork");
    expect(Array.from(page().querySelectorAll("[data-memory-note-props] dt")).map((term) => term.textContent)).toEqual(["Tier", "Author", "Created", "Changed", "Provenance", "Source", "Versions"]);
    expect(page().querySelector("[data-memory-note-body]")!.textContent).toContain("Keep every claim with its source.");
    expect(page().querySelector("[data-memory-note-links]")!.textContent).toBe("Agenda");
    expect(page().querySelector("[data-memory-note-backlinks]")!.textContent).toBe("RunbookRead the Brief first.");

    const menu = () => page().querySelector("[data-memory-note-menu]")!;
    expect(Array.from(menu().querySelectorAll("[role=menu] button")).map((button) => button.textContent)).toEqual(["Pin", "Move", "Neighbourhood on the map", "Onboarding book", "Delete"]);
    await click(menu().querySelector("[data-memory-note-pin]"));
    expect(page().querySelector("[data-memory-note-pinned]")!.textContent).toBe("Pinned");
    expect(menu().querySelector("[data-memory-note-pin]")!.textContent).toBe("Unpin");

    // Edit keeps the page: the title, the tags and the text, Save as the primary, Cancel beside it
    await click(header().querySelector("[data-memory-note-edit]"));
    expect(Array.from(header().querySelectorAll("[data-page-actions] button")).map((button) => button.textContent)).toEqual(["Cancel", "Save"]);
    expect(page().querySelector("[data-memory-note-menu]")).toBeNull();
    const title = page().querySelector<HTMLInputElement>("[data-memory-rename]")!;
    // Escape in a field of the editor stays in the editor
    await act(async () => { title.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(state.profileView.view).toBe("memory-note");
    expect(page().querySelector("[data-memory-rename]")).not.toBeNull();
    await click(header().querySelector("[data-memory-note-cancel]"));
    expect(page().querySelector("[data-memory-rename]")).toBeNull();
    await click(header().querySelector("[data-memory-note-edit]"));
    await type(page().querySelector<HTMLInputElement>("[data-memory-rename]")!, "Brief, revised");
    await type(page().querySelector<HTMLInputElement>("[data-memory-tags]")!, "work, plan");
    await type(page().querySelector<HTMLTextAreaElement>("[data-editor]")!, "# Brief\n\nRevised.\n");
    await click(header().querySelector("[data-memory-note-save]"));
    expect(JSON.parse(sent("PUT", "/api/me/memory/entry")[0]!.body!)).toMatchObject({ scope: "me", id: "n1", title: "Brief, revised", tags: ["work", "plan"], body: "# Brief\n\nRevised.\n" });
    expect(header().querySelector("h1")!.textContent).toBe("Brief, revised");
    expect(page().querySelector("[data-memory-notice]")!.textContent).toContain("Saved");

    // a link opens that note's page; the map shows the note's neighbourhood
    await click(page().querySelector("[data-memory-note-links] button"));
    expect(state.profileView).toMatchObject({ view: "memory-note", noteId: "perspicax|me/n3" });
    expect(header().querySelector("h1")!.textContent).toBe("Agenda");
    await click(menu().querySelector("[data-memory-note-neighbourhood]"));
    expect(state.profileView.view).toBe("memory-map");

    await act(async () => { send({ type: "showProfile", view: "memory-note", noteId: "perspicax|me/n1" }); });
    await settle();
    await wait();
    await settle();
    await click(menu().querySelector("[data-memory-note-move]"));
    expect(state.profileView.view).toBe("memory");
    expect(host.querySelector("[data-memory-move]")).not.toBeNull();
    await click(Array.from(host.querySelectorAll("[data-memory-move] button")).find((button) => button.textContent === "Cancel"));
    await click(`${row("perspicax|me/n1")} [data-memory-row-open]`);
    await click(menu().querySelector("[data-memory-note-delete]"));
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    expect(state.profileView.view).toBe("memory");
  });

  it("a proposal's page: Approve is the primary, Deny is in its ⋯, and neither Edit nor Delete is offered", async () => {
    await click('[data-memory-notes] [data-memory-proposals-review]');
    await click(`${row("perspicax-review|r1")} [data-memory-row-open]`);
    const page = () => host.querySelector<HTMLElement>("[data-memory-note]")!;
    expect(Array.from(page().querySelectorAll("[data-page-actions] button")).map((button) => button.textContent)).toEqual(["Approve"]);
    expect(page().querySelector("[data-memory-note-chips]")!.textContent).toContain("To review");
    expect(Array.from(page().querySelectorAll("[data-memory-note-menu] [role=menu] button")).map((button) => button.textContent)).toEqual(["Pin", "Neighbourhood on the map", "Deny"]);
    await click(page().querySelector("[data-memory-note-approve]"));
    expect(sent("POST", "/api/me/memory/reviews/r1/approve").length).toBe(1);
    expect(state.profileView.view).toBe("memory");
  });

  it("Empty the trash and Restore, the collections and the import steps: from ⋯ and from Collections in the chip, the screens as today", async () => {
    await place('[data-memory-nav="trash"]');
    expect(notes().querySelector("[data-memory-list-hint]")!.textContent).toBe("1 note · tick it to restore");
    await click(notes().querySelector("[data-memory-menu] [data-memory-trash-empty]"));
    expect(confirmAsync).toHaveBeenCalledTimes(1);
    expect(sent("POST", "/api/me/memory/trash/empty").length).toBe(1);

    await place('[data-memory-nav="collections"]');
    expect(notes().hidden).toBe(true);
    expect(host.querySelector("[data-memory-collections] [data-memory-collection-new]")).not.toBeNull();
    await click(host.querySelector("[data-memory-collection-row]"));
    // a collection's note opens its page, not a preview
    await click(host.querySelector("[data-memory-collection-items] button"));
    expect(state.profileView).toMatchObject({ view: "memory-note", noteId: "perspicax|me/n1" });
  });

  it("a note that is no longer there says so, with the way back to the notes", async () => {
    await act(async () => { send({ type: "showProfile", view: "memory-note", noteId: "perspicax|me/none" }); });
    await settle();
    await wait();
    const gone = host.querySelector("[data-memory-note-gone]")!;
    expect(gone.querySelector("[data-page-empty-title]")!.textContent).toBe("That note is gone.");
    await click(gone.querySelector("[data-memory-note-back]"));
    expect(state.profileView.view).toBe("memory");
    expect(notes().hidden).toBe(false);
  });

  it("a note the profile names (a link from the profile page) opens once its row is known", async () => {
    await act(async () => { send({ type: "showProfile", view: "profile" }); });
    await settle();
    expect(host.querySelector("[data-my-profile-view=profile]")).not.toBeNull();
    await act(async () => { send({ type: "showProfile", view: "memory-note", noteId: "perspicax|me/n1" }); });
    await settle();
    await wait();
    await settle();
    await wait();
    await settle();
    expect(host.querySelector("[data-memory-note] h1")!.textContent).toBe("Brief");
  });
});
