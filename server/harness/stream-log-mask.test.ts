// The invariant of stream-log-mask.ts, proved on generated cases: for every kind of secret the masking knows, every
// way to cut a message into two and three texts, with a flush, a cut-short turn or another stream at each place, the
// log never shows any part of the secret, drops nothing, and (when nothing forced a write) is exactly the masking of
// the whole message. Pure functions over strings: no bus, no disk. bus.stream-log.test.ts runs the same cases
// through the bus.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { RuntimeEvent } from "../contracts.ts";
import { redactSecretsInText } from "../redact.ts";
import { ALL_CASES, INTRODUCED, LEAD, REGISTERED, SHAPED, TAIL, accountsFor, cutAt, cutInsideValue, forgetValues, invented, messageOf, registerValues, shown, type SecretCase } from "./stream-log-mask.cases.ts";
import { HOLD_LIMIT, MAX_STREAMS, StreamLogMask, StreamLogMasks } from "./stream-log-mask.ts";

type TextDelta = Extract<RuntimeEvent, { type: "content.delta" }>;

/** How many cases each generated test runs. A number changes only with the cases: a test that ran fewer would say
 * so here, not pass in silence. */
const TWO = 5817, THREE = 147156, FLUSHED = 70260, DRIPPED = 2452, CUT_SHORT = 7180, INTERLEAVED = 14360, LONG = 6256;

beforeAll(registerValues);
afterAll(forgetValues);

/** What the log writes for one stream: its texts in order, a flush after the texts whose index is in `flushes`, then
 * the turn's end ("whole"), a turn cut short ("cut"), or nothing more ("open": the texts fed so far). */
function logOf(pieces: string[], end: "whole" | "cut" | "open", flushes: number[] = []): string {
  const stream = new StreamLogMask();
  let log = "";
  pieces.forEach((piece, index) => {
    log += stream.feed(piece);
    if (flushes.includes(index)) log += stream.force();
  });
  if (end === "whole") log += stream.end();
  if (end === "cut") log += stream.force();
  return log;
}

/** Why a log is wrong for the text it stands for, or undefined. `exact`: nothing forced a write, so the log is the
 * masking of the whole text, to the character. The answer is a category. Changed with its reason (D-20261206-089):
 * the category used to include a fragment of the value, which a failure then printed. */
function wrong(log: string, text: string, marks: string[], exact: boolean): string | undefined {
  if (shown(log, marks) !== undefined) return "shows a secret";
  if (!accountsFor(log, text)) return "drops or moves text";
  if (exact && log !== redactSecretsInText(text)) return "is not the masking of the whole text";
  return undefined;
}

/** Runs generated cases and keeps the first failures. A failure names the case, the cut and a category.
 * Changed with its reason (D-20261206-089): it used to append the log, so a failure printed it. */
class Run {
  count = 0;
  readonly failures: string[] = [];
  check(label: () => string, log: string, text: string, marks: string[], exact: boolean) {
    this.count++;
    const why = wrong(log, text, marks, exact);
    if (why && this.failures.length < 5) this.failures.push(`${label()}: ${why}`);
  }
}

/** The positions of a message where a cut can meet its secret: every position of the introducer (of the whole value
 * too for a value known by itself, and of both lines around a private key), and up to `around` characters on each
 * side of the value's start, the value's end and the end of what closes it. A cut anywhere else falls between
 * ordinary words, and the test of every single cut covers those. */
function near(kind: SecretCase, valueAt: number, around = 3): number[] {
  const valueEnd = valueAt + kind.value.length;
  const spans: Array<[number, number]> = [
    [valueAt - kind.intro.length - around, valueAt + around],
    [kind.registered ? valueAt : valueEnd - around, valueEnd + around],
    [kind.name.startsWith("private key") ? valueEnd : valueEnd + kind.close.length - around, valueEnd + kind.close.length + around],
  ];
  const positions = new Set<number>();
  for (const [from, to] of spans) for (let at = Math.max(0, from); at <= to; at++) positions.add(at);
  return [...positions].sort((a, b) => a - b);
}

/** Every pair of cuts taken from `positions`, the two at the same place included (an empty text between them). */
function* pairs(positions: number[]): Generator<[number, number]> {
  for (let first = 0; first < positions.length; first++) {
    for (let second = first; second < positions.length; second++) yield [positions[first]!, positions[second]!];
  }
}

describe("the reference masking masks every generated secret", () => {
  it("in the whole message, so the cases below test the cuts and nothing else", () => {
    for (const kind of ALL_CASES) {
      const { text } = messageOf(kind);
      // Changed with its reason (D-20261206-089): the assertion used to receive the fragment a log showed, so a failure printed it.
      expect(shown(redactSecretsInText(text), kind.marks) === undefined, `${kind.name}: shows a secret`).toBe(true);
      expect(shown(text, kind.marks) !== undefined, `${kind.name}: raw text shows no secret`).toBe(true);
    }
    expect(ALL_CASES).toHaveLength(INTRODUCED.length + SHAPED.length + REGISTERED.length);
  });
});

