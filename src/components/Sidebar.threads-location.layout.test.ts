// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreProvider, type Bot } from "@/state/store";

// #7159: the app hides archived and closed threads by default. These #5289
// cases leave that choice off, so a swept ticket and a closed hand-off stay
// rows; the hide case turns it on.
const prefs = vi.hoisted(() => ({ show: true, location: "header" as "header" | "sidebar", botThreads: false, personWorkThreads: false, hideSettled: false }));
vi.mock("@/lib/sidebar-bot-threads", () => ({ useSidebarBotThreads: () => prefs.botThreads }));
vi.mock("@/lib/person-work-threads", () => ({ usePersonWorkThreads: () => prefs.personWorkThreads }));
vi.mock("@/lib/hide-settled-threads", () => ({ useHideSettledThreads: () => prefs.hideSettled, hideSettledThreads: { set() {} } }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/thread-preferences", async (original) => ({ ...await original<typeof import("@/lib/thread-preferences")>(),
  useShowThreads: () => prefs.show,
  useThreadsLocationChoice: () => prefs.location,
  useThreadsMode: () => ((prefs.show) ? prefs.location : "one") as "one" | "header" | "sidebar",
}));
import { BotListItem, BotThreadList } from "./Sidebar";
import { TaskPicker } from "./TaskPicker";

const bot: Bot = {
  id: "atlas", threadId: "current", name: "Atlas", title: "", description: "",
  notifications: true, color: "green", unread: false, modelSelection: { instanceId: "claude", model: "test" },
  messages: [{ id: "reply", role: "bot", kind: "text", text: "The latest reply", at: 1 }],
  projects: [{ id: "p1", name: "Research" }],
  tasks: [
    { threadId: "current", title: "Current", createdAt: 1 },
    { threadId: "older", title: "Earlier work", createdAt: 0, projectId: "p1" },
  ],
};

// The query opens the list on first render, so the static markup shows what an
// unfolded bot row holds in each mode.
const sidebar = () => renderToStaticMarkup(createElement(StoreProvider, null,
  createElement(BotListItem, { bot, density: "comfortable", query: "earl", onMenu: () => undefined })));
const header = () => renderToStaticMarkup(createElement(StoreProvider, null, createElement(TaskPicker, { bot })));

beforeEach(() => { prefs.show = true; prefs.location = "header"; prefs.botThreads = false; prefs.personWorkThreads = false; prefs.hideSettled = false; });

