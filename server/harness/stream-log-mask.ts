// The event log's copy of a streamed text.
//
// A reply arrives as many small pieces. Masked piece by piece, a secret that arrives across two of them passes the
// masking one half at a time, and the two log lines put end to end give it back. This module decides what part of a
// stream's text the log may write, and when. It knows no secret shape of its own: it asks the masking
// (redactSecretsInText) and the facts shared/redact.ts states about its shapes.
//
// The invariant, whatever the pieces, the events between them, the other streams and the flushes:
//   what the log writes for a stream, put end to end, is the masking of the stream's whole text, except where a
//   write was forced before the text could be decided, and a forced write is a mask, never the text.
// So no secret the masking knows in the whole text can be read in the log, in one line or across several.
//
// How. Per stream, the text the log has not written is held. It is written up to a cut once that cut is safe:
//   1. Nothing that follows can reach back before it. A match of a shape touches at most SECRET_SHAPE_WORDS words, so
//      that many words stay held, together with a private key block still open and an end that starts a held value.
//   2. Nothing already there lies across it: masking the two sides apart gives the masking of the whole.
// The turn's end writes what is left, masked as a whole text is. A forced write (a flush, a turn cut short, a hold
// that is full, a stream that gives its place) cannot wait for what follows: it writes a mask in place of what is
// held, and what follows stays masked until it can no longer belong to a secret begun in the masked part (`doubt`,
// `reach`, `insideKey`). Giving its place keeps that masking for the text that resumes the stream. Nothing held is
// ever dropped, and nothing held is ever written as it was read before it is decided.
// Listeners are not concerned. The bus still delivers the texts put end to end, unchanged, on its existing
// timing: the first text of a stream at once, then the 50 ms merge window. This module only decides the log's lines.
import { newId, type RuntimeEvent } from "../contracts.ts";
import { mask, redactSecretsInText } from "../redact.ts";
import { openHeldSecretAt, openPrivateKeyAt, privateKeyEndAt, SECRET_SHAPE_WORDS } from "../../shared/redact.ts";

/** The most characters one stream holds. Past it the hold is written masked: memory stays bounded whatever a line's
 * length, and no cut is ever made inside text that is not decided. */
export const HOLD_LIMIT = 4096;
/** A short end of the hold that a full hold keeps back: the END line of a private key block written masked for its
 * length, the start of a BEGIN line, the start of a held value. */
const SHORT_END = 64;
/** The most streams held at once. A turn's end removes its streams; this bounds the ones that never see it. */
export const MAX_STREAMS = 1024;

const WORD = /\S+/g;

/** Where `held` may be cut: what comes before the cut can no longer be part of a secret, whatever follows. 0 when no
 * such cut exists yet. A cut is always the start of a word, so the masking reads the same white space on both sides. */
function settledUpTo(held: string): number {
  const starts: number[] = [];
  for (const word of held.matchAll(WORD)) starts.push(word.index!);
  let last = starts.length - SECRET_SHAPE_WORDS;
  if (last < 0) return 0;
  const key = openPrivateKeyAt(held);
  const limit = Math.min(starts[last]!, key === -1 ? held.length : key, openHeldSecretAt(held).start);
  while (last >= 0 && starts[last]! > limit) last--;
  const whole = redactSecretsInText(held);
  // Further back each time: a secret already whole in the text (a key block of many lines) can lie across many cuts.
  for (let step = 1; last >= 0 && starts[last]! > 0; last -= step, step *= 2) {
    const cut = starts[last]!;
    if (whole === held || redactSecretsInText(held.slice(0, cut)) + redactSecretsInText(held.slice(cut)) === whole) return cut;
  }
  return 0;
}

/** One stream's text on its way to the log. */
export class StreamLogMask {
  /** Text the log has not written: its masking is not decided yet. */
  private held = "";
  /** After a forced write: how many words that start next are still written masked. A match that began in the
   * masked part can end in them, and in no word after them. */
  private doubt = 0;
  /** After a forced write: how many characters are still written masked, for a held value that began there. */
  private reach = 0;
  /** After a forced write: inside a private key block whose END line has not arrived. */
  private insideKey = false;
  /** Whether the masked part ended inside a word: the characters that continue it start no new word. */
  private midWord = false;

  /** Add the stream's next text. Returns what the log may write now: "" while all of it is held. */
  feed(text: string): string {
    this.held += text;
    let out = "";
    if (this.insideKey) {
      const end = privateKeyEndAt(this.held);
      if (end === -1) {
        if (this.held.length <= HOLD_LIMIT) return "";
        const keep = this.held.length - SHORT_END;
        out = this.masked(this.held.slice(0, keep));
        this.held = this.held.slice(keep);
        return out;
      }
      out = this.masked(this.held.slice(0, end));
      this.held = this.held.slice(end);
      this.insideKey = false;
      this.doubt = SECRET_SHAPE_WORDS - 1;
      this.midWord = true;
    }
    const cut = settledUpTo(this.held);
    if (cut > 0) {
      const settled = this.held.slice(0, cut);
      this.held = this.held.slice(cut);
      out += this.doubt > 0 || this.reach > 0 ? this.masked(settled) : redactSecretsInText(settled);
    }
    return this.held.length > HOLD_LIMIT ? out + this.full() : out;
  }

  /** The stream is over and its text is whole (its turn ended well): what is held is masked as a whole text is. */
  end(): string {
    const held = this.held;
    this.held = "";
    if (!held) return "";
    return this.insideKey || this.doubt > 0 || this.reach > 0 ? mask(held) : redactSecretsInText(held);
  }

