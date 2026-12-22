// GAP-7b (#9705): the project a cost is counted under, found when it is
// recorded, for a bot's thread and for a group conversation's.
import { describe, expect, it } from "vitest";

import { withProjectCode } from "./project-code.ts";

const ledger = {
  taskByThread: (botId: string, threadId: string) => (botId === "scout" && threadId === "t-bot" ? { projectId: "p1" } : undefined),
  project: (botId: string, projectId: string) => (botId === "scout" && projectId === "p1" ? { name: "Aurora" } : undefined),
  groupByThread: (threadId: string) => (threadId === "t-room" || threadId === "t-loose" ? { id: "g1" } : undefined),
  groupTaskByThread: (groupId: string, threadId: string) => (groupId === "g1" && threadId === "t-room" ? { projectId: "p2" } : {}),
  groupProject: (groupId: string, projectId: string) => (groupId === "g1" && projectId === "p2" ? { name: "Birch" } : undefined),
};

describe("withProjectCode", () => {
  it("counts a bot's thread under its project", () => {
    expect(withProjectCode(ledger, { botId: "scout", threadId: "t-bot", costUsd: 1 })).toEqual({ botId: "scout", threadId: "t-bot", costUsd: 1, projectCode: "Aurora" });
  });

  it("counts a group conversation under the group's project, whichever bot spoke", () => {
    expect(withProjectCode(ledger, { botId: "scout", threadId: "t-room" })).toHaveProperty("projectCode", "Birch");
  });

  it("leaves a thread under no project, or an unknown one, uncoded", () => {
    for (const threadId of ["t-loose", "t-unknown", ""]) {
      expect(withProjectCode(ledger, { botId: "scout", threadId })).not.toHaveProperty("projectCode");
    }
  });
});
