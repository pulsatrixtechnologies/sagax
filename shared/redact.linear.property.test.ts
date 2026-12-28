// The redaction reads its text in time proportional to its length. Four of its
// patterns find the end of a name first and look back once, instead of trying
// every place where the name could start. The plain spelling of each is kept
// here: both must mask exactly the same characters.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { holdsCredential, mask, redactSecretsInText } from "./redact.ts";

/** [pattern, group holding the value], as each reads without the bound on its time. */
const PLAIN: ReadonlyArray<readonly [RegExp, number]> = [
  [/\b((?:[A-Za-z0-9_-]*_)?(?:api[_-]?key|apikey|secret|token|password|passwd|authorization|auth[_-]?token|access[_-]?key|private[_-]?key)s?)(["']?\s*[=:]\s*)(["']?)([A-Za-z0-9._~+/=-]{8,})\3/dgi, 4],
  [/\b([A-Za-z][A-Za-z0-9_-]*[_-]key)s?(=)(["']?)([A-Za-z0-9._~+/=-]+)\3/dgi, 4],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]+:)([^\s/@'"«»]+)(@)/dgi, 2],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/dg, 0],
  // Unchanged, and written by the same pieces.
  [/(--(?:token|password|passwd|api-key|apikey|secret|access-key|auth-token)(?:=|\s+))(["']?)(?!-)([A-Za-z0-9._~+/=-]+)\2/dgi, 3],
];

function plainRedaction(text: string): string {
  if (text.length < 8) return text;
  const hidden = PLAIN.flatMap(([re, group]) => Array.from(text.matchAll(re), (match) => match.indices![group]!)).sort((a, b) => a[0] - b[0]);
  let out = "";
  let cursor = 0;
  for (let i = 0; i < hidden.length; i++) {
    const start = hidden[i]![0];
    let end = hidden[i]![1];
    while (i + 1 < hidden.length && hidden[i + 1]![0] < end) end = Math.max(end, hidden[++i]![1]);
    out += text.slice(cursor, start) + mask(text.slice(start, end));
    cursor = end;
  }
  return out + text.slice(cursor);
}

const PIECES = [
  "a", "Z", "7", "é", "-", "_", "--", "__", ".", "+", "/", "=", ":", "@", "\"", "'", " ", "  ", "\n", " = ", ": ", "://", "http://", "ana:",
  "key", "KEY", "keys", "api_key", "api-key", "token", "Tokens", "secret", "password", "authorization", "auth-token", "private_key", "--token ", "--password=",
  "eyJ", "-eyJ", "eyJabcdefgh", ".abcdefgh", "abcdefgh", "abcdefgh.", "--------",
];

describe("the redaction of a long text", () => {
  it("masks what the plain patterns mask, and nothing else", () => {
    let masked = 0;
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 24 }), (pieces) => {
        const text = pieces.join("");
        const out = redactSecretsInText(text);
        expect(out).toBe(plainRedaction(text));
        if (out !== text) masked++;
      }),
      { numRuns: 20_000 },
    );
    expect(masked).toBeGreaterThan(1_000);
  }, 60_000);

  // The bound is far above what a linear read takes, even on a busy machine.
  it.each(["a-", "a_", "a.", "a+", "sk-", "-eyJ", "-eyJabcdefgh.eyJabcdefgh", "-token", "_key="])("takes a bounded time (%s)", (unit) => {
    const text = unit.repeat(Math.ceil(200_000 / unit.length));
    const start = performance.now();
    redactSecretsInText(text);
    holdsCredential(text);
    expect(performance.now() - start).toBeLessThan(1_000);
  }, 120_000);

  it("finds a token that follows a run that is none", () => {
    const jwt = `eyJ${"Q7".repeat(8)}.${"Q7".repeat(8)}.${"Q7".repeat(8)}`;
    expect(holdsCredential("eyJnothing-eyJnothing")).toBe(false);
    expect(holdsCredential(`eyJnothing-eyJnothing ${jwt}`)).toBe(true);
    expect(redactSecretsInText(`eyJnothing.${jwt}`)).not.toContain("Q7Q7");
  });
});