  /** The log must write now though the text is not decided: a flush, a turn cut short, a hold that is full. What is
   * held is written as a mask, and what follows stays masked while it can belong to a secret begun there. */
  force(): string {
    if (!this.held) return "";
    const open = openHeldSecretAt(this.held);
    const key = openPrivateKeyAt(this.held) !== -1;
    const out = this.masked(this.held);
    this.held = "";
    this.insideKey ||= key;
    this.doubt = SECRET_SHAPE_WORDS - 1;
    this.reach = Math.max(this.reach, open.more);
    return out;
  }

  /** The hold is full. All of it is written as a mask, except a short end that may start a private key block or a
   * held value: that end stays held, so a line that only ends like one does not mask the rest of its stream. */
  private full(): string {
    const key = openPrivateKeyAt(this.held);
    const from = Math.min(key === -1 ? this.held.length : key, openHeldSecretAt(this.held).start);
    if (from === 0 || this.held.length - from > SHORT_END) return this.force();
    const out = this.masked(this.held.slice(0, from));
    this.held = this.held.slice(from);
    this.doubt = SECRET_SHAPE_WORDS - 1;
    return out;
  }

  private masked(text: string): string {
    if (!text) return "";
    const starts = text.match(WORD)?.length ?? 0;
    this.doubt = Math.max(0, this.doubt - (this.midWord && /^\S/.test(text) ? starts - 1 : starts));
    this.reach = Math.max(0, this.reach - text.length);
    this.midWord = /\S$/.test(text);
    return mask(text);
  }
}

type TextDelta = Extract<RuntimeEvent, { type: "content.delta" }>;

/** One stream: the thread, and what the bus's own merge compares (provider, instance, turn, item, kind). */
function streamKey(event: TextDelta): string {
  return [event.threadId, event.provider, event.providerInstanceId ?? "", event.turnId ?? "", event.itemId ?? "", event.streamKind, event.synthetic ? "1" : ""].join("\0");
}

/** How the streams a release selects are written out.
 * - "whole": their turn ended well. The text is complete and is masked as a whole text is.
 * - "cut": their turn was cut short (an error, a stop, a session that ended). What is held is written masked.
 * - "flush": the log has to be complete now though a stream may go on. What is held is written masked, and the
 *   stream stays, so the text that follows is masked with it. */
export type StreamRelease = "whole" | "cut" | "flush";

/** One stream the log is still masking: its last event, and the mask that holds what is not written yet. */
type OpenStream = { last: TextDelta; text: StreamLogMask };

/** Every open stream's text on its way to the log. Each line is a content.delta with its text already masked. */
export class StreamLogMasks {
  /** Least recently written first. `last` is the stream's last event, for the line a release writes. */
  private readonly streams = new Map<string, OpenStream>();
  /** A stream that gave its place. The hold was written as a mask; the mask keeps what follows masked, and the
   * event is kept without its text. It does not count toward MAX_STREAMS. A turn's end drops it. */
  private readonly paused = new Map<string, OpenStream>();

  /** The lines the log writes for this text: none while all of it is held. Another stream, or any event that is not
   * a text, leaves a stream's hold where it is. Past MAX_STREAMS the stream written longest ago gives its place: what
   * it held is written masked, and the masking stays for the text that resumes it. */
  write(event: TextDelta): TextDelta[] {
    const key = streamKey(event);
    const lines: TextDelta[] = [];
    let stream = this.streams.get(key);
    if (stream) {
      this.streams.delete(key);
    } else {
      if (this.streams.size >= MAX_STREAMS) this.givePlace(lines);
      const resumed = this.paused.get(key);
      if (resumed) this.paused.delete(key);
      stream = resumed ?? { last: event, text: new StreamLogMask() };
    }
    this.streams.set(key, stream);
    stream.last = event;
    const delta = stream.text.feed(event.delta);
    if (delta) lines.push({ ...event, delta });
    return lines;
  }

  /** The oldest open stream gives its place: what it held is written as a mask, and the mask is kept so a later
   * text of the same stream is still masked. */
  private givePlace(lines: TextDelta[]): void {
    const oldest = this.streams.entries().next().value;
    if (!oldest) return;
    this.streams.delete(oldest[0]);
    const rest = oldest[1].text.force();
    if (rest) lines.push({ ...oldest[1].last, eventId: newId(), delta: rest });
    this.paused.set(oldest[0], { last: { ...oldest[1].last, delta: "" }, text: oldest[1].text });
  }

  /** The lines that write what the streams `of` selects still hold. Nothing held is dropped, and nothing is written
   * as it was read unless its turn ended well. A flush keeps every stream, including one that gave its place, so
   * the text that follows is masked with it. */
  release(of: (last: TextDelta) => boolean, how: StreamRelease): TextDelta[] {
    const lines: TextDelta[] = [];
    this.finish(this.streams, of, how, lines);
    if (how !== "flush") this.finish(this.paused, of, how, lines);
    return lines;
  }

  /** Write what `streams` selected by `of` still hold, and drop them unless this is a flush. */
  private finish(
    streams: Map<string, OpenStream>,
    of: (last: TextDelta) => boolean,
    how: StreamRelease,
    lines: TextDelta[],
  ): void {
    for (const [key, stream] of streams) {
      if (!of(stream.last)) continue;
      const delta = how === "whole" ? stream.text.end() : stream.text.force();
      if (how !== "flush") streams.delete(key);
      if (delta) lines.push({ ...stream.last, eventId: newId(), delta });
    }
  }
}
