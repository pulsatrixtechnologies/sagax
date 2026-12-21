// #6173, family "stream framing": the words of an API error stream to the
// call before the frame that classifies them arrives. Each cut of a failing
// line must stay held, an ordinary sentence must stay spoken, and the quiet
// log line must never leak a NaN. Property tests on generated inputs, so
// the next neighbour of a past framing fix is caught before a person meets it.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { apiErrorSpeechHold, voiceTimeoutQuietLine, withheldApiErrorSpeech } from "./api-error-speech.ts";

const FAILING_LINES = ["API error: request timed out", "api error 529 overloaded", "API Error: connection reset"];
const LEADS = ["api error", "api error: ", "api error 529", "api error:", "api err", "api ", "a"];

const WORDS = ["the", "backup", "finished", "ok", "report", "handbook", "pineapple", "codes", "listed", "ready", "done", "in"];

/** An ordinary sentence: starts with a word that is not the start of a lead
 * ("api" / "error"), then lower-case words, then a stop. */
const ordinarySentence = fc
  .tuple(
    fc.constantFrom("The", "A", "My", "Your", "Our", "Their", "These", "Every"),
    fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 8 }),
  )
  .map(([first, tail]) => `${first} ${tail.join(" ")} is ready.`);

/** Any string a cut could be made from: empty, spaces, mixed case, accents,
 * emoji, very long. */
const anyText = fc.oneof(
  fc.string(),
  fc.string({ unit: "grapheme" }),
  fc.constantFrom(
    "",
    " ",
    "   ",
    "\t\n",
    "a",
    "Api",
    "API ERROR",
    "é",
    "ü",
    "日本語",
    "🙂",
    "API Error: ",
    "x".repeat(600),
  ),
  fc.array(fc.oneof(fc.constantFrom("a", "Z", "é", "日", "🙂"), fc.constantFrom(" ", "api", "error", ".")), {
    minLength: 0,
    maxLength: 80,
  }).map((parts) => parts.join("")),
);

/** A prefix of a failing line, cut anywhere but the front. */
const cutPoint = fc.integer({ min: 1, max: 34 });

describe("#6173 stream framing: api error speech holds and withholds", () => {
  it("never throws for any generated string, and always answers with a boolean", () => {
    fc.assert(
      fc.property(anyText, (text) => {
        for (const answer of [apiErrorSpeechHold(text), withheldApiErrorSpeech(text)]) {
          expect(typeof answer).toBe("boolean");
        }
        expect(typeof voiceTimeoutQuietLine("step", text.length)).toBe("string");
      }),
      { endOnFailure: true },
    );
  });

  it("holds every prefix of a failing line, cut anywhere but the front", () => {
    for (const line of FAILING_LINES) {
      fc.assert(
        fc.property(cutPoint, (cut) => {
          const prefix = line.slice(0, Math.min(cut, line.length));
          expect(apiErrorSpeechHold(prefix)).toBe(true);
        }),
        { endOnFailure: true },
      );
      // The line really does begin with the words "api error".
      expect(line.toLowerCase().startsWith("api error")).toBe(true);
    }
  });

  it("holds every prefix that begins the words api error, and drops an unfinished lead", () => {
    fc.assert(
      fc.property(fc.constantFrom(...LEADS), (lead) => {
        expect(apiErrorSpeechHold(lead)).toBe(true);
        expect(apiErrorSpeechHold(lead.toLowerCase())).toBe(true);
        expect(withheldApiErrorSpeech(lead)).toBe(true);
      }),
      { endOnFailure: true },
    );
  });

  it("never holds an ordinary sentence that does not start with a lead", () => {
    fc.assert(
      fc.property(ordinarySentence, (sentence) => {
        const lower = sentence.toLowerCase();
        expect(["api", "error"].some((word) => lower.startsWith(word))).toBe(false);
        expect(apiErrorSpeechHold(sentence)).toBe(false);
        expect(withheldApiErrorSpeech(sentence)).toBe(false);
      }),
      { endOnFailure: true },
    );
  });

  it("never withholds a text of 500 characters or more", () => {
    fc.assert(
      fc.property(
        fc
          .array(fc.oneof(fc.constantFrom(...WORDS), fc.constantFrom("API Error: 529 overloaded.", "connection reset.")), {
            minLength: 1,
            maxLength: 12,
          })
          .map((parts) => parts.join(" ")),
        fc.integer({ min: 0, max: 40 }),
        (body, pad) => {
          const text = `${body} ${"x".repeat(pad)}y`.padEnd(500 + pad, "!");
          expect(text.length).toBeGreaterThanOrEqual(500);
          expect(withheldApiErrorSpeech(text)).toBe(false);
        },
      ),
      { endOnFailure: true },
    );
  });

  it("keeps the answer of withheldApiErrorSpeech when spaces wrap the text", () => {
    fc.assert(
      fc.property(anyText, fc.constantFrom(" ", "  ", "\t", "\n", "   "), fc.constantFrom("", " "), (text, before, after) => {
        const answer = withheldApiErrorSpeech(text);
        expect(withheldApiErrorSpeech(`${before}${text}${after}`)).toBe(answer);
      }),
      { endOnFailure: true },
    );
  });

  it("never leaks NaN or undefined in the quiet line, and marks an unusable wait with ?", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.constantFrom("realtime-handshake", "engine-api-timeout", "", "step with spaces")),
        fc.oneof(
          fc.integer(),
          fc.double({ noNaN: true, noDefaultInfinity: true }),
          fc.constantFrom(undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
        ),
        (step, ms) => {
          const line = voiceTimeoutQuietLine(step, ms);
          expect(line).not.toContain("NaN");
          expect(line).not.toContain("undefined");
          if (ms === undefined || !Number.isFinite(ms)) {
            expect(line).toContain("after ?ms");
          } else {
            expect(line).toContain(`after ${Math.round(ms)}ms`);
          }
        },
      ),
      { endOnFailure: true },
    );
  });
});

it("keeps a streamed connector report out of speech and preserves ordinary answers", () => {
  const line = "the vendor failed to answer (HTTP 503, upstream_error).";
  for (let i = 1; i <= line.length; i++) expect(withheldApiErrorSpeech(line.slice(0, i))).toBe(true);
  expect(withheldApiErrorSpeech("The vendor delivered the order.")).toBe(false);
});
