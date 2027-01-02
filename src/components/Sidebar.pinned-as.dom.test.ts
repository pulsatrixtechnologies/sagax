// @vitest-environment happy-dom
// Interface layouts, lot D6 (M-20261217-036, #8351): the bots sidebar's
// pinned bots by the layout's `pinnedAs`. `rows` (the grok layout, as the
// reference app draws it): the Primary Bot keeps its tile, the other pinned bots are
// rows under the Pinned heading, as the tight list draws them. `grid` (every
// other layout, Sagax first): every pinned bot a tile, as today.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot } from "@/state/store";

vi.mock("./VirtualRow", async (original) => {
  const actual = await original<typeof import("./VirtualRow")>();
  return { ...actual, VirtualRow: vi.fn(actual.VirtualRow) };
});

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { projectsSwitch } = await import("@/lib/project-view");
const { defaultUiLayout, setUiLayout } = await import("@/lib/ui-layout/preference");
const { hideInZone, restoreInZone } = await import("@/lib/ui-layout/draft");
const { AppSidebar } = await import("./AppSidebar");
const { BotEditorStore, initialState, reducer } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { setSidebarDensity } = await import("@/lib/sidebar-preferences");
const { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUTS, interfaceLayoutChoice } = await import("@/lib/interface-layout");
setLocale("en");

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false, section: "Ops",
  modelSelection: { instanceId: "test", model: "m" },
  messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: `Last words of ${name}.`, at: 1 }],
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
  ...extra,
} as Bot);

let state: AppState;
let root: Root;
let host: HTMLDivElement;
const sidebar = createElement(AppSidebar, { drawerOpen: false, onDrawerOpenChange: () => {}, composeOpen: false, onCompose: () => {} });
const commands = { flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function dispatch(action: Action) {
  try { state = reducer(state, action); } catch { /* an action the test store does not hold */ }
}
async function draw() {
  const value = { state, dispatch, ...commands };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: sidebar })); });
}

const tiles = () => [...host.querySelectorAll<HTMLElement>("[data-sidebar-tile-labels]")].map((labels) => labels.textContent);
const pinnedRows = () => host.querySelector<HTMLElement>("[data-sidebar-pinned-rows]");
const pinnedRowIds = () => [...(pinnedRows()?.querySelectorAll<HTMLElement>('[data-sidebar-bot-row][role="button"]') ?? [])].map((node) => node.dataset.sidebarBotRow);

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  try { localStorage.clear(); } catch { /* none */ }
  setSidebarDensity("comfortable");
  state = {
    ...initialState, hydrated: true, selectedId: "ada", activeView: "chat",
    bots: [
      bot("nimbus", "Nimbus", { title: "Right hand", pinned: true, chiefOfStaff: true }),
      bot("pixel", "Pixel", { title: "Calendar", pinned: true }),
      bot("quill", "Quill", { title: "Minutes", pinned: true }),
      bot("ada", "Ada", { title: "Writing" }),
    ],
    groups: [], sections: ["Ops"],
  } as AppState;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  interfaceLayoutChoice.set("sagax");
  setSidebarDensity("comfortable");
  vi.unstubAllGlobals();
});

it.each(["pinned", "primary", "unread", "claude"])("skips unchanged %s rows when another bot changes", async (kind) => {
  const { VirtualRow } = await import("./VirtualRow");
  const { primaryBotStyle } = await import("@/lib/primary-bot-style");
  const id = kind === "primary" ? "nimbus" : "pixel";
  const renders = () => vi.mocked(VirtualRow).mock.calls.filter(([props]) => props.rowKey?.endsWith(`:${id}`)).length;
  interfaceLayoutChoice.set(kind === "claude" ? "claude" : "grok");
  primaryBotStyle.set("row");
  try {
    state = { ...state, bots: state.bots.map(b => b.id === id ? { ...b, tasks: b.tasks?.map(task => ({ ...task, unread: true })) } : b) };
    await draw();
    if (kind === "unread") await act(async () => host.querySelector<HTMLButtonElement>("[data-sidebar-unread-filter]")!.click());
    expect(host.querySelector(`[data-sidebar-bot-row="${id}"]`)).toBeTruthy();
    const before = renders();
    expect(before).toBeGreaterThan(0);
    state = { ...state, bots: state.bots.map(b => b.id === "ada" ? { ...b, name: "Ada II" } : b) };
    await draw();
    expect(renders() - before).toBe(0);
  } finally {
    await act(async () => primaryBotStyle.set("tile"));
  }
});

