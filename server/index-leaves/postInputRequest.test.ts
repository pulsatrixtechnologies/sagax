// D-20261210-019: a team bot's question, when the bot that handed it the
// work is the same person's, reaches the person as it does when the two bots
// are two people's: one card where the work was asked for, answered in place,
// a notice, a Today item and the reminder. #3503 had kept it for the bot that
// handed the work over, and the work expired unseen. A question tagged for
// the person, a hand-over from a bot of another person and a one-way notice
// keep their card.
import { describe, expect, it, vi } from "vitest";

import { todayRows, type TodayMessage } from "../approvals/today-rows.ts";
import { createPostInputRequest } from "./postInputRequest.ts";

const OWNERS: Record<string, string> = { "bot-team": "person-a", "bot-lead": "person-a", "bot-other": "person-b" };

function fakeHost(parentBot = "bot-lead") {
  const appended: Array<[string, Record<string, unknown>]> = [];
  const notify = vi.fn();
  const bots: Record<string, { id: string; name: string; threadId: string; color: string }> = {
    "bot-team": { id: "bot-team", name: "Team", threadId: "team-main", color: "blue" },
    "bot-lead": { id: "bot-lead", name: "Lead", threadId: "lead-main", color: "green" },
    "bot-other": { id: "bot-other", name: "Other", threadId: "other-main", color: "red" },
  };
  const nodes: Record<string, Record<string, unknown>> = {
    root: { id: "root", rootId: "root", botId: parentBot, threadId: `${parentBot === "bot-lead" ? "lead" : "other"}-main` },
  };
  const host: Record<string, any> = {
    botmailConfined: { shownFor: vi.fn((_from: string, write: () => unknown) => write()) },
    store: {
      bot: (id: string) => bots[id],
      taskByThread: (_botId: string, threadId: string) => ({ threadId, title: threadId }),
      isConfidentialThread: () => false,
      group: () => undefined,
      appendMessage: (threadId: string, message: Record<string, unknown>) => { appended.push([threadId, message]); return { id: `m${appended.length}` }; },
      patchTask: vi.fn(),
      patchGroup: vi.fn(),
    },
    coordinator: { node: (id: string) => nodes[id] },
    openInputRequests: new Map(),
    botMainThread: (botId: string) => bots[botId]?.threadId,
    newestQuestionCard: () => undefined,
    notify,
    sameBotOwner: (botId: string, other: string) => OWNERS[botId] === OWNERS[other],
  };
  const post = createPostInputRequest(() => host);
  const child = (extra: Record<string, unknown> = {}) => ({ id: "child", rootId: "root", parentId: "root", botId: "bot-team", threadId: "work", reply: "resume", ...extra });
  return { post, child, appended, notify, host };
}

/** Today as the server lists it (server/approvals/today-rows.ts) over the
 * rows the leaf posted, in the requester's conversation. */
function todayOf(appended: Array<[string, Record<string, unknown>]>) {
  const rows = (threadId: string): TodayMessage[] => appended.filter(([at]) => at === threadId).map(([, row], index) => ({ id: `m${index + 1}`, at: 100 + index, ...row }) as TodayMessage);
  const bots = [{ id: "bot-lead", name: "Lead" }, { id: "bot-other", name: "Other" }];
  return todayRows({
    bots: () => bots,
    bot: (id) => bots.find((bot) => bot.id === id),
    threads: (botId) => [{ threadId: botId === "bot-lead" ? "lead-main" : "other-main" }],
    messages: rows,
    isViewers: () => true,
    proposals: () => [],
    project: (_threadId, message) => message,
  });
}

describe("postInputRequest, a question between two bots of the same person (D-20261210-019)", () => {
  const QUESTION = "Which branch goes first, the queue or the hot fix?";

  it("posts the question card where the work was asked for, rings once and lists it in Today", () => {
    const h = fakeHost();
    h.post(h.child(), QUESTION, false);
    expect(h.appended).toHaveLength(1);
    const [threadId, card] = h.appended[0]!;
    expect(threadId).toBe("lead-main");
    expect(h.host.botmailConfined.shownFor, "shown there for the conversation that asks").toHaveBeenCalledWith("work", expect.any(Function));
    expect(card).toMatchObject({
      role: "bot", kind: "activity", from: { botId: "bot-team", name: "Team" },
      tool: { name: `Team needs your input: ${QUESTION}` },
      // answered in place: the answer is the person's line into the waiting work's thread
      inputRequest: { botId: "bot-team", threadId: "work", botName: "Team", question: QUESTION },
      threadRef: { botId: "bot-team", threadId: "work" },
    });
    expect(h.host.openInputRequests.get("work")).toEqual([{ threadId: "lead-main", messageId: "m1" }]);
    expect(h.host.store.patchTask).toHaveBeenCalledWith("bot-lead", "lead-main", { unread: true });
    expect(h.host.store.patchTask).toHaveBeenCalledWith("bot-team", "work", { unread: true });
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.notify.mock.calls[0]![0]).toMatchObject({ botId: "bot-team", threadId: "work", body: QUESTION });
    const today = todayOf(h.appended);
    expect(today).toHaveLength(1);
    expect(today[0]).toMatchObject({ kind: "attention", botId: "bot-lead", threadId: "lead-main", messageId: "m1" });
  });

  it("reminds the person with the same card, once more", () => {
    const h = fakeHost();
    h.post(h.child(), QUESTION, false);
    h.post(h.child(), QUESTION, true);
    expect(h.appended.map(([threadId, row]) => [threadId, (row.tool as { name: string }).name, (row.inputRequest as { reminder?: boolean }).reminder])).toEqual([
      ["lead-main", `Team needs your input: ${QUESTION}`, undefined],
      ["lead-main", `Team is still waiting for your answer: ${QUESTION}`, true],
    ]);
    expect(h.notify).toHaveBeenCalledTimes(2);
  });

  it("is the very card a hand-over from a bot of another person posts", () => {
    const same = fakeHost();
    const two = fakeHost("bot-other");
    same.post(same.child(), QUESTION, false);
    two.post(two.child(), QUESTION, false);
    expect(same.appended.map(([, row]) => row)).toEqual(two.appended.map(([, row]) => row));
    expect(same.notify.mock.calls).toEqual(two.notify.mock.calls);
    expect(two.appended.map(([threadId]) => threadId)).toEqual(["other-main"]);
  });

  it("a question tagged for the person still reaches the person", () => {
    const h = fakeHost();
    h.post(h.child(), "[HUMAIN] approve the release window", false);
    expect(h.appended).toHaveLength(1);
    expect(h.appended[0]![1]).toMatchObject({ inputRequest: { botId: "bot-team", threadId: "work" } });
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it("a hand-over from a bot of another person keeps today's card", () => {
    const h = fakeHost("bot-other");
    h.post(h.child(), "Which branch goes first?", false);
    expect(h.appended).toHaveLength(1);
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it("a one-way notice, which carries nothing back to a bot, keeps today's card", () => {
    const h = fakeHost();
    h.post(h.child({ oneWay: true, reply: "none" }), "Which branch goes first?", false);
    expect(h.appended.map(([threadId]) => threadId)).toContain("team-main");
    expect(h.notify).toHaveBeenCalledTimes(1);
  });
});
