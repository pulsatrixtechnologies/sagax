// The conversation's verdict on a project's folder (M-20261216-012), next to
// the roots it shuts it in: the bot's workspace is named, so projects/ of it
// stays out, unless every person the conversation's files reach, and every
// reader named, is the bot's person.
import { describe, expect, it } from "vitest";

import { createClosedProjectsForThread, createConversationPeople } from "./messageFileRootsForThread.ts";

const bots: Record<string, { id: string; ownerUserId: string; threadId: string }> = {
  "b-alice": { id: "b-alice", ownerUserId: "pr_alice", threadId: "t-alice-main" },
  "b-alice-2": { id: "b-alice-2", ownerUserId: "pr_alice", threadId: "t-alice-2-main" },
  "b-bob": { id: "b-bob", ownerUserId: "pr_bob", threadId: "t-bob-main" },
};
const tasks: Record<string, { ownerPrincipalId?: string }> = {
  "t-alice-own": { ownerPrincipalId: "pr_alice" },
  "t-bob-on-alice": { ownerPrincipalId: "PR_Bob" },
};
const directThreads: Record<string, string> = { "t-alice-own": "b-alice", "t-bob-on-alice": "b-alice", "t-alice-main": "b-alice" };
const rooms: Record<string, { memberIds: string[]; humanIds?: string[]; createdBy?: string; ownerId?: string | null }> = {
  "t-room-alice": { memberIds: ["b-alice", "b-alice-2"], humanIds: ["pr_alice"], createdBy: "pr_alice", ownerId: "pr_alice" },
  "t-room-both": { memberIds: ["b-alice"], humanIds: ["pr_alice", "pr_bob"], createdBy: "pr_alice" },
  "t-room-bobs-bot": { memberIds: ["b-alice", "b-bob"], humanIds: ["pr_alice"], createdBy: "pr_alice" },
  "t-room-bot-dm": { memberIds: ["b-alice", "b-bob"] },
};

function host(kind: "perspicax" | "solo" = "perspicax") {
  return {
    IDENTITY: { kind },
    workspaceDir: (id: string) => `/data/workspaces/${id}`,
    effectiveBotOwner: (bot: { ownerUserId?: string }) => bot.ownerUserId ?? "pr_local",
    store: {
      bot: (id: string) => bots[id],
      botByThread: (threadId: string) => bots[directThreads[threadId] ?? ""],
      groupByThread: (threadId: string) => rooms[threadId],
      taskByThread: (_botId: string, threadId: string) => tasks[threadId],
    },
  };
}

describe("closedProjectsForThread", () => {
  const closed = (threadId: string, readers: Array<string | undefined> = [], botId = "b-alice", kind: "perspicax" | "solo" = "perspicax") =>
    createClosedProjectsForThread(() => host(kind))(botId, threadId, readers);
  const shut = ["/data/workspaces/b-alice"];

  it("leaves it open in the bot person's own conversations, the bot's main one included", () => {
    expect(closed("t-alice-own")).toEqual([]);
    expect(closed("t-alice-main")).toEqual([]);
    expect(closed("t-alice-own", ["pr_alice", undefined, ""])).toEqual([]);
  });

  it("shuts it in another person's conversation of the bot, and to any other reader", () => {
    expect(closed("t-bob-on-alice")).toEqual(shut);
    expect(closed("t-bob-on-alice", ["pr_alice"])).toEqual(shut);
    // the person's own conversation, read or spoken in by someone else
    expect(closed("t-alice-own", ["pr_bob"])).toEqual(shut);
  });

  it("opens a room only when everyone it reaches is the bot's person", () => {
    expect(closed("t-room-alice", ["pr_alice"])).toEqual([]);
    expect(closed("t-room-both", ["pr_alice"])).toEqual(shut);
    // a bot of another person in the room carries its person there
    expect(closed("t-room-bobs-bot", ["pr_alice"])).toEqual(shut);
    expect(closed("t-room-bot-dm")).toEqual(shut);
  });

  it("shuts it when the bot is gone, and never on a server of one person", () => {
    expect(closed("t-x", [], "b-gone")).toEqual(["/data/workspaces/b-gone"]);
    expect(closed("t-bob-on-alice", ["pr_bob"], "b-alice", "solo")).toEqual([]);
  });

  it("names the people of a conversation once each, in lower case", () => {
    const people = createConversationPeople(() => host());
    expect(people("t-bob-on-alice")).toEqual(["pr_bob"]);
    expect(people("t-alice-main")).toEqual(["pr_alice"]);
    expect(people("t-room-bobs-bot")).toEqual(["pr_alice", "pr_bob"]);
  });
});