describe("pinned bots by the layout's pinnedAs", () => {
  it("rows: the Primary Bot keeps its tile, the other pinned bots are rows under Pinned", async () => {
    interfaceLayoutChoice.set("grok");
    await draw();
    expect(tiles()).toEqual(["NimbusRight hand"]);
    expect(pinnedRows()!.querySelector("[data-sidebar-section-header]")!.textContent).toContain("Pinned");
    expect(pinnedRowIds()).toEqual(["pixel", "quill"]);
  });

  it("rows with no Primary Bot pinned: every pinned bot is a row, no tile", async () => {
    interfaceLayoutChoice.set("grok");
    state = { ...state, bots: state.bots.map((entry) => ({ ...entry, chiefOfStaff: false })) };
    await draw();
    expect(tiles()).toEqual([]);
    expect(pinnedRowIds()).toEqual(["nimbus", "pixel", "quill"]);
  });

  it("the rail (icons) keeps its column of pinned pictures under every layout", async () => {
    interfaceLayoutChoice.set("grok");
    setSidebarDensity("icons");
    await draw();
    expect(pinnedRows()).toBeNull();
  });

  it("grid: every pinned bot a tile, as today", async () => {
    // `pinnedAs` is the bots sidebar's: the Dots layout's left is its rail and its list (lot D5a) and the Claude layout's is its places column (lot D3a), where Pinned lists the bots as rows; neither draws that sidebar
    for (const id of INTERFACE_LAYOUT_IDS.filter((layout) => INTERFACE_LAYOUTS[layout].pinnedAs === "grid" && INTERFACE_LAYOUTS[layout].left !== "rail" && INTERFACE_LAYOUTS[layout].left !== "places")) {
      interfaceLayoutChoice.set(id);
      await draw();
      expect(tiles(), id).toEqual(["NimbusRight hand", "PixelCalendar", "QuillMinutes"]);
      expect(pinnedRows(), id).toBeNull();
    }
  });
});

it("honours Projects visibility and order in every sidebar layout", async () => {
  projectsSwitch.set("on");
  const hidden = hideInZone(defaultUiLayout(), "sidebar", "projects");
  const selector = '[data-sidebar-projects], [data-sidebar-place="projects"]';
  try {
    for (const layout of INTERFACE_LAYOUT_IDS) {
      await act(async () => {
        interfaceLayoutChoice.set(layout);
        setUiLayout(hidden);
      });
      await draw();
      expect(host.querySelector(selector), layout).toBeNull();
      await act(async () => setUiLayout(restoreInZone(hidden, "sidebar", "projects", 0)));
      const project = host.querySelector(selector);
      const neighbour = host.querySelector('[data-ui-movable="pinnedTiles"], [data-ui-movable="library"]');
      expect(project, layout).toBeTruthy();
      expect(project!.compareDocumentPosition(neighbour!) & Node.DOCUMENT_POSITION_FOLLOWING, layout).toBeTruthy();
    }
  } finally {
    await act(async () => {
      projectsSwitch.set("off");
      setUiLayout(defaultUiLayout());
    });
  }
});

it("keeps pinned tiles and Projects outside the team gap and destinations in one stack", async () => {
  try {
    for (const layout of INTERFACE_LAYOUT_IDS) {
      for (const enabled of ["off", "on"] as const) {
        await act(async () => {
          interfaceLayoutChoice.set(layout);
          projectsSwitch.set(enabled);
        });
        await draw();
        const place = host.querySelector('[data-sidebar-place="library"]');
        if (place) {
          if (enabled === "on") expect(place.closest(".gap-0\\.5")?.querySelector('[data-sidebar-place="projects"]'), layout).toBeTruthy();
          continue;
        }
        const stack = host.querySelector("[data-sidebar-section-id]")!.parentElement!;
        expect(stack.parentElement, layout).toBe(host.querySelector('[data-ui-movable="pinnedTiles"]')!.parentElement);
        if (enabled === "on") expect(stack.contains(host.querySelector("[data-sidebar-projects]")), layout).toBe(false);
      }
    }
  } finally {
    await act(async () => projectsSwitch.set("off"));
  }
});

