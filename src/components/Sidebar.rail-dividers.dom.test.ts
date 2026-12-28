// @vitest-environment happy-dom
// #7939: the rail's thin divider sat above the bots and the rooms but not
// above the people, because styles.css hung it off the drag mark
// (data-sidebar-item-drag) and a person's row carried none: two people in a
// row drew under no line and read as a group. Every rail row (bots, rooms,
// people) now carries one shared attribute, data-sidebar-rail-divider, and
// the rail's ::before rule scopes to that: the line no longer depends on
// dragging. What stays per kind is the drag itself, exactly as before: a
// person's row is not draggable and not fileable into sections, a room's and
// a bot's drag as they were.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot, Group } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { SIDEBAR_DENSITY_KEY } = await import("@/lib/sidebar-preferences");
const { setSidebarPeopleApart } = await import("@/lib/sidebar-people-apart-preference");
type SidebarDensity = import("@/lib/sidebar-preferences").SidebarDensity;
setLocale("en");

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false, section: "Ops",
  modelSelection: { instanceId: "test", model: "m" },
  messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: `Last words of ${name}.`, at: 1 }],
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
  ...extra,
} as Bot);

const person = (id: string, name: string, extra: Partial<Group> = {}): Group => ({
  id, threadId: `t-${id}`, name, memberIds: [], humanIds: ["pr_me", `pr_${id}`], peopleDm: true,
  defaultResponder: { kind: "everyone" }, bulletin: "", unread: false, createdAt: 1, messages: [],
  ...extra,
} as Group);

