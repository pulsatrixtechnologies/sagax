// @ts-nocheck
import { randomUUID } from "node:crypto";
import type { AccountRetry, LimitFailoverHostDeps } from "../usage/limit-failover-host.ts";
import { isOutsideLine } from "../../shared/outside-line.ts";

export function createLimitFailoverResend(getHost: () => Record<string, any>, coordinationAccountRetries: Map<string, AccountRetry>): LimitFailoverHostDeps["resend"] {
  return async (botId, threadId, messageId, speaker, trigger, resume) => {
    const { store, threadBusy, directRequestOwners, coordinator, LIMIT_RESUME_SETTLE_MS, limitResumeText, startTurn } = getHost();
    const path = store.activePath(threadId);
    const message = path.find((candidate) => candidate.id === messageId);
    // Only the person's own latest line, never one a bot delivered.
    if (!message || message.role !== "user" || message.kind !== "text" || !message.text || message.peerAsk) return false;
    if (path.findLast((candidate) => candidate.role === "user" && candidate.kind === "text" && !isOutsideLine(candidate))?.id !== messageId) return false;
    if (!store.taskByThread(botId, threadId) || threadBusy(botId, threadId)) return false;
    // The person stopped it while it waited for the reset (or for a
    // backup): Stop is final, it is never sent again.
    const owner = directRequestOwners.get(threadId);
    if (message.requestCancelled || (owner?.messageId === messageId && owner.stopped)) return false;
    // The failed turn may have handed work out (coordinate_bots): its root
    // continues with this turn. When that root's own resume already answers
    // the request (its teammates settled first), sending it again would
    // answer it twice.
    // Read from the runtime's own record first: it outlives a restart.
    const previous = coordinator.requestRoot(threadId, messageId) ?? (owner?.messageId === messageId ? owner.generation : undefined);
    let next = previous ? coordinator.continueRoot(previous, null) : "none";
    // The root's own resume is the turn that just failed on this limit, and
    // the runtime has not seen its end yet (a backup takes over at once):
    // "answered" then means "still finishing". Wait for it to settle, then
    // decide again, so a failed resume runs again instead of being read as
    // the request's answer (lot 3 gap a).
    if (next === "answered" && previous && coordinator.node(previous)?.status === "running") {
      const until = Date.now() + LIMIT_RESUME_SETTLE_MS;
      while (coordinator.node(previous)?.status === "running" && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 50));
      next = coordinator.continueRoot(previous, null);
    }
    // An existing answer satisfies a sign-in retry without starting another turn.
    if (next === "answered") return resume?.accountRetry !== undefined;
    if (resume?.accountRetry && (directRequestOwners.get(threadId) !== owner || owner?.stopped)) return false;
    // That root's own resume failed (the same limit) after its teammates
    // reported: the runtime runs the resume again with their results, now
    // that an engine is free. Sending the request again would hand its work
    // out a second time.
    if (next === "resumed" && previous) {
      if (resume?.accountRetry) coordinationAccountRetries.set(previous, resume.accountRetry);
      const resumed = coordinator.continueRoot(previous, randomUUID()) === "resumed";
      if (!resumed) coordinationAccountRetries.delete(previous);
      return resumed;
    }
    const replyTo = message.replyToId ? path.find((candidate) => candidate.id === message.replyToId) : undefined;
    // The same turn goes on: the next engine is told the steps it already
    // took (as a fresh session is, server/context/context-renewal.ts), so it never
    // runs them again. The person's message stays as they wrote it.
    const text = resume?.turnId ? limitResumeText(threadId, resume.turnId, message.text) : message.text;
    try {
      await startTurn(botId, text, {
        ...(resume?.accountRetry ? { accountRetry: resume.accountRetry } : {}),
        threadId, userMessage: message, ...(previous ? { continuesGeneration: previous } : {}), ...(speaker ? { speaker: speaker as TurnSpeaker } : {}),
        ...(message.sender ? { sender: message.sender } : {}), ...(trigger ? { trigger: trigger as UsageTrigger } : {}),
        ...(replyTo ? { replyTo } : {}), ...(message.via === "call" ? { via: "call" as const, ...(message.callId ? { callId: message.callId } : {}) } : {}),
        ...(message.dataContext ? { dataContext: message.dataContext } : {})
      });
    } catch (error) {
      if ((error as { code?: string }).code === "answered") return resume?.accountRetry !== undefined;
      throw error;
    }
    return true;
  };
}
