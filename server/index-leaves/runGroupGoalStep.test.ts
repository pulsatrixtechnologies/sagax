import { describe, expect, it, vi } from "vitest";
import type { GroupGoalRunCardData } from "../../shared/group-goal-run.ts";
import { createRunGroupGoalStep } from "./runGroupGoalStep.ts";
import { createUpdateGroupGoalRunProgress } from "./updateGroupGoalRunProgress.ts";

describe("group goal work card lifecycle", () => {
  it("patches the same card at start and end with observations and a text fallback", async () => {
    const run = {
      runId: "goal-a", cardMessageId: "card-a", goal: "Check the records",
      coordinatorBotId: "lead", coordinatorName: "Lead", turnCount: 0, maxTurns: 13,
      startedAt: 0, finished: false, ledgers: { task: { plan: ["Read records", "Check totals"] } },
    };
    const operation = { goalRun: run, botIds: new Set(), threadId: "room-a", cancelled: false };
    const patches: Array<{ text: string; goalRun: GroupGoalRunCardData }> = [];
    const host = {
      waitForGroupMemberBot: async () => "available",
      groupGoalCoordinatorTurns: new Map(),
      redactSecretsInText: (value: string) => value,
      store: {
        messagesFor: () => patches.length ? [{ id: "card-a", ...patches.at(-1) }] : [],
        patchMessage: (thread: string, id: string, patch: typeof patches[number]) => {
          expect([thread, id]).toEqual(["room-a", "card-a"]);
          patches.push(patch);
        },
      },
      updateGroupGoalRunProgress(operation: unknown): void {
        createUpdateGroupGoalRunProgress(() => this)(operation);
      },
      runGroupMemberTurn: async (...args: unknown[]) => {
        const turn = args.at(-1) as {
          onClaimed: () => void;
          onTurnStarted: (id: string) => void;
          result: { outcome?: string; replyText?: string };
        };
        turn.onClaimed();
        expect(patches.at(-1)?.goalRun.steps?.map((step) => step.status)).toEqual(["upcoming", "upcoming"]);
        turn.onTurnStarted("runtime-turn");
        expect(patches.at(-1)?.goalRun.steps?.[0]).toMatchObject({ status: "running", by: "Scout" });
        expect(patches.at(-1)?.goalRun.steps?.[0]).not.toHaveProperty("durationMs");
        vi.setSystemTime(2_650);
        Object.assign(turn.result, { outcome: "settled", replyText: "Records read." });
        return true;
      },
    };

    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000);
      await createRunGroupGoalStep(() => host)({
        groupId: "room", threadId: "room-a", bot: { id: "scout", name: "Scout" }, operation,
        skillAuthoringClaim: { claimed: false }, coordinator: false, instructions: "Read the supplied records",
        assignment: "Read the supplied records", planStep: "Read records",
      });
      expect(patches.at(-1)?.goalRun.steps?.[0]).toMatchObject({ status: "completed", durationMs: 1_650, planned: true });
      expect(patches.at(-1)?.text).toContain("Done: Read records (Scout) · 1.65s\nUpcoming: Check totals");
    } finally {
      vi.useRealTimers();
    }
  });
});
