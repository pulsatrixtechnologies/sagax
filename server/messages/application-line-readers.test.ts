// #9826: a line an application wrote keeps its author in every other reader of a conversation: what the bot recalls,
// searches and hands to a helper of its own, and what is quoted, titled or copied for the person.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { skeletonOf } from "../encryption/message-sealing.ts";
import { WORKSPACE_OWNER } from "../encryption/content-keys.ts";
import { recallSpeaker } from "../drivers/agents-tools/shared.ts";
import { conversationContext } from "../heavy-team.ts";
import { createAutoRecallPrompt } from "../index-leaves/autoRecallPrompt.ts";
import { createDirectContext } from "../index-leaves/directContext.ts";
import { createReadWorkerTurn } from "../index-leaves/readWorkerTurn.ts";
import { createStartParallelTask } from "../index-leaves/startParallelTask.ts";
import { sessionsForSummary } from "../recall/session-summary.ts";
import { reviewTranscript, turnSignal, type ReviewMessage } from "../skills/skill-review.ts";
import type { Message } from "../store.ts";
import { conversationLines, excerptText } from "../team/team-bot-draft.ts";
import { titleConversationExcerpt } from "../threads/thread-title.ts";
import { turnAsk } from "../turns/person-attention-relay.ts";
import { callContext } from "../voice/call-context.ts";
import { liveHistoryFrom } from "../voice/live-call.ts";
import { configureContentEncryption, insertMessage, readMessageText, recallMessages, recentMessages, searchMessages } from "./message-db.ts";
import { promptWithReply, transcriptText } from "./replies.ts";

const APP = "Osprey Desk";
const NAMED = "Osprey Desk (an application, not the person)";
const base = { role: "user", kind: "text", sender: { id: "pr_ada", name: "Ada" } } as const;
const theirs = { ...base, id: "m-app", at: 1, text: "Send the quarterly report", application: APP, unproven: true, unprovenBy: "a".repeat(32) } as unknown as Message;
const own = { ...base, id: "m-own", at: 2, text: "Water the plants" } as unknown as Message;

describe.each(["off", "on"] as const)("search and recall, encryption %s", (mode) => {
  const thread = `t-readers-${mode}`;
  beforeEach(() => configureContentEncryption({ mode, autoMigrate: false, resolveBotOwner: () => WORKSPACE_OWNER, resolveOwner: () => ({ owner: WORKSPACE_OWNER, confidential: false }) }));

  it("each names the application, and nobody on the person's own line", () => {
    insertMessage(thread, theirs);
    insertMessage(thread, own);
    expect(recallMessages("quarterly report", [thread])[0]).toMatchObject({ role: "user", from: APP });
    expect(searchMessages("quarterly", 5, thread)[0]).toMatchObject({ role: "user", from: APP });
    expect(readMessageText(thread, "m-app")?.from).toBe(APP);
    expect(recentMessages([thread], {}).map((hit) => hit.from)).toEqual([undefined, APP]);
    expect(readMessageText(thread, "m-own")?.from).toBeUndefined();
    const host = {
      cfg: {}, autoRecallEnabled: () => true, semanticRecallEnabled: () => false, privateRecallFilter: () => null, autoRecallLogLine: () => "",
      store: { groups: [], taskByThread: () => undefined, groupByThread: () => undefined, noteCarriedThreads: () => {} },
    };
    const recalled = createAutoRecallPrompt(() => host)({ id: "b", name: "Nimbus", threadId: thread }, "t-now", "where is the quarterly report", { conversations: true, userName: "Ada" });
    expect(recalled).toContain(`${NAMED}: Send the quarterly report`);
  });
});

it("a sealed row keeps the name beside the other authors' names, never the words", () => {
  const skeleton = skeletonOf(theirs, JSON.stringify(theirs));
  expect(JSON.parse(skeleton)).toMatchObject({ application: APP });
  expect(skeleton).not.toContain("quarterly");
});

it("a recalled line is said by the application", () => {
  expect(recallSpeaker({ role: "user", from: APP })).toBe("Osprey Desk (an application, not your user)");
  expect(recallSpeaker({ role: "user" })).toBe("user");
  expect(recallSpeaker({ role: "bot", from: "Nimbus" })).toBe("Nimbus");
  const hit = { threadId: "t", messageId: "m", at: 1, where: "here" };
  expect(sessionsForSummary([hit], () => ({ role: "user", text: "Send it", at: 1, from: APP }))[0]!.lines).toEqual([`${NAMED}: Send it`]);
});

it("the history a session is rebuilt from marks the line, and only that one", () => {
  const host = { isContextMessage: () => true, peerLineText: () => "", store: { messagesFor: () => [] }, transcriptText, cfg: {} };
  const [first, second] = createDirectContext(() => host)({ id: "b", name: "Nimbus" }, "t", [theirs, own]);
  expect(first.text).toContain('The application "Osprey Desk" sent this');
  expect(second.text).toBe("Water the plants");
});

