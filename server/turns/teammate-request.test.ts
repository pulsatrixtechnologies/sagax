// M-20261211-008: a teammate's request is not the person's question, and one
// question is one card. Kiro and Orla are two bots of the same person; Mira
// is a bot of another person.
import { describe, expect, it, vi } from "vitest";

import type { WireMessage } from "../../shared/wire.ts";
import { createPostInputRequest } from "../index-leaves/postInputRequest.ts";
import { todayRows, type TodayMessage } from "../approvals/today-rows.ts";
import { addressedTo } from "../../shared/addressed-to.ts";
import { closeStrandedRequests, requestForRequester, requestInReply, strandedRequest, strandedRequestNote } from "./teammate-request.ts";

const OWNERS: Record<string, string> = { kiro: "person-a", orla: "person-a", mira: "person-b" };
const NAMES: Record<string, string> = { kiro: "Kiro", orla: "Orla", mira: "Mira" };
const deps = { sameOwner: (a: string, b: string) => OWNERS[a] === OWNERS[b], name: (id: string) => NAMES[id] };
const REQUEST = "Kiro, can you restart the import thread so the seven blocks land there, with the last ticket as not billable?";

describe("addressedTo", () => {
  it("reads an address at the start only", () => {
    expect(addressedTo(REQUEST, "Kiro")).toBe(true);
    expect(addressedTo("kiro : peux-tu relancer le fil ?", "Kiro")).toBe(true);
    expect(addressedTo("@Kiro which branch did you mean?", "Kiro")).toBe(true);
    expect(addressedTo("**Kiro**, which branch?", "Kiro")).toBe(true);
    expect(addressedTo("Kiro asked me for it: which account should I bill?", "Kiro")).toBe(false);
    expect(addressedTo("Should I ask Kiro, or bill the main account?", "Kiro")).toBe(false);
    expect(addressedTo("Kirol, which account?", "Kiro")).toBe(false);
    expect(addressedTo("@Kirol which account?", "Kiro")).toBe(false);
    expect(addressedTo(REQUEST, undefined)).toBe(false);
  });
});

describe("requestForRequester", () => {
  const child = { botId: "orla", parentId: "p" };
  it("is the requester's request when it names that bot of the same person", () => {
    expect(requestForRequester(child, { botId: "kiro" }, REQUEST, deps)).toBe(true);
  });
  it("is the person's question otherwise", () => {
    expect(requestForRequester(child, { botId: "kiro" }, "Which account should I bill?", deps)).toBe(false);
    expect(requestForRequester(child, { botId: "kiro" }, `[HUMAIN] ${REQUEST}`, deps)).toBe(false);
    // a bot of another person is never read as a teammate of this one
    expect(requestForRequester({ botId: "mira", parentId: "p" }, { botId: "kiro" }, REQUEST, deps)).toBe(false);
    expect(requestForRequester({ ...child, groupId: "room" }, { botId: "kiro" }, REQUEST, deps)).toBe(false);
    expect(requestForRequester({ ...child, cards: ["c1"] }, { botId: "kiro" }, REQUEST, deps)).toBe(false);
    expect(requestForRequester({ botId: "orla" }, { botId: "kiro" }, REQUEST, deps)).toBe(false);
  });
  it("reads the request off a finished reply", () => {
    const done = { ...child, status: "completed", result: `Read the notice.\nNEEDS INPUT: ${REQUEST}` };
    expect(requestInReply(done, { botId: "kiro" }, deps)).toBe(REQUEST);
    expect(requestInReply({ ...done, status: "failed" }, { botId: "kiro" }, deps)).toBeUndefined();
    expect(requestInReply({ ...done, result: "Read the notice. All seven blocks are in." }, { botId: "kiro" }, deps)).toBeUndefined();
  });
});

// The production shape: Kiro sent Orla a one-way notice; Orla's turn ended on
// a question. postInputRequest is the park hook of the runtime.
function parkHost() {
  const appended: Array<[string, Record<string, unknown>]> = [];
  const bots: Record<string, { id: string; name: string; threadId: string; color: string }> = {
    kiro: { id: "kiro", name: "Kiro", threadId: "kiro-main", color: "blue" },
    orla: { id: "orla", name: "Orla", threadId: "orla-main", color: "green" },
    mira: { id: "mira", name: "Mira", threadId: "mira-main", color: "red" },
  };
  const nodes: Record<string, Record<string, unknown>> = {
    "root-kiro": { id: "root-kiro", rootId: "root-kiro", botId: "kiro", threadId: "kiro-main" },
    "root-mira": { id: "root-mira", rootId: "root-mira", botId: "mira", threadId: "mira-main" },
  };
  const shownBefore = new Map<string, Record<string, unknown>>();
  const host: Record<string, any> = {
    botmailConfined: { shownFor: (_from: string, write: () => unknown) => write() },
    store: {
      bot: (id: string) => bots[id],
      taskByThread: (_botId: string, threadId: string) => ({ threadId, title: "@Kiro · work" }),
      isConfidentialThread: () => false,
      group: () => undefined,
      appendMessage: (threadId: string, message: Record<string, unknown>) => { appended.push([threadId, message]); return { id: `m${appended.length}` }; },
      patchTask: vi.fn(),
      patchGroup: vi.fn(),
    },
    coordinator: { node: (id: string) => nodes[id] },
    openInputRequests: new Map(),
    botMainThread: (botId: string) => bots[botId]?.threadId,
    newestQuestionCard: (threadId: string) => shownBefore.get(threadId),
    notify: vi.fn(),
    sameBotOwner: (a: string, b: string) => OWNERS[a] === OWNERS[b],
  };
  const notice = (sender = "kiro") => ({ id: "n1", rootId: `root-${sender}`, parentId: `root-${sender}`, botId: "orla", threadId: "work", reply: "none", oneWay: true });
  return { post: createPostInputRequest(() => host), notice, appended, host, shownBefore };
}

