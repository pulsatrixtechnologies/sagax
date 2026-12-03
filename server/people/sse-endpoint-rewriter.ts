// The one line of a streamed answer (Server-Sent Events) that names an address:
// the `data:` line of an `endpoint` event, where a server tells its client
// where to post what follows. A path that carries a person's own server (the
// tailnet route, their own computer) says that address again as one the client
// can reach, or refuses it; every other byte goes out as it arrived.
//
// A client decides per event, not per line: the `data:` line may come before
// the `event:` line that makes it an endpoint. So the lines of an event are
// held from its first `data:` line until the empty line that ends it, and the
// event is judged whole. An event that names no data goes out as it arrives,
// so a streamed answer stays streamed.
//
// It fails closed. A client reads a stream more generously than a filter would
// like (a byte order mark first, a carriage return alone as a line end, a line
// of any length, a field in any order), so whatever this file cannot read as
// an event it could have to rewrite ends the stream with an error instead of
// passing unread. What it holds is bounded: an event with more data than
// `MAX_HELD` goes out unheld, and the stream ends if that event then turns out
// to name an endpoint; a line that may still name a field and grows past
// `MAX_HELD` before it ends ends the stream.
//
// It runs in the process every person's turns run in, and their server chooses
// how its stream is cut (one byte per chunk, if it likes). So it reads each
// byte a bounded number of times whatever the size of the parts: a line's kind
// is told by its first bytes and never looked at again, a line it keeps is
// joined once (at its end, or at the bound) and decoded once, and the next line
// end is looked for from where the last search stopped. A part is answered in
// the turn it came in unless an address is being checked, and after each share
// of work (`SHARE`) the stream waits for the event loop's next turn, so no
// stream holds the process for everyone else. A refused stream is refused
// once: the parts queued behind its refusal are let go unread.
import { Transform, type TransformCallback } from "node:stream";

/** The most this holds of one event (and of one unfinished line) before it
 * lets the event through unheld, or gives up on the stream. */
const MAX_HELD = 64 * 1024;
/** The work one stream does before it lets the event loop take a turn: one
 * unit per part, per line end and per KiB of a part. */
const SHARE = 1024;
/** How many parts are kept apart before they are joined into one. */
const JOIN_AFTER = 256;
const BOM = [0xef, 0xbb, 0xbf];
const NO_BYTES = Buffer.alloc(0);
/** A whole field line: its name, the words before its value, its value. The
 * value crosses every character a line may hold (U+2028 is no line end here). */
const FIELD_LINE = /^((event|data)[ \t]*(?::[ \t]*)?)([\s\S]*)$/i;

type Field = "event" | "data";
type Kind = Field | "none";

/** Bytes kept in the order they came, joined once when they leave. Small parts
 * are joined as they pile up, so no byte is copied more than twice and a part
 * of one byte costs no more to keep than a large one. */
class Kept {
  private parts: Buffer[] = [];
  private loose = 0;
  bytes = 0;

  add(part: Buffer): void {
    if (!part.length) return;
    this.parts.push(part);
    this.bytes += part.length;
    this.loose += 1;
    if (this.loose < JOIN_AFTER) return;
    this.parts.push(Buffer.concat(this.parts.splice(this.parts.length - this.loose)));
    this.loose = 0;
  }

  /** Everything kept, as one part; nothing is kept after. */
  take(): Buffer {
    const all = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts, this.bytes);
    this.parts = [];
    this.loose = 0;
    this.bytes = 0;
    return all;
  }
}

/** The next line end of `chunk` from a place: each of CR and LF is looked for
 * again only once the reading has passed the last one found, so a part is
 * searched once however many lines it holds. */
function lineEnds(chunk: Buffer): (from: number) => number {
  let cr = -2;
  let lf = -2;
  return (from) => {
    if (cr !== -1 && cr < from) cr = chunk.indexOf(0x0d, from);
    if (lf !== -1 && lf < from) lf = chunk.indexOf(0x0a, from);
    if (cr < 0) return lf;
    return lf < 0 ? cr : Math.min(cr, lf);
  };
}

/** `value` without the spaces and tabs around it, read once from each end (a
 * pattern that does this tries a long run of spaces again from each space). */
function blankTrimmed(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && (value[start] === " " || value[start] === "\t")) start += 1;
  while (end > start && (value[end - 1] === " " || value[end - 1] === "\t")) end -= 1;
  return value.slice(start, end);
}

/** What follows a field's name on its line, as a client reads it. */
function fieldOf(raw: Buffer, atStart: boolean): { prefix: string; value: string } {
  const all = raw.toString("utf8");
  // a byte order mark is no part of the first line: a client skips it
  const read = atStart && all.startsWith("\uFEFF") ? all.slice(1) : all;
  const value = FIELD_LINE.exec(read)?.[3] ?? "";
  // the words before the value go out as they arrived, byte order mark included
  return { prefix: all.slice(0, all.length - value.length), value };
}

const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/** `rewrite` is given the address an `endpoint` event names and answers the
 * words to say instead, or null to keep them. It throws to refuse the address:
 * the stream then fails, and the event is never passed on. */
