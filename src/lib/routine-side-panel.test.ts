import { describe, expect, it, vi } from "vitest";
import type { Routine, RoutineRun } from "@/lib/routines";
import { dispatchProfileRoutine, routineSidePanelActions, withSnapshotRuns } from "./routine-side-panel";

const routine = { id: "r-team", name: "Team brief", botId: "other", groupId: "crew", canEdit: false, redacted: true } as Routine;
const run = { id: "run-1", routineId: "r-team", botId: "other", status: "completed" } as RoutineRun;

describe("a wider-scope routine opens in the existing panel", () => {
  it("carries the record and its runs only when the personal list does not have it", () => {
    const dispatch = vi.fn();
    dispatchProfileRoutine(dispatch, routine, [{ id: "crew" }], [], [run, { ...run, id: "other", routineId: "r-else" }]);
    expect(dispatch).toHaveBeenNthCalledWith(1, {
      type: "openBotActivity",
      botId: "other",
      itemId: "routine:r-team",
      routine,
      runs: [run],
    });
    expect(dispatch).toHaveBeenNthCalledWith(2, { type: "toggleSettings", open: true, groupId: "crew" });
    dispatch.mockClear();
    dispatchProfileRoutine(dispatch, routine, [], [{ id: "r-team" }], [run]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({ type: "openBotActivity", botId: "other", itemId: "routine:r-team" });
  });

  it("keeps a room open free of a snapshot when the caller has none", () => {
    expect(routineSidePanelActions({ id: "r1", botId: "ada" }, [])).toEqual([
      { type: "openBotActivity", botId: "ada", itemId: "routine:r1" },
    ]);
  });

  it("adds snapshot runs the store does not already hold", () => {
    expect(withSnapshotRuns([run], [run, { ...run, id: "run-2" }]).map((item) => item.id)).toEqual(["run-1", "run-2"]);
  });
});