describe("threads location: one place at a time", () => {
  it("In the chat header: the header button is there and the sidebar lists nothing under the bot", () => {
    prefs.location = "header";
    const rail = sidebar();
    expect(rail).toContain('data-sidebar-bot-row="atlas"');
    expect(rail).not.toContain("data-sidebar-thread-row");
    expect(rail).not.toContain("data-sidebar-project");
    expect(rail).not.toContain("data-sidebar-thread-list-actions");
    expect(rail).not.toContain("Expand Atlas threads");
    expect(rail).not.toContain("Collapse Atlas threads");
    expect(header()).toContain('aria-label="All threads"');
  });

  // Settings > Conversation threads > In the sidebar: the bot folds open on
  // its threads under a chevron, and nothing about threads is in the chat
  // header (the icon there belongs to the In the chat header mode only).
  it("In the sidebar location, a bot's threads unfold under it and the header has no thread control", () => {
    prefs.location = "sidebar";
    const rail = sidebar();
    expect(rail).toContain('data-sidebar-bot-row="atlas"');
    expect(rail).toContain("data-sidebar-thread-row");
    expect(rail).toContain('data-sidebar-bot-threads-toggle="atlas"');
    expect(rail).toContain("Collapse Atlas threads");
    expect(header()).toBe("");
  });

  it("lists folders and chats straight, with no My conversations or Threads heading", () => {
    prefs.location = "sidebar";
    const html = renderToStaticMarkup(createElement(StoreProvider, null, createElement(BotThreadList, { bot, selected: true })));
    expect(html).toContain('data-sidebar-project="p1"');
    expect(html).toContain('data-sidebar-thread-row="current"');
    expect(html).not.toContain('data-sidebar-thread-row="older"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("data-sidebar-my-threads");
    expect(html).not.toContain("My conversations");
    expect(html).not.toMatch(/>Threads</);
    expect(html).not.toContain("No threads yet");
    expect(html).toContain('draggable="true"');
  });

  // #5289: a hand-off another bot opened and a thread the bot opened itself
  it("lists the threads bots opened under the bot only when Show Bot threads is on", () => {
    prefs.location = "sidebar";
    const busy: Bot = { ...bot, projects: [], tasks: [
      { threadId: "current", title: "Current", createdAt: 1 },
      { threadId: "ticket", title: "#1234 - Order script", createdAt: 2, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work", at: 2 } },
      { threadId: "self", title: "Thread Test", createdAt: 3, openedBy: { botId: "atlas", name: "Atlas", at: 3 } },
      { threadId: "run", title: "Nightly", createdAt: 4, routineRunId: "run-1" },
      { threadId: "client", title: "From a client", createdAt: 5, openedBy: { botId: "agent:acme", name: "Acme", kind: "agent", at: 5 } },
    ] };
    const list = () => renderToStaticMarkup(createElement(StoreProvider, null, createElement(BotThreadList, { bot: busy, selected: true })));
    const off = list();
    expect(off).toContain('data-sidebar-thread-row="current"');
    for (const id of ["ticket", "self", "run", "client"]) expect(off).not.toContain(`data-sidebar-thread-row="${id}"`);
    prefs.botThreads = true;
    const on = list();
    for (const id of ["current", "ticket", "self"]) expect(on).toContain(`data-sidebar-thread-row="${id}"`);
    expect(on).toContain("#1234 - Order script");
    expect(on).toContain("Thread Test");
    expect(on).toContain("opened by Nimbus");
    for (const id of ["run", "client"]) expect(on).not.toContain(`data-sidebar-thread-row="${id}"`);
  });

  // #5289 D-20261127-040: Person-work threads lists them with Show Bot threads off
  it("lists person-work threads under the bot when Person-work threads is on, with Show Bot threads off", () => {
    prefs.location = "sidebar";
    prefs.personWorkThreads = true;
    const busy: Bot = { ...bot, projects: [], tasks: [
      { threadId: "current", title: "Current", createdAt: 1 },
      { threadId: "ticket", title: "#1234 - Order script", createdAt: 2, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work", at: 2 } },
      { threadId: "self", title: "Thread Test", createdAt: 3, openedBy: { botId: "atlas", name: "Atlas", at: 3 } },
      { threadId: "run", title: "Nightly", createdAt: 4, routineRunId: "run-1" },
      { threadId: "client", title: "From a client", createdAt: 5, openedBy: { botId: "agent:acme", name: "Acme", kind: "agent", at: 5 } },
    ] };
    const on = renderToStaticMarkup(createElement(StoreProvider, null, createElement(BotThreadList, { bot: busy, selected: true })));
    for (const id of ["current", "ticket", "self"]) expect(on).toContain(`data-sidebar-thread-row="${id}"`);
    expect(on).toContain("#1234 - Order script");
    expect(on).toContain("Thread Test");
    for (const id of ["run", "client"]) expect(on).not.toContain(`data-sidebar-thread-row="${id}"`);
  });

  // #5289 review: the rows must stay (the background sweep archives a
  // finished bot thread after 30 minutes) and must never push the person's
  // own threads out of the first rows.
  it("Show Bot threads on: swept bot threads stay as rows, and the person's rows are the ones shown with it off", () => {
    prefs.location = "sidebar";
    const mine = Array.from({ length: 8 }, (_, i) => ({ threadId: `mine-${i}`, title: `Mine ${i}`, createdAt: 10 + i }));
    const tickets = Array.from({ length: 8 }, (_, i) => ({ threadId: `ticket-${i}`, title: `Ticket ${i}`, createdAt: 100 + i, archivedAt: 200 + i, autoArchived: true as const,
      openedBy: { botId: "nimbus", name: "Nimbus", kind: "work" as const, at: 100 + i } }));
    const putAway = { threadId: "put-away", title: "Put away", createdAt: 300, archivedAt: 301, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work" as const, at: 300 } };
    const busy: Bot = { ...bot, threadId: "mine-7", projects: [], tasks: [...mine, ...tickets, putAway] };
    const rowsOf = (html: string) => [...html.matchAll(/data-sidebar-thread-row="([^"]+)"/g)].map((match) => match[1]);
    const list = () => rowsOf(renderToStaticMarkup(createElement(StoreProvider, null, createElement(BotThreadList, { bot: busy, selected: true }))));
    const off = list();
    expect(off.filter((id) => id.startsWith("ticket") || id === "put-away")).toEqual([]);
    expect(off.length).toBe(6);
    prefs.botThreads = true;
    const on = list();
    // every row of the person shown with it off is still shown
    expect(on.filter((id) => id.startsWith("mine")).sort()).toEqual([...off].sort());
    // the six newest bot threads, although the sweep archived them
    expect(on.filter((id) => id.startsWith("ticket")).sort()).toEqual(["ticket-2", "ticket-3", "ticket-4", "ticket-5", "ticket-6", "ticket-7"]);
    // the one the person archived stays put away
    expect(on).not.toContain("put-away");
  });

  // #5289 review: the server marks a hand-off closed as soon as it is answered
  // and a start_thread thread closed when it finishes (closedBy). With the
  // choice on those rows stay too, alone or swept later, within their own six;
  // a thread of the person a bot closed still folds, on or off.
  it("Show Bot threads on: an answered hand-off and a finished thread stay as rows", () => {
    prefs.location = "sidebar";
    const closedBy = { botId: "nimbus", name: "Nimbus", at: 50 };
    const busy: Bot = { ...bot, projects: [], tasks: [
      { threadId: "current", title: "Current", createdAt: 1 },
      { threadId: "mine-closed", title: "Mine, closed by a bot", createdAt: 2, closedBy },
      { threadId: "ticket", title: "#1234 - Order script", createdAt: 3, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work", at: 3 }, closedBy },
      { threadId: "ticket-swept", title: "#1235 - Printer", createdAt: 4, archivedAt: 60, autoArchived: true, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work", at: 4 }, closedBy },
      { threadId: "self", title: "Thread Test", createdAt: 5, openedBy: { botId: "atlas", name: "Atlas", at: 5 }, closedBy: { botId: "atlas", name: "Atlas", at: 51 } },
      ...Array.from({ length: 7 }, (_, i) => ({ threadId: `done-${i}`, title: `Done ${i}`, createdAt: 10 + i, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work" as const, at: 10 + i }, closedBy })),
    ] };
    const rowsOf = (html: string) => [...html.matchAll(/data-sidebar-thread-row="([^"]+)"/g)].map((match) => match[1]);
    const list = () => rowsOf(renderToStaticMarkup(createElement(StoreProvider, null, createElement(BotThreadList, { bot: busy, selected: true }))));
    expect(list()).toEqual(["current"]);
    prefs.botThreads = true;
    const on = list();
    expect(on).toContain("current");
    expect(on).not.toContain("mine-closed");
    // six rows of their own, the newest first: the seven later hand-offs take
    // them here, so the older closed ones fold behind "Show all"
    expect(on.filter((id) => id !== "current").sort()).toEqual(["done-1", "done-2", "done-3", "done-4", "done-5", "done-6"]);
    busy.tasks = busy.tasks!.filter((task) => !task.threadId.startsWith("done-"));
    expect(list().sort()).toEqual(["current", "self", "ticket", "ticket-swept"]);
  });

  // #7159: with the list hiding archived and closed threads, a swept ticket
  // keeps its archive and a closed hand-off folds, even with Show Bot threads on.
  it("hides a swept ticket and a closed hand-off when archived and closed threads are hidden", () => {
    prefs.location = "sidebar";
    prefs.botThreads = true;
    prefs.hideSettled = true;
    const closedBy = { botId: "nimbus", name: "Nimbus", at: 50 };
    const busy: Bot = { ...bot, projects: [], tasks: [
      { threadId: "current", title: "Current", createdAt: 1 },
      { threadId: "ticket", title: "#1234 - Order script", createdAt: 3, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work", at: 3 }, closedBy },
      { threadId: "ticket-swept", title: "#1235 - Printer", createdAt: 4, archivedAt: 60, autoArchived: true, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work", at: 4 } },
    ] };
    const html = renderToStaticMarkup(createElement(StoreProvider, null, createElement(BotThreadList, { bot: busy, selected: true })));
    expect(html).toContain('data-sidebar-thread-row="current"');
    expect(html).not.toContain('data-sidebar-thread-row="ticket"');
    expect(html).not.toContain('data-sidebar-thread-row="ticket-swept"');
  });

  it("opens Archived from Show background and keeps a swept thread finished when the hide choice is off", () => {
    // Show background was leaving Archived checked without opening it. Hide archived and closed is off: the default list still draws the swept ticket open, and Archived classifies that same ticket from the original row.
    prefs.location = "sidebar";
    prefs.botThreads = true;
    prefs.hideSettled = false;
    const swept: Bot = { ...bot, projects: [], tasks: [
      { threadId: "current", title: "Current", createdAt: 1 },
      { threadId: "ticket-swept", title: "Printer ticket", createdAt: 4, archivedAt: 60, autoArchived: true, openedBy: { botId: "nimbus", name: "Nimbus", kind: "work", at: 4 } },
      { threadId: "client", title: "From a client", createdAt: 5, openedBy: { botId: "agent:acme", name: "Acme", kind: "agent", at: 5 } },
    ] };
    const host = document.createElement("div");
    document.body.append(host);
    const root: Root = createRoot(host);
    const openMenu = () => {
      const row = document.querySelector('[data-sidebar-thread-row="current"]') ?? document.querySelector("[data-sidebar-thread-row]");
      const group = row?.closest('[role="group"]') ?? document.querySelector('[role="group"]');
      act(() => { group?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 })); });
    };
    const clickItem = (name: string) => {
      const item = [...document.querySelectorAll<HTMLButtonElement>(`[data-menu-item="${name}"]`)].find((button) => !button.closest("[inert]"));
      act(() => { item?.click(); });
    };
    try {
      act(() => { root.render(createElement(StoreProvider, null, createElement(BotThreadList, { bot: swept, selected: true }))); });
      expect(document.querySelector('[data-sidebar-thread-row="ticket-swept"]')).not.toBeNull();
      expect(document.querySelector("[data-settled-view]")).toBeNull();
      openMenu();
      clickItem("show-background-threads");
      expect(document.querySelector("[data-background-threads]")).not.toBeNull();
      expect(document.querySelector('[data-sidebar-thread-row="client"]')).not.toBeNull();
      expect(document.querySelector("[data-settled-view]")).toBeNull();
      openMenu();
      const archived = [...document.querySelectorAll<HTMLButtonElement>('[data-menu-item="settled-view"]')].find((button) => !button.closest("[inert]"));
      expect(archived?.getAttribute("aria-checked")).toBe("false");
      act(() => { archived?.click(); });
      expect(document.querySelector("[data-background-threads]")).toBeNull();
      expect(document.querySelector("[data-settled-view]")).not.toBeNull();
      expect(document.querySelector('[data-sidebar-thread-row="ticket-swept"]')).not.toBeNull();
      expect(document.querySelector('[data-sidebar-thread-row="client"]')).toBeNull();
      expect(document.querySelector('[data-sidebar-thread-row="current"]')).toBeNull();
    } finally {
      act(() => { root.unmount(); });
      host.remove();
    }
  });

  it("With threads off neither place shows threads", () => {
    prefs.show = false;
    for (const location of ["header", "sidebar"] as const) {
      prefs.location = location;
      expect(sidebar()).not.toContain("data-sidebar-thread-row");
      expect(header()).toBe("");
    }
  });
});

it("folds loose conversations independently while keeping the current row and folder available", () => {
  prefs.location = "sidebar";
  const loose = Array.from({ length: 16 }, (_, i) => ({ threadId: "cove-" + i, title: "Cove " + i, createdAt: i, pinned: i === 1 }));
  const crowded = { ...bot, threadId: "cove-0", tasks: [...loose, { threadId: "bay", title: "Bay", createdAt: 30, projectId: "p1" }] };
  const host = document.createElement("div");
  const root = createRoot(host);
  const draw = (query = "") => act(() => {
    root.render(createElement(StoreProvider, null, createElement(BotThreadList, { bot: crowded, selected: true, query })));
  });
  const rows = () => host.querySelectorAll('[data-sidebar-thread-row^="cove-"]');
  const toggle = () => host.querySelector<HTMLButtonElement>("[data-sidebar-ungrouped-disclosure]");
  try {
    draw();
    expect(rows()).toHaveLength(10);
    expect(rows()[0]?.getAttribute("data-sidebar-thread-row")).toBe("cove-0");
    expect(rows()[1]?.getAttribute("data-sidebar-thread-row")).toBe("cove-1");
    act(() => { toggle()?.click(); });
    expect(rows()).toHaveLength(16);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    act(() => { toggle()?.click(); });
    expect(rows()).toHaveLength(10);
    expect(host.querySelector('[data-sidebar-project="p1"]')).toBeTruthy();
    const all = [...host.querySelectorAll("button")].find((button) => button.textContent === "Show all 17 threads");
    act(() => { all?.click(); });
    expect(rows()).toHaveLength(16);
    expect(toggle()).toBeNull();
    act(() => { all?.click(); });
    expect(rows()).toHaveLength(10);
    draw("Cove");
    expect(rows()).toHaveLength(16);
    expect(toggle()).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});
