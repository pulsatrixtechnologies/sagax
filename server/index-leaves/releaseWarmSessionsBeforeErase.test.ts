import { describe, expect, it } from "vitest";

import { releaseWarmSessionsBeforeErase, type WarmReleaseHost } from "./releaseWarmSessionsBeforeErase.ts";

describe("releaseWarmSessionsBeforeErase", () => {
  it("forgets every idle session, then awaits release of the bot's threads and of a room thread, before it resolves", async () => {
    const order: string[] = [];
    const release: Record<string, () => void> = {};
    const host: WarmReleaseHost = {
      store: {
        tasks: () => [{ threadId: "task-1" }],
        groups: [
          { id: "room", threadId: "room-1", memberIds: ["bot", "other"] },
          { id: "elsewhere", threadId: "other-room", memberIds: ["other"] },
        ],
        groupTasks: (groupId) => groupId === "room" ? [{ threadId: "room-task" }] : [{ threadId: "other-task" }],
        botByThread: (threadId) => threadId === "room-1" || threadId === "room-task" ? null : { id: "bot", modelSelection: { instanceId: "claude" } },
        projectBotForTask: () => ({ id: "bot", modelSelection: { instanceId: "claude-task" } }),
      },
      idleEngines: { forget: (threadId) => { order.push(`forget:${threadId}`); } },
      registry: {
        get: (instanceId) => ({
          adapter: {
            releaseWarmSession: (threadId) => {
              order.push(`release:${threadId}:${instanceId}`);
              return new Promise<void>((resolve) => { release[threadId] = resolve; });
            },
          },
        }),
      },
    };
    let settled = false;
    const pending = releaseWarmSessionsBeforeErase(host, { id: "bot", threadId: "bot-thread", modelSelection: { instanceId: "claude" } });
    void pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(order.filter((step) => step.startsWith("forget:"))).toEqual([
      "forget:bot-thread", "forget:task-1", "forget:room-1", "forget:room-task",
    ]);
    expect(order).toContain("release:room-1:claude");
    expect(order).toContain("release:room-task:claude");
    expect(order).toContain("release:task-1:claude-task");
    expect(order.some((step) => step.includes("other-room") || step.includes("other-task"))).toBe(false);
    expect(order.indexOf("forget:room-1")).toBeLessThan(order.indexOf("release:room-1:claude"));
    expect(settled).toBe(false);
    for (const resolve of Object.values(release)) resolve();
    await pending;
    expect(settled).toBe(true);
  });
});
