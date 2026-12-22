import type { ModelSelection } from "../../shared/wire.ts";
import type { LimitDispatch } from "../usage/limit-failover-host.ts";
import type { TurnState } from "./start-turn-state.ts";
import type { StartTurnHost } from "./start-turn-types.ts";
import { isOutsideLine } from "../../shared/outside-line.ts";

/** Capture the admitted peer dispatch, so a resend keeps the same speaker,
 * provenance, request line and coordinated outcome handler. */
export function peerLimitRetryFor(state: TurnState, host: StartTurnHost): LimitDispatch["peerRetry"] {
  const { opts, threadId, dispatchClaimId, userMessage, text, botId, startTurn } = state;
  if (state.speaker?.origin !== "peer" || opts?.peerLimitBackup || opts?.automationSource || state.guestConfined) return;
  const nodeId = opts?.coordination?.id;
  if (!userMessage.peerAsk && (!nodeId || !host.coordinator.node(nodeId)?.parentId)) return;

  return async (selection: ModelSelection) => {
    const owner = host.directRequestOwners.get(threadId);
    if (owner?.generation !== dispatchClaimId || owner.stopped || !host.store.bot(botId)) return false;
    if (host.hasQueuedSteeredMessages(botId, threadId)) return false;
    if (nodeId && host.coordinator.node(nodeId)?.status !== "running") return false;
    if (!opts?.cardContinuation &&
      host.store.activePath(threadId).findLast((message: { role: string; kind: string }) => message.role === "user" && message.kind === "text" && !isOutsideLine(message))?.id !== userMessage.id) return false;
    const admitted = await startTurn(botId, text, { ...opts, threadId, userMessage, peerLimitBackup: selection });
    return admitted?.id === userMessage.id;
  };
}
