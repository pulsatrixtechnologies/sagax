// The commitments of the phone calls that finished and are not read yet
// (lot 4 of the single Memory). A call has no conversation of its own: the
// next capture of the bot's own person's conversation reads them as
// promises in the records. Bounded, newest first, so a restart loses at
// most this many.
import { callCommitments, type CallPromise } from "../person-memory/call-promises.ts";
import type { CallResultBody } from "../bots/telephony-event.ts";
import type { CaptureBatch } from "../memory/memory-capture.ts";

export interface FinishedCallHost {
  localPrincipal(): string;
  bot(id: string): { id: string } | undefined;
  confidential(threadId: string): boolean;
  owner(bot: { id: string }): string;
  conversation(bot: { id: string }, person: string | undefined): string | undefined;
  displayName(person: string): string;
  profileName(): string | undefined;
  /** The day a call is dated in the person's own clock. */
  day(at: number): string;
  now(): number;
}

/** The upkeep deps of lot 4, built from the host: the person's records a
 * capture fills, and the finished phone calls' commitments (remember feeds
 * them from the telephony route, callPromises reads them in a capture). */
export function lotFourUpkeepDeps(host: FinishedCallHost & {
  records(botId: string): unknown;
}): {
  records: (botId: string) => unknown;
  remember: (sub: string, result: CallResultBody) => void;
  callPromises: (batches: readonly CaptureBatch[]) => Array<{ threadId: string; promises: readonly CallPromise[] }>;
} {
  const promises = createFinishedCallPromises(host);
  return { records: (botId) => host.records(botId), remember: promises.remember, callPromises: (batches) => promises(batches) };
}

export interface FinishedCallPromises {
  /** A call that just finished: its commitments wait for the next capture. */
  remember(sub: string, result: CallResultBody): void;
  /** Take, and call as a factory: every waiting batch's promises. */
  (batches: readonly CaptureBatch[]): Array<{ threadId: string; promises: readonly CallPromise[] }>;
}

export function createFinishedCallPromises(host: FinishedCallHost): FinishedCallPromises {
  const pending: Array<{ principal: string; result: CallResultBody; at: number }> = [];
  const MAX = 20;
  const remember = (sub: string, result: CallResultBody) => {
    if (!result.commitments.length) return;
    pending.unshift({ principal: sub.trim().toLowerCase(), result, at: host.now() });
    if (pending.length > MAX) pending.length = MAX;
  };
  const take = (batches: readonly CaptureBatch[]): Array<{ threadId: string; promises: readonly CallPromise[] }> => {
    const out: Array<{ threadId: string; promises: readonly CallPromise[] }> = [];
    const left: typeof pending = [];
    const local = host.localPrincipal().toLowerCase();
    for (const batch of batches) {
      const bot = host.bot(batch.botId);
      if (!bot || host.confidential(batch.threadId)) continue;
      for (let i = 0; i < pending.length;) {
        const call = pending[i]!;
        const person = call.principal === local ? null : call.principal;
        // the call belongs to this bot's person: its commitments name that
        // person in the promise, and the right record is the person's own
        // records, the same store a capture of this bot writes
        const owner = host.owner(bot).trim().toLowerCase();
        const name = (person ? host.displayName(person) : host.profileName()) || "the Person";
        const promises = callCommitments(call.result, host.day(call.at), name, owner || undefined);
        pending.splice(i, 1);
        if (promises.length) out.push({ threadId: batch.threadId, promises });
      }
    }
    // the ones no waiting conversation took stay for the next capture
    pending.unshift(...left);
    if (pending.length > MAX) pending.length = MAX;
    return out;
  };
  return Object.assign(take, { remember });
}
