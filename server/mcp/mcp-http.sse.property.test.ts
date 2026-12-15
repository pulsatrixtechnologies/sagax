// #6173, family "stream framing". The rules behind the repeated fixes of the
// event stream reader (upstream #5086, #5251, #5860 and #6081) on generated
// inputs: the MCP client's event stream reader (readSse in mcp-http.ts) must
// read the same events whatever the framing:
// - a generated list of events, written with any line-end style (CRLF, LF, a
//   CR alone), cut into chunks at random byte boundaries (also inside a
//   multi-byte character) gives back the same events as one chunk;
// - a byte order mark at the start changes nothing;
// - comment lines are ignored;
// - a data line longer than 64 KiB comes back whole.
// The endpoint rewriter (sse-endpoint-rewriter.ts), which reads the same
// streams to judge each event whole, is held to the same standard: what it
// lets go, read as the standard reads it, are the events sent.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { readSse, type SseEvent } from "./mcp-http.ts";
import { sseEndpointRewriter } from "../people/sse-endpoint-rewriter.ts";

/** One event as it goes on the wire: its type ("" is the default "message")
 * and its data lines. No line ends inside a value: a line is one line. */
interface GeneratedEvent {
  type: string;
  lines: string[];
}

/** A data or event line's value: no CR, LF, U+2028 or U+2029 in it (the
 * standard ends a line on any of them), at least one character, and no leading
 * space (the standard drops one, which would make two values read the same).
 * Holds multi-byte characters and lone surrogates, so a chunk cut inside a
 * character or between a CR and its LF is a real case. */
const VALUE = fc
  .string({ unit: "binary", maxLength: 13 })
  .filter((value) => !/[\r\n\u2028\u2029]/.test(value) && value[0] !== " ");

const GENERATED_EVENT: fc.Arbitrary<GeneratedEvent> = fc.record({
  type: fc.option(VALUE, { nil: "" }),
  lines: fc.array(VALUE, { minLength: 1, maxLength: 3 }),
});

/** The events of one stream, and whether the stream ends on its last blank
 * line (a server that hangs up right after its last event leaves it off,
 * upstream #5251). */
const GENERATED_STREAM = fc.record({
  events: fc.array(GENERATED_EVENT, { minLength: 1, maxLength: 5 }),
  blankAtEnd: fc.boolean(),
});

const LINE_ENDING = fc.constantFrom("\n", "\r\n", "\r");

/** Where the bytes are cut: cuts at random byte offsets, so a cut may fall
 * inside a multi-byte character or between a CR and its LF. */
const CUTS = fc.array(fc.integer({ min: 0, max: 1 << 20 }), { maxLength: 12 }).map((cuts) => [...cuts].sort((a, b) => a - b));

/** The wire text of a stream: optional comments, the events written with the
 * given line end, one blank line after each event and, when asked, the
 * closing blank line of the stream. */
function wire(stream: { events: GeneratedEvent[] }, ending: string, comments: string[]): string {
  let text = comments.map((comment) => `:${comment}${ending}`).join("");
  if (comments.length) text += ending;
  for (const event of stream.events) {
    const fields: string[] = [];
    if (event.type) fields.push(`event: ${event.type}`);
    for (const line of event.lines) fields.push(`data: ${line}`);
    text += `${fields.join(ending)}${ending}${ending}`;
  }
  return text;
}

/** What the events sent are, read the way the standard reads them: the
 * default type for an empty one, the data lines joined with LF. */
function expectedEvents(stream: { events: GeneratedEvent[] }): SseEvent[] {
  return stream.events.map((event) => ({ event: event.type || "message", data: event.lines.join("\n") }));
}

/** Cut `text` at the given byte offsets. */
function cutAt(text: string, cuts: readonly number[]): Uint8Array[] {
  const bytes = new TextEncoder().encode(text);
  const chunks: Uint8Array[] = [];
  let offset = 0;
  for (const cut of cuts) {
    if (cut <= offset || cut >= bytes.length) continue;
    chunks.push(bytes.subarray(offset, cut));
    offset = cut;
  }
  chunks.push(bytes.subarray(offset));
  return chunks;
}

/** Every event of `text` the MCP client's reader gives back, however it is
 * cut into chunks. */
async function readWithClient(text: string, cuts: readonly number[]): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of cutAt(text, cuts)) controller.enqueue(chunk);
      controller.close();
    },
  });
  await readSse(new Response(body, { headers: { "content-type": "text/event-stream" } }), new AbortController().signal, (event) => {
    events.push(event);
    return undefined;
  });
  return events;
}

/** Push `text` cut at the given offsets through the endpoint rewriter and
 * read what comes out the way the standard reads it: CR and CRLF end a line,
 * an empty line ends an event, a comment is skipped, a leading space of a
 * value is dropped, an empty type is "message". */
