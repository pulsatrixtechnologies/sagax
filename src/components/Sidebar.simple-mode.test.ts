import { Children, createElement, isValidElement, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, Group } from "@/state/store";
import type { SidebarDensity } from "@/lib/sidebar-preferences";

const fixture = vi.hoisted(() => ({ showThreads: true, state: {} as Partial<AppState>, dispatch: vi.fn() }));
vi.mock("@/lib/thread-preferences", () => ({ useShowThreads: () => fixture.showThreads, useThreadsLocationChoice: () => "header", useThreadsMode: () => ((fixture.showThreads) ? "header" : "one") as "one" | "header" | "sidebar" }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("react-dom", () => ({ createPortal: (node: ReactNode) => node, flushSync: (fn: () => void) => fn() }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, ...fixture.state }, dispatch: fixture.dispatch }) };
});

import { mascotFitBox } from "./Avatar";
import { BotContextMenu, BotListItem, GroupListItem } from "./Sidebar";
import { sidebarBotActivityTasks } from "./SidebarBotActivity";

const bot: Bot = {
  id: "atlas", threadId: "last-selected", name: "Atlas", title: "", description: "",
  notifications: true, color: "green", unread: true,
  modelSelection: { instanceId: "fake", model: "test" }, messages: [],
  projects: [{ id: "private-folder", name: "Quiet folder" }],
  // Threads hidden (the single stream): "idle-history" and "last-selected"
  // are its topics, the newest last; the jobs the bot opened stay apart and
  // never get a row under the bot.
  tasks: [
    { threadId: "last-selected", title: "Last selected conversation", createdAt: 1 },
    { threadId: "idle-history", title: "Idle history", createdAt: 0, projectId: "private-folder" },
    { threadId: "approval", title: "Review permission", createdAt: 3, busy: false, activity: "waiting-on-you", projectId: "private-folder", openedBy: { botId: "atlas", name: "Atlas", at: 3 } },
    { threadId: "working", title: "Running job", createdAt: 4, busy: true, activity: "working", openedBy: { botId: "atlas", name: "Atlas", at: 4 } },
    { threadId: "queued", title: "Next job", createdAt: 5, openedBy: { botId: "atlas", name: "Atlas", at: 5 } },
    { threadId: "unread", title: "Finished reply", createdAt: 6, unread: true, openedBy: { botId: "atlas", name: "Atlas", at: 6 } },
  ],
};
// Opening a bot by hand or by name shows what it opens to: no automatic
// fresh topic drawn over it (#763, src/lib/fresh-topic.ts); a New chat the
// person asked for stays (2026-11-02).
const cleared = { type: "freshTopic", botId: "atlas", threadId: null, keepAsked: true };
const densities: SidebarDensity[] = ["comfortable", "compact", "icons"];
const rowProps = (density: SidebarDensity) => ({ bot, density, onMenu: vi.fn() });

type ElementProps = { children?: ReactNode; onClick?: (event: MouseEvent) => void; onKeyDown?: (event: KeyboardEvent) => void; [key: string]: unknown };
function findElement(tree: ReactNode, attribute: string, value: string): ReactElement<ElementProps> | undefined {
  for (const child of Children.toArray(tree)) {
    if (!isValidElement<ElementProps>(child)) continue;
    if (child.props[attribute] === value) return child;
    const found = findElement(child.props.children, attribute, value);
    if (found) return found;
  }
}

