// 2026-11-09: the sidebar says what a waiting bot waits on.
import { describe, expect, it } from "vitest";

import type { Bot, Message } from "@/state/store";
import { preview, teammateWaitLine, teammateWaitTarget, waitingLine } from "./preview";

describe("waiting lines", () => {
  it("names the card the bot waits on", () => {
    expect(waitingLine({ waitingOn: { threadId: "t", messageId: "m", text: "Which repo should I file it in?" } })).toBe("Waiting for you: Which repo should I file it in?");
  });

  it("keeps the plain line without a card (an older server)", () => {
    expect(waitingLine({})).toBe("Waiting for you…");
  });

  it("names the awaited teammates", () => {
    expect(teammateWaitLine({
      waitingOnTeammates: [{ botId: "b-milo", name: "Milo", threadId: "t-1" }, { botId: "b-lina", name: "Lina", threadId: "t-2" }],
    })).toBe("Waiting on Milo, Lina…");
    expect(teammateWaitLine({})).toBe("Waiting on a teammate…");
  });

  // #6031: the row says what is blocked, not only who
  it("says what the one awaited teammate is asked for", () => {
    expect(teammateWaitLine({ waitingOnTeammates: [{ botId: "b-milo", name: "Milo", work: "Rewrite the pricing page", threadId: "t-1" }] }))
      .toBe("Waiting on Milo: Rewrite the pricing page…");
  });

  it("keeps a plain named line without a work line (an older server)", () => {
    expect(teammateWaitLine({ waitingOnTeammates: [{ botId: "b-milo", name: "Milo" }] })).toBe("Waiting on Milo…");
  });

  it("counts the awaited teammates once a list would fill the row", () => {
    const many = ["Milo", "Lina", "Geo", "Ada"].map((name, index) => ({ botId: `b-${index}`, name, work: "Review the changelog" }));
    expect(teammateWaitLine({ waitingOnTeammates: many })).toBe("Waiting on 4 teammates…");
    const few = many.slice(0, 3);
    expect(teammateWaitLine({ waitingOnTeammates: few })).toBe("Waiting on Milo, Lina, Geo…");
  });

  describe("teammateWaitTarget", () => {
    it("points at the one awaited teammate's conversation", () => {
      expect(teammateWaitTarget({ waitingOnTeammates: [{ botId: "b-milo", name: "Milo", work: "Rewrite the pricing page", threadId: "t-1" }] }))
        .toEqual({ botId: "b-milo", threadId: "t-1" });
    });

    it("names no target for several teammates, or without a conversation to open", () => {
      expect(teammateWaitTarget({ waitingOnTeammates: [{ botId: "b-milo", name: "Milo", threadId: "t-1" }, { botId: "b-lina", name: "Lina", threadId: "t-2" }] })).toBeUndefined();
      expect(teammateWaitTarget({ waitingOnTeammates: [{ botId: "b-milo", name: "Milo" }] })).toEqual({ botId: "b-milo" });
      expect(teammateWaitTarget({})).toBeUndefined();
    });
  });
});

// #4093: every row keeps its last-message line, as the reference's rows do;
// a question card saved without a title read as an empty line.
describe("the last message's line", () => {
  const card = (extra: Record<string, unknown>) => ({
    id: "q", role: "bot", kind: "options", at: 1, text: "",
    card: { title: "", subtitle: "", options: [], requestId: "r", requestType: "question", ...extra },
  }) as unknown as Message;
  const bot = { id: "b", name: "Atlas", messages: [] } as unknown as Bot;

  it("reads an untitled question card as its first question", () => {
    const question = card({ questionRequest: { version: 1, questions: [{ question: "Which site do I migrate first?", options: [] }] } });
    expect(preview(bot, [question], [])).toBe("Which site do I migrate first?");
  });

  it("keeps a titled card's title", () => {
    const titled = card({ title: "Pick a site", questionRequest: { version: 1, questions: [{ question: "Which site?", options: [] }] } });
    expect(preview(bot, [titled], [])).toBe("Pick a site");
  });
});
