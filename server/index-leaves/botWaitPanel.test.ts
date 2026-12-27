import { describe, expect, it } from "vitest";
import { threadOwner } from "../threads/thread-privacy.ts";
import { createBotWaitPanel } from "./botWaitPanel.ts";
import { createScrubConfidentialThreads } from "./scrubConfidentialThreads.ts";

function setup() {
  const bot = { id: "bot-1", ownerUserId: "pr_bob" };
  const tasks = new Map<string, { threadId: string; ownerPrincipalId?: string; confidential?: boolean }>([
    ["t-bob", { threadId: "t-bob" }],
    ["t-ana", { threadId: "t-ana", ownerPrincipalId: "pr_ana" }],
    ["t-ana-private", { threadId: "t-ana-private", ownerPrincipalId: "pr_ana", confidential: true }],
  ]);
  const frames: Record<string, unknown>[] = [];
  const state = { delegated: false, waits: [...tasks.keys()].map((threadId) => ({ id: `w-${threadId}`, label: `label ${threadId}`, threadId })) };
  const host: Record<string, any> = {
    store: { bot: (id: string) => id === bot.id ? bot : null, taskByThread: (_bot: string, threadId: string) => tasks.get(threadId) },
    botWaits: { list: () => state.waits.slice() },
    privateThreadOwner: threadOwner,
    effectiveBotOwner: () => bot.ownerUserId,
    channelFilterViewerId: (auth: { viewer?: string }) => auth.viewer,
    directChatOf: (_bot: string, threadId: string) => tasks.has(threadId),
    botThreadReadable: (_bot: unknown, threadId: string, viewer?: string) => !viewer || threadOwner(tasks.get(threadId), bot.ownerUserId) === viewer,
    delegatedRequest: () => state.delegated,
    confidentialThreadIds: () => new Set([...tasks.values()].filter((task) => task.confidential).map((task) => task.threadId)),
    scrubConfidentialThreads: createScrubConfidentialThreads(() => ({})),
    broadcast: (frame: Record<string, unknown>) => frames.push(frame),
  };
  const panel = createBotWaitPanel(() => host);
  panel.wire();
  const seen = (viewer?: string) => panel.deps().visibleWaits({ viewer }, bot.id).map((wait: { threadId: string }) => wait.threadId);
  const end = (threadId: string) => {
    state.waits = state.waits.filter((wait) => wait.threadId !== threadId);
    host.botWaits.onListChange(bot.id, threadId);
  };
  return { tasks, frames, state, seen, end };
}

describe("the wait rows of a bot's panel", () => {
  it("shows a person every wait of their own conversations and nobody else's", () => {
    const { seen } = setup();
    expect(seen("pr_ana")).toEqual(["t-ana", "t-ana-private"]);
    expect(seen("pr_bob")).toEqual(["t-bob"]);
    expect(seen("pr_carl")).toEqual([]);
    // the operator at this computer
    expect(seen()).toEqual(["t-bob", "t-ana", "t-ana-private"]);
  });

  it("follows the thread rows' rule for a request on the person's behalf", () => {
    const { seen, state } = setup();
    state.delegated = true;
    expect(seen("pr_ana")).toEqual(["t-ana"]);
    expect(seen()).toEqual(["t-bob", "t-ana"]);
  });

  it("drops the wait of a deleted conversation at once", () => {
    const { seen, tasks } = setup();
    tasks.delete("t-ana-private");
    expect(seen("pr_ana")).toEqual(["t-ana"]);
    expect(seen("pr_bob")).toEqual(["t-bob"]);
  });

  it("sends the refresh to the person of the conversation, deleted or not", () => {
    const { frames, seen, tasks, end } = setup();
    end("t-ana");
    expect(frames).toEqual([{ kind: "bot.tasks", botId: "bot-1", threadId: "t-ana", audience: "pr_ana" }]);
    frames.length = 0;
    seen("pr_ana");
    tasks.delete("t-ana-private");
    end("t-ana-private");
    expect(frames).toEqual([{ kind: "bot.tasks", botId: "bot-1", threadId: "t-ana-private", audience: "pr_ana" }]);
  });

  it("sends no refresh for a deleted conversation whose waits nobody read", () => {
    const { frames, tasks, end } = setup();
    tasks.delete("t-ana");
    end("t-ana");
    expect(frames).toEqual([]);
  });
});

describe("the waits and check-backs on the calendar", () => {
  const at = Date.parse("2026-12-28T15:00:00Z");
  function calendar() {
    const bots: Record<string, { id: string; ownerUserId: string }> = { "bot-1": { id: "bot-1", ownerUserId: "pr_bob" }, "bot-2": { id: "bot-2", ownerUserId: "pr_dan" } };
    const waits = [
      { id: "w-check", botId: "bot-1", threadId: "t-bob", label: "the report", condition: { kind: "time_reached", at }, expiresAt: at + 3_600_000 },
      { id: "w-file", botId: "bot-1", threadId: "t-ana", label: "the export", condition: { kind: "file_exists", path: "/x" }, expiresAt: at + 7_200_000 },
      { id: "w-dan", botId: "bot-2", threadId: "t-dan", label: "not yours", condition: { kind: "time_reached", at }, expiresAt: at + 3_600_000 },
    ];
    const owners: Record<string, string> = { "t-bob": "pr_bob", "t-ana": "pr_bob", "t-dan": "pr_dan" };
    const host: Record<string, any> = {
      store: { bot: (id: string) => bots[id] ?? null, taskByThread: (_bot: string, threadId: string) => ({ threadId }) },
      botWaits: { owners: () => ["bot-1", "bot-2", "bot-gone"], list: (botId: string) => waits.filter((wait) => wait.botId === botId) },
      privateThreadOwner: (_task: unknown, owner: string) => owner,
      effectiveBotOwner: (bot: { ownerUserId: string }) => bot.ownerUserId,
      channelFilterViewerId: (auth: { viewer?: string }) => auth.viewer,
      authzViewerFromId: (id: string) => ({ id }),
      botFacts: (bot: unknown) => bot,
      canOnBot: (viewer: { id: string }, _right: string, bot: { ownerUserId: string }) => viewer.id === bot.ownerUserId,
      directChatOf: () => true,
      botThreadReadable: (_bot: unknown, threadId: string, viewer?: string) => !viewer || owners[threadId] === viewer,
      delegatedRequest: () => false,
    };
    return createBotWaitPanel(() => host);
  }

  it("gives each one the time it is due, and only the ID, bot and label", () => {
    expect(calendar().calendarWaits({ viewer: "pr_bob" })).toEqual([
      { id: "w-check", botId: "bot-1", label: "the report", kind: "check_back", at },
      { id: "w-file", botId: "bot-1", label: "the export", kind: "wait", at: at + 7_200_000 },
    ]);
  });

  it("keeps a person to the bots they may use", () => {
    expect(calendar().calendarWaits({ viewer: "pr_dan" }).map((wait: { id: string }) => wait.id)).toEqual(["w-dan"]);
    expect(calendar().calendarWaits({ viewer: "pr_carl" })).toEqual([]);
  });
});
