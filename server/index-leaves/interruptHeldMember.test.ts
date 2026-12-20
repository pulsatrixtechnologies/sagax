// Holding a room member stops the member's running turn wherever it runs.
// The speaker resolution is the room's own Stop's: the live speaker, else
// the busy bot on the channel's main thread — a hold must never miss the
// member because the speaker map has no entry, and a failing interrupt is
// reported, never swallowed.
import { describe, expect, it, vi } from "vitest";
import { createInterruptHeldMember } from "./interruptHeldMember.ts";

function host(overrides: { busyBotId?: string | null; speaker?: { botId: string } | undefined; interrupt?: (threadId: string) => Promise<void> } = {}) {
  const group = { id: "g1", threadId: "t-main", dm: false, busyBotId: overrides.busyBotId ?? null };
  const bot = { id: "bot-held" };
  const interrupted: string[] = [];
  const reported: unknown[] = [];
  const h = {
    store: {
      group: () => group,
      bot: (id: string) => (id === "bot-held" ? bot : { id }),
      groupTasks: () => [{ threadId: "t-task" }],
    },
    groupSpeakers: new Map(overrides.speaker ? [["t-main", overrides.speaker]] : []),
    runningTurnInstance: () => ({
      adapter: {
        interruptTurn: overrides.interrupt
          ?? ((threadId: string) => { interrupted.push(threadId); return Promise.resolve(); }),
      },
    }),
    closeOpenApprovals: vi.fn(),
    reportBackgroundError: (error: unknown) => { reported.push(error); },
  };
  return { h, interrupted, reported, closeOpenApprovals: h.closeOpenApprovals };
}

describe("interruptHeldMember", () => {
  it("interrupts the member busy on the channel's main thread even with no speaker entry", async () => {
    const { h, interrupted, closeOpenApprovals } = host({ busyBotId: "bot-held" });
    await createInterruptHeldMember(() => h)("g1", "bot-held");
    expect(interrupted).toEqual(["t-main"]);
    expect(closeOpenApprovals).toHaveBeenCalledWith("t-main");
  });

  it("interrupts the member the speaker map names, on its own task thread", async () => {
    const { h, interrupted } = host({ speaker: { botId: "bot-held" } });
    await createInterruptHeldMember(() => h)("g1", "bot-held");
    expect(interrupted).toEqual(["t-main"]);
  });

  it("leaves a member that is not the working one alone", async () => {
    const { h, interrupted, closeOpenApprovals } = host({ busyBotId: "bot-other" });
    await createInterruptHeldMember(() => h)("g1", "bot-held");
    expect(interrupted).toEqual([]);
    expect(closeOpenApprovals).not.toHaveBeenCalled();
  });

  it("reports a failing interrupt instead of swallowing it", async () => {
    const failure = new Error("engine did not answer");
    const { h, reported } = host({
      busyBotId: "bot-held",
      interrupt: () => Promise.reject(failure),
    });
    await createInterruptHeldMember(() => h)("g1", "bot-held");
    expect(reported).toEqual([failure]);
  });
});