beforeEach(() => {
  fixture.showThreads = true;
  fixture.state = { bots: [bot], selectedId: "other-bot", activeView: "chat", pendingQueued: { queued: [{ queueId: "q", text: "next" }] } };
  fixture.dispatch.mockClear();
  vi.stubGlobal("window", { innerWidth: 1024, innerHeight: 768 });
  vi.stubGlobal("document", { body: {} });
  vi.stubGlobal("HTMLInputElement", class {});
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("bot-first sidebar", () => {
  it.each([
    // The reference design's comfortable row in the owner's configuration
    // (#4093): a 36px portrait 10px from the text, 54px tall, 8px padding,
    // 12px corners; its rail: a 54px square, 9px around the portrait
    { enabled: true, density: "comfortable", size: 36, spacing: ["h-[54px]", "gap-2.5", "py-2", "pl-2", "rounded-[12px]"] },
    { enabled: true, density: "compact", size: 28, spacing: ["gap-2", "py-1.5", "pl-2"] },
    { enabled: true, density: "icons", size: 36, spacing: ["h-[54px]", "w-[54px]", "justify-center", "p-[9px]", "rounded-[12px]"] },
    { enabled: false, density: "comfortable", size: 36, spacing: ["h-[54px]", "gap-2.5", "py-2", "pl-2", "rounded-[12px]"] },
    { enabled: false, density: "compact", size: 28, spacing: ["gap-2", "py-1.5", "pl-2"] },
    { enabled: false, density: "icons", size: 36, spacing: ["h-[54px]", "w-[54px]", "justify-center", "p-[9px]", "rounded-[12px]"] },
  ] as const)("sizes bot portraits and row spacing in $density density with threads $enabled", ({ enabled, density, size, spacing }) => {
    fixture.showThreads = enabled;
    for (const avatar of [{}, { avatarUrl: "/api/attachments/portrait.png", avatarCrop: "circle" as const }]) {
      let tree: ReactNode;
      function Capture() { tree = BotListItem({ ...rowProps(density), bot: { ...bot, ...avatar } }); return tree; }
      const markup = renderToStaticMarkup(createElement(Capture));
      const row = findElement(tree, "data-sidebar-bot-row", bot.id)!;
      expect(String(row.props.className).split(" ")).toEqual(expect.arrayContaining([...spacing]));
      // the portrait's box keeps the density's size
      expect(markup).toContain(`style="width:${size}px;height:${size}px"`);
      // inside it, the one size rule (M-20261129-041, shared/mascot-ink.ts) lays
      // the owl and the picture out so their silhouette is the shape's: the image
      // and the owl's svg carry that size as attributes
      const drawn = mascotFitBox({ ...bot, ...avatar }, size, true).size;
      expect(drawn).not.toBe(size);
      expect(markup).toContain(`width="${drawn}" height="${drawn}"`);
    }
  });

  for (const enabled of [true, false]) {
    it.each(densities)(`opens the last selected conversation on mouse or keyboard, %s density, threads ${enabled ? "on" : "off"}`, (density) => {
      fixture.showThreads = enabled;
      let tree: ReactNode;
      function Capture() { tree = BotListItem(rowProps(density)); return tree; }
      renderToStaticMarkup(createElement(Capture));
      const row = findElement(tree, "data-sidebar-bot-row", bot.id)!;
      row.props.onClick!({ type: "click", target: {} } as MouseEvent);
      // Opening the bot by hand shows the topic it opens to: no fresh topic
      // is drawn over it (#763: the draft is cleared, src/lib/fresh-topic.ts).
      const opened = [[{ type: "select", id: bot.id }], [cleared]];
      expect(fixture.dispatch.mock.calls).toEqual(opened);
      // Nobody has written here yet, so the selection is the bot's main
      // thread too: opening it must not create or switch a task.
      expect(bot.threadId).toBe("last-selected");
      for (const key of ["Enter", " "]) {
        fixture.dispatch.mockClear();
        const preventDefault = vi.fn();
        row.props.onKeyDown!({ key, preventDefault } as unknown as KeyboardEvent);
        expect(preventDefault).toHaveBeenCalledOnce();
        expect(fixture.dispatch.mock.calls).toEqual(opened);
      }
    });
  }

  it.each(densities)("stays in a New topic it is on, %s density, threads off", (density) => {
    const trapped: Bot = { ...bot, threadId: "extra", tasks: [
      { threadId: "main", title: "Main", createdAt: 1, updatedAt: 50 },
      { threadId: "extra", title: "Untitled", createdAt: 60, updatedAt: 60 },
    ] };
    for (const enabled of [false, true]) {
      fixture.showThreads = enabled;
      fixture.dispatch.mockClear();
      let tree: ReactNode;
      function Capture() { tree = BotListItem({ ...rowProps(density), bot: trapped }); return tree; }
      renderToStaticMarkup(createElement(Capture));
      findElement(tree, "data-sidebar-bot-row", bot.id)!.props.onClick!({ type: "click", target: {} } as MouseEvent);
      // The single stream keeps a New topic it is on: the topic before is
      // drawn above it, so nothing is stranded.
      expect(fixture.dispatch.mock.calls).toEqual([[{ type: "select", id: bot.id }], [cleared]]);
    }
  });

  it.each(densities)("opens the bot's own conversation when threads are hidden, %s density", (density) => {
    // Threads were on once: this window sits on the topic the person last
    // wrote in, which is the bot's conversation (the main thread,
    // server/threads/main-thread.ts; one conversation per bot since #1586). With the
    // tree hidden the row opens that conversation as it is, no switch to an
    // older selection, and no fresh topic over it (#763).
    const used = { ...bot, threadId: "idle-history", mainThreadId: "idle-history" };
    for (const enabled of [false, true]) {
      fixture.showThreads = enabled;
      const opened = [[{ type: "select", id: bot.id }], [cleared]];
      let tree: ReactNode;
      function Capture() { tree = BotListItem({ ...rowProps(density), bot: used }); return tree; }
      renderToStaticMarkup(createElement(Capture));
      const row = findElement(tree, "data-sidebar-bot-row", bot.id)!;
      fixture.dispatch.mockClear();
      row.props.onClick!({ type: "click", target: {} } as MouseEvent);
      expect(fixture.dispatch.mock.calls).toEqual(opened);
      fixture.dispatch.mockClear();
      row.props.onKeyDown!({ key: "Enter", preventDefault: vi.fn() } as unknown as KeyboardEvent);
      expect(fixture.dispatch.mock.calls).toEqual(opened);
    }
  });

  it.each(densities)("lists nothing under the bot with threads on in %s density", (density) => {
    fixture.state.selectedId = bot.id;
    const markup = renderToStaticMarkup(createElement(BotListItem, rowProps(density)));
    // no thread rows, folders, activity rows, "My conversations" heading, or toggle
    expect(markup).not.toContain("data-sidebar-thread-row");
    expect(markup).not.toContain("data-sidebar-folder-row");
    expect(markup).not.toContain("data-sidebar-activity-row");
    expect(markup).not.toContain("data-sidebar-bot-activity");
    expect(markup).not.toContain("data-sidebar-my-threads");
    expect(markup).not.toContain("My conversations");
    expect(markup).not.toContain("Idle history");
    expect(markup).not.toContain("Quiet folder");
    expect(markup).not.toContain("Atlas threads");
    // the row itself still says a sibling waits, and that something is unread
    expect(markup).toContain('data-testid="waiting-dot"');
    if (density !== "icons") {
      expect(markup).toContain('aria-current="page"');
      // the job's unread reply has no line of its own: it is the row's dot
      expect(markup).toMatch(/sr-only[^>]*>Unread threads</);
      // New thread beside the bot's "..." (owner, 2026-10-15)
      expect(markup).toContain('aria-label="New thread"');
    }
  });

  it.each(["comfortable", "compact"] as const)("starts a thread from the row's New thread button, %s density", (density) => {
    let tree: ReactNode;
    function Capture() { tree = BotListItem(rowProps(density)); return tree; }
    renderToStaticMarkup(createElement(Capture));
    const button = findElement(tree, "data-sidebar-bot-new-thread", bot.id)!;
    expect(button.props["aria-label"]).toBe("New thread");
    // revealed on hover and keyboard focus, always visible on touch screens
    expect(String(button.props.className)).toContain("group-focus-within:opacity-100");
    expect(String(button.props.className)).toContain("touch:opacity-70");
    fixture.dispatch.mockClear();
    button.props.onClick!({} as MouseEvent);
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "newTask", botId: bot.id });
  });

  it.each(densities)("hides every thread under the bot but keeps its attention on the row in %s density", (density) => {
    fixture.showThreads = false;
    const markup = renderToStaticMarkup(createElement(BotListItem, rowProps(density)));
    expect(markup).not.toContain("data-sidebar-thread-row");
    expect(markup).not.toContain("data-sidebar-folder-row");
    expect(markup).not.toContain("Idle history");
    expect(markup).not.toContain("Quiet folder");
    expect(markup).not.toContain("New thread");
    expect(markup).not.toContain("New folder");
    expect(markup).not.toContain("Expand Atlas threads");
    // one conversation per bot: no thread is a line of its own, whatever it is
    expect(markup).not.toContain("data-sidebar-activity-row");
    expect(markup).not.toContain("data-sidebar-bot-activity");
    expect(markup).not.toContain("data-sidebar-unread-thread");
    for (const title of ["Review permission", "Running job", "Next job", "Finished reply"]) expect(markup).not.toContain(title);
    // the row itself still says a sibling waits
    expect(markup).toContain('data-testid="waiting-dot"');
  });

  it("offers New thread first in the bot context menu with threads on, and no folder creation", () => {
    const onClose = vi.fn();
    const render = () => {
      let tree: ReactNode;
      function Capture() {
        tree = BotContextMenu({
          menu: { botId: bot.id, x: 0, y: 0 }, onClose, onArchive: vi.fn(), onDelete: vi.fn(), onMoveToSection: vi.fn(), onRename: vi.fn(),
        });
        return tree;
      }
      return { html: renderToStaticMarkup(createElement(Capture)), tree: () => tree };
    };
    for (const shown of [true, false]) {
      fixture.showThreads = shown;
      const main = render();
      expect(main.html).toContain("Rename the bot");
      expect(main.html).toContain(">Move to<");
      expect(main.html).toContain("Hide from sidebar");
      const ids = [...main.html.matchAll(/data-menu-item="([\w-]+)"/g)].map((match) => match[1]);
      if (shown) {
        // the first entry, at the first level (owner, 2026-10-15)
        expect(ids[0]).toBe("new-thread");
        expect(main.html).toContain(">New thread<");
        fixture.dispatch.mockClear();
        findElement(main.tree(), "data-menu-item", "new-thread")!.props.onClick!({} as MouseEvent);
        expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "newTask", botId: bot.id });
        expect(onClose).toHaveBeenCalled();
      } else {
        expect(main.html).not.toContain("New thread");
      }
      expect(main.html.split("New thread").length).toBeLessThanOrEqual(2);
      expect(main.html).not.toContain("New folder");
    }
  });

  it("Edit bot on the remote client's menu opens the panel without naming a section", () => {
    vi.stubGlobal("window", { innerWidth: 1024, innerHeight: 768, ogb: { remoteClient: { active: true } } });
    let tree: ReactNode;
    // call the menu inside a render so its hooks run and the returned tree
    // carries the items' handlers
    function Capture() {
      tree = BotContextMenu({ menu: { botId: bot.id, x: 0, y: 0 }, onClose: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn(), onMoveToSection: vi.fn(), onRename: vi.fn() });
      return tree;
    }
    const editProfile = () => {
      const items: ReactElement<ElementProps>[] = [];
      const walk = (node: ReactNode) => {
        for (const child of Children.toArray(node)) {
          if (!isValidElement<ElementProps>(child)) continue;
          if (child.props.role === "menuitem") items.push(child);
          walk(child.props.children);
        }
      };
      walk(tree);
      return items.find((item) => Children.toArray(item.props.children).includes("Edit bot"))!;
    };
    const render = () => renderToStaticMarkup(createElement(Capture));

    // the panel is closed: select the bot, then a bare open
    render();
    editProfile().props.onClick!({} as MouseEvent);
    expect(fixture.dispatch.mock.calls).toEqual([
      [{ type: "select", id: bot.id }],
      [cleared],
      [{ type: "toggleSettings", open: true }],
    ]);

    // already open: only the retarget, never a section
    fixture.dispatch.mockClear();
    fixture.state.settingsOpen = true;
    render();
    editProfile().props.onClick!({} as MouseEvent);
    expect(fixture.dispatch.mock.calls).toEqual([[{ type: "select", id: bot.id }], [cleared]]);
  });


  it("keeps a room's histories, and its New thread outside one conversation", () => {
    fixture.showThreads = true;
    const group: Group = {
      id: "group", name: "Planning", threadId: "group-thread", memberIds: [], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false, createdAt: 0, messages: [],
      tasks: [{ threadId: "group-thread", title: "Group conversation", createdAt: 1 }, { threadId: "group-earlier", title: "Earlier planning", createdAt: 0 }],
    };
    fixture.state.selectedId = group.id;
    const markup = renderToStaticMarkup(createElement(GroupListItem, { group, density: "comfortable", onMenu: vi.fn() }));
    expect(markup).not.toContain('data-sidebar-thread-row="group-thread"');
    expect(markup).toContain('aria-label="New thread"');
    expect(markup).not.toContain('aria-label="Collapse Planning threads"');
    const working = renderToStaticMarkup(createElement(GroupListItem, { group: { ...group, working: true }, density: "comfortable", onMenu: vi.fn() }));
    expect(working).toMatch(/<button type="button" disabled="" aria-label="New thread"/);
    // a room with one thread is that thread: no disclosure, no duplicate row
    const single = renderToStaticMarkup(createElement(GroupListItem, { group: { ...group, tasks: [group.tasks![0]] }, density: "comfortable", onMenu: vi.fn() }));
    expect(single).not.toContain("Planning threads");
    expect(single).not.toContain('data-sidebar-thread-row=');
    const searched = renderToStaticMarkup(createElement(GroupListItem, {
      group: { ...group, tasks: [group.tasks![0]] }, density: "comfortable", query: "conversation", onMenu: vi.fn(),
    }));
    expect(searched).not.toContain('data-sidebar-thread-row="group-thread"');
  });
});