describe("a message cut into texts", () => {
  it("into two, at every position: the log is the masking of the whole message", () => {
    const run = new Run();
    for (const kind of ALL_CASES) {
      for (const tail of [TAIL, ""]) {
        const { text } = messageOf(kind, LEAD, tail);
        for (let cut = 0; cut <= text.length; cut++) {
          const pieces = cutAt(text, [cut]);
          run.check(() => `${kind.name}, cut at ${cut}, ${tail ? "with tail" : "without tail"}`, logOf(pieces, "whole"), text, kind.marks, true);
        }
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(TWO);
  });

  it("into three, at every pair of positions: the log is the masking of the whole message", () => {
    const run = new Run();
    for (const kind of ALL_CASES) {
      const { text } = messageOf(kind);
      for (const cuts of pairs(Array.from({ length: text.length + 1 }, (_, at) => at))) {
        run.check(() => `${kind.name}, cuts at ${cuts.join(" and ")}`, logOf(cutAt(text, cuts), "whole"), text, kind.marks, true);
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(THREE);
  });

  it("with a flush at each position: no part of the secret is written, and no text is dropped", () => {
    const run = new Run();
    for (const kind of ALL_CASES) {
      const { text, valueAt } = messageOf(kind);
      for (let cut = 0; cut <= text.length; cut++) {
        const pieces = cutAt(text, [cut]);
        for (const flushes of [[0], [1], [0, 1]]) {
          run.check(() => `${kind.name}, cut at ${cut}, flush after ${flushes.join(" and ")}`, logOf(pieces, "whole", flushes), text, kind.marks, false);
        }
      }
      for (const cuts of pairs(near(kind, valueAt))) {
        const pieces = cutAt(text, cuts);
        for (const flushes of [[0], [1], [0, 1]]) {
          run.check(() => `${kind.name}, cuts at ${cuts.join(" and ")}, flush after ${flushes.join(" and ")}`, logOf(pieces, "whole", flushes), text, kind.marks, false);
        }
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(FLUSHED);
  });

  it("with a flush, then the rest one character at a time: what follows a forced mask stays masked while it can belong to the secret", () => {
    const run = new Run();
    for (const kind of ALL_CASES) {
      const { text, valueAt } = messageOf(kind);
      for (const cut of near(kind, valueAt)) {
        const pieces = [text.slice(0, cut), ...text.slice(cut).split("")];
        run.check(() => `${kind.name}, flush at ${cut}, then one character at a time`, logOf(pieces, "whole", [0]), text, kind.marks, false);
        run.check(() => `${kind.name}, cut short at ${cut}, one character at a time`, logOf(text.slice(0, cut).split(""), "cut"), text.slice(0, cut), kind.marks, false);
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(DRIPPED);
  });

  it("with the turn cut short after each text: what was held is written masked, never as it was read", () => {
    const run = new Run();
    for (const kind of ALL_CASES) {
      const { text } = messageOf(kind);
      for (let cut = 0; cut <= text.length; cut++) {
        // The stream stops at the cut: the log stands for the text up to there, and shows no part of the secret.
        const fed = text.slice(0, cut);
        run.check(() => `${kind.name}, stopped at ${cut}`, logOf([fed], "cut"), fed, kind.marks, false);
        const first = Math.max(0, cut - 2);
        run.check(() => `${kind.name}, stopped at ${cut} after a cut at ${first}`, logOf(cutAt(fed, [first]), "cut"), fed, kind.marks, false);
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(CUT_SHORT);
  });

  it("with an empty value at a cut: the introducer waits for its value", () => {
    for (const kind of INTRODUCED) {
      const { text, valueAt } = messageOf(kind);
      const stream = new StreamLogMask();
      const first = stream.feed(text.slice(0, valueAt));
      // Nothing of the introducer is written while its value has not come.
      expect(first.includes(kind.intro.trim()), kind.name).toBe(false);
      const log = first + stream.feed("") + stream.feed(text.slice(valueAt)) + stream.end();
      // Changed with its reason (D-20261206-089): comparing the log itself made a failure print it.
      expect(log === redactSecretsInText(text), `${kind.name}: is not the masking of the whole text`).toBe(true);
      expect(shown(log, kind.marks) === undefined, `${kind.name}: shows a secret`).toBe(true);
    }
  });
});

describe("two streams interleaved", () => {
  const delta = (itemId: string, text: string): TextDelta =>
    ({ eventId: `${itemId}-${text.length}`, provider: "fake", threadId: "thread-1", createdAt: "2026-01-01T00:00:00.000Z", type: "content.delta", streamKind: "assistant_text", turnId: "turn-1", itemId, delta: text }) as TextDelta;

  it("each stream's log is the masking of its own message, whatever the other writes between its texts", () => {
    const run = new Run();
    ALL_CASES.forEach((kind, index) => {
      const other = ALL_CASES[(index + 7) % ALL_CASES.length]!;
      const mine = messageOf(kind);
      const theirs = messageOf(other, "well ", " and that is all.");
      for (let cut = 0; cut <= mine.text.length; cut++) {
        for (const otherCut of [theirs.valueAt, cut % (theirs.text.length + 1)]) {
          const masks = new StreamLogMasks();
          const a = cutAt(mine.text, [cut]);
          const b = cutAt(theirs.text, [otherCut]);
          const lines = [
            ...masks.write(delta("a", a[0]!)), ...masks.write(delta("b", b[0]!)),
            ...masks.write(delta("a", a[1]!)), ...masks.write(delta("b", b[1]!)),
            ...masks.release(() => true, "whole"),
          ];
          const logged = (itemId: string) => lines.filter((line) => line.itemId === itemId).map((line) => line.delta).join("");
          run.check(() => `${kind.name} cut at ${cut} beside ${other.name}`, logged("a"), mine.text, kind.marks, true);
          run.check(() => `${other.name} cut at ${otherCut} beside ${kind.name}`, logged("b"), theirs.text, other.marks, true);
        }
      }
    });
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(INTERLEAVED);
  });

  it("a stream that gives its place past the limit of open streams writes what it held masked for every kind of secret, and the text that resumes it stays masked through the turn's end", () => {
    // Changed with its reason (D-20261206-089): one introducer used to stand for every secret, and a failure printed
    // the log. Each kind is cut inside its value. The eviction is confirmed before the stream resumes, and the turn's
    // end is checked for a mask, for the accounting, and for the caller's own text (what a listener is handed). A
    // resumed stream used to start again with no memory of that mask, so the rest of the value was written as read.
    const failures: string[] = [];
    const note = (name: string, at: number, category: string) => {
      if (failures.length < 5) failures.push(`${name} at ${at}: ${category}`);
    };
    let count = 0;
    for (const kind of ALL_CASES) {
      count++;
      const masks = new StreamLogMasks();
      const { text, valueAt } = messageOf(kind);
      const cut = cutInsideValue(kind, valueAt);
      const prefix = text.slice(0, cut);
      const rest = text.slice(cut);
      const opening = delta("first", prefix);
      const before = masks.write(opening);
      const flooded: TextDelta[] = [];
      for (let other = 0; other < MAX_STREAMS; other++) flooded.push(...masks.write(delta(`other-${other}`, "hello")));
      const eviction = flooded.filter((line) => line.itemId === "first");
      const evicted = flooded.length === 1 && eviction.length === 1 && /^«redacted \d+ chars»$/.test(eviction[0]!.delta);
      if (!evicted) note(kind.name, cut, "eviction did not write a mask");
      const continuing = delta("first", rest);
      const resumed = [
        ...masks.write(continuing),
        ...masks.release((last) => last.itemId === "first", "whole"),
      ];
      const log = [...before, ...eviction, ...resumed.filter((line) => line.itemId === "first")].map((line) => line.delta).join("");
      if (shown(log, kind.marks) !== undefined) note(kind.name, cut, "shows a secret");
      if (!accountsFor(log, text)) note(kind.name, cut, "drops or moves text");
      // The caller's events are what a listener receives. The log's lines are copies. Writing the mask into the
      // caller's event would hand the listener the log instead of the text.
      if (opening.delta !== prefix || continuing.delta !== rest) note(kind.name, cut, "listener text differs");
    }
    expect(failures).toEqual([]);
    expect(count).toBe(ALL_CASES.length);
  });
});

describe("long lines", () => {
  const SIZES = [4095, 4096, 4097, 8200];
  const words = (length: number) => "lorem ipsum dolor ".repeat(Math.ceil(length / 18)).slice(0, Math.max(0, length - 1)) + (length > 0 ? " " : "");
  const unbroken = (length: number) => "x".repeat(Math.max(0, length - 1)) + (length > 0 ? " " : "");
  const kinds = [...INTRODUCED, ...REGISTERED, SHAPED[2]!, SHAPED[24]!];

  it("of 4095, 4096, 4097 and 8200 characters, the introducer at each side of each cut", () => {
    const run = new Run();
    for (const kind of kinds) {
      const secret = kind.intro + kind.value + kind.close;
      for (const size of SIZES) {
        for (const [padName, pad] of [["words", words], ["one word", unbroken]] as const) {
          // A text of ordinary words is never forced: its log is exact. One word longer than the hold is written
          // masked for its length, and what follows it stays masked for a while: no leak, nothing dropped.
          const exact = padName === "words";
          const layouts: Array<[string, string[]]> = [
            // a text of `size` characters that ends right after the introducer: the value opens the next text
            ["first text ends after the introducer", [pad(size - kind.intro.length) + kind.intro, kind.value + kind.close + TAIL]],
            ["first text ends after the introducer, value last", [pad(size - kind.intro.length) + kind.intro, kind.value + kind.close]],
            // the whole message is `size` characters, cut right after the introducer
            ["message of that size cut after the introducer", [pad(size - secret.length - TAIL.length) + kind.intro, kind.value + kind.close + TAIL]],
            // the introducer opens the second text
            ["second text starts with the introducer", [pad(size), secret + TAIL]],
            // the cut is inside the introducer, and inside the value
            ["cut inside the introducer", [pad(size - 3) + secret.slice(0, 3), secret.slice(3) + TAIL]],
            ["cut inside the value", [pad(size - kind.intro.length - 5) + kind.intro + kind.value.slice(0, 5), kind.value.slice(5) + kind.close + TAIL]],
            ["cut right after the value", [pad(size - secret.length) + secret, TAIL]],
            // the whole line in one text, the secret at its start and at its end
            ["one text, secret first", [secret + " " + pad(size - secret.length - 1), "more"]],
            ["one text, secret last", [pad(size - secret.length) + secret, ""]],
            // three texts: an empty one, and one white space alone, between the introducer and its value
            ["an empty text before the value", [pad(size - kind.intro.length) + kind.intro, "", kind.value + kind.close + TAIL]],
            ["the introducer's last character alone", [pad(size - kind.intro.length) + kind.intro.slice(0, -1), kind.intro.slice(-1), kind.value + kind.close + TAIL]],
          ];
          for (const [layout, pieces] of layouts) {
            const text = pieces.join("");
            const label = (more: string) => () => `${kind.name}, ${size} characters of ${padName}, ${layout}${more}`;
            run.check(label(""), logOf(pieces, "whole"), text, kind.marks, exact);
            for (let flush = 0; exact && flush < pieces.length; flush++) {
              run.check(label(`, flush after text ${flush}`), logOf(pieces, "whole", [flush]), text, kind.marks, false);
            }
            run.check(label(", turn cut short"), logOf(pieces, "cut"), text, kind.marks, false);
          }
        }
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(LONG);
  });

  it("never holds more than the limit: a text with no white space is written as it comes, masked", () => {
    const stream = new StreamLogMask();
    let log = "";
    let fed = 0;
    const written = () => log.split(/«redacted (\d+) chars»/).reduce((sum, part, index) => sum + (index % 2 ? Number(part) : part.length), 0);
    for (let round = 0; round < 40; round++) {
      log += stream.feed(invented(1000, round));
      fed += 1000;
      expect(fed - written()).toBeLessThanOrEqual(HOLD_LIMIT);
    }
    log += stream.end();
    expect(written()).toBe(fed);
    // Changed with its reason (D-20261206-089): matching the log itself made a failure print it.
    expect(/^(«redacted \d+ chars»)+$/.test(log), "unbroken text is a mask").toBe(true);
  });

  it("a full hold keeps a short end that may start a key block: the rest of the stream is not masked for it", () => {
    const stream = new StreamLogMask();
    const rest = " and then the reply goes on with ordinary words until its end.";
    const log = stream.feed(`${"x".repeat(HOLD_LIMIT + 10)}--`) + stream.feed(rest) + stream.end();
    expect(accountsFor(log, `${"x".repeat(HOLD_LIMIT + 10)}--${rest}`)).toBe(true);
    expect(log.endsWith("»words until its end.")).toBe(true);
  });

  it("holds a private key block of any length masked until its END line, then writes the text after it", () => {
    const body = Array.from({ length: 300 }, (_, line) => invented(64, line)).join("\n");
    const text = `see -----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY----- and now a few ordinary words to end the reply.`;
    for (const size of [1, 7, 100, 4096, 5000]) {
      const pieces = text.match(new RegExp(`[\\s\\S]{1,${size}}`, "g"))!;
      const log = logOf(pieces, "whole");
      // Changed with its reason (D-20261206-089): the assertion used to receive the fragment a log showed.
      expect(shown(log, [invented(64, 0), invented(64, 150), invented(64, 299)]) === undefined, `texts of ${size}: shows a secret`).toBe(true);
      expect(accountsFor(log, text), `texts of ${size}: drops or moves text`).toBe(true);
      expect(log.endsWith("to end the reply."), `texts of ${size}`).toBe(true);
    }
  });
});