it("moves a project wait from its row to the folded count and back to the bot when hidden", async () => {
  interfaceLayoutChoice.set("sagax");
  projectsSwitch.set("on");
  const owner = state.bots.find(item => item.id === "ada")!;
  const project = { id: "draft", name: "Draft", project: { updatedAt: 5 } };
  owner.projects = [project];
  owner.tasks = [{ threadId: owner.threadId, title: "Draft", createdAt: 5, projectId: "draft", activity: "waiting-on-you" }];
  owner.activity = "waiting-on-you";
  const botRow = () => host.querySelector('[data-sidebar-bot-row="ada"]')!;
  try {
    await draw();
    expect(host.querySelectorAll('[data-sidebar-project-row] [title="Needs you"]')).toHaveLength(1);
    expect(botRow().textContent).not.toContain("Waiting for you");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-sidebar-projects] [data-sidebar-section-header]")!.click());
    expect(host.querySelector("[data-sidebar-projects] .sr-only")?.textContent).toBe("1 waiting for you");
    expect(botRow().textContent).not.toContain("Waiting for you");
    const mixed = { ...owner, tasks: [...owner.tasks!, { threadId: "general", title: "General", createdAt: 6, activity: "waiting-on-you" as const }] };
    state = { ...state, bots: state.bots.map(item => item === owner ? mixed : item) };
    await draw();
    expect(botRow().textContent).toContain("Waiting for you");
    state = { ...state, bots: state.bots.map(item => item === mixed ? owner : item) };
    await draw();
    expect(botRow().textContent).not.toContain("Waiting for you");
    await act(async () => setUiLayout(hideInZone(defaultUiLayout(), "sidebar", "projects")));
    expect(botRow().textContent).toContain("Waiting for you");
  } finally {
    await act(async () => {
      projectsSwitch.set("off");
      setUiLayout(defaultUiLayout());
    });
  }
});

describe.each(INTERFACE_LAYOUT_IDS)("Unread in %s", (layout) => {
  it("filters to unread rows, resets on the last read and honours customization", async () => {
    interfaceLayoutChoice.set(layout);
    const initial = state.bots;
    const mark = (ids: string[]) => {
      state = { ...state, bots: initial.map(bot => ({
        ...bot, tasks: bot.tasks?.map(task => ({ ...task, unread: ids.includes(bot.id) })),
      })) };
    };
    const filter = () => host.querySelector<HTMLButtonElement>("[data-sidebar-unread-filter]");
    const rows = () => [...host.querySelectorAll<HTMLElement>("[data-sidebar-bot-row]")].map(row => row.dataset.sidebarBotRow);
    mark(["pixel", "ada"]);
    await draw();
    expect(filter()?.textContent).toContain("Unread");
    await act(async () => filter()!.click());
    expect(rows().sort()).toEqual(["ada", "pixel"]);
    mark(["pixel"]);
    await draw();
    expect(rows()).toEqual(["pixel"]);
    mark([]);
    await draw();
    expect(filter()).toBeNull();
    mark(["pixel"]);
    await draw();
    expect(filter()?.getAttribute("aria-pressed")).toBe("false");
    const hidden = hideInZone(defaultUiLayout(), "sidebar", "unreadFilter");
    try {
      await act(async () => setUiLayout(hidden));
      expect(filter()).toBeNull();
      await act(async () => setUiLayout(restoreInZone(hidden, "sidebar", "unreadFilter", 0)));
      const pins = host.querySelector('[data-ui-movable="pinnedTiles"], [data-ui-movable="placesPinned"]');
      expect(filter()!.compareDocumentPosition(pins!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally {
      await act(async () => setUiLayout(defaultUiLayout()));
    }
  });
});
