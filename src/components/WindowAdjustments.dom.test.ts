// @vitest-environment happy-dom
// #9901: one layout's small window adjustments (its slots), and the other
// layouts left as they were: a conversation row is its name and date, calls
// repeated back to back read once with a count, a room's bot mascot stands
// beside its bubble, and the sidebar footer has no trophy.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toolClockDuration } from "@/hooks/use-tool-clock";
import { resetAchievementsForTests } from "@/lib/achievements";
import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { StoreProvider, type AppState, type Bot, type Group, type Message } from "@/state/store";
import type { AchievementSnapshot } from "../../shared/achievements";

const fixture = vi.hoisted(() => ({ threads: true, state: {} as Partial<AppState> }));
vi.mock("@/lib/person-labels", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/person-labels")>(), usePersonLabel: (id?: string | null) => (id === "pr_milo" ? "Supplier" : "") }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/thread-preferences", () => ({
  useShowThreads: () => fixture.threads,
  useThreadsLocationChoice: () => "header",
  useThreadsMode: () => fixture.threads ? "header" : "one",
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, ...fixture.state }, dispatch: vi.fn() }) };
});

import { ActivityRun } from "./ActivityRun";
import { RoomMessageItem } from "./GroupView.tsx-parts/RoomMessageItem";
import { Transcript } from "./GroupView.tsx-parts/Transcript";
import { BotListItem, GroupListItem } from "./Sidebar";
import { SidebarProfileMenu } from "./SidebarProfileMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OTHERS: InterfaceLayoutId[] = ["sagax", "claude", "dots"];
const NOON = new Date(2026, 11, 20, 12, 0).getTime();

const reply = { id: "m1", at: NOON, role: "bot", kind: "text", text: "The notes are ready" } as unknown as Message;
const bot = (overrides: Partial<Bot> = {}): Bot => ({
  id: "atlas",
  threadId: "thread-atlas",
  name: "Atlas",
  title: "Dispatch",
  description: "",
  notifications: true,
  color: "green",
  unread: false,
  modelSelection: { instanceId: "claude", model: "test" },
  messages: [reply],
  ...overrides,
});

const wear = (layout: InterfaceLayoutId) => interfaceLayoutChoice.set(layout);
// Without a provider the rows read the mocked store, so a case can seed it.
const bare = (node: ReactNode) => {
  act(() => root.render(node));
  return host.innerHTML;
};
// Drawn in the DOM: a static render reads the server's snapshot, never the layout.
const markup = (node: ReactNode) => {
  act(() => root.render(createElement(StoreProvider, null, node)));
  return host.innerHTML;
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  fixture.threads = true;
  fixture.state = {};
  resetAchievementsForTests();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  wear("sagax");
  resetAchievementsForTests();
});

describe("a conversation row", () => {
  const row = (quiet = false, candidate = bot()) =>
    markup(createElement(BotListItem, { bot: candidate, density: "comfortable", quiet, onMenu: vi.fn() }));

  it("is the name and the date in the grok layout", () => {
    wear("grok");
    const html = row();
    expect(html).toContain("Atlas");
    expect(html).toContain("data-sidebar-row-date");
    expect(html).not.toContain("The notes are ready");
    expect(html).not.toContain("Dispatch</span>");
  });

  it("still says what is happening now", () => {
    wear("grok");
    const busy = bot({ busy: true, tasks: [{ threadId: "thread-atlas", title: "Chat", createdAt: 1, busy: true }] });
    expect(row(false, busy)).toContain("Working");
  });

  it.each(OTHERS)("keeps its preview and no date in %s", (layout) => {
    wear(layout);
    const html = row();
    expect(html).toContain("The notes are ready");
    expect(html).not.toContain("data-sidebar-row-date");
  });
});

describe("a pinned bot's marks", () => {
  const row = () => {
    fixture.state = { instances: [{ instanceId: "claude", driver: "claude", name: "Claude", models: [] }] as unknown as AppState["instances"] };
    return bare(createElement(BotListItem, { bot: bot({ pinned: true }), density: "comfortable", onMenu: vi.fn() }));
  };
  const marks = () => [host.querySelector(".lucide-pin"), host.querySelector('[role="img"][aria-label="test"]')];

  it("are left out of the row in the grok layout", () => {
    wear("grok");
    row();
    expect(marks()).toEqual([null, null]);
  });

  it.each(OTHERS)("stay in %s", (layout) => {
    wear(layout);
    row();
    expect(marks().every(Boolean)).toBe(true);
  });
});

