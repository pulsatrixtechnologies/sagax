// retry_thread (#1388 slice I5a, moved out of internal-bot-chat-handlers.ts): a Primary Bot runs a teammate's stopped
// thread again. Upstream #7611: when the work that failed there was the Primary Bot's own request, it asks again from
// its current turn, through coordinate_bots pinned to that thread, so the result comes back and resumes it.
import { recordedBotOwner } from "../bots/bot-owner.ts";
import { failedRequester, isEngineEmptyFailure, retriedMessage } from "../peers/incidents.ts";
import type { PeerDeliveryReceipt } from "../peers/peer-delivery.ts";
import { quoteInNote } from "../peers/peer-provenance.ts";
import { canAccessBot, peerAllowed, peerInScope, peerName } from "../peers/peer-roster.ts";
import { threadOwner } from "../threads/thread-privacy.ts";
import { queuedThreadPosition } from "../turns/steer-queue.ts";
import { handleRoomCoordination, type OpenedBotChat } from "./internal-bot-chat-handlers.ts";
import type { PASS } from "./table.ts";

export async function handleRetryThread(opened: OpenedBotChat): Promise<typeof PASS | void> {
  const {
    res, json, internalCapability, readInternalBody, store,
    startTurn, coordinator,
    incidentLedger,
    threadBusy,
    peerSpeaker, isUnattended,
    latestFailedTurnCause, internalSender,
    requireActiveInternalCapability,
  } = opened;
  const body = await readInternalBody();
  const from = internalSender;
  const fromThreadId = internalCapability.threadId;
  if (!from.chiefOfStaff || from.hidden) return json(res, 403, { error: "only a Primary Bot can retry a teammate's thread" });
  // `toBotId`/`toThreadId`: the guard above reads bare botId/threadId as
  // the caller's own identity, the way every internal route does.
  const botId = typeof body.toBotId === "string" ? body.toBotId : "";
  const threadId = typeof body.toThreadId === "string" ? body.toThreadId : "";
  const note = typeof body.note === "string" ? body.note.trim() : "";
  const target = store.bot(botId);
  if (!target || target.id === from.id) return json(res, 404, { error: "no such teammate" });
  if (target.hidden || !canAccessBot(from, target) || !peerAllowed(from, target) || !peerInScope(from, target)) {
    return json(res, 403, { error: "that bot is not on this Primary Bot's team — call list_bots for the ones you can reach" });
  }
  if (store.groupByThread(threadId)) return json(res, 400, { error: "that is a room thread — use coordinate_bots in the room instead" });
  const task = store.taskByThread(target.id, threadId);
  // a confidential thread is its owner's alone: no Primary Bot resumes it
  if (!task || task.confidential === true) return json(res, 404, { error: "no such thread on that bot" });
  // a thread of a bot with an owner is one person's (server/threads/thread-privacy.ts): the Primary Bot resumes a
  // thread of the person its own conversation belongs to, never another person's conversation with that bot
  const owner = recordedBotOwner({ ownerUserId: target.ownerUserId });
  const personOf = (own: string) => threadOwner(store.taskByThread(from.id, own), recordedBotOwner({ ownerUserId: from.ownerUserId }) ?? owner ?? "");
  // a thread this Primary Bot opened from a conversation of that same person, as its work thread or as a new
  // thread (which records no kind), records no person (it reads as the bot owner's): the request that failed
  // there is still that person's to ask again. A stored null is no opener: it must not be read as an object.
  const opener = task.openedBy;
  const itsOwn = opener?.kind === "work" || (opener != null && opener.kind === undefined);
  const ownWork = !task.ownerPrincipalId && itsOwn && opener!.botId === from.id && Boolean(opener!.threadId) && personOf(opener!.threadId!) === personOf(fromThreadId);
  if (owner && !ownWork && threadOwner(task, owner) !== personOf(fromThreadId)) {
    return json(res, 404, { error: "no such thread on that bot" });
  }
  if (threadBusy(target.id, threadId) || queuedThreadPosition(target.id, threadId) !== null) {
    return json(res, 409, { error: "that thread is still running — wait for it to settle before retrying" });
  }
  // A report can reach the Chief after a wait, and a retry can be
  // asked twice: a thread that has finished a run since it was last
  // reported has nothing left to resume, and resuming it would redo
  // finished work.
  const reportedAt = incidentLedger.lastAt(threadId);
  if (reportedAt !== undefined && store.activePath(threadId).some(line => line.turnSucceeded === true && (line.at ?? 0) > reportedAt)) {
    return json(res, 409, { error: "that thread has finished a run since it was reported — there is nothing to retry; read what it did before deciding anything else" });
  }
  // reasoning_only / empty model: at most one identical retry_thread.
  // After that the Primary Bot must lower effort or switch model (#1820).
  const lastCause = latestFailedTurnCause(threadId);
  const engineEmpty = isEngineEmptyFailure(lastCause);
  if (engineEmpty && incidentLedger.countInWindow(threadId) > 1) {
    return json(res, 409, {
      error: `that thread already had an empty model response retried — lower ${target.name}'s reasoning effort or switch its model before retrying again`,
    });
  }
  requireActiveInternalCapability();
  // upstream #7611: the work that failed there was this Primary Bot's own request, its result owed to it. It asks
  // again from its current turn, in that same thread, so the result comes back and resumes it, as the first one
  // would have. From a room, or a turn that cannot hand out work, there is no such request (coordinate_bots there
  // addresses the room): the retry stays a turn in the thread, as before.
  const inThread = coordinator.inThread?.bind(coordinator);
  const failed = inThread && internalCapability.roomCoordination && !store.groupByThread(fromThreadId)
    ? failedRequester({ inThread, node: (id) => coordinator.node(id) }, target.id, threadId)
    : undefined;
  if (failed?.botId === from.id) {
    const message = `Your last run in this thread ${engineEmpty ? "ended with an empty model response" : "stopped"} before it finished my request, so I am asking again.${note ? ` Note: ${quoteInNote(note, 300)}` : ""} Continue the request above from where it stopped and finish it. If the same problem comes back, say exactly what is blocking and stop${engineEmpty ? "; do not identical-retry an empty reasoning response: lower reasoning effort or switch model first" : ""}.`;
    let sent: { status: number; body: Record<string, unknown> } | undefined;
    // coordinate_bots itself (its checks, its approval, its receipt and its "Sent to" row in this conversation),
    // pinned to the failed thread: a question asked again stays a question, so the teammate still acts on nothing.
    await handleRoomCoordination({
      ...opened, method: "POST", path: "/api/internal/coordinate-bots",
      readInternalBody: async () => ({ botIds: [target.id], message, reply: "resume", mode: failed.consult ? "consult" : "work" }),
      json: ((_res: unknown, status: number, answer: Record<string, unknown>) => { sent = { status, body: answer }; }) as typeof opened.json,
    }, { threadId });
    const receipt = (sent?.body.receipts as PeerDeliveryReceipt[] | undefined)?.[0];
    if (!sent || sent.status !== 200 || !receipt || receipt.outcome === "failed") {
      return json(res, 409, { error: String(receipt?.detail ?? sent?.body.error ?? "Not delivered.") });
    }
    return json(res, 200, { started: true, message: retriedMessage(target.name, task.title, "request") });
  }
  const unattended = isUnattended(from.id, fromThreadId);
  const retryLead = engineEmpty
    ? `after this thread's last run ended with an empty model response`
    : `after this thread's last run failed`;
  const text = `[Retry requested by ${peerName(from.name)}, your Primary Bot, ${retryLead}.${note ? ` Note from ${peerName(from.name)}: ${quoteInNote(note, 300)}` : ""} Continue the request above and finish it. If the same problem comes back, say exactly what is blocking and stop${engineEmpty ? "; do not identical-retry an empty reasoning response — lower reasoning effort or switch model first" : ""}.]`;
  try {
    await startTurn(target.id, text, { threadId, unattended, peerAsk: { botId: from.id, name: from.name, ...(unattended ? { unattended: true } : {}) }, speaker: peerSpeaker(from.id, fromThreadId) });
  } catch (error) {
    return json(res, 409, { error: error instanceof Error ? error.message : String(error) });
  }
  store.appendMessage(fromThreadId, {
    role: "bot",
    kind: "activity",
    tool: { name: `Retried ${target.name}'s thread #${task.title}`, ok: true },
    threadRef: { botId: target.id, threadId, title: task.title },
  });
  return json(res, 200, { started: true, message: retriedMessage(target.name, task.title, "turn") });

}
