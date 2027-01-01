// One restart of a handed-off task whose engine exited before doing anything
// (#10578). A task that may have acted is never run again on its own.
import type { DirectTurnOutcome } from "../index-leaves/settleDirectFollowup.ts";
import type { Message } from "../store.ts";
import { noRecordedWork } from "../turns/turn-outcome.ts";
import type { HandoffView, HostTurnResult } from "./coordinator-types.ts";

/** The note of the one continuation this opens; it also marks the resumed run. */
export const ENGINE_RECOVERY = "The engine exited before any work was recorded. Continue the same assignment once, checking saved state first.";

/** The turn's outcome with the evidence its rows give, or marked as a clean
 * exit when nothing but the request and the watchdog's notice is there. */
export function withTurnEvidence(
  outcome: DirectTurnOutcome, rows: readonly Message[], node: HandoffView, parked: boolean,
  evidenceOf: (rows: Message[]) => DirectTurnOutcome["evidence"],
): DirectTurnOutcome {
  const clean = outcome.exitNoticeId && !parked && !node.goalRunId && !node.groupId && node.parentId &&
    noRecordedWork(rows, outcome.exitNoticeId, node.id);
  // The local evidence collector counts even the watchdog notice as a tool.
  return clean
    ? { ...outcome, cleanEngineExit: true, evidence: { toolCalls: 0, ...outcome.evidence } }
    : { ...outcome, evidence: { ...outcome.evidence, ...evidenceOf([...rows]) } };
}

/** Whether this result is a verified idle exit: failed by the watchdog, with no trace of any work. */
export function exitedIdle(result: HostTurnResult): boolean {
  const work = result.evidence;
  return !result.ok && Boolean(result.stalled && result.cleanEngineExit) && work?.toolCalls === 0 && !work.commands &&
    !work.filesChanged?.length && !work.outward?.length && !work.tools?.length && !work.okToolCalls;
}