describe("a one-way notice's question for the person shows once (M-20261211-008)", () => {
  it("one card, in the asking bot's own conversation, when the sender is a bot of the same person", () => {
    const h = parkHost();
    h.post(h.notice(), "Which account should I bill?", false);
    expect(h.appended.map(([threadId]) => threadId)).toEqual(["orla-main"]);
    expect(h.host.notify).toHaveBeenCalledTimes(1);
    // the reminder too
    h.post(h.notice(), "Which account should I bill?", true);
    expect(h.appended.map(([threadId]) => threadId)).toEqual(["orla-main", "orla-main"]);
  });

  it("Today lists it once", () => {
    const h = parkHost();
    h.post(h.notice(), "Which account should I bill?", false);
    const messages = new Map<string, TodayMessage[]>();
    h.appended.forEach(([threadId, message], index) => messages.set(threadId, [...(messages.get(threadId) ?? []), { id: `m${index + 1}`, at: 100, ...message } as TodayMessage]));
    const bots = [{ id: "kiro", name: "Kiro" }, { id: "orla", name: "Orla" }];
    const rows = todayRows({
      bots: () => bots, bot: (id) => bots.find((bot) => bot.id === id),
      threads: (botId) => [{ threadId: `${botId}-main` }],
      messages: (threadId) => messages.get(threadId) ?? [],
      isViewers: () => true, proposals: () => [], project: (_threadId, message) => message,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ botId: "orla", threadId: "orla-main" });
  });

  it("a restart tracks a copy shown before in the sender's conversation without a new one", () => {
    const h = parkHost();
    const question = "Which account should I bill?";
    h.shownBefore.set("orla-main", { id: "old-own", tool: { name: `Orla needs your input: ${question}` }, inputRequest: {} });
    h.shownBefore.set("kiro-main", { id: "old-sender", tool: { name: `Orla needs your input: ${question}` }, inputRequest: {} });
    h.post(h.notice(), question, false, true);
    expect(h.appended).toEqual([]);
    expect(h.host.openInputRequests.get("work")).toEqual([{ threadId: "orla-main", messageId: "old-own" }, { threadId: "kiro-main", messageId: "old-sender" }]);
  });

  it("a notice from a bot of another person keeps both cards, each person their own", () => {
    const h = parkHost();
    h.post(h.notice("mira"), "Which account should I bill?", false);
    expect(h.appended.map(([threadId]) => threadId)).toEqual(["orla-main", "mira-main"]);
  });
});

describe("rows a teammate's request left waiting on the person close (M-20261211-008)", () => {
  const opened = (botId: string) => ({ openedBy: { botId, name: NAMES[botId]!, kind: "work" as const, at: 1 } });
  const tasks: Record<string, ReturnType<typeof opened>> = { "orla:work": opened("kiro"), "orla:work-2": opened("kiro"), "orla:work-3": opened("mira") };
  const row = (threadId: string, id: string, work: string, question: string, extra: Record<string, unknown> = {}) => ({
    threadId,
    message: { id, at: 100, role: "bot", kind: "activity", inputRequest: { botId: "orla", threadId: work, botName: "Orla", title: "@Kiro · work", question, ...extra } } as unknown as WireMessage,
  });

  // the fixture: the production pair (one ask, two conversations), a real
  // question, a request naming a bot of another person, one already answered
  const fixture = [
    row("orla-main", "own", "work", REQUEST),
    row("kiro-main", "sender", "work", REQUEST),
    row("orla-main", "real", "work-2", "Which account should I bill?"),
    row("orla-main", "other-person", "work-3", "Mira, can you restart the import thread?"),
    row("orla-main", "answered", "work", REQUEST, { answered: true }),
  ];

  it("closes the two rows of the production pair, tells the work once and keeps the rest: 2 of 5", () => {
    const closed: Array<{ id: string; note: string; quiet: boolean }> = [];
    const count = closeStrandedRequests({
      ...deps,
      open: () => fixture,
      task: (botId, threadId) => tasks[`${botId}:${threadId}`],
      close: (found, note, quiet) => { closed.push({ id: found.message.id, note, quiet }); return true; },
      localeFor: (threadId) => (threadId === "kiro-main" ? "fr" : "en"),
    });
    expect(count).toBe(2);
    expect(closed).toEqual([
      { id: "own", note: strandedRequestNote("Kiro", "en"), quiet: false },
      { id: "sender", note: strandedRequestNote("Kiro", "fr"), quiet: true },
    ]);
    expect(strandedRequestNote("Kiro")).toContain("This question was for Kiro, not for the person");
    expect(strandedRequestNote("Kiro", "fr")).toContain("Cette question s'adressait à Kiro, pas à la personne");
  });

  it("an attention card of the same ask is found too; a tagged one is not", () => {
    const card = (text: string) => ({ id: "c", at: 1, attention: { kind: "question", items: [{ text }], botId: "orla", botName: "Orla", threadId: "work", sourceMessageId: "s" } } as unknown as WireMessage);
    const read = { ...deps, task: (botId: string, threadId: string) => tasks[`${botId}:${threadId}`] };
    expect(strandedRequest(card(REQUEST), read)).toEqual({ name: "Kiro" });
    expect(strandedRequest(card(`[HUMAIN] ${REQUEST}`), read)).toBeUndefined();
  });
});
