import { describe, expect, it, vi } from "vitest";

import { cancelUnfinishedRuns, interruptRunTurns } from "./routine-stops.ts";
import type { RoutineRun } from "./routines.ts";

const run = (over: Partial<RoutineRun> & Pick<RoutineRun, "id" | "status">): RoutineRun => ({
  routineId: "r1",
  routineName: "Check",
  botId: "b1",
  target: "bot",
  scheduledFor: 1,
  manual: false,
  createdAt: 1,
  ...over,
} as RoutineRun);

describe("cancelUnfinishedRuns", () => {
  it("cancels queued and waiting runs of the routine, and names why", () => {
    const runs = [
      run({ id: "q", status: "queued" }),
      run({ id: "w", status: "waiting", threadId: "t1", attention: "Which one?" }),
      run({ id: "live", status: "running", threadId: "t2" }),
      run({ id: "other", status: "waiting", routineId: "r2", threadId: "t3" }),
    ];
    const { cancelled, waited } = cancelUnfinishedRuns(runs, "r1", 99, "paused");
    expect(cancelled.map((candidate) => candidate.id)).toEqual(["q", "w"]);
    expect(waited.map((candidate) => candidate.id)).toEqual(["w"]);
    expect(runs[0]).toMatchObject({ status: "cancelled", error: "The routine was paused before this run started", finishedAt: 99 });
    expect(runs[1]).toMatchObject({ status: "cancelled", error: "The routine was paused while this run waited for you", finishedAt: 99, attention: undefined });
    expect(runs[2].status).toBe("running");
    expect(runs[3].status).toBe("waiting");
  });
});

describe("interruptRunTurns", () => {
  it("interrupts a waiting run's turn unless the person started that turn", async () => {
    const interrupted: string[] = [];
    const options = {
      interruptTurn: vi.fn(async (_botId: string, threadId: string) => { interrupted.push(threadId); }),
      personTurn: (threadId: string) => threadId === "mine",
    };
    interruptRunTurns([run({ id: "a", status: "cancelled", threadId: "theirs" }), run({ id: "b", status: "cancelled", threadId: "mine" })], options);
    await Promise.resolve();
    expect(interrupted).toEqual(["theirs"]);
  });
});
