// #8290: a wait_until follow-up is the turn of the person whose own turn booked it, at the bot's own level. On an
// organization server a bot in Approve for me booked one in its owner's chat; when it came due, its turn failed with
// "A guest's turn on this Cloud runs only in Ask.": the follow-up rides the webhook queue under `wait:<id>`, which is
// no trigger, so it was read as a mail-woken run whose trigger is gone and confined like a guest's turn.
// This composes the real pieces the follow-up passes through: the wait host that queues it (wait-host.ts), the routine
// queue that records its run (RoutineManager.enqueueWebhook), the rule that confines a mail-woken run
// (botmailRunConfined) and the level a turn runs at (turnApprovalLevel). A guest's follow-up keeps its Ask.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { ApprovalMode } from "../../shared/approval-mode.ts";
import { turnApprovalLevel } from "../approvals/turn-level.ts";
import { botmailRunConfined } from "../mail/bot-inbound-mail.ts";
import { RoutineManager, type RoutineManagerOptions, type RoutineRun } from "../routines/routines.ts";
import { createWaitHost, type WaitHostDeps } from "./wait-host.ts";
import type { WaitRecord } from "./waits.ts";

const NOW = Date.parse("2026-12-17T15:00:00Z");
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const wait: WaitRecord & { followUp: string } = {
  id: "w1", botId: "bot-1", threadId: "person-chat", label: "the test send", condition: { kind: "time_reached", at: NOW },
  createdAt: NOW - 120_000, expiresAt: NOW + 3_600_000, nextCheckAt: NOW, errors: 0, followUp: "Read the test run's result.",
};

/** The run the follow-up of `wait` is queued as. The bot is busy, so it stays queued and nothing starts. */
function followUpRun(person?: string): RoutineRun {
  const dir = mkdtempSync(join(tmpdir(), "sagax-wait-follow-up-"));
  dirs.push(dir);
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => NOW, emit: () => {}, botState: () => "busy", goalState: () => "busy",
    createTask: () => ({ threadId: "run-task" }), createGoalTask: () => null,
    startTurn: async () => {}, startGoal: async () => {}, interruptTurn: async () => {}, interruptGoal: async () => {},
  };
  const routines = new RoutineManager(options);
  const host = createWaitHost({
    store: {} as WaitHostDeps["store"], directChat: () => true, threadBusy: () => false, wrote: () => {}, notify: () => {},
    enqueue: (input) => routines.enqueueWebhook(input), cloudHome: false, now: () => NOW,
    ...(person ? { runAs: () => person } : {}),
  });
  host.followUp(wait);
  const run = routines.listRuns().find((candidate) => candidate.deliveryId === wait.id);
  if (!run) throw new Error("the follow-up was not queued");
  return run;
}

/** The level its turn runs at, as approvalModeForTurn judges it: no webhook trigger is listed for a wait. */
function levelOf(run: RoutineRun, level: ApprovalMode, guest: boolean): ApprovalMode {
  return turnApprovalLevel({
    level, orgDeniesFull: false, memberOwned: false, memberLevelAllowed: true, guest,
    mail: botmailRunConfined(run, () => null), unproven: false, peerInitiated: false, engineRuns: () => true,
  });
}

describe("a wait_until follow-up is the person's own turn (#8290)", () => {
  it.each<ApprovalMode>(["auto", "full", "edits"])("runs the follow-up of the person's own turn unconfined, at the bot's own level (%s)", (level) => {
    const run = followUpRun();
    expect(botmailRunConfined(run, () => null), "not a mail-woken run").toBe(false);
    expect(levelOf(run, level, false)).toBe(level);
  });

  it("runs it as the person whose chat booked it", () => {
    expect(followUpRun("alice@example.com").runAs).toBe("alice@example.com");
    expect(followUpRun().runAs, "no person known: the bot's owner, as before").toBeUndefined();
  });

  it.each<ApprovalMode>(["auto", "full", "edits"])("keeps a guest's follow-up at Ask whatever the bot's level (%s)", (level) => {
    expect(levelOf(followUpRun(), level, true)).toBe("ask");
  });
});
