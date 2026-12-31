// @ts-nocheck
/** runPendingApprovalExpirySweep (#1388). Pure move from server/index.ts. */
import { ExpiryNotes, sweepPendingApprovalExpiry, sweepWaitingRowExpiry } from "../approvals/pending-approval-expiry.ts";
import { takeSettledAutoPlaces } from "../messages/message-db.ts";
import { closeStrandedRequests } from "../turns/teammate-request.ts";
export type Host = Record<string, any>;

const warn = (what: string, error: unknown) =>
  console.warn(`[approval] ${what} failed: ${error instanceof Error ? error.message : String(error)}`);

export function createRunPendingApprovalExpirySweep(getHost: () => Host): any {
/** #3471: the questions in words and the proposal cards, same policy.
 * #3517: found by the store's query, never by reading every conversation.
 * Sealed rows written before their projection carried the waiting flags
 * are rewritten once, a small batch at a time, and swept when that ends. */
function runWaitingRowExpirySweep(notes?: ExpiryNotes) {
  const host = getHost();
  let closed = 0;
  try {
    closed += sweepWaitingRowExpiry(host.waitingCardSkip.waitingRowExpiryDeps(), notes);
  } catch (error) {
    warn("waiting card age expiry", error);
  }
  // M-20261211-008: a teammate's request left waiting on the person (raised
  // before it went to that teammate) closes, and its work hears why
  try {
    const moved = closeStrandedRequests({
      open: () => host.waitingCardSkip.openWaitingRows(),
      task: (botId, threadId) => host.store.taskByThread(botId, threadId) ?? undefined,
      sameOwner: (botId, otherBotId) => host.sameBotOwner(botId, otherBotId),
      name: (botId) => host.store.bot(botId)?.name,
      close: (row, note, quiet) => host.waitingCardSkip.closeRequest(row.threadId, row.message, { kind: "expired", note }, quiet),
      localeFor: (threadId) => host.pendingExpiryDeps().localeFor(threadId),
    });
    if (moved > 0) console.log(`[approval] closed ${moved} teammate request(s) that waited on the person`);
  } catch (error) {
    warn("teammate request close", error);
  }
  try {
    if (host.hasUnprojectedSealedRows()) {
      void host.reprojectSealedRows().then(async (rewritten: number) => {
        // #11380: the bots listed before the rewrite reached their last auto
        // place, one per turn of the event loop (a bot may list many threads)
        const threads = new Map(takeSettledAutoPlaces().map((threadId) => [host.store.botByThread(threadId)?.id, threadId]));
        for (const threadId of threads.values()) {
          await new Promise((resolve) => setImmediate(resolve));
          try {
            const bot = host.store.botByThread(threadId);
            if (bot) host.broadcast({ kind: "bot", bot: host.wireBot(bot) });
          } catch (error) {
            warn("auto place update", error);
          }
        }
        if (rewritten > 0) sweepWaitingRowExpiry(host.waitingCardSkip.waitingRowExpiryDeps());
      }).catch((error: unknown) => warn("waiting card age expiry of older sealed rows", error));
    }
  } catch (error) {
    warn("waiting card age expiry of older sealed rows", error);
  }
  return closed;
}

/** Every inbox card past its age, then the waiting rows; at the start, the
 * waiting rows wait for the server to listen (`waitingRows: false`).
 * #3522: one line per conversation for the whole pass, written at its end. */
function runPendingApprovalExpirySweep(options: { waitingRows?: boolean } = {}) {
  const host = getHost();
  const notes = new ExpiryNotes();
  const deps = host.pendingExpiryDeps();

  let closed = 0;
  try {
    closed += sweepPendingApprovalExpiry(deps, notes);
  } catch (error) {
    warn("pending age expiry", error);
  }
  try { host.confinedWrites?.forgetClosed(); } catch (error) { warn("what closed cards asked", error); }
  if (options.waitingRows !== false) closed += runWaitingRowExpirySweep(notes);
  notes.flush(deps.note);
  return closed;

}
  runPendingApprovalExpirySweep.waitingRows = runWaitingRowExpirySweep;
  return runPendingApprovalExpirySweep;
}