describe("group rows line up with bot rows", () => {
  const twoBots: Group = {
    id: "group", name: "Dumpling & co.", threadId: "group-thread", memberIds: ["atlas", "pepper"], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false, createdAt: 0, messages: [],
    tasks: [{ threadId: "group-thread", title: "Group conversation", createdAt: 1 }],
  };
  const pepper: Bot = { ...bot, id: "pepper", name: "Pepper", tasks: [], projects: [] };
  const rowClass = (markup: string, marker: string) => markup.match(new RegExp(`${marker}[^>]*class="([^"]*)"`))?.[1]
    ?? markup.match(new RegExp(`class="([^"]*)"[^>]*${marker}`))?.[1] ?? "";

  it.each([true, false])("puts a room row at the bot row's inset and 36px box with showThreads=%s in the header location, no outline around stacked faces", (showThreads) => {
    fixture.showThreads = showThreads;
    fixture.state.bots = [bot, pepper];
    const groupMarkup = renderToStaticMarkup(createElement(GroupListItem, { group: twoBots, density: "comfortable", onMenu: vi.fn() }));
    const botMarkup = renderToStaticMarkup(createElement(BotListItem, { bot: pepper, density: "comfortable", onMenu: vi.fn() }));
    // a room lists its threads under the row only in the sidebar location,
    // like a bot and a person, so in the header location it never moves
    expect(rowClass(groupMarkup, 'data-sidebar-group-row="group"').split(" ")).toContain("pl-2");
    expect(rowClass(groupMarkup, 'data-sidebar-group-row="group"').split(" ")).not.toContain("pl-6");
    expect(rowClass(botMarkup, 'data-sidebar-bot-row="pepper"').split(" ")).toContain("pl-2");
    expect(rowClass(botMarkup, 'data-sidebar-bot-row="pepper"').split(" ")).not.toContain("pl-6");
    // same 36px avatar footprint as the bot row (the reference design's)
    expect(groupMarkup).toContain("relative shrink-0 size-9");
    expect(groupMarkup).not.toMatch(/ring-2 ring-panel/);
  });
});