let state: AppState;
let root: Root;
let host: HTMLDivElement;
const sidebar = createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: () => {} });
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function dispatch(action: Action) {
  try { state = reducer(state, action); } catch { /* an action the test store does not hold */ }
}
async function draw(density: SidebarDensity) {
  localStorage.setItem(SIDEBAR_DENSITY_KEY, density);
  const value = { state, dispatch, ...commands };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: sidebar })); });
}

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  try { localStorage.clear(); } catch { /* none */ }
  setSidebarPeopleApart(true);
  state = {
    ...initialState, hydrated: true, selectedId: "ada",
    bots: [bot("nova", "Nova"), bot("atlas", "Atlas")],
    groups: [person("ada", "Ada"), person("milo", "Milo")],
    sections: [],
  } as AppState;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** The element the rail's divider hangs from: the row wrapper carrying the
 * shared attribute, the one styles.css scopes the ::before to (#7939). */
const dividerMark = (row: Element | null) => row?.closest("[data-sidebar-rail-divider]") ?? null;
/** The drag mark, kept per kind only: a bot's and a room's carry it, a
 * person's does not (styles.css no longer reads it for the separator). */
const dragMark = (row: Element | null) => row?.closest("[data-sidebar-item-drag]") ?? null;

describe("the rail separates people the same way as bots (#7939)", () => {
  it("marks every rail row (people, bots, rooms) with the divider attribute, at every density", async () => {
    // a room beside the people: no dm, no peopleDm, so it stays a room
    state = {
      ...state,
      bots: [...state.bots, bot("kit", "Kit", { section: undefined, installedPackage: { source: "org" } } as Partial<Bot>)],
      groups: [...state.groups, person("den", "Den", { peopleDm: false }) as Group],
    };
    for (const density of ["comfortable", "compact", "icons", "tight"] as const) {
      await draw(density);
      for (const id of ["ada", "milo"]) {
        const row = host.querySelector(`[data-sidebar-group-row="${id}"]`);
        expect(row, `${density}: ${id} drawn`).not.toBeNull();
        expect(dividerMark(row), `${density}: ${id} has no divider mark`).not.toBeNull();
      }
      for (const id of ["nova", "atlas"]) {
        const row = host.querySelector(`[data-sidebar-bot-row="${id}"][role="button"]`);
        expect(row, `${density}: bot ${id} drawn`).not.toBeNull();
        expect(dividerMark(row), `${density}: bot ${id} has no divider mark`).not.toBeNull();
      }
      // a bot the organization installed, in the built-in section: it kept
      // the rail line through the drag mark before #7939 and must keep it
      const builtIn = host.querySelector('[data-sidebar-bot-row="kit"][role="button"]');
      expect(builtIn, `${density}: built-in bot kit drawn`).not.toBeNull();
      expect(dividerMark(builtIn), `${density}: built-in bot kit has no divider mark`).not.toBeNull();
      const room = host.querySelector('[data-sidebar-group-row="den"]');
      expect(room, `${density}: room den drawn`).not.toBeNull();
      expect(dividerMark(room), `${density}: room den has no divider mark`).not.toBeNull();
    }
  });

  it("gives a person's row the separator without making it draggable, as on main", async () => {
    state = { ...state, groups: [...state.groups, person("den", "Den", { peopleDm: false }) as Group] };
    for (const density of ["comfortable", "compact", "icons", "tight"] as const) {
      await draw(density);
      for (const id of ["ada", "milo"]) {
        const row = host.querySelector(`[data-sidebar-group-row="${id}"]`);
        // the separator is the row wrapper's own attribute now, not the drag:
        // the wrapper is still the one roomDrag builds around the row, and it
        // no longer carries any drag of its own
        const wrapper = dividerMark(row);
        expect(wrapper, `${density}: ${id} has no separator's mark`).not.toBeNull();
        // no drag on the row itself: not draggable, no drag mark. A handler
        // React holds is a property, never a DOM attribute, so no
        // ondrag* attribute is left either.
        expect(row!.getAttribute("draggable"), `${density}: ${id} draggable`).not.toBe("true");
        for (const name of Object.keys(row!)) {
          expect(name.startsWith("onDrag"), `${density}: ${id} has ${name}`).toBe(false);
        }
        expect(dragMark(row), `${density}: ${id} gained a drag mark`).toBeNull();
      }
      for (const id of ["nova", "atlas"]) {
        const row = host.querySelector(`[data-sidebar-bot-row="${id}"][role="button"]`);
        expect(dividerMark(row), `${density}: bot ${id} separator`).not.toBeNull();
        expect(dragMark(row)?.getAttribute("data-sidebar-item-drag"), `${density}: bot ${id} drag mark`).toBe("bot");
      }
      const room = host.querySelector('[data-sidebar-group-row="den"]');
      expect(dividerMark(room), `${density}: room separator`).not.toBeNull();
      expect(dragMark(room)?.getAttribute("data-sidebar-item-drag"), `${density}: room drag mark`).toBe("group");
    }
  });

  it("keeps the bot-to-bot chat without a mark of its own, like before", async () => {
    // the chat only draws with Settings > "Show Bot threads" on (#5239)
    localStorage.setItem("sagax.sidebarBotThreads.v1", "on");
    state = { ...state, groups: [...state.groups, person("crew", "Crew", { peopleDm: false, dm: true }) as Group] };
    await draw("icons");
    const chat = host.querySelector('[data-sidebar-group-row="crew"]');
    expect(chat).not.toBeNull();
    // the chat is a view, not a filed item: no drag of its own, as before.
    // It is a rail row like the others (#7939): the separator sits above it
    // through the shared mark, and nothing about it stays grouped with the
    // row below.
    expect(dragMark(chat)).toBeNull();
    expect(dividerMark(chat), "icons: crew separator").not.toBeNull();
  });

  it("leaves every other density's drawing alone: only the mark is new", async () => {
    // the divider itself is the rail's rule, scoped to data-sidebar-rail;
    // outside it nothing changes but the wrapper's attributes
    await draw("comfortable");
    const row = host.querySelector('[data-sidebar-group-row="ada"]')!;
    expect(row.className).toContain("h-[54px]");
  });
});
it("filters the rail to unread people and rooms and restores the full list", async () => {
  state = {
    ...state,
    groups: [...state.groups, person("den", "Den", { peopleDm: false, unread: true })]
      .map(group => group.id === "milo" ? { ...group, unread: true } : group),
  };
  await draw("icons");
  const toggle = () => host.querySelector<HTMLButtonElement>("[data-sidebar-unread-filter]")!;
  expect(toggle().dataset.sidebarUnreadFilter).toBe("2");
  await act(async () => toggle().click());
  expect([...host.querySelectorAll<HTMLElement>("[data-sidebar-group-row]")].map(row => row.dataset.sidebarGroupRow).sort()).toEqual(["den", "milo"]);
  expect(host.querySelector("[data-sidebar-bot-row]")).toBeNull();
  await act(async () => toggle().click());
  expect(host.querySelector('[data-sidebar-bot-row="atlas"]')).toBeTruthy();
});
