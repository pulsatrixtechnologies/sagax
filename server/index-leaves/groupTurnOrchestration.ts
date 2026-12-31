// GroupTurnOrchestration and GroupGoalCoordinatorTurn. Pure move from server/index.ts.
import type { HostTurnResult } from "../coordinator.ts";
import type { GroupMemberTurnOutcome } from "../index-types.ts";

export type GroupTurnOrchestration = {
  roomHandoffId?: string;
  resumed?: boolean;
  systemInstructions: string;
  turnInstructions?: string;
  // Dispatch-time live roster for a fresh coordination hand-off. It rides
  // the orchestration separately from turnInstructions because the room
  // lane deduplicates the request text against the transcript — a dedup the
  // roster must survive, since the transcript never carries it.
  liveRoster?: string;
  /** The runtime's envelope without the brief, and what a restart did to
   * this turn, for the dedup above: the note still arrives when the words
   * are already in the transcript. */
  turnNote?: string;
  turnRestartNote?: string;
  followMentions: boolean;
  result: { replyText?: string; outcome?: GroupMemberTurnOutcome; stopReason?: string | null };
  onClaimed?: () => void;
  /** A refusal already written in this conversation, for its runtime report. */
  onFailureRecorded?: (messageId: string) => void;
  onTurnStarted?: (turnId: string) => void;
  /** The runtime dispatched this execution of node `id` (a hand-off into
   * the room, a room root's later execution): the turn runs that node and
   * settles it through `settle` (the run hook's result), never a root of
   * its own. Absent: the turn begins its own root at the claim. */
  coordination?: { id: string; settle: (outcome: HostTurnResult) => void };
  /** A goal run's step: recorded on the step's root, which the run routes
   * (it neither parks nor continues, and is not rerun after a restart). */
  goalRunId?: string;
  /** A goal run's step: the line that asked for the goal (GroupTurnOperation.askedIn). */
  askedIn?: string;
};

/** The central runtime fold uses this to hide a coordinator's private
 * decision envelope from both streaming UI and the durable transcript. */
export type GroupGoalCoordinatorTurn = {
  botId: string;
  token: symbol;
  turnId?: string;
  assistantItems: string[];
  /** A timed-out provider may still emit after the goal operation returns.
   * Keep swallowing that abandoned turn until its real completion arrives. */
  discard: boolean;
  cleanupTimer?: ReturnType<typeof setTimeout>;
};
