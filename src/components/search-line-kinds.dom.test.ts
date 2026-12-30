// @vitest-environment happy-dom
// #11262: a search snippet reads as the line's bubble does. The server decides
// that with drawnWords (shared/peer-line.ts); here the real bubbles draw the
// same lines, one of each kind, so neither side can change alone.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import vectors from "../../server/messages/line-kinds.vectors.json";
import { drawnWords } from "../../shared/peer-line";
import type { ChatRows } from "./ChatView.tsx-parts/types";
import type { Bot, Group, Message } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: original.initialState, dispatch: vi.fn() }) };
});
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const { StoreProvider } = await import("@/state/store");
const { Transcript } = await import("@/components/GroupView");
const { Bubble } = await import("./ChatView.tsx-parts/Bubble");
const { ChatRowsContext } = await import("./ChatView.tsx-parts/types");
const { ExchangeSheet } = await import("./BotExchangeChip");
const { collapseBotExchanges } = await import("@/lib/bot-exchange");

const atlas = { id: "b1", name: "Atlas", threadId: "t1", color: "blue", messages: [] } as unknown as Bot;
const group = {
  id: "room", threadId: "room-thread", name: "Design", memberIds: ["b1"], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false,
  createdAt: 1, messages: [], tasks: [{ threadId: "room-thread", title: "General", createdAt: 1 }],
} as unknown as Group;

const nothing = () => {};
const bots = [atlas];

/** Every place the line's words are read: its bubble, and the window an
 * exchange opens when the conversation folds the line into one. A room folds
 * such a line always: it has no bubble there. */
function drawn(message: Message, room: boolean): HTMLElement[] {
  const [item] = collapseBotExchanges([message], room ? { members: [{ id: "b1", name: "Atlas" }] } : { selfBotId: "b1", self: { id: "b1", name: "Atlas" } });
  const sheet = item?.kind === "exchange" ? createElement(ExchangeSheet, { run: item.run, bots, onClose: nothing }) : null;
  const rows = { botId: "b1", threadId: "t1", botName: "Atlas", bots, mentionPeers: [], reactionSelf: [], focus: null } as unknown as ChatRows;
  const line = !room
    ? createElement(ChatRowsContext.Provider, { value: rows }, createElement(Bubble, {
      message, editing: false, pinned: false, onStartEdit: nothing, onCancelEdit: nothing, onSubmitEdit: nothing, onReply: nothing,
    } as unknown as Parameters<typeof Bubble>[0]))
    : sheet ? null : createElement(Transcript, { group, members: bots, locale: "en", messages: [message], transcript: [message], onReply: nothing });
  return [line, sheet].filter((node) => node !== null).map((node) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(StoreProvider, null, node));
    return host;
  });
}

describe("a line's words in its bubble and in a search", () => {
  it.each(vectors)("$kind", ({ line, room, shown }) => {
    const message = { id: "m1", kind: "text", at: 1_700_000_000_000, ...line } as Message;
    for (const host of drawn(message, room)) {
      expect(host.textContent).toContain(shown);
      expect(host.textContent).not.toContain("another bot in this Sagax workspace");
      expect(host.querySelector("strong")?.textContent === "verify").toBe(drawnWords(message).markdown);
    }
  });
});