describe("a room's row and a direct message's row", () => {
  const group = (overrides: Partial<Group>): Group => ({
    id: "room", threadId: "t-room", name: "Release", memberIds: [], defaultResponder: { kind: "everyone" },
    bulletin: "", unread: false, createdAt: 1, messages: [{ ...reply, role: "user" }], ...overrides,
  }) as Group;
  const dm = () => group({ id: "milo", name: "Milo", peopleDm: true, humanIds: ["pr_me", "pr_milo"] });
  const row = (candidate: Group) => {
    fixture.state = { config: { viewer: { principalId: "pr_me" } } as unknown as AppState["config"] };
    return bare(createElement(GroupListItem, { group: candidate, density: "comfortable", onMenu: vi.fn() }));
  };

  it.each([["room", () => group({})], ["direct message", dm]] as const)("a %s is its name and date in the grok layout", (_, make) => {
    wear("grok");
    const html = row(make());
    expect(html).toContain("data-sidebar-row-date");
    expect(html).not.toContain("The notes are ready");
    expect(html).not.toContain("Supplier");
  });

  it.each(OTHERS)("keep their preview, and the person's label, in %s", (layout) => {
    wear(layout);
    for (const candidate of [group({}), dm()]) {
      const html = row(candidate);
      expect(html).toContain("The notes are ready");
      expect(html).not.toContain("data-sidebar-row-date");
    }
    expect(host.innerHTML).toContain("Supplier");
  });
});

// two steps fold into a run, which the transcript draws itself
describe("a room's run that starts with tool steps", () => {
  const step = { id: "s1", at: NOON, role: "bot", kind: "activity", turnId: "turn", tool: { name: "Read", ok: true }, from: { botId: "nova", name: "Nova", color: "blue" } } as unknown as Message;
  const next = { ...step, id: "s2" } as Message;
  const nova = { id: "nova", name: "Nova", color: "blue", threadId: "t-nova", messages: [] } as unknown as Bot;
  const render = () => {
    const group = { id: "room", threadId: "t-room", name: "Release", memberIds: ["nova"], messages: [step, next] } as unknown as Group;
    fixture.state = { bots: [nova], groups: [group], config: { features: { showToolCalls: true } } as unknown as AppState["config"] };
    return bare(createElement(Transcript, { group, members: [nova], locale: "en", messages: [step, next], transcript: [step, next], onReply: () => {} }));
  };

  it("stands in the speaker's gutter with its mascot in the grok layout", () => {
    wear("grok");
    render();
    expect(host.querySelector('[data-room-speaker="beside"] [data-speaker-mascot]')).not.toBeNull();
  });

  it.each(OTHERS)("has no gutter in %s", (layout) => {
    wear(layout);
    render();
    expect(host.textContent).toContain("Nova");
    expect(host.querySelector('[data-room-speaker="beside"]')).toBeNull();
  });
});

