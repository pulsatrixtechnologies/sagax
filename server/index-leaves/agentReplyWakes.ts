/** The answer of a bot's send_prompt comes back (server/agent-api.ts notify): its words in the conversation that asked,
 * then the turn that goes on there by itself once that conversation is idle. Moved from server/index.ts. */
import type { AgentCaller, AgentSummary, TurnResult } from "../agent-api.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import type { SetOff } from "./botmailConfined.ts";
export type Host = Record<string, any>;

interface Wake extends SetOff { botId: string; agentName: string; speaker?: TurnSpeaker }

export function createAgentReplyWakes(getHost: () => Host) {
  const waiting = new Map<string, Wake>();

  /** One wake a conversation, whatever came back meanwhile: a confined answer among them confines it. */
  function wakeAfterAgentReply(threadId: string, wake: Wake): void {
    waiting.set(threadId, { ...wake, ...getHost().botmailConfined.setOff({ confined: wake.confined || waiting.get(threadId)?.confined }) });
    getHost().drainQueuedSends();
  }

  function drainAgentReplyWakes(): void {
    const host = getHost();
    const pending = [...waiting.entries()];
    waiting.clear();
    for (const [threadId, wake] of pending) {
      if (host.threadBusy(wake.botId, threadId)) { waiting.set(threadId, wake); continue; }
      void host.startTurn(wake.botId, `@${wake.agentName} finished. Continue with what you were doing.`, {
        threadId, cardContinuation: true, ...(wake.speaker ? { speaker: wake.speaker } : {}), ...host.botmailConfined.setOff({ confined: wake.confined }, threadId),
      }).catch((error: unknown) => console.error(`agent-reply wake failed on ${threadId}: ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  /** `threadId`: the conversation of the agent that was asked. What was asked by a confined turn, or answered by one,
   * comes back confined. */
  function agentReplied(caller: AgentCaller, agent: AgentSummary, result: TurnResult, threadId: string): void {
    const host = getHost();
    if (caller.kind !== "bot" || !caller.sourceThreadId) return;
    const into = caller.sourceThreadId;
    const source = host.store.bot(caller.id);
    const target = host.store.bot(agent.id);
    if (!source || !host.store.taskByThread(source.id, into)) return;
    const text = result.status === "interrupted"
      ? `@${agent.name} did not finish the turn you sent with send_prompt: ${result.error ?? "a server restart cut it and it did not resume"}.`
      : result.finished
      ? (result.reply ? `@${agent.name} finished the turn you sent with send_prompt:\n\n${result.reply}` : `@${agent.name} finished the turn you sent with send_prompt, without text.`)
      : `@${agent.name} is waiting for a person to answer an approval before it can go on (send_prompt).`;
    const setOff: SetOff = host.botmailConfined.setOff({ confined: caller.confined, threadId });
    host.botmailConfined.shownFor(threadId, () => host.store.appendMessage(into, {
      role: "bot", kind: "text", text, ...(target ? { from: { botId: target.id, name: target.name, color: target.color } } : {}),
    }));
    if (!result.finished) return;
    // Prefer the source thread's last speaker (incl. owner-routine lineage); speakerPrincipalId alone skipped routine
    // wakes (#2191 / #318).
    const speaker = host.threadContinuationSpeaker(into)
      ?? (caller.speakerPrincipalId ? { origin: "person" as const, principalId: caller.speakerPrincipalId } : undefined);
    wakeAfterAgentReply(into, { botId: source.id, agentName: agent.name, ...(speaker ? { speaker } : {}), ...setOff });
  }

  return { wakeAfterAgentReply, drainAgentReplyWakes, agentReplied };
}