async function throughRewriter(text: string, cuts: readonly number[]): Promise<SseEvent[]> {
  const rewriter = sseEndpointRewriter(async () => null);
  const chunks: Buffer[] = [];
  const failed = new Promise<Error | null>((resolve) => {
    rewriter.on("error", (error: Error) => resolve(error));
    rewriter.on("end", () => resolve(null));
  });
  rewriter.on("data", (chunk: Buffer) => chunks.push(chunk));
  for (const chunk of cutAt(text, cuts)) {
    if (rewriter.destroyed) break;
    await new Promise<void>((resolve) => { rewriter.write(Buffer.from(chunk), () => resolve()); });
  }
  if (!rewriter.destroyed) rewriter.end();
  const error = await failed;
  if (error) throw error;
  return parseReadEvents(Buffer.concat(chunks).toString("utf8"));
}

function parseReadEvents(wireText: string): SseEvent[] {
  const events: SseEvent[] = [];
  for (const block of wireText.replace(/\r\n?/g, "\n").split("\n\n")) {
    if (!block) continue;
    let type = "message";
    const data: string[] = [];
    for (const raw of block.split("\n")) {
      // a byte order mark is no part of a field's name: the standard skips it
      const line = raw.replace(/^﻿/, "");
      if (!line || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") type = value;
      else if (field === "data") data.push(value);
    }
    if (data.length) events.push({ event: type || "message", data: data.join("\n") });
  }
  return events;
}

/** The client's reader: the same events whatever the cut, the line-end style,
 * a byte order mark first, comments before and between events. */
describe("the MCP client's event stream reader", () => {
  it("gives back the same events from random cuts and any line-end style", async () => {
    await fc.assert(fc.asyncProperty(
      GENERATED_STREAM, LINE_ENDING, CUTS,
      (stream, ending, cuts) => {
        const text = wire(stream, ending, []);
        return Promise.all([readWithClient(text, []), readWithClient(text, cuts)]).then(([whole, cut]) => {
          expect(cut).toEqual(whole);
          expect(whole).toEqual(expectedEvents(stream));
        });
      },
    ), { seed: 6173, numRuns: 60 });
  });

  it("reads a byte order mark at the start as nothing", async () => {
    await fc.assert(fc.asyncProperty(
      GENERATED_STREAM, LINE_ENDING, CUTS,
      (stream, ending, cuts) => {
        const text = wire(stream, ending, []);
        return Promise.all([readWithClient(text, []), readWithClient(`\uFEFF${text}`, cuts)]).then(([plain, marked]) => {
          expect(marked).toEqual(plain);
          expect(plain).toEqual(expectedEvents(stream));
        });
      },
    ), { seed: 617301, numRuns: 50 });
  });

  it("ignores comment lines before and between events", async () => {
    await fc.assert(fc.asyncProperty(
      GENERATED_STREAM, LINE_ENDING, CUTS, fc.array(VALUE, { maxLength: 3 }),
      (stream, ending, cuts, comments) => {
        const bare = readWithClient(wire(stream, ending, []), []);
        const commented = readWithClient(wire(stream, ending, comments), cuts);
        return Promise.all([bare, commented]).then(([plain, withComments]) => {
          expect(withComments).toEqual(plain);
          expect(plain).toEqual(expectedEvents(stream));
        });
      },
    ), { seed: 617302, numRuns: 50 });
  });

  it("comes back whole with a data line longer than 64 KiB", async () => {
    await fc.assert(fc.asyncProperty(
      VALUE, VALUE, LINE_ENDING, CUTS,
      fc.integer({ min: 65_536, max: 65_536 + 4_096 }),
      (first, second, ending, cuts, size) => {
        const filler = "ab".repeat(size);
        const stream = { events: [{ type: "", lines: [first + filler, second] }], blankAtEnd: false };
        const text = wire(stream, ending, []);
        return throughRewriter(text, cuts).then((events) => {
          expect(events).toEqual(expectedEvents(stream));
          expect(events[0]!.data.length).toBeGreaterThan(64 * 1024);
          expect(events[0]!.data.endsWith(`\n${second}`)).toBe(true);
        });
      },
    ), { seed: 617303, numRuns: 25 });
  });
});

/** The endpoint rewriter reads the same streams to judge each event whole:
 * whatever the framing, what it lets go read as the standard reads it are the
 * events sent (its rewrite keeps every byte it is not told to replace). */
describe("the endpoint rewriter", () => {
  it("lets go the same events whatever the cut and the line-end style", async () => {
    await fc.assert(fc.asyncProperty(
      GENERATED_STREAM, LINE_ENDING, CUTS,
      (stream, ending, cuts) => {
        const text = wire(stream, ending, []);
        return Promise.all([throughRewriter(text, []), throughRewriter(text, cuts)]).then(([whole, cut]) => {
          expect(cut).toEqual(whole);
          expect(whole).toEqual(expectedEvents(stream));
        });
      },
    ), { seed: 617304, numRuns: 60 });
  });

  it("reads a byte order mark at the start as nothing", async () => {
    await fc.assert(fc.asyncProperty(
      GENERATED_STREAM, LINE_ENDING, CUTS,
      (stream, ending, cuts) => {
        const text = wire(stream, ending, []);
        return Promise.all([throughRewriter(text, []), throughRewriter(`\uFEFF${text}`, cuts)]).then(([plain, marked]) => {
          expect(marked).toEqual(plain);
          expect(plain).toEqual(expectedEvents(stream));
        });
      },
    ), { seed: 617305, numRuns: 50 });
  });
});