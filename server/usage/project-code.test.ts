// GAP-7b (#9705): the project a cost is counted under, found when it is
// recorded.
import { describe, expect, it } from "vitest";

import { withProjectCode } from "./project-code.ts";

const ledger = {
  taskByThread: (botId: string, threadId: string) => (botId === "scout" && threadId === "t-bot" ? { projectId: "p1" } : undefined),
  project: (botId: string, projectId: string) => (botId === "scout" && projectId === "p1" ? { name: "Aurora" } : undefined),
};

describe("withProjectCode", () => {
  it("counts a bot's thread under its project", () => {
    expect(withProjectCode(ledger, { botId: "scout", threadId: "t-bot", costUsd: 1 })).toEqual({ botId: "scout", threadId: "t-bot", costUsd: 1, projectCode: "Aurora" });
  });

  it("leaves a thread under no project, or an unknown one, uncoded", () => {
    for (const threadId of ["t-unknown", ""]) {
      expect(withProjectCode(ledger, { botId: "scout", threadId })).not.toHaveProperty("projectCode");
    }
  });
});
