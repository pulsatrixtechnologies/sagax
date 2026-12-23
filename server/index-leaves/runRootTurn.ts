// @ts-nocheck
export type Host = Record<string, any>;

export function createRunRootTurn(getHost: () => Host): any {
/** A root's later execution, dispatched by the runtime: its own turn run
 * again after a restart ("rerun"), the turn after the person acted on its
 * cards ("answered"), or one that continues a turn that stopped short
 * ("continued": a step cap, a seat it could not get). The person's own
 * conversation going on: person-visible, bound to the request it belongs
 * to, ended like any turn (the fold's "done"). The composed text is the
 * harness's own line (envelope.ts composeRootTurn), never an envelope.
 * It goes on with the turn its own request opened, whatever came between
 * (botmailConfined.goesOn). Moved from server/index.ts. */
function runRootTurn(node: HandoffView, bot: BotRecord, signal: AbortSignal, composed: ComposedTurn): Promise<HostTurnResult> {
  const host = getHost();
  if (composed.turn === "rerun") host.store.appendMessage(node.threadId, { role: "bot", kind: "activity", tool: { name: "Resuming after a restart", ok: true } });
  host.parkedSeats.delete(node.id);
  if (node.request) host.botmailConfined.goesOn(node.threadId, node.request);
  const owner = host.directRequestOwners.get(node.threadId);
  const ownRequest = owner && !owner.stopped && owner.generations.has(node.id) ? owner : undefined;
  return new Promise<HostTurnResult>(resolve => {
    let done = false;
    const finish = (outcome: HostTurnResult) => {
      if (done) return;
      done = true; signal.removeEventListener("abort", abort); resolve(outcome);
    };
    const abort = () => {
      void host.interruptDirectThread(bot.id, node.threadId).catch(() => {});
      finish({ ok: false, text: "The turn was stopped" });
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) { abort(); return; }
    // The root's later execution speaks for whoever its turn was admitted
    // for (organization engine access, MCP as that person); after a restart
    // nobody is known and the gate fails closed.
    const rootSpeaker = host.turnSpeakers.get(node.threadId);
    void host.startTurn(bot.id, composed.text, {
      threadId: node.threadId, cardContinuation: true,
      ...(rootSpeaker ? { speaker: rootSpeaker } : {}),
      // The request this root belongs to keeps its record (origin, proof);
      // a root whose request a newer line replaced carries its own origin.
      ...(ownRequest?.messageId ? { requestMessageId: ownRequest.messageId } : {}),
      ...(ownRequest ? {} : { origin: node.origin ?? host.OUTSIDE }),
      unattended: host.isUnattended(bot.id, node.threadId),
      coordination: { id: node.id, resumed: false, settle: finish },
      onDispatchError: error => finish({ ok: false, text: error }),
    }).catch(error => finish({ ok: false, text: String(error) }));
  });
}
  return runRootTurn;
}
