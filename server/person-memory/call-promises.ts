// A phone call's commitments become promises (lot 4 of the single Memory).
// The result of a conversation call already lists what was committed
// (`result.commitments`, server/bots/telephony-event.ts). Each one becomes
// an open promise in the person's records, with the call as its source and
// the commitment as its exact words; the person corrects or erases
// afterwards. Pure here: the writer lives beside the records' writes
// (server/memory/memory-upkeep-phases.ts).
import type { CallResultBody } from "../bots/telephony-event.ts";

/** The source word of a call's fact line, and the id of its source. */
export const CALL_SOURCE = "phone call";
export const CALL_SOURCE_ID = "phone-call";
/** The source word of a chat's fact line, and the id of its source. */
export const CONVERSATION_SOURCE = "conversation";
export const CONVERSATION_SOURCE_ID = "sagax-chat";

/** One commitment of a finished call, for the records' writer. */
export interface CallPromise {
  /** The commitment as the call stated it. */
  text: string;
  /** Who owes it: the person when it is theirs, the caller otherwise. */
  owed: string;
  /** To whom, when the call named one. */
  to?: string;
  /** When it is due (YYYY-MM-DD) when the call stated a date. */
  due?: string;
  /** The exact words of the call it rests on. */
  quote: string;
  /** The call's own id (its ref), as the source's item. */
  item: string;
  /** The day of the call. */
  date: string;
}

const TEXT_MAX = 600;
const clean = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, TEXT_MAX);
const DATE = /\b\d{4}-\d{2}-\d{2}\b/;

/** The commitments of one finished call, in order, each as a promise.
 * A commitment is kept as stated: the call already decided what belongs in
 * the list, so no further reading judges it. The person is the one the
 * promise names, never their id: a promise's header holds a name a person
 * reads, and the record it is filed under already says whose it is. */
export function callCommitments(result: CallResultBody, date: string, personName: string, callerName?: string): CallPromise[] {
  if (result.outcome !== "completed") return [];
  return result.commitments.map((raw) => {
    const text = clean(raw);
    const due = DATE.exec(text)?.[0];
    return {
      text,
      owed: personName,
      ...(callerName ? { to: callerName } : {}),
      ...(due ? { due } : {}),
      quote: text,
      item: result.callSid,
      date,
    };
  });
}

/** The day a call finished, as the person's own clock reads it (the same
 * day upkeep would date its facts), else today. */
export function callDay(at: number | undefined, today: string, memoryDate: (now: Date) => string): string {
  return Number.isFinite(at) ? memoryDate(new Date(at as number)) : today;
}
