// "New topic" in the sidebar's bot menu does what Clear chat does in the
// conversation header (#10223). The menu lists its bots without the time each
// topic was last written in (peerBots), and startNewTopic read that as an
// empty topic to reuse: nothing happened.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Action, AppState, Bot } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { resetFreshTopicMemory } from "@/lib/fresh-topic";

const fixture = vi.hoisted(() => ({ portal: null as ReactNode, state: {} as Partial<AppState>, dispatched: [] as Action[] }));
vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  createPortal: (node: ReactNode) => { fixture.portal = node; return node; },
}));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));
vi.mock("@/lib/thread-preferences", () => ({ useShowThreads: () => false }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, ...fixture.state }, dispatch: (action: Action) => { fixture.dispatched.push(action); } }) };
});

const { BotContextMenu } = await import("./Sidebar");
const { startNewTopic } = await import("@/state/store");

const bot = (updatedAt: number) => ({
  id: "scout", threadId: "scout-now", mainThreadId: "scout-now", name: "Scout", title: "", description: "", notifications: true,
  color: "green", unread: false, messages: [], modelSelection: { instanceId: "test", model: "test" },
  tasks: [{ threadId: "scout-now", title: "Notes", createdAt: 1_000, updatedAt }],
}) as unknown as Bot;

function pickNewTopic(target: Bot): Action[] {
  fixture.state = { bots: [target], selectedId: target.id };
  fixture.dispatched = [];
  renderToStaticMarkup(createElement(BotContextMenu, { menu: { botId: target.id, x: 10, y: 10 }, onClose: vi.fn(), onRename: vi.fn(), onArchive: vi.fn(), onDelete: vi.fn() }));
  let item: ReactElement<{ onClick: () => void }> | undefined;
  const walk = (node: ReactNode) => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isValidElement(node)) return;
    const props = node.props as { "data-menu-item"?: string; children?: ReactNode };
    if (props["data-menu-item"] === "new-topic") item = node as ReactElement<{ onClick: () => void }>;
    walk(props.children);
  };
  walk(fixture.portal);
  item!.props.onClick();
  return fixture.dispatched;
}

function clearChat(target: Bot): Action[] {
  const sent: Action[] = [];
  startNewTopic((action) => { sent.push(action); }, target);
  return sent;
}

beforeEach(() => {
  vi.stubGlobal("document", { body: {}, activeElement: null });
  vi.stubGlobal("window", { innerWidth: 1200, innerHeight: 900 });
  setLocale("en");
  resetFreshTopicMemory();
});
afterEach(() => vi.unstubAllGlobals());

it("starts the topic, exactly as Clear chat does", () => {
  const sent = pickNewTopic(bot(2_000));
  expect(sent).toContainEqual({ type: "createFreshTopic", botId: "scout" });
  expect(sent).toEqual(clearChat(bot(2_000)));
});

it("still reuses a topic nobody wrote in", () => {
  const sent = pickNewTopic(bot(1_000));
  expect(sent).not.toContainEqual({ type: "createFreshTopic", botId: "scout" });
  expect(sent).toEqual(clearChat(bot(1_000)));
});
