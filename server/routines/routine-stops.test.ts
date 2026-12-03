import { describe, expect, it, vi } from "vitest";

import { ROUTINE_WAITING_ON_TEAMMATES } from "../../shared/routines.ts";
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

  it.each<[string, Partial<RoutineRun>]>([
    ["its waitingOn", { waitingOn: "teammates" }],
    ["the attention line it was saved with", { attention: ROUTINE_WAITING_ON_TEAMMATES }],
  ])("keeps a run whose wait is on its teammates (%s): their work still settles it", async (_marker, over) => {
    const interrupted: string[] = [];
    const runs = [
      run({ id: "handed", status: "waiting", threadId: "t1", waitingSince: 5, ...over }),
      run({ id: "question", status: "waiting", threadId: "t2", attention: "Which account should I use?" }),
    ];
    const { cancelled, waited } = cancelUnfinishedRuns(runs, "r1", 99, "deleted");
    expect(cancelled.map((candidate) => candidate.id)).toEqual(["question"]);
    expect(waited.map((candidate) => candidate.id)).toEqual(["question"]);
    expect(runs[0]).toMatchObject({ status: "waiting", waitingSince: 5 });
    expect(runs[0].error).toBeUndefined();
    expect(runs[0].finishedAt).toBeUndefined();
    // and nothing of that run's turn is cut short
    interruptRunTurns(cancelled, { interruptTurn: async (_botId: string, threadId: string) => { interrupted.push(threadId); } });
    await Promise.resolve();
    expect(interrupted).toEqual(["t2"]);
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

  it("interrupts a room goal's turn the same way, and leaves a turn the person typed in that room running", async () => {
    const goals: Array<{ groupId: string; threadId: string }> = [];
    const turns: string[] = [];
    const options = {
      interruptGoal: vi.fn(async (groupId: string, threadId: string) => { goals.push({ groupId, threadId }); }),
      interruptTurn: vi.fn(async (_botId: string, threadId: string) => { turns.push(threadId); }),
      personTurn: (threadId: string) => threadId === "room-mine",
    };
    interruptRunTurns([
      run({ id: "g1", status: "cancelled", target: "room-goal", groupId: "room-1", threadId: "room-theirs" }),
      run({ id: "g2", status: "cancelled", target: "room-goal", groupId: "room-1", threadId: "room-mine" }),
    ], options);
    await Promise.resolve();
    expect(goals).toEqual([{ groupId: "room-1", threadId: "room-theirs" }]);
    expect(turns).toEqual([]);
  });
});
