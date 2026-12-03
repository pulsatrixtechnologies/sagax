// The one line of a streamed answer (Server-Sent Events) that names an address:
// the `data:` line of an `endpoint` event, where a server tells its client
// where to post what follows. A path that carries a person's own server (the
// tailnet route, their own computer) says that address again as one the client
// can reach, or refuses it; every other byte goes out as it arrived, as it
// arrives, so a streamed answer stays streamed.
//
// It fails closed. A client reads a stream more generously than a filter would
// like (a byte order mark first, a carriage return alone as a line end, a line
// of any length), so whatever this file cannot read as a line it could have to
// rewrite ends the stream with an error instead of passing unread.
import { Transform } from "node:stream";

/** The longest unfinished line this reads before it gives up on the stream. */
const MAX_LINE = 64 * 1024;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** The two lines of a streamed answer this reads at all. */
const FIELDS = ["data", "event"];

/** Where a streamed answer ends a line: `\n`, `\r\n`, or `\r` alone. A `\r`
 * that is the last byte read so far ends the line at once; if a `\n` follows in
 * the next part it belongs to that ending (`afterCr`). */
function lineEnd(buffer: Buffer): { end: number; length: number; cr: boolean } | null {
  for (let index = 0; index < buffer.length; index += 1) {
    const byte = buffer[index];
    if (byte === 0x0a) return { end: index, length: 1, cr: false };
    if (byte !== 0x0d) continue;
    if (index + 1 < buffer.length) return { end: index, length: buffer[index + 1] === 0x0a ? 2 : 1, cr: false };
    return { end: index, length: 1, cr: true };
  }
  return null;
}

/** Whether bytes read so far could still become a line worth reading: one that
 * starts a field, or the start of such a word. */
function maybeField(buffer: Buffer): boolean {
  if (!buffer.length) return true;
  const text = buffer.toString("ascii", 0, Math.min(buffer.length, 5)).toLowerCase();
  return FIELDS.some((name) => name.startsWith(text) || text.startsWith(name));
}

/** `rewrite` is given the address an `endpoint` event names and answers the
 * words to say instead, or null to keep them. It throws to refuse the address:
 * the stream then fails, and the event is never passed on. */
export function sseEndpointRewriter(rewrite: (data: string) => Promise<string | null>): Transform {
  let held: Buffer = Buffer.alloc(0);
  /** the `event:` name of the event being read, dropped by its blank line */
  let event = "";
  /** an `endpoint` event names one address, on one line */
  let named = false;
  /** nothing of the stream has been read yet: a byte order mark may come first */
  let atStart = true;
  /** the last line ended on a `\r` that closed its part: a `\n` first in the
   * next part is the rest of that ending, not a blank line */
  let afterCr = false;
  /** whether what comes next starts a line, rather than the middle of one this
   * already let through as no field of its own */
  let atLineStart = true;
  const line = async (text: Buffer): Promise<string | null> => {
    const value = text.toString("utf8");
    const type = /^event[ \t]*:[ \t]*(.*)$/.exec(value);
    if (type) { event = type[1].trim(); named = false; return null; }
    if (!value.trim()) { event = ""; named = false; return null; }
    if (event !== "endpoint") return null;
    const data = /^(data[ \t]*:[ \t]*)(.*)$/.exec(value);
    if (!data) return null;
    if (named) throw new Error("your MCP server named its endpoint on more than one line");
    named = true;
    const said = await rewrite(data[2].trim());
    return said === null ? null : `${data[1]}${said}`;
  };
  const read = async (chunk: Buffer): Promise<Buffer | undefined> => {
    held = held.length ? Buffer.concat([held, chunk]) : chunk;
    const out: Buffer[] = [];
    if (atStart) {
      // a byte order mark is no part of the first line: a client skips it
      if (held.length < BOM.length && BOM.subarray(0, held.length).equals(held)) return undefined;
      atStart = false;
      if (held.subarray(0, BOM.length).equals(BOM)) {
        out.push(BOM);
        held = held.subarray(BOM.length);
      }
    }
    if (afterCr && held.length) {
      afterCr = false;
      if (held[0] === 0x0a) {
        out.push(held.subarray(0, 1));
        held = held.subarray(1);
      }
    }
    for (;;) {
      const cut = lineEnd(held);
      if (!cut) break;
      const raw = held.subarray(0, cut.end);
      const terminator = held.subarray(cut.end, cut.end + cut.length);
      held = held.subarray(cut.end + cut.length);
      afterCr = cut.cr;
      const rewritten = atLineStart ? await line(raw) : null;
      out.push(rewritten === null ? raw : Buffer.from(rewritten, "utf8"), terminator);
      atLineStart = true;
    }
    // An unfinished line is kept only while it may still name a field. One that
    // has proved it names none goes out as it arrived and is never looked at
    // again; one that may, and grows past the bound, ends the stream.
    if (held.length && atLineStart && maybeField(held)) {
      if (held.length > MAX_LINE) throw new Error("your MCP server sent a line of its stream too long to read");
    } else if (held.length) {
      out.push(held);
      held = Buffer.alloc(0);
      atLineStart = false;
    }
    return out.length ? Buffer.concat(out) : undefined;
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      // one part at a time: the next is not read before this one is written
      read(chunk).then((out) => callback(null, out), (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))));
    },
    flush(callback) {
      // The stream ended in the middle of a line. A strict client drops that
      // event; one that does not must still never read an address this did not.
      const rest = held;
      held = Buffer.alloc(0);
      if (!rest.length) { callback(); return; }
      (atLineStart ? line(rest) : Promise.resolve(null)).then(
        (said) => callback(null, said === null ? rest : Buffer.from(said, "utf8")),
        (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))),
      );
    },
  });
}
