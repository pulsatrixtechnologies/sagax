// @vitest-environment happy-dom
// A pinned line reads as its bubble does, in a bot's chat and in a room: a
// pasted link is its words, every other typed character stays (#11262).
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Bot, Group, Message } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const { StoreProvider } = await import("@/state/store");
const { GroupView } = await import("./GroupView");
const { PinnedBanner } = await import("./ChatView.tsx-parts/PinnedBanner");

const line = (text: string, more: Partial<Message> = {}): Message => ({ id: "pin", role: "user", kind: "text", at: 1, text, ...more });

function shown(element: ReactElement): string | null | undefined {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(element);
  return host.querySelector('button[title="Jump to the pinned message"] span[dir="auto"]')?.textContent;
}
const inChat = (message: Message) => shown(createElement(PinnedBanner, {
  bot: { id: "bot", name: "Atlas" } as Bot, pinnedId: message.id, messages: [message], onJump: () => {},
}));
const inRoom = (message: Message) => shown(createElement(StoreProvider, null, createElement(GroupView, { group: {
  id: "room", threadId: "room-thread", name: "Launch", memberIds: [], defaultResponder: "all", bulletin: "", unread: false,
  createdAt: 1, dm: true, messages: [message], pinnedMessageId: message.id,
} as unknown as Group })));

it.each([["a bot's chat", inChat], ["a room", inRoom]])("words a person's pinned line as its bubble does in %s", (_where, banner) => {
  expect(banner(line("Please read the [planning guide](https://example.org/guide) and\n`a[0]` 2*3*4"))).toBe("Please read the planning guide and `a[0]` 2*3*4");
  expect(banner(line("see [array\\[0\\]](<https://example.org/A_(B)>)"))).toBe("see array[0]");
  expect(banner(line('<attached-image path="/tmp/a.png" /> [docs](https://example.org/a)'))).toBe("Image docs");
  // a bot's line is not a person's typing: unchanged
  expect(banner(line("**Done**, see [docs](https://example.org/a)", { role: "bot" }))).toBe("**Done**, see [docs](https://example.org/a)");
});