describe("people rows line up with bot rows", () => {
  const person: Group = {
    id: "dm-ada", name: "Ada Example", peopleDm: true, humanIds: ["pr_me", "pr_ada"], threadId: "dm-thread", memberIds: [], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false, createdAt: 0, messages: [],
    tasks: [{ threadId: "dm-thread", title: "Ada", createdAt: 2 }, { threadId: "dm-earlier", title: "Earlier", createdAt: 1 }],
  } as Group;
  const inset = (cls: string) => cls.split(" ").filter((c) => /^(pl|px)-/.test(c));
  const classOf = (markup: string, marker: string) => markup.match(new RegExp(`${marker}[^>]*class="([^"]*)"`))?.[1]
    ?? markup.match(new RegExp(`class="([^"]*)"[^>]*${marker}`))?.[1] ?? "";

  it.each([
    { showThreads: true, density: "comfortable" as const },
    { showThreads: false, density: "comfortable" as const },
    { showThreads: true, density: "compact" as const },
    { showThreads: false, density: "compact" as const },
  ])("shares the bot row's left inset with showThreads=$showThreads, $density density, and has no chevron", ({ showThreads, density }) => {
    fixture.showThreads = showThreads;
    fixture.state.bots = [bot];
    const personMarkup = renderToStaticMarkup(createElement(GroupListItem, { group: person, density, onMenu: vi.fn() }));
    const botMarkup = renderToStaticMarkup(createElement(BotListItem, { bot, density, onMenu: vi.fn() }));
    const personInset = inset(classOf(personMarkup, 'data-sidebar-group-row="dm-ada"'));
    const botInset = inset(classOf(botMarkup, `data-sidebar-bot-row="${bot.id}"`));
    expect(personInset).toEqual(["pl-2"]);
    expect(personInset).toEqual(botInset);
    expect(personMarkup).not.toContain("Ada Example threads");
    // no achievement title or points on a person's row
    expect(personMarkup).not.toContain("data-member-line");
    expect(personMarkup).not.toContain("data-gamertag");
  });
});

