import { describe, expect, it, vi } from "vitest";
import { followUpSend, sendFirstFollowUp, showFollowUps } from "./follow-up-composer";

describe("a chosen follow-up suggestion", () => {
  // The fields the message box sends for plain text (ComposerShell.tsx): the
  // send id is what shows the person's row at once and keeps a retry single.
  it("is sent as the message box sends plain text, in a bot's conversation and in a room", () => {
    expect(followUpSend({ botId: "nimbus", threadId: "main" }, "Close the ticket"))
      .toEqual({ type: "send", botId: "nimbus", threadId: "main", text: "Close the ticket", sendId: expect.any(String) });
    expect(followUpSend({ groupId: "ops", threadId: "room" }, "Post the summary"))
      .toEqual({ type: "sendGroup", groupId: "ops", threadId: "room", text: "Post the summary", sendId: expect.any(String), mode: "chat" });
    const ids = [1, 2].map(() => followUpSend({ botId: "nimbus", threadId: "main" }, "Close the ticket").sendId);
    expect(ids[0]).not.toBe(ids[1]);
  });
});

// D-20261214-002: what Tab in the empty message box reaches.
describe("the first choice shown in a conversation", () => {
  // Model visibility explicitly now that two panes can scroll independently.
  const field = {} as HTMLElement;
  it("is sent only where chips are drawn, for that conversation only", () => {
    const first = vi.fn();
    expect(sendFirstFollowUp("bot:nimbus:main", field)).toBe(false);
    const hide = showFollowUps("bot:nimbus:main", first, () => true);
    expect(sendFirstFollowUp("bot:nimbus:other", field)).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(sendFirstFollowUp("bot:nimbus:main", field)).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    hide();
    expect(sendFirstFollowUp("bot:nimbus:main", field)).toBe(false);
  });

  it("stays reachable when the same conversation is drawn in two panes and one closes", () => {
    const left = vi.fn();
    const right = vi.fn();
    const hideLeft = showFollowUps("bot:nimbus:main", left, (input) => input === field);
    const hideRight = showFollowUps("bot:nimbus:main", right, (input) => input !== field);
    expect(sendFirstFollowUp("bot:nimbus:main", field)).toBe(true);
    expect(left).toHaveBeenCalledTimes(1);
    expect(right).not.toHaveBeenCalled();
    left.mockClear();
    hideRight();
    expect(sendFirstFollowUp("bot:nimbus:main", field)).toBe(true);
    expect(left).toHaveBeenCalledTimes(1);
    expect(right).not.toHaveBeenCalled();
    hideLeft();
    expect(sendFirstFollowUp("bot:nimbus:main", field)).toBe(false);
  });
});
