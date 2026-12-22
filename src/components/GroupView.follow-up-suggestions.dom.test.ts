// @vitest-environment happy-dom
// A chosen follow-up suggestion in a room is the person's next message there
// (owner's decision D-20261208-095): the action carries its send id and chat
// mode, as plain text from the room's message box does. It is a press, not
// typed words, so it names the reply it is on instead of saying `typed`
// (Message.pressedOn). Tab in the empty message box sends the first one, as a
// click on it does (D-20261214-002, #7927).
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitDraftText } from "@/lib/drafts";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import type { Bot, Group, Message } from "@/state/store";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), bots: [] as unknown[] }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, bots: fixture.bots as Bot[], config: { features: { showToolCalls: true } } },
    dispatch: fixture.dispatch,
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const { GroupView } = await import("./GroupView");

const orla = { id: "orla", name: "Orla", color: "blue", threadId: "orla-thread", messages: [], modelSelection: { instanceId: "test", model: "demo" } } as unknown as Bot;
fixture.bots = [orla];
const ask: Message = { id: "ask", role: "user", kind: "text", at: 1_000, text: "Can you check the board?" };
const answer: Message = {
  id: "answer", role: "bot", kind: "text", at: 2_000, text: "The board is clear.", turnId: "turn", turnTerminal: true, turnSucceeded: true,
  from: { botId: "orla", name: "Orla", color: "blue" }, followUpSuggestions: ["Post the summary", "Close the sprint"],
};
const room = {
  id: "room", threadId: "room-thread", name: "Ops", memberIds: ["orla"],
  defaultResponder: { kind: "member", botId: "orla" }, bulletin: "", unread: false,
  createdAt: 1, messages: [ask, answer], working: false,
} as Group;
const sent = {
  type: "sendGroup", groupId: "room", threadId: "room-thread", text: "Post the summary", sendId: expect.any(String), mode: "chat",
  pressedOn: { threadId: "room-thread", messageId: "answer" },
};

let host: HTMLDivElement;
let root: Root;
const chips = () => host.querySelectorAll<HTMLButtonElement>(".follow-up-choice");

beforeEach(() => {
  followUpSuggestions.set("on");
  commitDraftText("group:room:room-thread", "");
  // the room view reads its side data: no server in a test
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(GroupView, { group: room })));
  fixture.dispatch.mockClear();
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  commitDraftText("group:room:room-thread", "");
  vi.unstubAllGlobals();
});

describe("follow-up choices in a room", () => {
  it("sends the chosen one as the room's message box sends plain text", () => {
    expect([...chips()].map((chip) => chip.textContent)).toEqual(answer.followUpSuggestions);
    chips()[0]!.click();
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(fixture.dispatch).toHaveBeenCalledWith(sent);
  });

  it("sends the first one on Tab in the empty message box, and leaves Tab alone once the box holds text", () => {
    const input = host.querySelector<HTMLTextAreaElement>("textarea")!;
    const tab = () => {
      const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      flushSync(() => input.dispatchEvent(event));
      return event.defaultPrevented;
    };
    flushSync(() => commitDraftText("group:room:room-thread", "My own words"));
    expect(tab()).toBe(false);
    expect(fixture.dispatch).not.toHaveBeenCalled();
    flushSync(() => commitDraftText("group:room:room-thread", ""));
    // Happy DOM needs explicit geometry for the visible room choice.
    const chip = chips()[0]!;
    chip.closest<HTMLElement>("[data-transcript-viewport]")!.getBoundingClientRect = () => new DOMRect(0, 0, 400, 500);
    chip.getBoundingClientRect = () => new DOMRect(40, 200, 140, 36);
    const hit = document.elementFromPoint;
    document.elementFromPoint = () => chip;
    try {
      expect(tab()).toBe(true);
    } finally {
      document.elementFromPoint = hit;
    }
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(fixture.dispatch).toHaveBeenCalledWith(sent);
  });
});