describe("bot row does not move with thread mode", () => {
  it("draws no New thread on a room in one conversation", () => {
    fixture.showThreads = false;
    const group: Group = {
      id: "group", name: "Planning", threadId: "group-thread", memberIds: [], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false, createdAt: 0, messages: [],
      tasks: [{ threadId: "group-thread", title: "Group conversation", createdAt: 1 }, { threadId: "group-earlier", title: "Earlier planning", createdAt: 0 }],
    };
    const markup = renderToStaticMarkup(createElement(GroupListItem, { group, density: "comfortable", onMenu: vi.fn() }));
    expect(markup).not.toContain('aria-label="New thread"');
    expect(markup).not.toContain("data-sidebar-thread-row");
  });

  const stripButtonPadding = (cls: string) => cls.split(" ").filter((c) => !/pr-\[5\.75rem\]/.test(c)).sort();
  it.each(["comfortable", "compact", "icons"] as const)("has the same wrapper and avatar classes with threads on and off, %s density", (density) => {
    const grab = (showThreads: boolean) => {
      fixture.showThreads = showThreads;
      let tree: ReactNode;
      function Capture() { tree = BotListItem({ ...rowProps(density), bot }); return tree; }
      const markup = renderToStaticMarkup(createElement(Capture));
      const row = findElement(tree, "data-sidebar-bot-row", bot.id)!;
      const avatar = markup.match(/<span data-sidebar-row-avatar[^>]*>/)?.[0];
      return { row: stripButtonPadding(String(row.props.className)), avatar };
    };
    const on = grab(true);
    const off = grab(false);
    expect(on.row).toEqual(off.row);
    expect(on.avatar).toBeDefined();
    expect(on.avatar).toEqual(off.avatar);
  });
});