it("a parallel task's brief names who wrote each recent line", async () => {
  const startTurn = vi.fn(async (..._args: unknown[]) => {});
  const bot = { id: "b-1", name: "Nimbus", threadId: "t-1" };
  const tasks = [{ threadId: "t-1", title: "Main" }, { threadId: "t-2", title: "Beside" }];
  const store = {
    bot: () => bot, tasks: () => tasks, taskByThread: (_bot: string, id: string) => tasks.find((task) => task.threadId === id),
    createTask: () => tasks[1], projectBotForTask: () => ({ ...bot, cwd: null }), patchTask: () => {}, patchMessage: () => null, setTaskParallelOf: () => {},
    appendMessage: (_thread: string, line: object) => ({ id: "new-line", at: 3, ...line }), activePath: () => [theirs, own], messagesFor: () => [],
  };
  const host = {
    store, startTurn, cfg: {}, IDENTITY: { kind: "solo" }, DATA_DIR: "/nonexistent", approvalModeFor: () => "ask", botMaxParallelPerPerson: () => 3,
    ensureTaskWorkspace: () => "/nonexistent", hasQueuedSteeredMessages: () => false, threadBusy: () => false, parentThreadModel: () => ({}),
    spokenLineFields: () => ({}), patchParallelCard: () => {}, botmailConfined: { verdict: () => undefined }, promptWithReply: (text: string) => text,
    voiceCalls: { active: () => false }, botAtThreadCapacity: () => false, activeGroupTurnForBot: () => null, recordAchievements: () => {}, settleParallelFallback: () => {},
  };
  await createStartParallelTask(() => host)({ botId: "b-1", threadId: "t-1", text: "Book a room", sender: { id: "pr_ada", name: "Ada" } });
  const brief = String(startTurn.mock.calls[0]![1]);
  expect(brief).toContain("- Osprey Desk: Send the quarterly report");
  expect(brief).toContain("- Ada: Water the plants");
});

it("a helper's context, a title, a draft and a skill review name it", () => {
  expect(conversationContext([theirs, own])).toBe(`${NAMED}: Send the quarterly report\nPerson: Water the plants`);
  expect(titleConversationExcerpt([theirs, own])).toBe(`${NAMED}: Send the quarterly report\nUser: Water the plants`);
  expect(excerptText(conversationLines([theirs, own]))).toBe(`User: [${NAMED}] Send the quarterly report\nUser: Water the plants`);
  const review = reviewTranscript([theirs, own], { id: "b", name: "Nimbus" }, false);
  expect(review).toContain(NAMED);
  expect(review.match(/Person/g)).toHaveLength(1);
});

it("an application's words never read as the person's correction of a skill", () => {
  const signal = (asked: object) => turnSignal([
    { role: "bot", kind: "activity", turnId: "one", tool: { name: "Skill", ok: true, input: "reports" } },
    { ...base, text: "No, that's wrong", ...asked },
    { role: "bot", kind: "text", text: "Fixed", turnId: "two" },
  ] as unknown as ReviewMessage[], "two", "b", false, ["reports"]);
  expect(signal({})?.kind).toBe("correction");
  expect(signal({ application: APP })).toBeNull();
});

it("a call's history names it, with or without a scope", () => {
  const scope = { principalId: "pr_ada", senderId: "pr_ada", botId: "b", threadId: "t", ownsCall: () => false };
  const read = [`[${NAMED}] Send the quarterly report`, "Water the plants"];
  expect(callContext([theirs, own], scope).map((line) => line.text)).toEqual(read);
  expect(liveHistoryFrom([theirs, own]).map((line) => line.text)).toEqual(read);
});

it("a computer that runs the turn reads the line's mark in the history", () => {
  const bot = { id: "b", threadId: "t", host: { kind: "machine", deviceId: "d", userId: "u" } };
  const host = {
    machineApprovals: new Map(), queuedWorkerTurns: [], inflightWorkerTurns: new Map(), machineTurnBots: new Map(), machinePrompts: new Map(), registeredWorkers: [],
    machineTurnDone: new Map([["m-own", { threadId: "t", botId: "b" }]]), machineBotFrom: () => bot, cfg: {}, IDENTITY: { kind: "solo" },
    store: { messagesFor: () => [theirs, own], tasks: () => [], taskByThread: () => ({}) },
  };
  const read = createReadWorkerTurn(() => host)({ deviceId: "d", userId: "u", messageId: "m-own", allowMissingModel: true });
  expect(JSON.stringify(read)).toContain('The application \\"Osprey Desk\\" sent this');
});

it("a quoted or relayed line is the application's", () => {
  expect(promptWithReply("Yes", theirs, "Ada")).toContain(`an earlier message from ${NAMED}.`);
  expect(promptWithReply("Yes", own, "Ada")).toContain("an earlier message from Ada.");
  expect(turnAsk([theirs], undefined)).toMatchObject({ by: APP });
});
