// #6173, one family: a secret masked in a text that is then cut.
// A generated text holds one or two invented keys, each prefix written in two
// pieces as the redaction tests write theirs, beside ordinary words that hide
// no other key shape. What the rules behind the repeated fixes of the
// numbered masks (#4971) must hold, on inputs no fixed regression covers:
// - a text read with numbered masks, edited around its masks (sent back,
//   cut, moved, duplicated), gives back every value each kept mask stood
//   for; the text read sent back as it was gives the original back;
// - a mask with an unknown number or a wrong length comes back as received;
// - a numbered mask never takes a value of another length;
// - a received text without «redacted» leaves unchanged.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { redactSecretsInText, restoreMaskedSecrets } from "./redact.ts";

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

/** A key of a known shape: the whole key and its length. The body is BODY
 * characters, so a key never holds a space and a mask's length is the key's. */
const KEY = fc.constantFrom(...KEY_SHAPES).chain(([prefix, floor]) =>
  fc
    .tuple(fc.constant(prefix), fc.integer({ min: floor, max: floor + 24 }), fc.array(fc.integer({ min: 0, max: BODY.length - 1 }), { minLength: floor, maxLength: floor + 24 }))
    .map(([prefix, size, digits]) => ({ key: `${prefix}${digits.map((at) => BODY[at]!).join("")}`, length: size })),
);

/** Words beside a key: none ends on a letter that would lengthen the key (a
 * body is letters and digits only), none holds a key shape. */
const NEAR = [".", ",", " on the queue", " then", " and again", " ok.", " (first)", " for the bot"];

const KEY_TEXT = fc
  .tuple(fc.array(KEY, { minLength: 1, maxLength: 2 }), fc.array(fc.constantFrom(...NEAR), { minLength: 2, maxLength: 2 }))
  .map(([keys, near]) => ({
    keys: keys.map(({ key }) => key),
    text: `${near[0]} ${keys[0]!.key} ${near[1]}${keys[1] ? ` ${keys[1].key}` : ""}`,
  }));

const MASK_COUNT = (text: string): number => (text.match(/«redacted #\d+(?:, \d+ chars)?»/g) ?? []).length;

/** How a caller edits around the masks: drops one, moves the masks, keeps
 * one piece twice. */
const EDIT = fc.record({
  drop: fc.option(fc.integer({ min: 1, max: 2 })),
  reorder: fc.boolean(),
  duplicate: fc.option(fc.integer({ min: 0, max: 1 })),
});

const maskAt = (text: string, index: number): string =>
  [...text.matchAll(/«redacted #\d+(?:, \d+ chars)?»/g)].map((match) => match[0]!)[index]!;

describe("restoreMaskedSecrets on generated texts", () => {
  it("gives back every value each kept mask stood for; the text read, sent back as it was, gives the original back", async () => {
    await fc.assert(
      fc.property(KEY_TEXT, EDIT, ({ keys, text }, edit) => {
        const read = redactSecretsInText(text, { numbered: true });
        expect(read).toContain("«redacted #");
        expect(MASK_COUNT(read)).toBe(keys.length);
        const kept = keys.map((_, i) => i).filter((i) => i !== (edit.drop ?? 0) - 1);
        const ordered = edit.reorder && kept.length > 1 ? [kept[1]!, kept[0]!] : kept;
        const pieces = [...ordered.map((i) => maskAt(read, i)), ...(edit.duplicate !== null && ordered.length ? [maskAt(read, ordered[edit.duplicate])] : [])];
        const edited = pieces.join(" ");
        const restored = restoreMaskedSecrets(text, edited);
        // Every numbered mask takes back the value it stood for.
        for (const i of ordered) expect(restored).toContain(keys[i]!);
        // A mask the sender dropped is a value the sender removed: never
        // given back, not even to another mask.
        if (edit.drop !== null && edit.drop <= keys.length) {
          const dropped = keys[edit.drop - 1]!;
          expect(restored).not.toContain(dropped);
        }
        // The text read, sent back as it was, gives the original back: the
        // words around the masks are what the read kept, not the sender's
        // cut.
        expect(restoreMaskedSecrets(text, read)).toBe(text);
        // A cut that keeps a mask keeps its value; the words a cut drops
        // stay dropped. The mask keeps its own number and length, so the
        // cut is the read text from that mask on.
        if (keys.length) {
          const cut = read.slice(read.indexOf(maskAt(read, 0)));
          expect(restoreMaskedSecrets(text, cut)).toBe(text.slice(text.indexOf(keys[0]!)));
        }
      }),
      { numRuns: 200 },
    );
  });

  it("keeps an unknown number or a wrong length as received", async () => {
    await fc.assert(
      fc.property(KEY_TEXT, ({ text }) => {
        const read = redactSecretsInText(text, { numbered: true });
        const first = maskAt(read, 0);
        const index = Number(/#(\d+)/.exec(first)![1]);
        const length = /, (\d+) chars/.exec(first)![1]!;
        for (const wrong of [`«redacted #${index + 7}, ${length} chars»`, `«redacted #${index}, 3 chars»`, `«redacted #0, ${length} chars»`]) {
          const sent = `Use ${wrong} now.`;
          expect(restoreMaskedSecrets(text, sent)).toBe(sent);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("never gives a numbered mask a value of another length", async () => {
    await fc.assert(
      fc.property(KEY, fc.array(fc.constantFrom(...NEAR), { minLength: 1, maxLength: 2 }), fc.option(fc.integer({ min: 1, max: 400 })), ({ key }, near, claimed) => {
        const read = redactSecretsInText(`${near[0]} ${key} and ${near[1] ?? "."}`, { numbered: true });
        const mask = maskAt(read, 0);
        // The length a mask states is the length of the value it stood for.
        const stated = /, (\d+) chars/.exec(mask)![1]!;
        // A value of another length stands in for one the sender never read.
        // The gsk_ body alone is already longer than every other shape, so
        // the length below never names another value of this text.
        const wrong = claimed === null || claimed === Number(stated) ? `${Number(stated) + 12}` : `${claimed}`;
        const sent = `«redacted #1, ${wrong} chars»`;
        const restored = restoreMaskedSecrets(read, sent);
        // A length pointing at no value keeps the mask; a length pointing at
        // the value takes it back.
        expect(restored).toBe(wrong === stated ? sent.replace(sent, key) : sent);
      }),
      { numRuns: 200 },
    );
  });

  it("returns a received text without «redacted» unchanged", async () => {
    await fc.assert(
      fc.property(KEY_TEXT, fc.array(fc.constantFrom(...NEAR), { minLength: 1, maxLength: 5 }), ({ text }, words) => {
        expect(restoreMaskedSecrets(text, words.join(" "))).toBe(words.join(" "));
      }),
      { numRuns: 200 },
    );
  });
});