describe("group preview", () => {
  it("previews the last reply, not the digest receipt that follows it", () => {
    const group: Group = {
      id: "group", name: "Planning", threadId: "group-thread", memberIds: [], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false, createdAt: 0,
      messages: [
        { id: "b1", role: "bot", kind: "text", text: "Plan drafted.", at: 2, from: { botId: "atlas", name: "Atlas", color: "green" } },
        { id: "d1", role: "bot", kind: "digest", text: "[digest] · tools: Write ×1", at: 3, digest: { turnId: "t1", tools: [{ name: "Write", count: 1 }], hookCoverage: "full" } },
      ] as Group["messages"],
      tasks: [{ threadId: "group-thread", title: "Group conversation", createdAt: 1 }],
    };
    const markup = renderToStaticMarkup(createElement(GroupListItem, { group, density: "comfortable", onMenu: vi.fn() }));
    expect(markup).toContain("Atlas: Plan drafted.");
    expect(markup).not.toContain("[digest]");
  });
});

describe("activity-only escape hatch", () => {
  it("includes waiting approvals even with busy false and never treats aggregate activity as every sibling's status", () => {
    const tasks = sidebarBotActivityTasks({ ...bot, busy: true, activity: "waiting-on-you" }, fixture.state.pendingQueued!);
    expect(tasks.map((task) => task.threadId)).toEqual(["approval", "working", "queued", "unread"]);
  });
});

