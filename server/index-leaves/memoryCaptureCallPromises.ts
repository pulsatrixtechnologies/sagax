// The commitments of the phone calls that finished and are not read yet
// (lot 4 of the single Memory). A call has no conversation of its own: the
// next capture of the bot's own person's conversation reads them and files
// them as promises in the records. Bounded, newest first, so a restart
// loses at most this many.
import { callCommitments, type CallPromise } from "../person-memory/call-promises.ts";
import type { CallResultBody } from "../bots/telephony-event.ts";
import type { CaptureBatch } from "../memory/memory-capture.ts";
import type { PersonRecords } from "../person-memory/record-store.ts";

export interface CapturedCallHost {
  localPrincipal(): string;
  bot(id: string): { id: string; ownerUserId?: unknown } | undefined;
  confidential(threadId: string): boolean;
  /** The person a thread belongs to (its owner principal), or "" when the
   * thread names none. */
  ownerPrincipal(threadId: string): string;
  displayName(person: string): string;
  profileName(): string | undefined;
  /** The day a call is dated in the person's own clock. */
  day(at: number): string;
  now(): number;
}

/** The upkeep deps of lot 4, built from the host: the person's records a
 * capture fills, and the finished phone calls' commitments (remember feeds
 * them from the telephony route, callPromises reads them in a capture).
 * `callHost` is what the calls need of the host bag; the wiring in
 * server/index-leaves/memoryUpkeepWiring.ts builds it, and reads every name
 * of the bag there, the one place the boot order guard lists. */
export function buildCaptureCallDeps(
  records: (botId: string) => PersonRecords | null,
  callHost: CapturedCallHost,
): {
  records: (botId: string) => PersonRecords | null;
  remember: (sub: string, result: CallResultBody) => void;
  callPromises: (batches: readonly CaptureBatch[]) => Array<{ threadId: string; promises: readonly CallPromise[] }>;
} {
  const promises = createCapturedCallPromises(callHost);
  return { records, remember: promises.remember, callPromises: promises };
}

export interface CapturedCallPromises {
  /** A call that just finished: its commitments wait for the next capture. */
  remember(sub: string, result: CallResultBody): void;
  /** Take, and call as a factory: every waiting batch's promises. */
  (batches: readonly CaptureBatch[]): Array<{ threadId: string; promises: readonly CallPromise[] }>;
}

export function createCapturedCallPromises(host: CapturedCallHost): CapturedCallPromises {
  // read by name, so this leaf reads no name of the host bag itself: they are
  // read in server/index-leaves/memoryUpkeepWiring.ts, the one place the boot
  // order guard (server/boot-host-order.test.ts) lists them
  const ask = (name: string, ...args: readonly any[]) => (host[name as keyof CapturedCallHost] as (...values: readonly any[]) => any)(...args);
  const pending: Array<{ principal: string; result: CallResultBody; at: number }> = [];
  const MAX = 20;
  const remember = (sub: string, result: CallResultBody) => {
    if (!result.commitments.length) return;
    pending.unshift({ principal: sub.trim().toLowerCase(), result, at: ask("now") });
    if (pending.length > MAX) pending.length = MAX;
  };
  const take = (batches: readonly CaptureBatch[]): Array<{ threadId: string; promises: readonly CallPromise[] }> => {
    const out: Array<{ threadId: string; promises: readonly CallPromise[] }> = [];
    const local = ask("localPrincipal").toLowerCase();
    for (const batch of batches) {
      const bot = ask("bot", batch.botId);
      if (!bot || ask("confidential", batch.threadId)) continue;
      // The call's commitments go only to a capture of a conversation of the
      // bot's own person: a thread another person owns belongs to their
      // records, never to this bot's person's. The owner of the bot is the
      // person; an id that is not a person's names none.
      const owner = String(bot.ownerUserId ?? "").trim().toLowerCase();
      if (owner && owner !== local && owner !== ask("ownerPrincipal", batch.threadId)) continue;
      for (let i = 0; i < pending.length;) {
        const call = pending[i]!;
        const person = call.principal === local ? null : call.principal;
        // the call belongs to this bot's person: its commitments name that
        // person in the promise, and the right record is the person's own
        // records, the same store a capture of this bot writes. The promise
        // names them, never their id, which stays out of a record's text.
        const name = (person ? ask("displayName", person) : ask("profileName")) || "the Person";
        const promises = callCommitments(call.result, ask("day", call.at), name);
        pending.splice(i, 1);
        if (promises.length) out.push({ threadId: batch.threadId, promises });
      }
    }
    // the ones no waiting conversation took stay for the next capture
    if (pending.length > MAX) pending.length = MAX;
    return out;
  };
  return Object.assign(take, { remember });
}