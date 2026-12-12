// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Message } from "@/state/store";
import { AWAITED_BUSY_MS, useAwaitingTurn } from "./use-awaiting-turn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const seen: boolean[] = [];
function Probe({ threadId, last, busy }: { threadId: string; last: Message | undefined; busy: boolean }) {
  seen.push(useAwaitingTurn(threadId, last, busy));
  return null;
}
let root: Root;
const show = (last: Message | undefined, busy = false, threadId = "t") => act(() => root.render(createElement(Probe, { threadId, last, busy })));
const now = () => seen.at(-1);
const sent: Message = { id: "optimistic-s1", sendId: "s1", role: "user", kind: "text", at: 1, text: "hi" };
const copy: Message = { ...sent, id: "server-1" };
const reply: Message = { id: "r1", role: "bot", kind: "text", at: 2, text: "ok" };

beforeEach(() => {
  vi.useFakeTimers();
  seen.length = 0;
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe("useAwaitingTurn", () => {
  it("waits from the send through its server copy until the bot is seen busy, then never again for that send", () => {
    show(sent);
    expect(now()).toBe(true);
    show(copy);
    expect(now(), "the reply's copy lands before the busy frame").toBe(true);
    show(copy, true);
    expect(now()).toBe(false);
    show(copy, false);
    expect(now(), "a turn that ended with no row after the send").toBe(false);
  });

  it("ends when a row follows the send, the send is taken back, or another conversation opens", () => {
    show(sent);
    show(reply);
    expect(now()).toBe(false);
    show(copy);
    expect(now()).toBe(false);
    show(sent);
    show(undefined);
    expect(now()).toBe(false);
    show(sent);
    show(copy, false, "other");
    expect(now()).toBe(false);
  });

  it("never waits for an old message of the person's that it did not see sent", () => {
    show(copy);
    expect(now()).toBe(false);
  });

  it("stops waiting for a copy the server kept without starting a turn", () => {
    show(sent);
    show(copy);
    act(() => void vi.advanceTimersByTime(AWAITED_BUSY_MS - 1));
    expect(now()).toBe(true);
    act(() => void vi.advanceTimersByTime(1));
    expect(now()).toBe(false);
  });

  it("does not wait behind a send made while the bot already works", () => {
    show(sent, true);
    expect(now()).toBe(false);
    show(copy, true);
    show(copy, false);
    expect(now()).toBe(false);
  });
});
