import { describe, expect, it, vi } from "vitest";
import type { Message } from "@/state/store";
import { followUpBoxChoices, followUpSend, followUpUnavailable, sendFirstFollowUp, showFollowUps, stepFollowUp } from "./follow-up-composer";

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

// M-20261216-012, lot L2a: one rule for "which reply, and can suggestions
// apply here", shared by the conversation, the room and the message box, so
// the three never drift. Logic only: how the choices are drawn in the empty
// message box is the next lot.
const ask: Message = { id: "ask", role: "user", kind: "text", at: 1, text: "Check the board." };
const mine: Message = { id: "mine", role: "user", kind: "text", at: 3, text: "Thanks." };
const reply = (suggestions?: string[]): Message => ({
  id: "answer", role: "bot", kind: "text", at: 2, text: "The board is clear.",
  turnTerminal: true, turnSucceeded: true, followUpSuggestions: suggestions,
});

describe("the shared availability rule", () => {
  // Every combination: working, read-only or a preview, and a send queued
  // behind each block on their own.
  it("blocks on any one reason", () => {
    for (const busy of [false, true]) {
      for (const readOnly of [false, true]) {
        for (const queued of [false, true]) {
          expect(followUpUnavailable({ busy, readOnly, queued })).toBe(busy || readOnly || queued);
        }
      }
    }
  });

  it("treats a reason left out as no reason", () => {
    expect(followUpUnavailable({})).toBe(false);
    expect(followUpUnavailable({ busy: false })).toBe(false);
    expect(followUpUnavailable({ readOnly: true })).toBe(true);
    expect(followUpUnavailable({ busy: true, readOnly: true, queued: true })).toBe(true);
  });
});

describe("the choices the message box gets", () => {
  it("takes the newest finished reply's, three at most", () => {
    expect(followUpBoxChoices([ask, reply(["One", "Two", "Three", "Four"])], false)).toEqual(["One", "Two", "Three"]);
    expect(followUpBoxChoices([reply(["One", "Two"])], false)).toEqual(["One", "Two"]);
  });

  it("takes none once the person has sent a message of their own", () => {
    expect(followUpBoxChoices([ask, reply(["One"]), mine], false)).toEqual([]);
  });

  it("takes none while suggestions cannot apply", () => {
    expect(followUpBoxChoices([ask, reply(["One"])], true)).toEqual([]);
  });

  it("takes none without a finished reply", () => {
    expect(followUpBoxChoices([ask], false)).toEqual([]);
    expect(followUpBoxChoices([{ ...reply(["One"]), turnTerminal: false }], false)).toEqual([]);
    expect(followUpBoxChoices([], false)).toEqual([]);
  });
});

describe("stepping through the choices with the arrows", () => {
  // The reference stops: "No previous suggestion" at the first, nothing at
  // the last.
  it("stops at the ends", () => {
    expect(stepFollowUp(0, 3, -1)).toBe(0);
    expect(stepFollowUp(0, 3, 1)).toBe(1);
    expect(stepFollowUp(1, 3, 1)).toBe(2);
    expect(stepFollowUp(2, 3, 1)).toBe(2);
    expect(stepFollowUp(2, 3, -1)).toBe(1);
  });

  it("stays put with no choice, and pulls an index outside the list back into it", () => {
    expect(stepFollowUp(0, 0, 1)).toBe(0);
    expect(stepFollowUp(0, 0, -1)).toBe(0);
    // The list shrank under the arrow: the index is pulled back, then stepped.
    expect(stepFollowUp(4, 2, -1)).toBe(0);
    expect(stepFollowUp(-1, 3, 1)).toBe(1);
  });
});
