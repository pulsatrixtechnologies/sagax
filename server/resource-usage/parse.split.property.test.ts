// #6173, family "stream framing": the sampler feeds splitBlocks() any number
// of characters at a time (server/resource-usage/sampler.ts keeps `rest` as
// its buffer), so the rules that protect it must hold for generated streams,
// not just for the fixture files. Noise between blocks never carries "@"
// (the script prints it at the start of every block); inside a block the body
// may be any text, the end marker alike, because a block that contains the end
// marker ends its first one (the rule parseBlock and ./fixtures depend on).
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { splitBlocks } from "./parse.ts";

const BEGIN = "@@begin";
const END = "@@end";

// The buffer holds back at most 64 characters of noise plus one open block,
// whatever the chunk sizes.
const NOISE_MAX = 64;

/** Noise with no "@" in it, so it cannot carry a marker; 64 characters at most. */
const noiseArbitrary = fc
  .array(fc.stringMatching(/[^@]{0,6}/), { maxLength: 11 })
  .map((runs) => runs.join("").slice(0, NOISE_MAX));

/** One complete block: "@@begin", a body without "@", then the end marker. */
const blockArbitrary = fc.tuple(noiseArbitrary, fc.string({ maxLength: 40 }), noiseArbitrary).map(
  ([head, body, tail]) => `${BEGIN}${head}\n${body.split("@").join("x")}\n${END}${tail}`,
);

/** One block left open: "@@begin" and a body that never carries the end marker. */
const openBlockArbitrary = fc.tuple(fc.string({ maxLength: 40 }), noiseArbitrary).map(
  ([body, tail]) => `${BEGIN}\n${body.split(END).join("@@xnd")}\n${tail}`,
);

/** The rest a whole buffer of `blocks` leaves: from the first "@@begin" the
 *  parser never closes, or the last 64 characters when there is none. */
function heldText(blocks: string[]): string {
  const stream = blocks.join("");
  let held = "";
  let from = 0;
  for (;;) {
    const begin = stream.indexOf(BEGIN, from);
    if (begin < 0) {
      held = stream.length > NOISE_MAX ? stream.slice(-NOISE_MAX) : stream;
      break;
    }
    const end = stream.indexOf(END, begin + BEGIN.length);
    if (end < 0) {
      held = stream.slice(begin);
      break;
    }
    // the end marker must sit past the begin marker: a marker that starts
    // inside "@@begin" cannot close the block the begin marker opens
    if (end < begin + BEGIN.length) {
      held = stream.slice(begin);
      break;
    }
    from = end + END.length;
  }
  return held;
}

/** Any generated block, complete or open. */
const anyBlockArbitrary = fc.oneof(blockArbitrary, openBlockArbitrary);

/** A stream of blocks separated by noise, with no "@" outside a block. */
const streamArbitrary = fc.array(fc.tuple(blockArbitrary, noiseArbitrary), { maxLength: 5 }).map((pairs) =>
  pairs.map(([block, noise]) => noise + block).join(""),
);

/** The stream cut at arbitrary offsets and fed through `reste + morceau`. */
function feedInPieces(stream: string, cuts: number[]): { blocks: string[]; rest: string } {
  const sizes = [...cuts.map((cut) => cut + 1), Number.POSITIVE_INFINITY].sort((a, b) => a - b);
  const blocks: string[] = [];
  let rest = "";
  let from = 0;
  for (const size of sizes) {
    const piece = stream.slice(from, from + size);
    from += size;
    const part = splitBlocks(rest + piece);
    blocks.push(...part.blocks);
    rest = part.rest;
    if (!Number.isFinite(size)) break;
  }
  return { blocks, rest };
}

const cutsArbitrary = fc.array(fc.nat({ max: 200 }), { maxLength: 8 });

/**
 * What the stream yields: the blocks the parser yields, in order. A block
 * yields its markers plus everything between its begin and its first end
 * marker; the text the end marker leaves after it is the start of the noise
 * that follows, and may hold "@" itself.
 */
function expectedBlocks(stream: string): string[] {
  const blocks: string[] = [];
  let rest = stream;
  for (;;) {
    const begin = rest.indexOf(BEGIN);
    if (begin < 0) break;
    const end = rest.indexOf(END, begin + BEGIN.length);
    if (end < 0) break;
    blocks.push(rest.slice(begin, end + END.length));
    rest = rest.slice(end + END.length);
  }
  return blocks;
}

describe("splitBlocks, stream framing (#6173)", () => {
  // The whole point of keeping `rest`: where a chunk boundary falls must not
  // change what the stream yields.
  it("yields the same blocks whatever the chunk sizes", () => {
    fc.assert(fc.property(streamArbitrary, cutsArbitrary, (stream, cuts) => {
      const whole = splitBlocks(stream);
      const piecewise = feedInPieces(stream, cuts);
      expect(piecewise.blocks).toEqual(whole.blocks);
      expect(piecewise.rest).toEqual(whole.rest);
    }), { seed: 6173, numRuns: 300 });
  });

  // A block is yielded once, in order, whole between its markers, and the
  // stream yields exactly the blocks it holds.
  it("never yields a block twice, in order, each whole between its markers", () => {
    fc.assert(fc.property(streamArbitrary, cutsArbitrary, (stream, cuts) => {
      const { blocks } = feedInPieces(stream, cuts);
      expect(blocks).toEqual(expectedBlocks(stream));
      let cursor = 0;
      for (const block of blocks) {
        expect(block.startsWith(BEGIN)).toBe(true);
        expect(block.endsWith(END)).toBe(true);
        const at = stream.indexOf(block, cursor);
        expect(at).toBeGreaterThanOrEqual(cursor);
        expect(stream.startsWith(BEGIN, at)).toBe(true);
        cursor = at + block.length;
      }
    }), { seed: 6174, numRuns: 300 });
  });

  // The buffer holds back at most 64 characters of noise plus one open block,
  // whatever the chunk sizes: a block is always yielded whole, an open one is
  // always kept whole; only the noise in between may be dropped.
  it("holds at most an open block and 64 characters of noise", () => {
    fc.assert(fc.property(fc.array(anyBlockArbitrary, { maxLength: 4 }), cutsArbitrary, (blocks, cuts) => {
      const stream = blocks.join("");
      const whole = splitBlocks(stream);
      const piecewise = feedInPieces(stream, cuts);

      const expected = expectedBlocks(stream);
      expect(whole.blocks).toEqual(expected);
      expect(piecewise.blocks).toEqual(expected);

      // the buffer keeps only a tail of the stream: 64 characters of noise
      // plus one open block, and only text the blocks do not explain
      const held = heldText(blocks);
      expect(piecewise.rest.length).toBeLessThanOrEqual(held.length);
      expect(held.includes(piecewise.rest)).toBe(true);
    }), { seed: 6175, numRuns: 200 });
  });

  // Whatever the stream ends with, an open block is kept, never dropped.
  it("never drops an open block, however the stream ends", () => {
    fc.assert(fc.property(
      fc.tuple(streamArbitrary, openBlockArbitrary).map(([stream, open]) => stream + open),
      cutsArbitrary,
      (stream, cuts) => {
        const { blocks, rest } = feedInPieces(stream, cuts);
        const whole = splitBlocks(stream);
        expect(blocks).toEqual(whole.blocks);
        expect(rest.startsWith(BEGIN)).toBe(true);
      },
    ), { seed: 6176, numRuns: 100 });
  });
});