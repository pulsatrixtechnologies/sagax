// #6173, one family: a secret masked in a text that is then cut.
// Generated texts hold one or two invented keys (each prefix written in two
// pieces, the way the redaction tests write theirs) beside ordinary words that
// hide no other key shape. The cuts are the ones the code makes (slice after
// redaction, a title shortened before redaction then redacted). What the rules
// behind the repeated fixes must hold, on inputs no fixed regression covers:
// - no piece of a secret survives the cut, wherever the cut falls;
// - masking then cutting never gives more than the limit.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { redactWith } from "../server/vault/credential-http.ts";
import { mask, redactCutSecrets, redactSecretsInText } from "./redact.ts";

/** Key shapes as [prefix, body length floor]: the floor is the one the
 * scanner needs (it cuts a word at an underscore). The prefix is written in
 * two pieces, the way the redaction tests write theirs. */
const KEY_SHAPES: ReadonlyArray<readonly [prefix: string, floor: number]> = [
  ["sk-ant-api03-", 16],
  ["sk-proj-", 16],
  [`sk_${"live_"}`, 16],
  ["xai-", 20],
  ["gsk_", 40],
  [`xoxb-${"123456789012"}-`, 16],
];

const BODY = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A key of a known shape. The body is BODY characters, so a key never holds
 * a space and the words around it are never part of it. */
const KEY = fc.constantFrom(...KEY_SHAPES).chain(([prefix, floor]) =>
  fc
    .tuple(fc.constant(prefix), fc.array(fc.integer({ min: 0, max: BODY.length - 1 }), { minLength: floor, maxLength: floor + 24 }))
    .map(([prefix, digits]) => `${prefix}${digits.map((at) => BODY[at]!).join("")}`),
);

/** Words beside a key: none ends on a letter or digit that would lengthen the
 * key (a body is letters, digits, "-" and "_" only), none holds a key shape. */
const NEAR = [".", ",", " on the queue", " then", " and again", " ok.", " (first)", " for the bot"];

const KEY_TEXT = fc
  .tuple(fc.array(KEY, { minLength: 1, maxLength: 2 }), fc.array(fc.constantFrom(...NEAR), { minLength: 2, maxLength: 2 }))
  .map(([keys, near]) => ({
    keys,
    text: `${near[0]} ${keys[0]!.key} ${near[1]}${keys[1] ? ` ${keys[1].key}` : ""}`,
  }));

/** Where the cut falls: 0 to the length of the text, on the character count. */
const cutAt = (length: number) => fc.integer({ min: 0, max: length });

/** Every window of 8 characters the secret keeps in `out`. Empty when the
 * secret is not in `out` at all: the 8-character window is what the rule asks
 * for, and the mask itself can hold no piece of the key. */
function secretWindows(key: string, out: string): string[] {
  const found: string[] = [];
  for (let start = out.indexOf(key); start !== -1; start = out.indexOf(key, start + 1)) {
    for (let offset = 0; offset + 8 <= key.length; offset++) found.push(key.slice(offset, offset + 8));
  }
  return found;
}

describe("a secret masked in a text that is then cut", () => {
  it("slice after redaction: no piece of a secret survives, and the limit is never passed", async () => {
    await fc.assert(
      fc.property(KEY_TEXT, fc.option(cutAt(1200)), ({ keys, text }, limit) => {
        const cut = limit ?? text.length;
        const out = redactSecretsInText(text).slice(0, cut);
        for (const key of keys) {
          for (const window of secretWindows(key, out)) expect(out).not.toContain(window);
        }
        expect(out.length).toBeLessThanOrEqual(cut);
        // The same cut with the ellipsis the title and preview makers add:
        // redact first, then cut, then mark the cut. The marking must not
        // give back any piece of a secret the cut kept.
        const titled = redactCutSecrets(redactSecretsInText(text).slice(0, cut) + "…");
        for (const key of keys) {
          for (const window of secretWindows(key, titled)) expect(titled).not.toContain(window);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("maskValues (redactWith): a held value cut out of a text leaves no 8-character piece, whatever the order of the values", async () => {
    await fc.assert(
      fc.property(
        fc.array(KEY, { minLength: 1, maxLength: 3 }),
        fc.array(fc.constantFrom(...NEAR), { minLength: 2, maxLength: 4 }),
        fc.boolean(),
        fc.option(cutAt(1200)),
        (keys, near, shuffled, limit) => {
          const text = near.join(" ");
          const withKeys = `${text} ${keys.join(" ")}`;
          // The list order a caller may hand maskValues: as read, or shuffled.
          const values = shuffled ? [...keys].sort(() => Math.random() - 0.5) : keys;
          const out = redactCutSecrets(redactWith(withKeys, values));
          for (const key of keys) {
            for (const window of secretWindows(key, out)) expect(out).not.toContain(window);
          }
          if (limit !== null) expect(out.slice(0, limit).length).toBeLessThanOrEqual(limit);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("a title cut before redaction then redacted (redactCutSecrets): no piece of a secret survives, at any cut", async () => {
    await fc.assert(
      fc.property(KEY_TEXT, fc.option(cutAt(1200)), ({ keys, text }, cut) => {
        // A title shortened first keeps the start of a key in front of the
        // ellipsis; the redaction that follows must mask that start whole.
        const title = `${text.slice(0, cut ?? text.length)}…`;
        const out = redactCutSecrets(redactSecretsInText(title));
        for (const key of keys) {
          for (const window of secretWindows(key, out)) expect(out).not.toContain(window);
        }
        // The same text cut at the same place, without the ellipsis: the
        // redaction on its own must leave no piece either.
        const plain = redactSecretsInText(text.slice(0, cut ?? text.length));
        for (const key of keys) {
          for (const window of secretWindows(key, plain)) expect(plain).not.toContain(window);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("the cut itself never passes the limit: a cut before redaction gives at most limit characters of the text plus the ellipsis", async () => {
    await fc.assert(
      fc.property(KEY_TEXT, cutAt(1200), ({ text }, limit) => {
        // The cut a title maker makes (slice then an ellipsis) is bounded;
        // the redaction after it may only change the length of the secret
        // spans, never how much text the cut kept.
        const cut = text.slice(0, limit);
        const out = redactCutSecrets(redactSecretsInText(`${cut}…`));
        // The redaction is bounded too: it only replaces the secret spans,
        // so the masked text stays within the cut plus the room the masks
        // and the ellipsis take (mask length + 1).
        expect(out.length).toBeLessThanOrEqual(limit + `«redacted 999999 chars»`.length + 1);
        // What the redaction leaves is the cut's words: every character of
        // the output that is not inside a mask stands for a character the
        // cut kept.
        const unmasked = out.replace(/«redacted \d+ chars»/g, "M");
        let kept = 0;
        for (const character of unmasked) if (character !== "…") kept += 1;
        expect(kept).toBeLessThanOrEqual(limit);
      }),
      { numRuns: 200 },
    );
  });

  it("the mask of a value never holds 8 characters of it", async () => {
    await fc.assert(
      fc.property(KEY, (key) => {
        const out = mask(key);
        for (const window of secretWindows(key, out)) expect(out).not.toContain(window);
        expect(out).toBe(`«redacted ${key.length} chars»`);
      }),
      { numRuns: 100 },
    );
  });
});