// What a call already gave its voice, so a text is never said twice
// (M-20261207-025: the bot repeated itself on a call). Pure.
//
// Every text the call speaks passes VoiceCall.enqueue, and each one belongs
// to a message: one answer of the bot (all the blocks of the turn that
// answers one line of the person) or one line of the call's own (a prompt,
// a notice). A message gives a text (compared by its words, case and
// punctuation aside) at most once. A text the person asks to hear again
// ("repeat that") comes back in a NEW answer, to a new line: it is said.
//
// An answer the next line found unfinished (its end, replyDone, had not come)
// is parked here with what it already said, so its end, when it comes,
// finishes it with only what it had not said yet; an answer cut (barge-in,
// or the person completing their question before any of it was heard,
// D-20261207-030) is parked as cut, and its end says nothing.
import type { SentenceStream } from "./sentences";
import { normalizedWords } from "./latency";

/** How long what a message said is remembered. The longest a piece of an
 * answer can still arrive after its first sentence was given: an answer's
 * end waits in the call's spoken queue while its voice plays (four sentences,
 * about 25 s) and while another answer's voice plays ahead of it (as much
 * again), so 60 s covers both with room; the call of 2026-12-07 said the
 * same answer again 11 s after it. */
export const SAID_MEMORY_MS = 60_000;

/** An answer left open by the next line (or a new block of it). */
export interface ParkedReply {
  stream: SentenceStream;
  /** its text as the voice was last given it */
  text: string;
  /** the message it belongs to */
  owner: number;
}

/** The words of a text, the way the ledger compares them. */
export function saidKey(text: string): string {
  return normalizedWords(text).join(" ");
}

/** `next` is the text of the answer `text` was so far (it only grows). */
export function continuesAnswer(text: string, next: string): boolean {
  const before = text.trimEnd();
  return next.startsWith(before) || before.startsWith(next.trimEnd());
}

export class SaidLedger {
  private readonly given = new Map<string, number>();
  private parked: Array<ParkedReply & { at: number; cut: boolean }> = [];
  private owners = 0;

  constructor(private readonly memoryMs = SAID_MEMORY_MS) {}

  /** A new message's number. */
  next(): number {
    this.owners += 1;
    return this.owners;
  }

  /** True the first time message `owner` gives `text` (then remembered);
   * false when it already gave the same words. */
  admit(owner: number, text: string, now: number): boolean {
    this.forget(now);
    const key = saidKey(text);
    if (!key) return true;
    const id = `${owner}\u0000${key}`;
    if (this.given.has(id)) return false;
    this.given.set(id, now);
    return true;
  }

  /** The answer `reply` waits for its end; `cut`: that end says nothing. */
  park(reply: ParkedReply, now: number, cut = false): void {
    this.forget(now);
    this.parked.push({ ...reply, at: now, cut });
  }

  /** Every parked answer was cut: its end says nothing. */
  cut(): void {
    for (const reply of this.parked) reply.cut = true;
  }

  /** The oldest parked answer that `kept` (an answer's text so far) carries
   * on, taken out, a cut one too when `cut` (its end, never its stream: a
   * new answer that starts with the same words is said). */
  claim(kept: string, now: number, cut: boolean): (ParkedReply & { cut: boolean }) | null {
    this.forget(now);
    const index = this.parked.findIndex((reply) => (cut || !reply.cut) && kept.startsWith(reply.text.trimEnd()));
    if (index < 0) return null;
    const [reply] = this.parked.splice(index, 1);
    return reply!;
  }

  private forget(now: number): void {
    for (const [id, at] of this.given) if (now - at > this.memoryMs) this.given.delete(id);
    this.parked = this.parked.filter((reply) => now - reply.at <= this.memoryMs);
  }
}
