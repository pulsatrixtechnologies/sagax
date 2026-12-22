// @ts-nocheck
/** The return line of a send_to_bot resumes a sender who asked reply "resume" (#3246). Moved from server/index.ts. */
export type Host = Record<string, any>;

export function createResumeSenderOfReply(getHost: () => Host): any {
function resumeSenderOfReply({ senderId, senderThreadId, replierId, replierThreadId, text }) {
  const host = getHost();
  const sender = host.store.bot(senderId);
  const replier = host.store.bot(replierId);
  // a direct conversation of the sender's only: a room's sender reads the
  // receipt on its chip there
  if (!sender || !replier || !host.store.taskByThread(senderId, senderThreadId)) return;
  const line = host.redactSecretsInText(text);
  const peerAsk = { botId: replier.id, name: replier.name, unattended: true };
  const turn = { unattended: true, peerAsk, speaker: host.peerSpeaker(replier.id, replierThreadId), origin: host.OUTSIDE, ...host.botmailConfined.setOff({ threadId: replierThreadId }) };
  // the sender's own turn may still run: the line waits in its queue
  const decision = host.admit("peer", {}, {
    threadBusy: host.threadBusy(senderId, senderThreadId),
    atCapacity: host.botAtThreadCapacity(senderId, senderThreadId),
    groupTurn: Boolean(host.activeGroupTurnForBot(senderId)),
  });
  if (decision.action !== "start") {
    host.queueSteeredMessage(senderId, senderThreadId, line, { ...(decision.action === "queue" && decision.reason ? { reason: decision.reason } : {}), ...turn });
    return;
  }
  void host.startTurn(senderId, line, { threadId: senderThreadId, ...turn }).catch((error) => {
    console.error(`send_to_bot resume failed on ${senderThreadId}: ${error instanceof Error ? error.message : String(error)}`);
  });
}
  return resumeSenderOfReply;
}
