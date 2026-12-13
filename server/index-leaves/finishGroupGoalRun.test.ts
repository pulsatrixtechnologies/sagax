import { expect, it, vi } from "vitest";
import { createFinishGroupGoalRun } from "./finishGroupGoalRun.ts";

it("tags only the completed team report for the phone mute, leaving questions audible", () => {
  for (const status of ["completed", "waiting"]) {
    const notify = vi.fn();
    const finish = createFinishGroupGoalRun(() => ({
      store: { bot: () => ({ id: "sky" }), group: () => undefined },
      redactSecretsInText: (text: string) => text,
      routines: { finishGoalRun: () => ({ id: "morning", botId: "sky", routineName: "Digest", status }) },
      routineSourceOwner: () => null, routineSourceThread: () => "main",
      routineEffectivePostResults: () => true, notify,
      deliverableNotification: (kind: string, _bot: unknown, _thread: string, _text: string, options: object) => ({ kind, ...options }),
    }));
    finish("team", { threadId: "main", goalRun: { runId: "morning", goal: "Review", coordinatorName: "Sky",
      turnCount: 1, maxTurns: 2, steps: [], startedAt: 1 } }, status === "completed" ? "completed" : "needs-input", "Summary");
    expect(notify).toHaveBeenCalledOnce();
    if (status === "completed") expect(notify.mock.calls[0]![0]).toMatchObject({ kind: "done", routineRunId: "morning" });
    else expect(notify.mock.calls[0]![0]).toMatchObject({ kind: "question" });
  }
});