describe("one conversation per bot (threads off)", () => {
  // The regression: an unread thread outside the one conversation (a bell
  // row, "hello · Unread") was drawn as a line under the bot.
  const helper: Bot = {
    ...bot, id: "helper", name: "Helper", threadId: "stream-now", unread: true,
    messages: [
      { id: "u1", role: "user", kind: "text", text: "status?", at: 1 },
      { id: "b1", role: "bot", kind: "text", text: "one", at: 2 },
      { id: "b2", role: "bot", kind: "text", text: "two", at: 3 },
      { id: "b3", role: "bot", kind: "text", text: "three", at: 4 },
    ],
    tasks: [
      { threadId: "stream-earlier", title: "hello", createdAt: 1, unread: true },
      { threadId: "stream-now", title: "Now", createdAt: 2, unread: true },
      { threadId: "bot-job", title: "Job report", createdAt: 3, unread: true, openedBy: { botId: "helper", name: "Helper", at: 3 } },
    ],
  };

  it.each(densities)("draws no thread line under the bot, its unread shows as the row's dot, %s density", (density) => {
    fixture.showThreads = false;
    for (const selectedId of ["other-bot", "helper"]) {
      fixture.state = { ...fixture.state, bots: [helper], selectedId };
      const markup = renderToStaticMarkup(createElement(BotListItem, { ...rowProps(density), bot: helper }));
      expect(markup).not.toContain("data-sidebar-activity-row");
      expect(markup).not.toContain("data-sidebar-unread-thread");
      expect(markup).not.toContain(">hello<");
      expect(markup).not.toContain("Job report");
      // three unread messages on screen and two unread threads elsewhere
      expect(markup).not.toContain("data-unread-count");
      if (density !== "icons") expect(markup).toContain("data-sidebar-unread-dot");
    }
  });

  it("opens the one conversation from the row", () => {
    fixture.showThreads = false;
    fixture.state = { ...fixture.state, bots: [helper], selectedId: "other-bot" };
    let tree: ReactNode;
    function Capture() { tree = BotListItem({ ...rowProps("comfortable"), bot: helper }); return tree; }
    renderToStaticMarkup(createElement(Capture));
    findElement(tree, "data-sidebar-bot-row", helper.id)!.props.onClick!({ type: "click", target: {} } as MouseEvent);
    const calls = fixture.dispatch.mock.calls.map(([action]) => action as { type: string; threadId?: string });
    expect(calls[0]).toEqual({ type: "select", id: helper.id });
    expect(calls.some((action) => action.type === "switchTask" && action.threadId !== "stream-now")).toBe(false);
  });
});

