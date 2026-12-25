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
