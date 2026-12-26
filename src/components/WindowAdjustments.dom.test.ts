// @vitest-environment happy-dom
// #9901: the Grok Bot layout's small window adjustments, and the other
// layouts left as they were: a conversation row is its name and date, calls
// repeated back to back read once with a count, a room's bot mascot stands
// beside its bubble, and the sidebar footer has no trophy.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetAchievementsForTests } from "@/lib/achievements";
import { setLocale } from "@/lib/i18n";
import { interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import { StoreProvider, type AppState, type Bot, type Group, type Message } from "@/state/store";
import type { AchievementSnapshot } from "../../shared/achievements";

const fixture = vi.hoisted(() => ({ state: {} as Partial<AppState> }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/thread-preferences", () => ({
  useShowThreads: () => true,
  useThreadsLocationChoice: () => "header",
  useThreadsMode: () => "header" as "one" | "header" | "sidebar",
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, ...fixture.state }, dispatch: vi.fn() }) };
});

import { ActivityRun } from "./ActivityRun";
import { RoomMessageItem } from "./GroupView.tsx-parts/RoomMessageItem";
import { BotListItem } from "./Sidebar";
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
// Drawn in the DOM: a static render reads the server's snapshot, never the layout.
const markup = (node: ReactNode) => {
  act(() => root.render(createElement(StoreProvider, null, node)));
  return host.innerHTML;
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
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

  it("is the name and the date in the Grok Bot layout", () => {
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

describe("repeated calls of the live tool card", () => {
  const step = (id: string, name: string): Message =>
    ({ id, at: NOON, role: "bot", kind: "activity", turnId: "turn", tool: { name, ok: true, durationMs: 100 } }) as unknown as Message;
  const steps = [step("a", "Read"), step("b", "Read"), step("c", "Read")];
  const card = () => act(() => root.render(createElement(ActivityRun, {
    messages: steps, toolCard: true, live: true,
    renderStep: (message: Message) => createElement("span", { "data-step": message.id }, "one call"),
  })));

  it("read once with a count in the Grok Bot layout", () => {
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

  it("has the mascot beside the bubble, under its name, in the Grok Bot layout", () => {
    wear("grok");
    render();
    expect(host.querySelector('[data-room-speaker="beside"]')).not.toBeNull();
    expect(host.querySelector("[data-speaker-mascot]")).not.toBeNull();
    expect(host.textContent).toContain("Nova");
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

  it("keeps the title and the points without a trophy in the Grok Bot layout", () => {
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
