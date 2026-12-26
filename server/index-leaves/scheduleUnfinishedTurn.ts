// @ts-nocheck
/** scheduleUnfinishedTurn (#1388). Pure move from server/index.ts. */
import { recoveryEngineAllowed } from "../engines/refused-account-fallback.ts";
import { localAnswerFailure, localAnswerPrompt } from "../turns/unfinished-turn.ts";

export type Host = Record<string, any>;

function qualityBackup(host: Host, botId: string, threadId: string) {
  const current = host.store.projectBotForTask(botId, threadId);
  const ran = host.autoTurnsByThread.get(threadId)?.entry;
  if (!ran || current?.modelSelection.auto !== true) return;
  const source = host.registry.get(ran.instanceId);
  if (!source) return;
  const speaker = host.turnSpeakers.get(threadId) ?? { origin: "person" };
  for (const candidate of host.botRecoveryBackups(current, host.cfg)) {
    if (candidate.instanceId === ran.instanceId && candidate.model === ran.model) continue;
    if (!recoveryEngineAllowed(host, current, speaker, candidate.instanceId, ran.instanceId)) continue;
    const checked = host.checkedTaskModelSwitch(current, candidate, false, true, { settling: true });
    if (!checked.ok) continue;
    const target = host.registry.get(checked.selection.instanceId);
    if (!target || host.policyModelRefusal(target) || host.recoveryCapabilityError(
      { driverKind: source.driverKind, capabilities: source.adapter.capabilities },
      { driverKind: target.driverKind, capabilities: target.adapter.capabilities })) continue;
    return { instanceId: checked.selection.instanceId, model: checked.selection.model };
  }
}

export function createScheduleUnfinishedTurn(getHost: () => Host): any {
function scheduleUnfinishedTurn(botId: string, threadId: string, turnId: string | undefined, outcome: {
  ok: boolean; stopped: boolean; personTurn: boolean; failureCause?: string; stopReason?: string | null;
  afterSettlement?: (resume: (current: boolean) => void) => void;
  onNotStarted?: () => void;
  checkLocal?: boolean; messageId?: string; emptyAnswer?: boolean; localModel?: boolean;
  actionNudged?: boolean; answerFailure?: "rejected" | "cut";
}) {
  const host = getHost();
  const { DATA_DIR, assertWithinBudget, hasQueuedSteeredMessages } = host;
  try {
    const bot = host.store.bot(botId);
    if (!bot || !turnId) return;
    const path = host.store.activePath(threadId);
    const person = path.findLast((message) => message.role === "user" && message.kind === "text");
    // the turn's rows, and the permission cards raised during it (a card row
    // carries no turnId): a card settled without a yes marks the call it held
    const start = path.findIndex((message) => message.turnId === turnId);
    const rows = start < 0 ? [] : path.slice(start).filter((message) => message.turnId === turnId || (message.kind === "options" && message.card?.requestType === "permission" && message.card.requestId));
    const context = {
      answerFailure: outcome.answerFailure,
      emptyAnswer: outcome.emptyAnswer,
      localModel: outcome.localModel,
      actionNudged: outcome.actionNudged,
      ok: outcome.ok,
      stopped: outcome.stopped,
      failureCause: outcome.failureCause,
      stopReason: outcome.stopReason,
      automated: !outcome.personTurn,
      voiceCall: Boolean(host.voiceCalls.active(threadId)),
      relaunches: Boolean(bot.finishUntil) || host.soloGoals.get(threadId)?.status === "working",
      wasContinuation: !person || host.unfinishedTurns.continued(threadId, person.id),
    };
    if (outcome.messageId && outcome.messageId !== person?.id) return;
    const failure = outcome.checkLocal ? localAnswerFailure(rows, context) : null;
    if (failure && !qualityBackup(host, botId, threadId)) return;
    const kind = failure ?? host.decideUnfinishedTurn(rows, context);
    if (!kind || !person) return;
    // Reserve the re-ask before settlement. Other unfinished shapes still
    // belong to the normal post-settlement continuation.
    if (outcome.checkLocal && !failure && (!outcome.localModel || kind !== "announced")) return;
    host.unfinishedTurns.mark(threadId, person.id);
    host.continuationHolds.add(threadId);
    const release = () => {
      if (!host.continuationHolds.delete(threadId)) return;
      const held = host.store.bot(botId);
      if (held) host.broadcast({ kind: "bot", bot: host.wireBot(held) });
    };
    host.appendStep(DATA_DIR, { ts: new Date().toISOString(), botId, threadId, tool: "sagax.unfinished_turn", ok: true, class: "guard", code: `unfinished_${kind}` });
    console.log(`[unfinished-turn] thread=${threadId.slice(0, 8)} kind=${kind}: continuing once`);
    const dispatch = async () => {
      let started = false;
      try {
        // The person wrote, stopped or another turn took the thread: theirs leads.
        const latest = host.store.activePath(threadId).findLast((message) => message.role === "user" && message.kind === "text");
        if (latest?.id !== person.id) return;
        if (host.threadBusy(botId, threadId) || hasQueuedSteeredMessages(botId, threadId) || host.stoppingThreads.has(threadId)) return;
        if (host.voiceCalls.active(threadId) || host.activeGroupTurnForBot(botId) || host.botAtThreadCapacity(botId)) return;
        if (!host.store.projectBotForTask(botId, threadId) || !host.store.taskByThread(botId, threadId)) return;
        try {
          assertWithinBudget(host.cfg, DATA_DIR);
        } catch {
          return;
        }
        const backup = failure ? qualityBackup(host, botId, threadId) : undefined;
        if (failure && !backup) return;
        const speaker = host.turnSpeakers.get(threadId);
        // the turn this line opened, or joined
        host.botmailConfined.goesOn(threadId);
        await host.startTurn(botId, failure ? localAnswerPrompt(failure) : host.unfinishedTurnPrompt(kind), { threadId, cardContinuation: true, ...(backup ? { qualityBackup: backup } : {}), ...(speaker ? { speaker } : {}) });
        started = true;
      } catch (error) {
        console.warn("[unfinished-turn] continuation failed", error);
      } finally {
        release();
        if (!started) outcome.onNotStarted?.();
      }
    };
    const resume = (current: boolean) => {
      if (!current) return release();
      const timer = setTimeout(() => {
        void dispatch().catch(host.reportBackgroundError);
      }, host.UNFINISHED_TURN_DELAY_MS);
      timer.unref?.();
    };
    if (outcome.afterSettlement) outcome.afterSettlement(resume);
    else resume(true);
    return true;
  } catch (error) {
    console.warn("[unfinished-turn] check failed", error);
  }

}
  return scheduleUnfinishedTurn;
}
