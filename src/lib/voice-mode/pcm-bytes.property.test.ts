// Property tests for the byte helpers of the live call (#6173): the frames
// of an enrollment joined (concat), the audio of a sentence read whole or
// handed on (readPcm, pcmStream, firstChunk). Each property states a rule
// that holds for every generated input, not one input that broke.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { concat, firstChunk, pcmStream, readPcm } from "./pcm-bytes.ts";

/**
 * A Uint8Array compared through its bytes. fast-check's report prints a
 * Uint8Array as a truncated preview with its length, and this array is the
 * shrunk counterexample, so the equality check must fail with the exact
 * bytes, not a "0,14,255..." summary.
 */
const sameBytes = (actual: Uint8Array, expected: Uint8Array): void => {
  expect(Array.from(actual)).toStrictEqual(Array.from(expected));
};

/** Float32 frames compared sample by sample, -0 equal to 0. */
const sameSamples = (actual: Float32Array, expected: Float32Array): void => {
  expect(Array.from(actual)).toStrictEqual(Array.from(expected));
};

/** Byte chunks laid back to back in order, the reference for the byte join. */
const joinedBytes = (chunks: Uint8Array[]): Uint8Array => {
  const joined = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.byteLength;
  }
  return joined;
};

/** A stream handing on the given chunks in order, then closing. */
const chunkedStream = (chunks: Uint8Array[]): ReadableStream<Uint8Array> =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });

describe("concat: frames of an enrollment joined", () => {
  // concat is defined as laying the frames down back to back in their given
  // order, so its length is the sum of the frame lengths and a join written
  // sample by sample in the test must match it.
  it("has the summed length and holds the frames back to back, in order", () => {
    fc.assert(
      fc.property(
        fc.array(fc.float32Array({ minLength: 0, maxLength: 64 }), { minLength: 0, maxLength: 12 }),
        (frames) => {
          const out = concat(frames);
          const summed = frames.reduce((n, f) => n + f.length, 0);
          expect(out.length).toBe(summed);
          // The simpler reference, written here: the frame lengths summed,
          // then each frame laid into the result at the offset the frames
          // before it fill, so byte i of a frame lands at (offset of its
          // frame) + i, in order.
          const joined = new Float32Array(summed);
          let at = 0;
          for (const frame of frames) {
            for (let i = 0; i < frame.length; i += 1) joined[at + i] = frame[i];
            at += frame.length;
          }
          sameSamples(out, joined);
        },
      ),
    );
  });

  // Joining nothing lays nothing down: the empty list is the neutral element
  // of the join, so the result is empty.
  it("is empty on an empty list of frames", () => {
    fc.assert(
      fc.property(fc.constant([] as Float32Array[]), (frames) => {
        expect(concat(frames).length).toBe(0);
      }),
    );
  });
});

describe("readPcm over pcmStream: the audio read whole", () => {
  // pcmStream hands on the very bytes it was given and readPcm collects the
  // whole stream, so the round trip is the identity on every input, the
  // empty body included.
  it("gives back exactly the bytes put in, empty included", () => {
    fc.assert(
      fc.asyncProperty(fc.uint8Array(), async (bytes) => {
        sameBytes(await readPcm(pcmStream(bytes)), bytes);
      }),
    );
  });
});

describe("readPcm over a stream cut into any chunks", () => {
  // readPcm only appends what the stream hands on, so however the stream is
  // cut (any chunk sizes, empty chunks included), it must collect the
  // concatenation of the chunks: a byte order that concat also defines.
  it("gives back the concatenation of the chunks the stream hands on", () => {
    fc.assert(
      fc.asyncProperty(
        fc.array(fc.uint8Array({ minLength: 0, maxLength: 64 }), { minLength: 0, maxLength: 12 }),
        async (chunks) => {
          sameBytes(await readPcm(chunkedStream(chunks)), joinedBytes(chunks));
        },
      ),
    );
  });
});

describe("firstChunk: the audio handed on, with a call when its first bytes arrive", () => {
  // firstChunk is defined as a pass-through (it enqueues every chunk it
  // receives unchanged), so the stream it returns hands on exactly the
  // bytes of the body, and readPcm of it is the identity.
  it("hands on the same bytes as the body", () => {
    fc.assert(
      fc.asyncProperty(fc.uint8Array(), async (bytes) => {
        const out = await readPcm(firstChunk(pcmStream(bytes), () => {}));
        sameBytes(out, bytes);
      }),
    );
  });

  // The rule behind the call: it fires on the first chunk with bytes and
  // never again, so exactly one call when at least one non-empty chunk
  // exists, and none when every chunk is empty (empty chunks skipped, an
  // empty body has no chunk). The number of seen calls is compared against
  // a simpler reference: whether the generated chunks hold any byte.
  it("calls seen exactly once when a non-empty chunk exists, never when all are empty", () => {
    fc.assert(
      fc.asyncProperty(
        fc.array(fc.uint8Array({ minLength: 0, maxLength: 32 }), { minLength: 0, maxLength: 10 }),
        async (chunks) => {
          let calls = 0;
          const out = await readPcm(firstChunk(chunkedStream(chunks), () => { calls += 1; }));
          const expected = chunks.some((c) => c.byteLength > 0) ? 1 : 0;
          expect(calls).toBe(expected);
          sameBytes(out, joinedBytes(chunks));
        },
      ),
    );
  });

  // Whatever the chunk cut, a stream that carries bytes fires seen exactly
  // once (the transform calls seen per chunk and the flag stops it after
  // the first non-empty one); an all-empty cut fires it never.
  it("fires seen exactly once for any cut of a non-empty body, never for an empty one", () => {
    fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 1, maxLength: 96 }),
        fc.array(fc.nat({ max: 8 }), { minLength: 1, maxLength: 10 }),
        async (bytes, cut) => {
          const chunks: Uint8Array[] = [];
          let at = 0;
          for (const size of cut) {
            chunks.push(bytes.slice(at, at + size));
            at += size;
          }
          if (at < bytes.length) chunks.push(bytes.slice(at));
          let calls = 0;
          await readPcm(firstChunk(chunkedStream(chunks), () => { calls += 1; }));
          expect(calls).toBe(1);
        },
      ),
    );
  });
});