export function sseEndpointRewriter(rewrite: (data: string) => Promise<string | null>): Transform {
  /** the unfinished line, kept while it may still be a field this reads */
  const partial = new Kept();
  /** the unfinished line has proved it is no field (or is data too long to
   * keep): its bytes go out as they arrive */
  let passing = false;
  /** what the first bytes of the unfinished line spelled: a byte order mark,
   * the letters of a field's name, and the kind once its colon (or a byte no
   * field holds) told it */
  let bomRead = 0;
  let name: Field | null = null;
  let spelled = 0;
  let kind: Kind | null = null;
  /** nothing of the stream has been read yet: a byte order mark may come first */
  let atStart = true;
  /** the last line ended on a `\r` that closed its part: a `\n` first in the
   * next part is the rest of that ending, not an empty line */
  let afterCr = false;
  /** the event being read: whether any of its `event:` lines says `endpoint` */
  let endpoint = false;
  /** its `data:` lines so far */
  let dataLines = 0;
  /** its first `data:` line (the one an endpoint names, first of what is held)
   * and whether it was the stream's first line, then the rest of what is held */
  let first: Buffer | null = null;
  let firstAtStart = false;
  const held = new Kept();
  let holding = false;
  /** its data went out unheld (too long to keep): it may no longer be an endpoint */
  let released = false;
  let out: Buffer[] = [];
  /** the work done since the event loop last had a turn */
  let work = 0;

  const emit = (bytes: Buffer): void => {
    if (!bytes.length) return;
    if (holding) held.add(bytes);
    else out.push(bytes);
  };
  const heldBytes = (): number => (first?.length ?? 0) + held.bytes;
  /** What was held of the event goes out. */
  const letGo = (): void => {
    if (first) out.push(first);
    first = null;
    if (held.bytes) out.push(held.take());
  };
  /** Stop holding an event with more data than this keeps. */
  const release = (): void => {
    if (endpoint) throw new Error("your MCP server named its endpoint in an event too long to read");
    letGo();
    holding = false;
    released = true;
  };
  const bound = (): void => {
    if (holding && heldBytes() > MAX_HELD) release();
  };
  /** Reads the first bytes of the unfinished line until they tell its kind: a
   * byte is looked at once, and none after the kind is told. A field's name is
   * read in any case; the spaces or tabs after it, and its colon, tell it. */
  const look = (bytes: Buffer): void => {
    for (let index = 0; index < bytes.length && kind === null; index += 1) {
      const byte = bytes[index];
      if (name === null) {
        if (bomRead > 0 && bomRead < BOM.length) {
          if (byte === BOM[bomRead]) bomRead += 1;
          else kind = "none";
        } else if (bomRead === 0 && atStart && byte === BOM[0]) {
          bomRead = 1;
        } else {
          // an ASCII letter in either case (the two names hold letters only)
          const letter = byte | 0x20;
          name = letter === 0x65 ? "event" : letter === 0x64 ? "data" : null;
          if (name === null) kind = "none";
          else spelled = 1;
        }
      } else if (spelled < name.length) {
        if ((byte | 0x20) === name.charCodeAt(spelled)) spelled += 1;
        else kind = "none";
      } else if (byte === 0x3a) {
        kind = name;
      } else if (byte !== 0x20 && byte !== 0x09) {
        kind = "none";
      }
    }
  };
  /** The field the unfinished line names, or still names if it ends here. */
  const naming = (): Kind | null => kind ?? (name !== null && spelled === name.length ? name : null);
  const nextLine = (): void => {
    bomRead = 0;
    name = null;
    spelled = 0;
    kind = null;
  };
  const sayEndpoint = (): void => {
    endpoint = true;
    if (released) throw new Error("your MCP server named its endpoint in an event too long to read");
  };
  /** One whole line of the stream, with the bytes that ended it. */
  const line = (raw: Buffer, lineKind: Kind, ending: Buffer): void => {
    if (lineKind === "event" && fieldOf(raw, atStart).value.trim().toLowerCase() === "endpoint") sayEndpoint();
    if (lineKind === "data") {
      dataLines += 1;
      if (!released && dataLines === 1) {
        // the event is held from here; its first data line is read only if
        // the event turns out to name an endpoint
        holding = true;
        first = raw;
        firstAtStart = atStart;
        atStart = false;
        emit(ending);
        bound();
        return;
      }
    }
    atStart = false;
    emit(raw);
    emit(ending);
    bound();
  };
  /** The empty line that ends an event, or the end of the stream: the event is
   * judged whole, and what was held of it goes out. Waits only to check the
   * address an endpoint names. */
  const endEvent = (): Promise<void> | undefined => {
    if (endpoint && dataLines > 1) throw new Error("your MCP server named its endpoint on more than one line");
    const named = endpoint ? first : null;
    if (named === null) {
      closeEvent();
      return undefined;
    }
    const { prefix, value } = fieldOf(named, firstAtStart);
    return Promise.resolve(rewrite(blankTrimmed(value))).then((said) => {
      if (said !== null) {
        // a `data` line with no colon names an empty value: the colon is written
        const head = prefix.includes(":") ? prefix : `${blankTrimmed(prefix)}: `;
        first = Buffer.from(`${head}${said}`, "utf8");
      }
      closeEvent();
    });
  };
  const closeEvent = (): void => {
    letGo();
    holding = false;
    released = false;
    endpoint = false;
    dataLines = 0;
  };
  /** The bytes of a line that has not ended yet. */
  const unfinished = (bytes: Buffer): void => {
    if (!bytes.length) return;
    if (passing) {
      emit(bytes);
      bound();
      return;
    }
    if (kind === null) look(bytes);
    if (kind === "none") {
      // it names no field of its own: it goes out as it arrives and is never
      // looked at again
      atStart = false;
      passing = true;
      if (partial.bytes) emit(partial.take());
      emit(bytes);
      bound();
      return;
    }
    partial.add(bytes);
    if (naming() !== "data") {
      // a line that long that may still name a field is one this cannot read
      if (partial.bytes > MAX_HELD) throw new Error("your MCP server sent a line of its stream too long to read");
      return;
    }
    if (partial.bytes + heldBytes() <= MAX_HELD) return;
    // A `data:` line too long to keep goes out unheld, with what was held
    // before it, unless its event already says `endpoint`.
    if (endpoint) throw new Error("your MCP server named its endpoint in an event too long to read");
    atStart = false;
    dataLines += 1;
    release();
    passing = true;
    emit(partial.take());
  };
  const endLine = (ending: Buffer): Promise<void> | undefined => {
    const lineKind = naming() ?? "none";
    nextLine();
    if (passing) {
      passing = false;
      emit(ending);
      return undefined;
    }
    if (partial.bytes) {
      line(partial.take(), lineKind, ending);
      return undefined;
    }
    // only an empty line ends an event: one holding a space or a tab does not
    const waiting = endEvent();
    if (!waiting) {
      out.push(ending);
      return undefined;
    }
    return waiting.then(() => { out.push(ending); });
  };
  /** The event loop's next turn, once this stream has done its share. */
  const nextTurn = (): Promise<void> => new Promise((resolve) => {
    work = 0;
    setImmediate(resolve);
  });
  /** `chunk` from `from` on: read at once to its end, unless an address is
   * being checked or this stream has done its share, and then after. */
  const read = (chunk: Buffer, from: number, ends: (from: number) => number): Promise<void> | undefined => {
    for (let start = from; ;) {
      const end = ends(start);
      if (end < 0) {
        unfinished(chunk.subarray(start));
        return undefined;
      }
      unfinished(chunk.subarray(start, end));
      const crlf = chunk[end] === 0x0d && chunk[end + 1] === 0x0a;
      afterCr = chunk[end] === 0x0d && end === chunk.length - 1;
      const next = end + (crlf ? 2 : 1);
      const waiting = endLine(chunk.subarray(end, next));
      work += 1;
      if (waiting) return waiting.then(() => read(chunk, next, ends));
      if (work >= SHARE) return nextTurn().then(() => read(chunk, next, ends));
      start = next;
    }
  };
  const taken = (): Buffer | undefined => {
    const bytes = out.length === 0 ? undefined : out.length === 1 ? out[0] : Buffer.concat(out);
    out = [];
    return bytes;
  };
  /** The stream was refused. A refusal answered in its part's own turn is
   * handled by the stream a tick later, and meanwhile it hands over every part
   * still queued behind it (up to 64K of one byte): those are let go unread, so
   * the refusal is raised once and the stream ends with it. */
  let refused = false;
  const refuse = (error: unknown, callback: TransformCallback): void => {
    refused = true;
    callback(asError(error));
  };
  const answer = (step: () => Promise<void> | undefined, callback: TransformCallback): void => {
    if (refused) {
      callback();
      return;
    }
    let waiting: Promise<void> | undefined;
    try {
      waiting = step();
    } catch (error) {
      refuse(error, callback);
      return;
    }
    if (!waiting) callback(null, taken());
    else waiting.then(() => callback(null, taken()), (error: unknown) => refuse(error, callback));
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      // one part at a time: the next is not read before this one is written
      answer(() => {
        let start = 0;
        if (afterCr && chunk.length) {
          afterCr = false;
          if (chunk[0] === 0x0a) {
            emit(chunk.subarray(0, 1));
            start = 1;
          }
        }
        work += 1 + (chunk.length >> 10);
        const waiting = read(chunk, start, lineEnds(chunk));
        if (waiting || work < SHARE) return waiting;
        return nextTurn();
      }, callback);
    },
    flush(callback) {
      // The stream ended in the middle of a line or of an event. A strict
      // client drops that event; one that does not must still never read an
      // address this did not.
      answer(() => {
        const lineKind = naming() ?? "none";
        nextLine();
        if (passing) passing = false;
        else if (partial.bytes) line(partial.take(), lineKind, NO_BYTES);
        return endEvent();
      }, callback);
    },
  });
}
