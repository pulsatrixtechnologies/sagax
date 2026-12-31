// @ts-nocheck
/** settleDirectFollowup (#1388). Pure move from server/index.ts. */
import { reportBackgroundError } from "../background-error.ts";
import { handoffReply } from "../coordinator.ts";
import type { RuntimeEvent } from "../../shared/runtime-events.ts";

export type Host = Record<string, any>;

export function createSettleDirectFollowup(getHost: () => Host): any {
const INTERRUPTED: DirectTurnOutcome = { ok: false, text: "The coordinated turn was interrupted" };

/** `turnEnded`: the turn itself completed with `given` (the runtime's
 * turn.completed, or its completion read before the dispatch answered).
 * `relayed`: a backup engine accepted the same peer request, so the
 * coordination is no longer this generation's to end. */
function settleDirectFollowup(generation: string | undefined, given?: DirectTurnOutcome, turnEnded = false, relayed = false) {
  const host = getHost();

  if (!generation) return;
  if (given?.limitTakeover) {
    const { limitTakeover, ...failed } = given;
    void limitTakeover.then((taken) => {
      if (taken) {
        host.directCoordinationSettlers.delete(generation);
        host.directFollowupSettlers.delete(generation);
      } else {
        settleDirectFollowup(generation, failed, turnEnded, relayed);
      }
    }).catch(host.reportBackgroundError);
    return;
  }
  // A completed turn settles twice: its own end first, then the plain end
  // of the generation. The second pass is what ends a root this turn only
  // continued (the same request sent again after a usage limit,
  // coordinator.continueRoot): without it that root stays open and its
  // teammates' results never resume the requester (#6365 folded the two).
  if (!relayed) {
    if (given && turnEnded) host.settleDirectCoordination(generation, given);
    host.settleDirectCoordination(generation, given && !turnEnded ? given : INTERRUPTED);
  }
  const pending = host.directFollowupSettlers.get(generation);
  if (!pending) return;
  host.directFollowupSettlers.delete(generation);
  // Failure/Stop can precede the adapter's terminal event. Quarantine only
  // this generation's bound ids, including after the watchdog frees its slot.
  for (const turnId of host.directFollowupTurns.deleteGeneration(pending.threadId, generation)) host.retireProviderTurn(turnId);
  pending.settle?.();

}
  return settleDirectFollowup;
}

/** `stalled`: the stall watchdog stopped the turn, so its work fails as
 * stalled, not as a provider error. */
export type DirectTurnOutcome = {
  ok: boolean;
  text: string;
  /** The `NEEDS INPUT:` line, read off the reply before it was clipped (server/coordinator.ts handoffReply). */
  question?: string | null;
  stalled?: boolean;
  exitNoticeId?: string;
  cleanEngineExit?: boolean;
  evidence?: { toolCalls?: number; tools?: string[]; commands?: number; summary?: string; okToolCalls?: number };
  cap?: { note: string; handoffPath?: string };
  cards?: { question: string; ids: string[] };
  limitTakeover?: Promise<boolean>;
};

export type DirectFollowupCompletion = {
  outcome: DirectTurnOutcome;
  resend?: Promise<boolean | undefined>;
};

export function settleDirectFollowupCompletion(host: Host, generation: string, { outcome, resend }: DirectFollowupCompletion): void {
  if (!resend) {
    host.settleDirectFollowup(generation, outcome, true);
    return;
  }
  void resend.then((sent) => {
    if (!host.directFollowupSettlers.has(generation)) return;
    if (!sent) {
      host.settleDirectFollowup(generation, outcome, true);
      return;
    }
    // The backup owns the coordinated node or has started a new root.
    if (!host.directCoordinationSettlers.delete(generation)) host.coordinator.dropTurn(generation, "Retried on another engine");
    host.settleDirectFollowup(generation, outcome, true, true);
  }).catch(reportBackgroundError);
}

const STEP_CAP_NOTE = "Your previous turn stopped at the step limit; continue from where it stopped.";

export function completeDirectFollowup(event: Extract<RuntimeEvent, { type: "turn.completed" }>, host: Host): void {
  const { threadId, turnId } = event;
  if (!turnId || !host.store.botByThread(threadId)) return;
  // A turn that failed tells its requester why, and what it did first;
  // either one carries the note on approvals nobody answered.
  const reply = event.ok ? host.store.messagesFor(threadId).findLast(message =>
    message.role === "bot" && message.kind === "text" && message.turnId === turnId)?.text : undefined;
  const text = event.ok ? reply || event.stopReason || "The bot finished without a text reply"
    : host.stoppedTurnText(threadId, turnId, undefined, event.stopReason);
  // A step cap continues the same turn in place (decision 11): the
  // handoff the driver wrote rides the outcome, and the runtime runs the
  // node again with it, root or teammate alike.
  const handoffPath = event.ok ? undefined : host.turnStops.read(threadId, turnId)?.handoffPath;
  // The question the turn ended on is read off the whole reply, before the
  // hand-back clip: a long reply that puts `NEEDS INPUT:` past 12 000
  // characters would otherwise be handed on as finished work nobody is
  // waiting on.
  const summary = handoffReply(text);
  const outcome = { ok: event.ok, ...summary,
    text: host.unansweredApprovals.annotate(threadId, turnId, summary.text, event.ok),
    ...(handoffPath ? { cap: { note: STEP_CAP_NOTE, handoffPath } } : {}) };
  // The completion subscriber registers the resend after this listener.
  // Capture the decision now so an ACK can still use it after the resend ends.
  const resend = !event.ok && host.limitFailover.dispatchOf(threadId)?.peerRetry
    ? Promise.resolve().then(() => host.limitFailover.peerResendOf(threadId, turnId))
    : undefined;
  const completion: DirectFollowupCompletion = { outcome, resend };
  const owner = host.directFollowupTurns.complete(threadId, turnId, completion);
  if (owner) settleDirectFollowupCompletion(host, owner.generation, completion);
}
