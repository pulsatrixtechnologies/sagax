// @ts-nocheck
/** stopDirectThreadByPerson (#1388). Pure move from server/index.ts. */
import { stopCallBrainTurn } from "./startCallBrainTurn.ts";
import { keptLiveText as sharedKeptLiveText } from "../turns/kept-live-text.ts";
export type Host = Record<string, any>;

export function createStopDirectThreadByPerson(getHost: () => Host): any {
async function stopDirectThreadByPerson(botId: string, threadId: string, utteranceId?: string) {
  const host = getHost();

  // a call's brain answering in this conversation stops too (D-20261207-027)
  stopCallBrainTurn(host, botId, threadId);
  host.videoGenerations.cancelThread(threadId, botId);
  // Withdraw the return before interrupting. A late completion must not
  // start another turn in the conversation the person just stopped.
  host.pendingDelegationWakes?.delete(threadId);
  for (const [child, part] of host.delegationWatch ?? []) {
    if (part.sourceBotId === botId && part.toBotId === botId && part.sourceThreadId === threadId) {
      host.finalizeDelegationWatch(child, false, "", "Stopped by user", true);
    }
  }
  // #1329: Stop between two relaunches (no turn running) ends the run
  // here; a running turn ends it when it settles as stopped.
  if (!host.threadBusy(botId, threadId)) {
    const spent = host.finishUntilRuns.rounds(threadId);
    const bot = host.store.bot(botId);
    host.finishUntilRuns.reset(threadId);
    if (spent > 0 && bot?.finishUntil) host.appendFinishUntilRow(threadId, { status: "stopped", condition: bot.finishUntil, round: spent, max: host.finishUntilRounds(bot.finishUntilMaxRounds) });
  }
  // #3300: read before the interrupt drops the dispatch claim. A busy flag
  // nothing runs for (or a setup that never returns) is freed once
  // interrupted; a turn an engine has ends on its own.
  const free = host.idleThreads.stopping(botId, threadId);
  const liveTurnId = host.liveTurnByThread?.get?.(threadId);
  await host.stopDirectThread(botId, threadId, utteranceId);
  free();
  // the bot's own sub-agents of this conversation stop with it
  await host.stopOwnSubagents(botId, threadId);
  // #10178: a stopped reply keeps what it had written. The interrupted turn
  // never delivers its final text, so without this the streamed words are
  // lost at the stop — and after a reload, nothing having been stored. Read
  // after the interrupt: words the engine still delivered cleared the
  // buffer, so a reply that completed is never kept twice.
  const written = (host.keptLiveText ?? sharedKeptLiveText)?.take?.(threadId);
  if (written) {
    host.store.appendMessage(threadId, { role: "bot", kind: "text", text: written, ...(liveTurnId ? { turnId: liveTurnId } : {}) });
  }

}
  return stopDirectThreadByPerson;
}
