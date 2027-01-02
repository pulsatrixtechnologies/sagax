// @vitest-environment happy-dom
// #7338, D-20261214-013 to 016: the tight list, the sidebar's fourth density.
// One 28px line per bot (a 20px avatar, the full name, the role beside it),
// the bot's state at the end of the line, the last message in a bubble on
// hover, the pinned bots as the first lines under a heading that folds. The
// three other densities draw exactly what they drew: none of the tight
// list's pieces appears in them, and their rows, tiles and second line stay.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, AppState, Bot } from "@/state/store";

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
const { setSidebarDensity } = await import("@/lib/sidebar-preferences");
const { TIGHT_BUBBLE_HEIGHT, tightBubblePlace, tightRowState, tightTrailHasWords, tightUnreadDotPlace } = await import("./Sidebar.tsx-parts/SidebarTightRow");
const { chooseThreadsView } = await import("@/lib/thread-preferences");
type SidebarDensity = import("@/lib/sidebar-preferences").SidebarDensity;
type Group = import("@/state/store").Group;
setLocale("en");

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, threadId: `t-${id}`, name, title: "", description: "", color: "green", notifications: true, unread: false, section: "Ops",
  modelSelection: { instanceId: "test", model: "m" },
  messages: [{ id: `m-${id}`, role: "bot", kind: "text", text: `Last words of ${name}.`, at: 1 }],
  tasks: [{ threadId: `t-${id}`, title: "General", createdAt: 1 }],
  ...extra,
} as Bot);

