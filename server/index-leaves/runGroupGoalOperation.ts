// @ts-nocheck
/** runGroupGoalOperation (#1388). Pure move from server/index.ts. */
import {
  groupGoalAssignmentKey,
  groupGoalCoordinatorInstructions,
  groupGoalWorkerInstructions,
  parseGroupGoalDecision,
  resolveGroupGoalMember,
} from "../groups/group-goal-run.ts";
import {
  emptyGroupGoalLedgers,
  GROUP_GOAL_MAX_REPLANS,
  progressAfterRound,
  progressAfterWork,
  updateTaskLedger,
} from "../groups/group-goal-ledgers.ts";
import { linkedGoalStep } from "../groups/group-goal-steps.ts";
import { quoteInNote } from "../peers/peer-provenance.ts";
import { personWord } from "../people/person-words.ts";
import { turnLanguage } from "../turns/turn-language.ts";
export type Host = Record<string, any>;

/** How much of a repeated assignment a note or the goal card quotes. */
const ASSIGNMENT_QUOTE_MAX = 160;

export function createRunGroupGoalOperation(getHost: () => Host): any {
async function runGroupGoalOperation(args: {   groupId: string;   threadId: string;   coordinator: BotRecord;   members: BotRecord[];   operation: GroupTurnOperation; }) {
  const host = getHost();

  const run = args.operation.goalRun;
  if (!run) return;
  const skillAuthoringClaim = { claimed: false };
  if (!run.ledgers) run.ledgers = emptyGroupGoalLedgers();
  // The goal card lines this loop writes itself are said in the language of
  // the person who set the goal: the goal's own words, else the language the
  // room's owner chose (#3515: a server line is a catalog key, said in the
  // reader's language).
  const cardLanguage = () => {
    let preferred: string | undefined;
    try {
      preferred = host.languageOfPerson?.(host.store.group?.(args.groupId)?.createdBy);
    } catch { /* the goal's own words decide */ }
    return turnLanguage(run.goal, preferred);
  };
  const goalMembers: GoalRunMember[] = args.members.map((member) => ({
    id: member.id,
    name: member.name,
    hidden: member.hidden,
    chiefOfStaff: member.chiefOfStaff
  }));

  // A teammate that stayed busy past the wait cap comes back to the lead as
  // a note on its next turn, so the lead reassigns instead of the run dying.
  let coordinatorNote: string | undefined;
  let askReplan = false;
  let waitExhaustions = 0;
  while (!args.operation.cancelled && run.turnCount < run.maxTurns) {
    const coordinatorTurn = run.turnCount + 1;
    const note = coordinatorNote;
    const replan = askReplan;
    coordinatorNote = undefined;
    askReplan = false;
    const coordinatorResult = await host.runGroupGoalStep({
      ...args,
      bot: args.coordinator,
      skillAuthoringClaim,
      coordinator: true,
      instructions: groupGoalCoordinatorInstructions({
        goal: run.goal,
        members: goalMembers,
        turn: coordinatorTurn,
        maxTurns: run.maxTurns,
        remainingTurns: run.maxTurns - coordinatorTurn,
        note,
        ledgers: run.ledgers,
        replan,
      })
    });
    if (args.operation.cancelled) return;
    if (coordinatorResult.outcome === "held") {
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "blocked",
        `${args.coordinator.name} runs on a machine, so this goal was not coordinated on the fleet host.`,
      );
      return;
    }
    if (coordinatorResult.outcome === "unavailable") {
      host.finishGroupGoalRun(args.groupId, args.operation, "blocked", `${args.coordinator.name} is not available.`);
      return;
    }
    if (coordinatorResult.outcome === "spend_capped") {
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "blocked",
        coordinatorResult.stopReason ?? `${args.coordinator.name} hit the workspace spend cap.`,
      );
      return;
    }
    if (coordinatorResult.outcome === "busy") {
      // The lead is the one member the run cannot route around. Blocked, not
      // failed: the goal text is intact and nothing about the team broke.
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "blocked",
        `${coordinatorResult.stopReason ?? `${args.coordinator.name} stayed busy`} — send the goal again when they are free.`,
      );
      return;
    }
    if (coordinatorResult.outcome === "parked") {
      // The lead parked at the computer wait ceiling: like lead-busy, the
      // run cannot route around them, but the parked lead turn itself
      // resumes through the registered entry once the seat frees.
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "blocked",
        `${coordinatorResult.stopReason ?? `${args.coordinator.name} parked waiting for the computer`} — send the goal again when the computer is free.`,
      );
      return;
    }
    if (!coordinatorResult.ran || coordinatorResult.outcome !== "settled") {
      const reason = coordinatorResult.stopReason?.trim().slice(0, 120);
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "failed",
        `${args.coordinator.name} could not complete the coordination step${reason ? ` — ${reason}` : ""}.`,
      );
      return;
    }

    const decision = parseGroupGoalDecision(coordinatorResult.replyText).decision;
    if (!decision) {
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "blocked",
        `${args.coordinator.name} did not provide a valid next-step decision.`,
      );
      return;
    }
    if (decision.status !== "continue") {
      host.finishGroupGoalRun(args.groupId, args.operation, decision.status, decision.detail);
      return;
    }
    // The lead's task ledger rides its envelope (#5656): a plan sent replaces
    // the plan that stands, facts add to what the run knows. Neither counts as
    // ground for the stall rule below: a lead that rewrites its plan every
    // round can still circle (review of #5708).
    if (decision.plan || decision.facts) {
      run.ledgers.task = updateTaskLedger(run.ledgers.task, {
        ...(decision.plan ? { plan: decision.plan } : {}),
        ...(decision.facts ? { facts: decision.facts } : {}),
      });
      if (decision.plan) host.updateGroupGoalRunProgress(args.operation, decision.detail);
    }

    const worker = resolveGroupGoalMember(decision.next, goalMembers);
    if (!worker) {
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "blocked",
        `${args.coordinator.name} selected a teammate who is not an active member of this channel.`,
      );
      return;
    }
    const workerBot = host.store.bot(worker.id);
    if (!workerBot || workerBot.hidden) {
      host.finishGroupGoalRun(args.groupId, args.operation, "blocked", `${worker.name} is not available.`);
      return;
    }
    const assignmentKey = groupGoalAssignmentKey(worker.id, decision.instruction);
    // The progress ledger of the round: an assignment handed out again with
    // nothing new run since it last went out is a stall, and two stalled
    // rounds in a row ask for a new plan. The run used to stop dead on the
    // third hand-out; now it replans, and blocks once its new plans are spent
    // (#5656). Each assignment's trail lives for the whole run, so a replan
    // never wipes what the team already circled (review of #5708).
    const round = progressAfterRound(run.ledgers.progress, { assignment: assignmentKey, speaker: worker.name });
    run.ledgers.progress = round.progress;
    const assignment = quoteInNote(decision.instruction, ASSIGNMENT_QUOTE_MAX);
    // The turn ceiling is judged here, after the lead's last allowed decision
    // has been read (it used to be checked above, before the stall rule): a run
    // that circles on its last turn ends blocked with what repeated, the same
    // way it blocks a turn or two earlier, and not paused at the wall. A run
    // still making ground on that turn stops at the ceiling, as it always did
    // (third review of #5708).
    const atTurnCeiling = run.turnCount >= run.maxTurns;
    if (round.verdict === "blocked" || (atTurnCeiling && round.verdict === "replan")) {
      // A circle caught on the last turn can carry its first new plan only, so
      // the card counts what the run actually wrote, in its singular form.
      const plans = run.ledgers.progress.replans;
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "blocked",
        personWord(cardLanguage(), plans === 1 ? "goalRun.replan.blockedOne" : "goalRun.replan.blocked", {
          plans,
          assignment,
        }),
      );
      return;
    }
    // Nothing stalled on the last turn the run may take: the work is real, so
    // the run stops at its budget and says so, never cut short of it.
    if (atTurnCeiling) break;
    if (round.verdict === "replan") {
      // The repeated assignment is dropped rather than run again: the lead
      // writes a new plan before anybody works again. Every trail stays.
      run.ledgers.task = updateTaskLedger(run.ledgers.task, { plan: [] });
      host.updateGroupGoalRunProgress(
        args.operation,
        personWord(cardLanguage(), "goalRun.replan.progress", {
          name: args.coordinator.name,
          plan: run.ledgers.progress.replans,
          max: GROUP_GOAL_MAX_REPLANS,
        }),
      );
      askReplan = true;
      coordinatorNote =
        `The assignment "${assignment}" was already given and did not move the goal.`
        + " Write a new plan in your envelope and assign its first step, a different one.";
      continue;
    }
    const workerTurn = run.turnCount + 1;
    // Lot 3: worker turns run on the job runtime (poll root of the goal run).
    // Busy-wait / Stop / turn-count stay with this loop; same-bot self-assign
    // falls back inside runGoalWorkerOnRuntime.
    const workerResult = await host.runGoalWorkerOnRuntime({
      groupId: args.groupId,
      threadId: args.threadId,
      lead: args.coordinator,
      worker: workerBot,
      operation: args.operation,
      skillAuthoringClaim,
      assignment: decision.instruction,
      planStep: linkedGoalStep(run.ledgers.task.plan, decision.step, decision.instruction),
      instructions: groupGoalWorkerInstructions({
        goal: run.goal,
        coordinatorName: args.coordinator.name,
        assignment: decision.instruction,
        turn: workerTurn,
        maxTurns: run.maxTurns
      })
    });
    if (args.operation.cancelled) return;
    if (workerResult.outcome === "held") {
      coordinatorNote =
        `${workerBot.name} has this assignment on their machine. The fleet host did not run it. ` +
        "Leave that assignment with them. Continue with other members, or report blocked if the goal must wait.";
      continue;
    }
    if (workerResult.outcome === "unavailable") {
      host.finishGroupGoalRun(args.groupId, args.operation, "blocked", `${workerBot.name} is not available.`);
      return;
    }
    if (workerResult.outcome === "spend_capped") {
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "blocked",
        workerResult.stopReason ?? `${workerBot.name} hit the workspace spend cap.`,
      );
      return;
    }
    if (workerResult.outcome === "busy" || workerResult.outcome === "parked") {
      // bounded: a team that keeps landing on busy or computer-parked
      // teammates is blocked, not looping — three exhausted waits per run,
      // then stop and say so
      waitExhaustions += 1;
      if (waitExhaustions >= host.GROUP_GOAL_MAX_WAIT_EXHAUSTIONS) {
        host.finishGroupGoalRun(
          args.groupId,
          args.operation,
          "blocked",
          `Teammates stayed busy past the wait limit ${waitExhaustions} times — try again when the team is free.`,
        );
        return;
      }
      // Soft failure, returned to the lead as data (the way a delegation
      // error reaches a manager): the goal keeps going with the remaining
      // team instead of ending on one teammate's calendar.
      const reason = workerResult.stopReason?.trim().slice(0, 120) ?? `${workerBot.name} stayed busy`;
      host.store.appendMessage(args.threadId, {
        role: "bot",
        kind: "activity",
        from: { botId: args.coordinator.id, name: args.coordinator.name, color: args.coordinator.color },
        tool: { name: `${reason} — asking ${args.coordinator.name} to reassign`, ok: false }
      });
      host.updateGroupGoalRunProgress(args.operation, `${reason}. ${args.coordinator.name} is reassigning.`);
      coordinatorNote =
        `${reason} and could not take the assignment "${decision.instruction.slice(0, 160)}". ` +
        "Reassign it to another available member, do it yourself if you can, or report blocked.";
      continue;
    }
    if (!workerResult.ran || workerResult.outcome !== "settled" || !workerResult.replyText.trim()) {
      const reason = workerResult.stopReason?.trim().slice(0, 120);
      host.finishGroupGoalRun(
        args.groupId,
        args.operation,
        "failed",
        `${workerBot.name} could not return a result to ${args.coordinator.name}${reason ? ` — ${reason}` : ""}.`,
      );
      return;
    }
    // One report line per settled teammate, so the next round's lead reads
    // what the team has without rereading the whole room. It is that
    // teammate's own account, kept apart from the lead's facts and quoted
    // like a note (one line, secrets masked, no bracket): it never counts
    // toward completion by itself, and it does not clear a stall either,
    // since the same answer to the same assignment is what a stall looks
    // like (#5656, review of #5708).
    run.ledgers.task = updateTaskLedger(run.ledgers.task, {
      reports: [{ from: workerBot.name, said: workerResult.replyText }],
    });
    // The assignment ran: the first time, that is ground for the goal.
    run.ledgers.progress = progressAfterWork(run.ledgers.progress, assignmentKey);
  }

  if (!args.operation.cancelled && !run.finished) {
    host.finishGroupGoalRun(
      args.groupId,
      args.operation,
      "limit-reached",
      `Paused at the ${run.maxTurns}-turn safety limit. Send the goal again to continue with a fresh bounded run.`,
    );
  }

}
  return runGroupGoalOperation;
}