// One trailing edge for every date: the same slot on every row, and nothing
// that moves the date when the menu shows.
describe("the dates of the list", () => {
  const botRow = (unread: boolean) => {
    bare(createElement(BotListItem, { bot: bot({ unread }), density: "comfortable", onMenu: vi.fn() }));
    return {
      row: host.querySelector("[data-sidebar-bot-row]")!.className,
      column: host.querySelector("[data-sidebar-row-name]")!.className,
      date: host.querySelector("[data-sidebar-row-date]")!.className,
    };
  };
  const roomRow = () => {
    const room = { id: "room", threadId: "t-room", name: "Release", memberIds: [], defaultResponder: { kind: "everyone" }, bulletin: "", unread: false, createdAt: 1, messages: [reply] } as unknown as Group;
    bare(createElement(GroupListItem, { group: room, density: "comfortable", onMenu: vi.fn() }));
    return {
      row: host.querySelector("[data-sidebar-group-row]")!.className,
      column: host.querySelector("[data-sidebar-row-name]")!.className,
      date: host.querySelector("[data-sidebar-row-date]")!.className,
    };
  };
  const trailing = (classes: string) => classes.split(" ").filter((name) => /(^|:)(mr|pr)-/.test(name)).sort();

  it("end on one edge: read, unread and room rows keep the same trailing slot", () => {
    wear("grok");
    const [read, unread, room] = [botRow(false), botRow(true), roomRow()];
    expect(trailing(unread.column)).toEqual(trailing(read.column));
    expect(trailing(room.column)).toEqual(trailing(read.column));
    expect(trailing(room.row)).toEqual(trailing(read.row));
    expect(trailing(read.column)).toContain("mr-4");
  });

  it.each([false, true])("keeps the focused room date in the name (threads %s)", (threads) => {
    wear("grok");
    fixture.threads = threads;
    const { date } = roomRow();
    const row = host.querySelector<HTMLButtonElement>("[data-sidebar-group-row]")!;
    row.focus();
    expect(row.querySelector("[data-sidebar-row-date]")!.textContent).toBeTruthy();
    expect(date).not.toContain("invisible");
    expect(date.includes("group-focus-within:opacity-0")).toBe(threads);
    expect(date.includes("group-hover:opacity-0")).toBe(threads);
  });

  it("do not move on hover or focus: the menu shows in the date's place", () => {
    wear("grok");
    const { row, column, date } = botRow(true);
    expect([...trailing(row), ...trailing(column)].filter((name) => name.startsWith("group-"))).toEqual([]);
    expect(date).toContain("group-hover:opacity-0");
    expect(date).toContain("group-focus-within:opacity-0");
  });
});

describe("repeated calls of the live tool card", () => {
  const step = (id: string, name: string): Message =>
    ({ id, at: NOON, role: "bot", kind: "activity", turnId: "turn", tool: { name, ok: true, durationMs: 100 } }) as unknown as Message;
  const steps = [step("a", "Read"), step("b", "Read"), step("c", "Read")];
  const card = () => act(() => root.render(createElement(ActivityRun, {
    messages: steps, toolCard: true, live: true,
    renderStep: (message: Message) => createElement("span", { "data-step": message.id }, "one call"),
  })));

  it("read once with a count in the grok layout", () => {
    wear("grok");
    card();
    expect(host.textContent).toContain("×3");
    expect(host.querySelectorAll("li")).toHaveLength(1);
  });

  it.each(OTHERS)("stay one row each in %s", (layout) => {
    wear(layout);
    card();
    expect(host.textContent).not.toContain("×3");
    expect(host.querySelectorAll("li")).toHaveLength(3);
  });
});

// the counted row says what a single call's row says (screen reader, error, time)
describe("a counted row of the live tool card", () => {
  const call = (id: string, ok: boolean, target: string): Message =>
    ({ id, at: NOON, role: "bot", kind: "activity", turnId: "turn", tool: { name: "Read", input: JSON.stringify({ file_path: target }), ok, output: ok ? undefined : `No such file: ${target}`, durationMs: 100 } }) as unknown as Message;
  const card = (ok: boolean) => {
    wear("grok");
    const messages = [call("a", ok, "/tmp/a.md"), call("b", ok, "/tmp/b.md")];
    act(() => root.render(createElement(ActivityRun, {
      messages, toolCard: true, live: true,
      renderStep: (message: Message) => createElement("span", { "data-step": message.id }, message.tool!.output ?? "one call"),
    })));
    return host.querySelector<HTMLButtonElement>('[data-testid="activity-run-repeat"] > button')!;
  };

  it("is named with its count and status for a screen reader", () => {
    expect(card(true).getAttribute("aria-label")).toMatch(/×2.*Completed/);
    expect(card(false).getAttribute("aria-label")).toMatch(/×2.*Failed/);
  });

  it("opens by itself when its calls failed, so each error shows", () => {
    const row = card(false);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("No such file: /tmp/a.md");
    expect(host.textContent).toContain("No such file: /tmp/b.md");
  });

  it("stays closed when they went well", () => {
    expect(card(true).getAttribute("aria-expanded")).toBe("false");
  });

  it("writes its time as a single call's row does", () => {
    expect(card(true).querySelector("[data-step-duration]")!.textContent).toBe(toolClockDuration(200));
  });

  // on a narrow card a row without a target keeps one line, centred
  it("centres the label when the calls share no target", () => {
    const styles = readFileSync(join(__dirname, "..", "styles.css"), "utf8");
    expect(styles).toMatch(/\[data-testid="activity-run-repeat"\] > \.tool-call-line:not\(:has\(\[data-step-target\]\)\) \{[^}]*grid-template-areas: "icon label time chevron";[^}]*align-content: center;/);
  });
});

