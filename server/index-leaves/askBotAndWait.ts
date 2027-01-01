// @ts-nocheck
/** askBotAndWait (#1388). Pure move from server/index.ts. */
import { awaitedTurn } from "../turns/global-turn-limit.ts";
export type Host = Record<string, any>;

export interface AskBotOptions {
  timeoutMs?: number;
  selfRelay?: boolean;
  speaker?: TurnSpeaker;
  /** Nothing waits for the answer: the caller goes on working (a comparison). */
  detached?: boolean;
  /** timeoutMs is the part's own work, without its wait for a turn slot. */
  workBudget?: boolean;
}

/** One ask in `host.awaitedAsks`: its turn's thread. */
interface AwaitedAsk {
  threadId: string;
  /** Told when that turn starts and stops waiting for a place. */
  capacityWait?(waiting: boolean): void;
  /** The caller's thread, while it is held on a turn waiting for a place. */
  waitingCaller?: string;
  caller?: string;
  resumeRun?: () => void;
}

export function createAskBotAndWait(getHost: () => Host): any {
function askBotAndWait(targetBotId: string, message: string, depth: number, fromBotId?: string, fromThreadId?: string, targetThreadId?: string,  options: AskBotOptions = {}) {
  const host = getHost();

  const target = host.store.bot(targetBotId);
  if (!target) return Promise.resolve({ status: "error", text: "(no such bot)" });
  const threadId = targetThreadId ?? host.peerThreadFor(target);
  return new Promise((resolve) => {
    let text = "";
    let done = false;
    // #4878: the failed turn the usage-limit failover took over, while the
    // next engine of the chain has not started it yet in this thread.
    let carried: AskBotOutcome | null = null;
    let carryTimer: ReturnType<typeof setTimeout> | undefined;
    const caller = options.detached ? undefined : fromThreadId;
    const awaited: AwaitedAsk = { threadId, caller };
    host.awaitedAsks.add(awaited);
    const resume = awaitedTurn(host.store, caller, threadId).begin();
    // Each part owns its wait. Charge their shared run whenever any part
    // works, including a new ask started while its siblings are queued.
    const syncRun = () => {
      if (!caller) return;
      const parts = [...host.awaitedAsks].filter((ask: AwaitedAsk) => ask.caller === caller);
      const allWaiting = parts.every(ask => ask.waitingCaller);
      for (const part of parts) {
        if (allWaiting) part.resumeRun ??= host.routines?.holdRunLimit(caller);
        else {
          part.resumeRun?.();
          part.resumeRun = undefined;
        }
      }
    };
    syncRun();
    const callerWaits = (waiting: boolean) => {
      if (!caller || waiting === Boolean(awaited.waitingCaller)) return;
      awaited.waitingCaller = waiting ? caller : undefined;
      host.watchdog?.setWaitingOnComputer(caller, [...host.awaitedAsks].some((ask: AwaitedAsk) => ask.waitingCaller === caller));
      syncRun();
    };
    const finish = (out: AskBotOutcome) => {
      if (done) return;
      done = true;
      host.awaitedAsks.delete(awaited);
      awaited.resumeRun?.();
      if (awaited.waitingCaller) callerWaits(false);
      else syncRun();
      resume();
      clearTimeout(timer);
      clearTimeout(carryTimer);
      unsub();
      resolve(out);
    };
    // What is left of the time the next engine has to start: its turn's wait
    // for a place is not part of it.
    let grace = 0, graceFrom = 0;
    const armGrace = () => {
      graceFrom = Date.now();
      carryTimer = setTimeout(() => { if (carried) finish(carried); }, grace);
    };
    const unsub = host.bus.subscribe((e: RuntimeEvent) => {
      // A cancelled provider may flush text/completion after its replacement
      // has started on the same thread. Retired turn ids must never satisfy a
      // newer ask_bot waiter with the old partial reply.
      if (host.shouldIgnoreProviderEvent(e)) return;
      if (e.threadId !== threadId) return;
      if (e.type === "turn.started" && carried) {
        // the next engine took the work on: its turn's words are the result
        carried = null;
        clearTimeout(carryTimer);
        text = "";
      } else if (e.type === "item.completed" && e.itemType === "assistant_text") {
        text += (text ? "\n" : "") + e.text;
      } else if (e.type === "turn.completed") {
        if (e.ok) finish({ status: "reply", text: text || "(the bot finished without a text reply)" });
        else {
          const failed: AskBotOutcome = { status: "failed", text: host.stoppedTurnText(threadId, e.turnId, undefined, e.stopReason) };
          // #4878: the usage-limit failover took this turn over (the main
          // subscriber ran turnFailed first): the same work goes on here on
          // the next engine of the chain. Wait for it; with no engine left
          // to start it within the grace, the refusal is the outcome.
          if (!carried && host.limitTakeovers?.take(threadId, e.turnId)) {
            carried = failed;
            text = "";
            grace = host.LIMIT_TAKEOVER_GRACE_MS ?? 30_000;
            armGrace();
            void host.limitFailover?.peerResendOf(e.threadId, e.turnId)?.then((sent: boolean) => {
              if (!sent && carried === failed) finish(failed);
            });
            return;
          }
          finish(failed);
        }
      }
    });
    // Timing out does NOT stop the peer's turn — the caller decides whether
    // the still-running work becomes a delegation claim ticket instead.
    let remaining = options.timeoutMs ?? host.ASK_BOT_TIMEOUT_MS;
    let started = Date.now();
    const expire = () => finish({ status: "timeout", text });
    let timer = setTimeout(expire, remaining);
    awaited.capacityWait = (waiting: boolean) => {
      if (done) return;
      callerWaits(waiting);
      if (carried && waiting) {
        clearTimeout(carryTimer);
        grace = Math.max(0, grace - (Date.now() - graceFrom));
      } else if (carried) armGrace();
      // A work budget keeps the time already spent before admission and leaves
      // out the server queue. Never for a call its caller's own tool timeout bounds.
      if (!options.workBudget) return;
      if (waiting) {
        clearTimeout(timer);
        remaining = Math.max(0, remaining - (Date.now() - started));
      } else {
        started = Date.now();
        timer = setTimeout(expire, remaining);
      }
    };
    // The asker's identity rides on the stored line as well as in the note
    // prefixed to it: the wording is for the model reading this turn, the
    // field is for anything that reads the transcript later.
    const asker = fromBotId ? host.store.bot(fromBotId) : undefined;
    const unattended = host.isUnattended(fromBotId, fromThreadId);
    host.startTurn(targetBotId, message, {
      threadId,
      commsDepth: depth + 1,
      unattended,
      // run_with_engine: the bot's own part on another engine, never a
      // teammate's message (its opening says so, server/run-with-engine.ts)
      peerAsk: asker && !options.selfRelay
        ? unattended
          ? { botId: asker.id, name: asker.name, unattended: true }
          : { botId: asker.id, name: asker.name }
        : undefined,
      ...(options.speaker ? { speaker: options.speaker } : asker ? { speaker: host.peerSpeaker(asker.id, fromThreadId) } : {}),
      onDispatchError: (reason) => finish({ status: "error", text: `(couldn't start that bot: ${reason})` })
    }).catch((err) =>
      finish({ status: "error", text: `(couldn't start that bot: ${err instanceof Error ? err.message : String(err)})` }),
    );
  });

}
  return askBotAndWait;
}