const room = (id: string, name: string, extra: Partial<Group> = {}): Group => ({
  id, threadId: `t-${id}`, name, memberIds: [], defaultResponder: { kind: "everyone" },
  bulletin: "", unread: false, createdAt: 1, messages: [], section: "Ops", ...extra,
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
  await act(async () => { setSidebarDensity(density); });
  const value = { state, dispatch, ...commands };
  await act(async () => { root.render(createElement(BotEditorStore, { value: value as never, children: sidebar })); });
}

const aside = () => host.querySelector<HTMLElement>("aside[data-sidebar]")!;
const row = (id: string) => host.querySelector<HTMLElement>(`[data-sidebar-bot-row="${id}"][role="button"]`)!;
const wrapper = (id: string) => row(id).parentElement!;
const trail = (id: string) => row(id).querySelector<HTMLElement>("[data-sidebar-row-trail]");
const rowIds = () => [...host.querySelectorAll<HTMLElement>('[data-sidebar-bot-row][role="button"]')].map((node) => node.dataset.sidebarBotRow);
const bubble = () => document.querySelector<HTMLElement>("[data-sidebar-row-bubble]");
const roomRow = (id: string) => host.querySelector<HTMLElement>(`[data-sidebar-group-row="${id}"]`)!;
const unreadDot = (id: string) => wrapper(id).querySelector<HTMLElement>("[data-sidebar-unread-dot]");

beforeEach(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  try { localStorage.clear(); } catch { /* none */ }
  state = {
    ...initialState, hydrated: true, selectedId: "ada", activeView: "chat",
    bots: [
      bot("nimbus", "Nimbus", { title: "Right hand", pinned: true, chiefOfStaff: true }),
      bot("pixel", "Pixel", { title: "Calendar", pinned: true }),
      bot("ada", "Ada", { title: "Writing" }),
      bot("orion", "Orion", { title: "Reminders", busy: true, activity: "working" }),
      bot("quill", "Quill", { title: "Minutes", busy: true, activity: "waiting-on-you", waitingOn: { threadId: "t-quill", messageId: "m-quill", text: "send the minutes?" } as Bot["waitingOn"] }),
      bot("rune", "Rune", { title: "Email", unread: true, tasks: [{ threadId: "t-rune", title: "General", createdAt: 1, unread: true }] as Bot["tasks"] }),
      bot("sol", "Sol", { title: "Review", waitingForTeammates: true, waitingOnTeammates: [{ botId: "ada", name: "Ada", work: "Shorten the page", threadId: "t-ada" }] }),
      bot("tide", "Tide"),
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
  // back to the defaults: threads in the chat header, hidden
  await act(async () => { setSidebarDensity("comfortable"); chooseThreadsView("header"); chooseThreadsView("hidden"); });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the tight list: one line per bot (#7338)", () => {
  it("draws every bot on one 28px line: a 20px avatar, the name, the role beside it, no second line", async () => {
    await draw("tight");
    expect(aside().dataset.sidebarDensity).toBe("tight");
    for (const id of rowIds()) {
      const line = row(id!);
      expect(line.className, id).toContain("h-7");
      expect(line.className, id).not.toContain("h-[54px]");
      const name = line.querySelector<HTMLElement>("[data-sidebar-row-name]")!;
      // the title line and nothing drawn under it: the last message is read
      // by a screen reader only, and shown in the bubble
      expect([...name.children].filter((child) => !child.classList.contains("sr-only")).length, id).toBe(1);
    }
    // the avatar's box, read where the Primary Bot's star anchors to it
    expect(row("nimbus").querySelector<HTMLElement>("[data-primary-bot]")!.style.width).toBe("20px");
    // The Primary Bot's star on that 20px avatar: 9px, 2px out of the corner.
    // The badge sets its 10px inline; the slot's important classes win over it
    // in a browser (happy-dom reads no stylesheet, so the classes are asserted).
    const slot = row("nimbus").querySelector<HTMLElement>("[data-sidebar-row-avatar]")!;
    expect(slot.querySelector('[data-testid="primary-bot-badge"]')).not.toBeNull();
    for (const part of ["!size-[9px]", "!-right-0.5", "!-bottom-0.5"]) expect(slot.className).toContain(`[&_[data-testid=primary-bot-badge]]:${part}`);
    const ada = row("ada");
    expect(ada.querySelector("[data-sidebar-bot-title]")!.textContent).toContain("Ada");
    expect(ada.querySelector("[data-bot-role-tag]")!.textContent).toBe("·Writing");
    expect(ada.querySelector(".sr-only")!.textContent).toBe("Last words of Ada.");
  });

  it("shows a bot at work by the three dots at the end of the line and the avatar's green dot", async () => {
    await draw("tight");
    expect(trail("orion")!.dataset.sidebarRowTrail).toBe("working");
    expect(trail("orion")!.querySelector(".sidebar-working-dots")).not.toBeNull();
    // the words stand in for the dots under reduced motion (styles.css)
    expect(trail("orion")!.querySelector(".sidebar-working-text")!.textContent).toBe("Working…");
    expect(row("orion").querySelector('[data-testid="working-dot"]')).not.toBeNull();
    // the role stays beside the name: dots take no words' room
    expect(row("orion").querySelector("[data-bot-role-tag]")!.textContent).toBe("·Reminders");
    // the end of the line gives way to the row's menu on hover and keyboard focus
    expect(trail("orion")!.className).toContain("group-hover:hidden");
    expect(trail("orion")!.className).toContain("group-focus-within:hidden");
  });

  it("says a bot waits on the person in words at the end of the line, where the role was", async () => {
    await draw("tight");
    expect(trail("quill")!.dataset.sidebarRowTrail).toBe("waiting");
    expect(trail("quill")!.textContent).toBe("Waiting for you…");
    expect(row("quill").querySelector("[data-bot-role-tag]")).toBeNull();
    expect(row("quill").querySelector('[data-testid="waiting-dot"]')).not.toBeNull();
    // what it waits on is read by a screen reader, and shown in the bubble
    expect(row("quill").querySelector(".sr-only[role=status]")!.textContent).toContain("send the minutes?");
  });

  it("keeps the unread dot, the selected row and the row's menu", async () => {
    await draw("tight");
    expect(wrapper("rune").querySelector("[data-sidebar-unread-dot]")).not.toBeNull();
    expect(row("rune").dataset.sidebarUnread).toBe("");
    expect(wrapper("ada").querySelector("[data-sidebar-unread-dot]")).toBeNull();
    expect(row("ada").getAttribute("aria-current")).toBe("page");
    expect(row("ada").className).toContain("bg-sidebar-selected");
    expect(row("tide").getAttribute("aria-current")).toBeNull();
    for (const id of rowIds()) expect(wrapper(id!).querySelector('button[aria-haspopup="menu"]'), id).not.toBeNull();
    // the keyboard focus ring is the app's one outline, drawn inside the row (styles.css): no second ring
    expect(row("tide").className).not.toContain("focus-visible:ring");
  });

  it("keeps the unread dot where the row's menu always shows in a narrow window's drawer, just before the menu", async () => {
    await draw("tight");
    // a tight row has no second line left to say "unread": the dot stays
    expect(unreadDot("rune")!.className).not.toContain("max-drawer:opacity-0");
    expect(unreadDot("rune")!.className).toContain("max-drawer:right-");
    // on a touch screen the dot gives way to the always-shown menu, as on hover:
    // the touch guard (touch-actions.test.ts) asks a hover-hidden mark to hide
    // on touch too, and the mockup hides it on hover
    expect(unreadDot("rune")!.className).toContain("touch:opacity-0");
    // the name keeps clear of it there, and the pointer still trades it for the menu
    expect(row("rune").querySelector<HTMLElement>("[data-sidebar-row-name]")!.className).not.toContain("max-drawer:mr-0");
    expect(unreadDot("rune")!.className).toContain("group-hover:opacity-0");
  });

  it("lists a room's threads on the same short rows as a bot's", async () => {
    await act(async () => { chooseThreadsView("sidebar"); });
    const tasks = [{ threadId: "t-crew", title: "General", createdAt: 1 }, { threadId: "t-crew-2", title: "Launch", createdAt: 2 }] as Group["tasks"];
    state = { ...state, selectedId: "crew", groups: [room("crew", "Crew", { tasks })] };
    await draw("tight");
    const toggle = roomRow("crew").parentElement!.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    if (toggle.getAttribute("aria-expanded") !== "true") await act(async () => { toggle.click(); });
    const threads = [...host.querySelectorAll<HTMLElement>('[data-sidebar-thread-row^="t-crew"]')];
    expect(threads.map((thread) => thread.dataset.sidebarThreadRow).sort()).toEqual(["t-crew", "t-crew-2"]);
    for (const thread of threads) expect(thread.className).toContain("min-h-7 py-1");
  });

  it("keeps \"Waiting on a teammate\" a way to that teammate, on hover too", async () => {
    await draw("tight");
    expect(trail("sol")!.dataset.sidebarRowTrail).toBe("teammate");
    expect(trail("sol")!.querySelector("[data-sidebar-teammate-wait]")).not.toBeNull();
    expect(trail("sol")!.className).not.toContain("group-hover:hidden");
    expect(trail("sol")!.getAttribute("aria-hidden")).toBeNull();
  });

  it("lists the pinned bots as the first lines, under a Pinned heading that folds", async () => {
    await draw("tight");
    expect(host.querySelector("[data-sidebar-tile-labels]")).toBeNull();
    const pinned = host.querySelector<HTMLElement>("[data-sidebar-pinned-rows]")!;
    expect(pinned.querySelector("[data-sidebar-section-header]")!.textContent).toContain("Pinned");
    // 8px to the first team, the space between two teams (their 2px gap and 6px inset)
    expect(pinned.className).toContain("pb-2");
    expect(rowIds().slice(0, 2)).toEqual(["nimbus", "pixel"]);
    expect(rowIds()).toEqual(["nimbus", "pixel", "ada", "orion", "quill", "rune", "sol", "tide"]);
    // the Primary Bot keeps its star, and a pinned line needs no pin glyph
    expect(row("nimbus").querySelector('[data-testid="primary-bot-badge"]')).not.toBeNull();
    expect(row("pixel").querySelector(".lucide-pin")).toBeNull();
    await act(async () => { pinned.querySelector<HTMLButtonElement>("[data-sidebar-section-header]")!.click(); });
    await draw("tight");
    expect(rowIds()).toEqual(["ada", "orion", "quill", "rune", "sol", "tide"]);
    expect(host.querySelector("[data-sidebar-pinned-rows] [data-sidebar-section-header]")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows the last message in a bubble when the pointer rests on a row, and closes it on leave", async () => {
    await draw("tight");
    vi.useFakeTimers();
    const tide = wrapper("tide");
    await act(async () => { tide.dispatchEvent(new Event("pointerenter")); });
    expect(bubble()).toBeNull();
    await act(async () => { vi.advanceTimersByTime(400); });
    expect(bubble()!.querySelector("[role=tooltip]")!.textContent).toBe("TideLast words of Tide.");
    await act(async () => { tide.dispatchEvent(new Event("pointerleave")); });
    expect(bubble()).toBeNull();
    // the next row's bubble opens at once: the pointer is reading down the list
    const ada = wrapper("ada");
    await act(async () => { ada.dispatchEvent(new Event("pointerenter")); });
    expect(bubble()!.querySelector("[role=tooltip]")!.textContent).toBe("Ada · WritingLast words of Ada.");
    expect(bubble()!.className).toContain("hover-card-warm");
    // a press (the row opens, or its menu) puts the bubble away
    await act(async () => { ada.dispatchEvent(new Event("pointerdown")); });
    expect(bubble()).toBeNull();
  });

  it("bounds the bubble of a long last message: six lines of preview, the box cut at two fifths of the window", async () => {
    const long = `${"A long report on everything that happened today. ".repeat(12)}Done.`;
    state = { ...state, bots: state.bots.map((one) => one.id === "tide" ? { ...one, messages: [{ id: "m-long", role: "bot", kind: "text", text: long, at: 2 }] } as Bot : one) };
    await draw("tight");
    vi.useFakeTimers();
    await act(async () => { wrapper("tide").dispatchEvent(new Event("pointerenter")); });
    await act(async () => { vi.advanceTimersByTime(400); });
    // Unbounded, five paragraphs of preview made a 230x427 bubble in a 720px
    // window that covered the pinned lines, the team and the foot.
    const tip = bubble()!.querySelector<HTMLElement>("[role=tooltip]")!;
    expect(tip.textContent).toContain("Done.");
    expect(tip.className).toContain("max-h-[min(40vh,320px)]");
    expect(tip.className).toContain("overflow-hidden");
    expect(tip.querySelector<HTMLElement>("[dir=auto]")!.className).toContain("line-clamp-6");
  });

  it("tells in the bubble what a busy bot does: working, or what it waits on", async () => {
    await draw("tight");
    vi.useFakeTimers();
    for (const [id, text] of [["orion", "Orion · RemindersWorking…"], ["quill", "Quill · MinutesWaiting for you: send the minutes?"]] as const) {
      await act(async () => { wrapper(id).dispatchEvent(new Event("pointerenter")); });
      await act(async () => { vi.advanceTimersByTime(400); });
      expect(bubble()!.querySelector("[role=tooltip]")!.textContent, id).toBe(text);
      await act(async () => { wrapper(id).dispatchEvent(new Event("pointerleave")); });
      await act(async () => { vi.advanceTimersByTime(1000); });
    }
  });

  it("moves a room's last message to the bubble too", async () => {
    state = { ...state, groups: [room("crew", "Crew", { messages: [{ id: "g1", role: "bot", kind: "text", text: "Ship it on Friday.", at: 2 }] as Group["messages"] })] };
    await draw("tight");
    expect(roomRow("crew").className).toContain("h-7");
    // one line: the room's name, nothing drawn under it
    expect(roomRow("crew").querySelector<HTMLElement>("[data-sidebar-row-name]")!.children.length).toBe(1);
    vi.useFakeTimers();
    // after the bots' bubbles above: this one may open at once (the list is being read) or after the rest
    await act(async () => { roomRow("crew").parentElement!.dispatchEvent(new Event("pointerenter")); });
    await act(async () => { vi.advanceTimersByTime(400); });
    expect(bubble()!.querySelector("[role=tooltip]")!.textContent).toBe("CrewShip it on Friday.");
  });
});

describe("the tight list's rules", () => {
  it("reports one state per row, the most pressing first, and none in another density", () => {
    const idle = { deleting: false, working: false, waiting: false, teammate: false, queued: false };
    expect(tightRowState(true, idle)).toBeNull();
    expect(tightRowState(true, { ...idle, queued: true })).toBe("queued");
    expect(tightRowState(true, { ...idle, queued: true, teammate: true })).toBe("teammate");
    expect(tightRowState(true, { ...idle, teammate: true, waiting: true })).toBe("waiting");
    expect(tightRowState(true, { ...idle, waiting: true, working: true })).toBe("working");
    expect(tightRowState(true, { ...idle, working: true, deleting: true })).toBe("deleting");
    expect(tightRowState(false, { deleting: true, working: true, waiting: true, teammate: true, queued: true })).toBeNull();
  });

  it("lets words at the end of the line take the role's place, never the dots", () => {
    expect(tightTrailHasWords(null)).toBe(false);
    expect(tightTrailHasWords("working")).toBe(false);
    for (const state of ["waiting", "teammate", "queued", "deleting"] as const) expect(tightTrailHasWords(state)).toBe(true);
  });

  it("seats the unread dot before the row's actions where they always show: the menu, or New thread and the menu", () => {
    // Only the narrow window keeps the dot, left of the menu; on touch it gives
    // way to the menu like on hover (touch-actions.test.ts, the mockup's hover).
    expect(tightUnreadDotPlace(false)).toBe("max-drawer:right-9");
    expect(tightUnreadDotPlace(true)).toBe("max-drawer:right-[64px]");
  });

  it("places the bubble under the row, inside the window, and above a row at the window's bottom", () => {
    const viewport = { width: 1280, height: 720 };
    expect(tightBubblePlace({ left: 12, top: 300, bottom: 328 }, viewport)).toEqual({ left: 120, top: 332, side: "below" });
    expect(tightBubblePlace({ left: 12, top: 680, bottom: 708 }, viewport)).toEqual({ left: 120, bottom: 44, side: "above" });
    // a row with less than a six-line bubble's height under it: above, so the
    // bubble never runs past the window or over the foot
    expect(TIGHT_BUBBLE_HEIGHT).toBe(128);
    expect(tightBubblePlace({ left: 12, top: 592, bottom: 620 }, viewport)).toEqual({ left: 120, bottom: 132, side: "above" });
    expect(tightBubblePlace({ left: 12, top: 564, bottom: 592 }, viewport).side).toBe("below");
    // a phone drawer: the bubble never leaves the window
    expect(tightBubblePlace({ left: 12, top: 300, bottom: 328 }, { width: 300, height: 640 }).left).toBe(62);
  });
});

describe("nothing changes in the three other densities (D-20261214-015)", () => {
  it.each(["comfortable", "compact", "icons"] as const)("%s draws none of the tight list's pieces", async (density) => {
    await draw(density);
    expect(aside().dataset.sidebarDensity).toBe(density);
    expect(host.querySelector("[data-sidebar-row-trail]")).toBeNull();
    expect(host.querySelector("[data-sidebar-pinned-rows]")).toBeNull();
    expect(host.querySelector("[data-sidebar-row-bubble-seat]")).toBeNull();
    for (const id of rowIds()) expect(row(id!).className, id).not.toContain("h-7");
    // the pinned bots stay tiles above the list, out of its rows
    expect(rowIds()).toEqual(["ada", "orion", "quill", "rune", "sol", "tide"]);
    vi.useFakeTimers();
    await act(async () => { wrapper("tide").dispatchEvent(new Event("pointerenter")); });
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(bubble()).toBeNull();
  });

  it("comfortable keeps its 54px rows, its 60px pinned tiles and the last message under the name", async () => {
    await draw("comfortable");
    expect(row("ada").className).toContain("h-[54px] gap-2.5 rounded-[12px] py-2 pl-2 pr-2");
    expect(host.querySelectorAll("[data-sidebar-tile-labels]").length).toBe(2);
    const name = row("ada").querySelector<HTMLElement>("[data-sidebar-row-name]")!;
    expect(name.children.length).toBe(2);
    expect(name.children[1]!.textContent).toBe("Last words of Ada.");
    expect(row("quill").querySelector("[data-bot-role-tag]")!.textContent).toBe("·Minutes");
    expect(row("quill").textContent).toContain("Waiting for you: send the minutes?");
    expect(row("orion").querySelector("[data-sidebar-working] .sidebar-working-dots")).not.toBeNull();
    // the unread dot gives way where the row's menu always shows, as before
    expect(unreadDot("rune")!.className).toContain("max-drawer:opacity-0 touch:opacity-0");
    expect(row("rune").querySelector<HTMLElement>("[data-sidebar-row-name]")!.className).toContain("max-drawer:mr-0 touch:mr-0");
  });

  it("compact keeps its rows, its tiles and a busy bot's line under the name", async () => {
    await draw("compact");
    expect(row("ada").className).toContain("gap-2 rounded-lg py-1.5 pl-2 pr-9");
    expect(row("nimbus")).toBeNull();
    expect(host.querySelectorAll("[data-sidebar-tile-labels]").length).toBe(2);
    // compact rows are quiet: an idle bot is its name, a busy one keeps its line
    expect(row("ada").querySelector<HTMLElement>("[data-sidebar-row-name]")!.children.length).toBe(1);
    const quill = row("quill").querySelector<HTMLElement>("[data-sidebar-row-name]")!;
    expect(quill.children.length).toBe(2);
    expect(quill.children[1]!.textContent).toBe("Waiting for you: send the minutes?");
    expect(row("quill").querySelector("[data-bot-role-tag]")!.textContent).toBe("·Minutes");
  });

  it("the avatars rail keeps its 54px squares and names its rows", async () => {
    await draw("icons");
    expect(row("ada").className).toContain("mx-auto h-[54px] w-[54px] shrink-0 justify-center rounded-[12px] p-[9px]");
    expect(row("quill").getAttribute("aria-label")).toContain("Quill");
    expect(wrapper("ada").querySelector('button[aria-haspopup="menu"]')).toBeNull();
  });
});

it("keeps unrelated row wrappers idle when one bot changes status", async () => {
  await draw("tight");
  const reads = vi.spyOn(await import("./unread-notice"), "useBotUnread");
  try {
    state = { ...state, bots: state.bots.map((entry) => entry.id === "tide" ? { ...entry, busy: true } : entry) };
    await draw("tight");
    const ids = reads.mock.calls.map(([entry]) => entry.id);
    expect(ids).toContain("tide");
    expect(ids).not.toContain("ada");
  } finally {
    reads.mockRestore();
  }
});
