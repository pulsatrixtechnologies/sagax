// @vitest-environment happy-dom
// #7939: the rail's thin divider (styles.css, above every row carrying
// data-sidebar-item-drag) sat above the bots and the rooms but not above the
// people: two people in a row drew under no line and read as a group. Every
// row kind carries the same mark, at every density, so the separator is the
// same on each; what stays per kind is only what the rail's rule scopes to.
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

/** The element a rail row hangs its divider from: the drag-marked wrapper
 * around the row, the one styles.css scopes the rail's ::before to. */
const markedWrapper = (row: Element | null) => row?.closest("[data-sidebar-item-drag]") ?? null;

describe("the rail separates people the same way as bots (#7939)", () => {
  it("gives a person's row the same drag-marked wrapper as a bot's, at every density", async () => {
    for (const density of ["comfortable", "compact", "icons", "tight"] as const) {
      await draw(density);
      for (const id of ["ada", "milo"]) {
        const row = host.querySelector(`[data-sidebar-group-row="${id}"]`);
        expect(row, `${density}: ${id} drawn`).not.toBeNull();
        const wrapper = markedWrapper(row);
        expect(wrapper, `${density}: ${id} has no separator's mark`).not.toBeNull();
        expect(wrapper!.getAttribute("data-sidebar-item-drag"), `${density}: ${id} mark`).toBe("group");
        // the same drag source a bot row is, so the rail's rule cannot skip it
        expect(wrapper!.getAttribute("draggable"), `${density}: ${id} drag`).toBe("true");
      }
      for (const id of ["nova", "atlas"]) {
        const wrapper = markedWrapper(host.querySelector(`[data-sidebar-bot-row="${id}"][role="button"]`));
        expect(wrapper, `${density}: bot ${id}`).not.toBeNull();
        expect(wrapper!.getAttribute("data-sidebar-item-drag"), `${density}: bot ${id} mark`).toBe("bot");
      }
    }
  });

  it("keeps the bot-to-bot chat without a mark of its own, like before", async () => {
    // the chat only draws with Settings > "Show Bot threads" on (#5239)
    localStorage.setItem("sagax.sidebarBotThreads.v1", "on");
    state = { ...state, groups: [...state.groups, person("crew", "Crew", { peopleDm: false, dm: true }) as Group] };
    await draw("icons");
    const chat = host.querySelector('[data-sidebar-group-row="crew"]');
    expect(chat).not.toBeNull();
    // the view is not a filed item: it carries no mark, in no density
    expect(markedWrapper(chat)).toBeNull();
  });

  it("leaves every other density's drawing alone: only the mark is new", async () => {
    // the divider itself is the rail's rule, scoped to data-sidebar-rail;
    // outside it nothing changes but the wrapper's attributes
    await draw("comfortable");
    const row = host.querySelector('[data-sidebar-group-row="ada"]')!;
    const wrapper = markedWrapper(row)!;
    expect(row.className).toContain("h-[54px]");
    // the mark lands on the row's own container div, the one inside the
    // wrapper roomDrag builds, exactly where a bot's mark sits
    expect(wrapper.parentElement?.className).toContain("[gap:inherit]");
  });
});