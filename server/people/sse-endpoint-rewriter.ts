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
// to name an endpoint.
import { Transform } from "node:stream";

/** The most this holds of one event (and of one unfinished line) before it
 * lets the event through unheld, or gives up on the stream. */
const MAX_HELD = 64 * 1024;
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
/** A line that is one of the two fields this reads, whatever follows its name. */
const FIELD = /^(event|data)[ \t]*(?::|$)/i;
/** What may still become one of those two names. */
const FIELD_START = /^(?:e(?:v(?:e(?:n(?:t[ \t]*)?)?)?)?|d(?:a(?:t(?:a[ \t]*)?)?)?)?$/i;
/** A whole field line: its name, the words before its value, its value. The
 * value crosses every character a line may hold (U+2028 is no line end here). */
const FIELD_LINE = /^((event|data)[ \t]*(?::[ \t]*)?)([\s\S]*)$/i;

type Kind = "event" | "data" | "none" | "unknown";

/** `rewrite` is given the address an `endpoint` event names and answers the
 * words to say instead, or null to keep them. It throws to refuse the address:
 * the stream then fails, and the event is never passed on. */
export function sseEndpointRewriter(rewrite: (data: string) => Promise<string | null>): Transform {
  /** the unfinished line, kept while it may still be a field this reads */
  let partial: Buffer = Buffer.alloc(0);
  /** the unfinished line has proved it is no field: its bytes are not kept */
  let passing = false;
  /** nothing of the stream has been read yet: a byte order mark may come first */
  let atStart = true;
  /** the last line ended on a `\r` that closed its part: a `\n` first in the
   * next part is the rest of that ending, not an empty line */
  let afterCr = false;
  /** the event being read: whether any of its `event:` lines says `endpoint` */
  let endpoint = false;
  /** its `data:` lines so far, and the one an endpoint names (its place in `held`) */
  let dataLines = 0;
  let named: { at: number; prefix: string; value: string } | null = null;
  /** its lines since the first `data:` one, kept until the event ends */
  let held: Buffer[] = [];
  let heldBytes = 0;
  let holding = false;
  /** its data went out unheld (too long to keep): it may no longer be an endpoint */
  let released = false;
  let out: Buffer[] = [];

  const emit = (bytes: Buffer): void => {
    if (!bytes.length) return;
    if (!holding) { out.push(bytes); return; }
    held.push(bytes);
    heldBytes += bytes.length;
  };
  /** Stop holding an event with more data than this keeps. */
  const release = (): void => {
    if (endpoint) throw new Error("your MCP server named its endpoint in an event too long to read");
    out.push(...held);
    held = [];
    heldBytes = 0;
    holding = false;
    released = true;
    named = null;
  };
  const text = (raw: Buffer): string => {
    const value = raw.toString("utf8");
    // a byte order mark is no part of the first line: a client skips it
    return atStart && value.startsWith("﻿") ? value.slice(1) : value;
  };
  const kindOf = (raw: Buffer, whole: boolean): Kind => {
    if (!whole && atStart && raw.length < BOM.length && BOM.subarray(0, raw.length).equals(raw)) return "unknown";
    const value = text(raw);
    const field = FIELD.exec(value);
    if (field) return field[1].toLowerCase() as Kind;
    return !whole && FIELD_START.test(value) ? "unknown" : "none";
  };
  const sayEndpoint = (): void => {
    endpoint = true;
    if (released) throw new Error("your MCP server named its endpoint in an event too long to read");
  };
  /** One whole line of the stream, with the bytes that ended it. */
  const line = (raw: Buffer, ending: Buffer): void => {
    const kind = kindOf(raw, true);
    const field = kind === "none" ? null : FIELD_LINE.exec(text(raw));
    atStart = false;
    if (kind === "event" && (field?.[3] ?? "").trim().toLowerCase() === "endpoint") sayEndpoint();
    if (kind === "data") {
      dataLines += 1;
      if (!released) {
        holding = true;
        // the words before the value go out as they arrived, byte order mark included
        const value = field?.[3] ?? "";
        const all = raw.toString("utf8");
        if (dataLines === 1) named = { at: held.length, prefix: all.slice(0, all.length - value.length), value: value.replace(/^[ \t]+|[ \t]+$/g, "") };
      }
    }
    emit(raw);
    emit(ending);
    if (holding && heldBytes > MAX_HELD) release();
  };
  /** The empty line that ends an event, or the end of the stream: the event is
   * judged whole, and what was held of it goes out. */
  const endEvent = async (): Promise<void> => {
    if (endpoint && dataLines > 1) throw new Error("your MCP server named its endpoint on more than one line");
    if (endpoint && named) {
      const said = await rewrite(named.value);
      if (said !== null) {
        heldBytes -= held[named.at].length;
        // a `data` line with no colon names an empty value: the colon is written
        const prefix = named.prefix.includes(":") ? named.prefix : `${named.prefix.replace(/[ \t]+$/, "")}: `;
        held[named.at] = Buffer.from(`${prefix}${said}`, "utf8");
      }
    }
    out.push(...held);
    held = [];
    heldBytes = 0;
    holding = false;
    released = false;
    endpoint = false;
    dataLines = 0;
    named = null;
  };
  /** The bytes of a line that has not ended yet. */
  const unfinished = (bytes: Buffer): void => {
    if (!bytes.length) return;
    if (passing) { emit(bytes); if (holding && heldBytes > MAX_HELD) release(); return; }
    partial = partial.length ? Buffer.concat([partial, bytes]) : bytes;
    const kind = kindOf(partial, false);
    if (kind === "none") {
      // it names no field of its own: it goes out as it arrives and is never
      // looked at again
      atStart = false;
      passing = true;
      const rest = partial;
      partial = Buffer.alloc(0);
      emit(rest);
      if (holding && heldBytes > MAX_HELD) release();
      return;
    }
    if (kind !== "data") {
      // a line that long that may still name a field is one this cannot read
      if (partial.length > MAX_HELD) throw new Error("your MCP server sent a line of its stream too long to read");
      return;
    }
    if (partial.length + heldBytes <= MAX_HELD) return;
    // A `data:` line too long to keep goes out unheld, with what was held
    // before it, unless its event already says `endpoint`.
    if (endpoint) throw new Error("your MCP server named its endpoint in an event too long to read");
    atStart = false;
    dataLines += 1;
    release();
    passing = true;
    const rest = partial;
    partial = Buffer.alloc(0);
    emit(rest);
  };
  const endLine = async (ending: Buffer): Promise<void> => {
    if (passing) {
      passing = false;
      emit(ending);
      return;
    }
    const raw = partial;
    partial = Buffer.alloc(0);
    if (raw.length) { line(raw, ending); return; }
    // only an empty line ends an event: one holding a space or a tab does not
    await endEvent();
    out.push(ending);
  };
  const read = async (chunk: Buffer): Promise<Buffer | undefined> => {
    out = [];
    let start = 0;
    if (afterCr && chunk.length) {
      afterCr = false;
      if (chunk[0] === 0x0a) {
        emit(chunk.subarray(0, 1));
        start = 1;
      }
    }
    for (let index = start; index < chunk.length; index += 1) {
      const byte = chunk[index];
      if (byte !== 0x0a && byte !== 0x0d) continue;
      unfinished(chunk.subarray(start, index));
      const crlf = byte === 0x0d && chunk[index + 1] === 0x0a;
      afterCr = byte === 0x0d && index === chunk.length - 1;
      const end = index + (crlf ? 2 : 1);
      await endLine(chunk.subarray(index, end));
      start = end;
      index = end - 1;
    }
    unfinished(chunk.subarray(start));
    return out.length ? Buffer.concat(out) : undefined;
  };
  const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      // one part at a time: the next is not read before this one is written
      read(chunk).then((bytes) => callback(null, bytes), (error: unknown) => callback(asError(error)));
    },
    flush(callback) {
      // The stream ended in the middle of a line or of an event. A strict
      // client drops that event; one that does not must still never read an
      // address this did not.
      out = [];
      const last = async (): Promise<Buffer | undefined> => {
        if (passing) passing = false;
        else if (partial.length) {
          const raw = partial;
          partial = Buffer.alloc(0);
          line(raw, Buffer.alloc(0));
        }
        await endEvent();
        return out.length ? Buffer.concat(out) : undefined;
      };
      last().then((bytes) => callback(null, bytes), (error: unknown) => callback(asError(error)));
    },
  });
}
