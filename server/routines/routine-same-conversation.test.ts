import { describe, expect, it } from "vitest";

import type { RoutineRun } from "./routine-run-types.ts";
import { continuedConversation, previousEventThread } from "./routine-same-conversation.ts";

function run(partial: Partial<RoutineRun> & Pick<RoutineRun, "id" | "routineId" | "botId">): RoutineRun {
  return {
    routineName: "Hook",
    target: "bot",
    runOn: "maus",
    scheduledFor: 1,
    status: "completed",
    manual: false,
    createdAt: 1,
    ...partial,
  };
}

describe("sameConversation (#5601)", () => {
  it("finds the latest other run's thread for the same trigger and bot (newest first)", () => {
    const runs = [
      run({ id: "r2", routineId: "hook-1", botId: "bot-a", threadId: "t2" }),
      run({ id: "r1", routineId: "hook-1", botId: "bot-a", threadId: "t1" }),
      run({ id: "other", routineId: "hook-2", botId: "bot-a", threadId: "tx" }),
    ];
    // Starting r3: newest earlier run of hook-1 is r2.
    expect(previousEventThread(runs, { id: "r3", routineId: "hook-1", botId: "bot-a" })).toBe("t2");
    // First run of a trigger: nothing to continue.
    expect(previousEventThread([{ id: "r1", routineId: "hook-1", botId: "bot-a" } as RoutineRun], { id: "r1", routineId: "hook-1", botId: "bot-a" })).toBeNull();
  });

  it("joins the previous thread when it still exists; otherwise starts fresh (Sagax: same bot chat report)", () => {
    const runs = [
      run({ id: "r2", routineId: "hook-1", botId: "bot-a" }),
      run({ id: "r1", routineId: "hook-1", botId: "bot-a", threadId: "task-1" }),
    ];
    const next = run({ id: "r2", routineId: "hook-1", botId: "bot-a", sameConversation: true });
    expect(continuedConversation(runs, next, (threadId) => threadId === "task-1")).toBe("task-1");
    expect(continuedConversation(runs, next, () => false)).toBeNull();
  });
});
