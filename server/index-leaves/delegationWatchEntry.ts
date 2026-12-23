// The entries of delegationWatch and pendingDelegationWakes. Pure move from server/index.ts.
import type { ConfinedBy } from "../../shared/confined-by.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";

export type DelegationWatchEntry = {
  channelId?: string;
  toBotId: string;
  toBotName?: string;
  taskId?: string;
  sourceThreadId?: string;
  sourceBotId?: string;
  /** Bind a late peer result to the run that requested it, not later user
   * work that happens to reuse that run's execution conversation. */
  routineRunId?: string;
  /** when the delegated turn was dispatched — elapsed time for status checks */
  startedAtMs?: number;
  /** Cross-bot send: leave the terminal state in the recipient thread. */
  oneWay?: boolean;
  /** An external runtime's handoff: record the receipt, never wake the source. */
  completionOwner?: "external";
};

export type PendingDelegationWake = {
  botId: string;
  targetName: string;
  failureReason?: string;
  routineRunId?: string;
  budgetAcquired?: boolean;
  speaker?: TurnSpeaker;
  /** The part that comes back ran confined (botmailConfined.setOff). */
  confined?: ConfinedBy;
};