describe("the unread dot of a busy row", () => {
  const dot = () => {
    const busy = bot({ unread: true, busy: true, tasks: [{ threadId: "thread-atlas", title: "Chat", createdAt: 1, busy: true, unread: true }] as Bot["tasks"] });
    bare(createElement(BotListItem, { bot: busy, density: "comfortable", onMenu: vi.fn() }));
    return host.querySelector("[data-sidebar-unread-dot]")!.className;
  };

  it("sits on the name's line, beside the date, in the grok layout", () => {
    wear("grok");
    expect(dot()).toContain("top-[17px]");
  });

  it.each(OTHERS)("stays centred on the row in %s", (layout) => {
    wear(layout);
    expect(dot()).not.toContain("top-[17px]");
  });
});

describe("a room's bot message", () => {
  const nova = { id: "nova", name: "Nova", color: "blue" } as unknown as Bot;
  const message = { id: "r1", at: NOON, role: "bot", kind: "text", text: "Done", from: { botId: "nova", name: "Nova", color: "blue" } } as unknown as Message;
  const render = () => act(() => root.render(createElement(StoreProvider, null, createElement(RoomMessageItem, {
    message, run: { author: { kind: "bot", key: "nova" }, joinsAbove: false, joinsBelow: false }, newDay: false, divider: null,
    group: { id: "room", threadId: "room-thread", memberIds: ["nova"], messages: [message] } as unknown as Group,
    members: [nova], mentionPeers: [], transcript: [message], onReply: () => {}, reactionSelf: [], seen: new Map(),
    retryRequest: null, roomBusy: false, liveTools: new Set<string>(), retryRoom: () => {}, runGoalAgain: () => {},
    showToolCalls: true, memberOf: () => nova, state: { bots: [nova], routines: [], config: {} } as never, dispatch: () => {},
  } as unknown as Parameters<typeof RoomMessageItem>[0]))));

  it("has the mascot beside the bubble, under its name, in the grok layout", () => {
    wear("grok");
    render();
    expect(host.querySelector('[data-room-speaker="beside"]')).not.toBeNull();
    expect(host.querySelector("[data-speaker-mascot]")).not.toBeNull();
    expect(host.textContent).toContain("Nova");
  });

  // a name that wraps makes the label taller: the mascot hangs from the lines
  // under it, never from a fixed offset above them
  it("anchors the mascot to the block under the name", () => {
    wear("grok");
    render();
    const block = host.querySelector("[data-speaker-mascot]")!.parentElement!;
    expect(block.textContent).toContain("Done");
    expect(block.textContent).not.toContain("Nova");
  });

  it.each(OTHERS)("keeps the mascot on the name's line in %s", (layout) => {
    wear(layout);
    render();
    expect(host.querySelector('[data-room-speaker="beside"]')).toBeNull();
    expect(host.querySelector("[data-speaker-mascot]")).toBeNull();
    expect(host.textContent).toContain("Nova");
  });
});

describe("the sidebar footer", () => {
  const snapshot: AchievementSnapshot = {
    points: 195, maxPoints: 1500, level: { level: 2, from: 0, to: 200 }, unlockedCount: 0, count: 0, streak: 0,
    rewards: [], recent: [], items: [],
    settings: { showPoints: true, showTitle: true, toasts: true, native: false, public: false, title: "commander" },
  };
  const footer = () => {
    resetAchievementsForTests({ status: "ready", snapshot });
    fixture.state = { config: { profile: { name: "Ada Example", email: "ada@example.com" } } as AppState["config"] };
    return markup(createElement(SidebarProfileMenu, { avatarOnly: true, withName: true }));
  };

  it("keeps the title and the points without a trophy in the grok layout", () => {
    wear("grok");
    const html = footer();
    expect(html).toContain(">Commander<");
    expect(html).toContain("195 pts");
    expect(html).not.toContain("lucide-trophy");
  });

  it.each(OTHERS)("keeps the trophy in %s", (layout) => {
    wear(layout);
    expect(footer()).toContain("lucide-trophy");
  });
});
