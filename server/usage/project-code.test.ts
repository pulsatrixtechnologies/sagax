// GAP-7b (#9705): the project a cost is counted under, found when it is
// recorded.
import { describe, expect, it } from "vitest";

import { withProjectCode } from "./project-code.ts";
import { foldSurfaceUsage } from "./surface-usage.ts";
import type { UsageRow } from "./usage-ledger.ts";

const ledger = {
  bot: (botId: string) => (botId === "chat" ? { temporary: { surface: true } } : {}),
  taskByThread: (_botId: string, threadId: string) => (threadId === "t-bot" ? { projectId: "p1" } : undefined),
  project: (_botId: string, projectId: string) => (projectId === "p1" ? { name: "Aurora" } : undefined),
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

  // a voice row has only this to say it belongs to a person's private Chat bot
  it("keeps the project of a private Chat bot out of what others read", () => {
    const row: UsageRow = {
      at: "2026-12-01T10:00:00.000Z", botId: "chat", botName: "Chat", threadId: "t-bot", instanceId: "xaiVoice", driverKind: "xai-voice",
      model: "speech", input: 10, output: 0, costUsd: 1, trigger: { kind: "user", principalId: "pr_ada" }, ownerPrincipalId: "pr_ada",
    };
    const booked = withProjectCode(ledger, row);
    expect(foldSurfaceUsage([booked], "pr_ada")).toEqual([expect.objectContaining({ projectCode: "Aurora", threadId: "t-bot" })]);
    const [others] = foldSurfaceUsage([booked], "pr_admin");
    expect(others).toMatchObject({ threadId: "", costUsd: 1 });
    expect(others).not.toHaveProperty("projectCode");
  });
});
