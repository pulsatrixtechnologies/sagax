// The invariant of stream-log-mask.ts, through the bus: whatever is published (texts cut anywhere, other events and
// other streams between them, a flush, any way for the turn to end), the event log never shows any part of a secret.
// Listeners get the texts put end to end, unchanged, on the bus's existing delivery timing, including the 50 ms
// merge window. Separate cases empty that window before they look, so each piece is delivered unchanged; merged
// cases check the joined text only. The case at the end of this file locks the window itself. The cases are the
// ones stream-log-mask.test.ts generates; the append is injected, so no disk is read.
// Changed with its reason (D-20261206-089): these lines used to say every text arrives at once. The bus has merged
// texts that arrive inside 50 ms since before this masking, and the cases below do not wait that window out.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { RuntimeEvent } from "../contracts.ts";
import { redactSecretsInText } from "../redact.ts";
import { makeFakeDriver } from "../testing/fake-driver.ts";
import { EventBus } from "./bus.ts";
import { ALL_CASES, INTRODUCED, TAIL, accountsFor, cutAt, cutInsideValue, forgetValues, messageOf, registerValues, shown, type SecretCase } from "./stream-log-mask.cases.ts";
import { MAX_STREAMS } from "./stream-log-mask.ts";

beforeAll(registerValues);
afterAll(forgetValues);

const THREAD = "generated-thread";
let nextId = 0;
const event = (over: Partial<RuntimeEvent>): RuntimeEvent =>
  ({ eventId: `ev-${nextId++}`, provider: "fake", threadId: THREAD, createdAt: "2026-01-01T00:00:00.000Z", turnId: "turn-1", ...over }) as RuntimeEvent;
const textOf = (delta: string, itemId = "text-1", over: Partial<RuntimeEvent> = {}) =>
  event({ type: "content.delta", streamKind: "assistant_text", itemId, delta, ...over } as Partial<RuntimeEvent>);

/** What may be published between two texts of a stream. */
const BETWEEN = {
  nothing: (): RuntimeEvent[] => [],
  "a tool call": () => [event({ type: "item.started", itemType: "tool", title: "Read" } as Partial<RuntimeEvent>)],
  "the item's end": () => [event({ type: "item.completed", itemType: "tool", ok: true, itemId: "tool-1" } as Partial<RuntimeEvent>)],
  "another stream and another thread": () => [
    textOf("thinking about it ", "reasoning-1", { streamKind: "reasoning_text" } as Partial<RuntimeEvent>),
    textOf("somewhere else ", "text-9", { threadId: "another-thread" }),
  ],
} satisfies Record<string, () => RuntimeEvent[]>;
type Between = keyof typeof BETWEEN;

/** How a turn ends. Only the first one says its text is whole. */
const ENDINGS = {
  "the turn ends well": () => [event({ type: "turn.completed", ok: true } as Partial<RuntimeEvent>)],
  "the turn fails": () => [event({ type: "turn.completed", ok: false } as Partial<RuntimeEvent>)],
  "a terminal error": () => [event({ type: "runtime.error", message: "the engine stopped", terminal: true } as Partial<RuntimeEvent>)],
  "the session exits": () => [event({ type: "session.exited", turnId: undefined } as Partial<RuntimeEvent>)],
  "the server stops": (): RuntimeEvent[] => [],
} satisfies Record<string, () => RuntimeEvent[]>;
type Ending = keyof typeof ENDINGS;

interface Scenario {
  pieces: string[];
  between: Between;
  ending: Ending;
  /** Each text is written by itself (the merge window is emptied after it), or the bus merges what it may. */
  separate: boolean;
  /** A flush after the texts with these indexes. */
  flushes?: number[];
}

/** Publishes a scenario. Returns the log's text for the stream, and why a listener did not get the texts put end
 * to end, unchanged (undefined when it did). */
async function through(scenario: Scenario): Promise<{ log: string; listener: string | undefined }> {
  const written: string[] = [];
  const bus = new EventBus((_path, data) => { written.push(data); });
  const seen: string[] = [];
  bus.subscribe((got) => { if (got.type === "content.delta" && got.threadId === THREAD && got.itemId === "text-1") seen.push(got.delta); });
  let listener: string | undefined;
  scenario.pieces.forEach((piece, index) => {
    if (index > 0) for (const other of BETWEEN[scenario.between]()) bus.publish(other);
    bus.publish(textOf(piece));
    if (scenario.separate) {
      bus.flushPendingText();
      // The merge window was emptied, so this piece is delivered by itself and unchanged. This line does not
      // show the 50 ms timing; the case at the end of this file does. Changed with its reason (D-20261206-089):
      // the earlier comment said the text arrives at once, which a forced flush does not show.
      // Changed with its reason (D-20261206-089): the note used to include the listener's text, which a failure printed.
      if (piece && seen.at(-1) !== piece) listener ??= `listener text differs at ${index}`;
    }
    if (scenario.flushes?.includes(index)) void bus.flush();
  });
  for (const end of ENDINGS[scenario.ending]()) bus.publish(end);
  await bus.flush();
  // The texts put end to end are the message. Merged cases check nothing stricter: the bus may still be holding
  // a piece inside the 50 ms window. Changed with its reason (D-20261206-089): requiring each piece by itself
  // would describe a delivery this bus does not do.
  if (seen.join("") !== scenario.pieces.join("")) listener ??= "the texts put end to end are not the message";
  const log = written.join("").trim().split("\n").map((line) => JSON.parse(line) as RuntimeEvent)
    .filter((line) => line.type === "content.delta" && line.threadId === THREAD && line.itemId === "text-1")
    .map((line) => (line as { delta: string }).delta).join("");
  return { log, listener };
}

class Run {
  count = 0;
  readonly failures: string[] = [];
  async check(name: string, kind: SecretCase, scenario: Scenario) {
    this.count++;
    const text = scenario.pieces.join("");
    const { log, listener } = await through(scenario);
    // Exact when nothing forced a write: the turn ended well and nothing flushed before.
    const exact = scenario.ending === "the turn ends well" && !scenario.flushes?.length;
    // Changed with its reason (D-20261206-089): the note used to include a fragment and the log, which a failure printed.
    const why = listener ?? (shown(log, kind.marks) !== undefined ? "shows a secret" : !accountsFor(log, text) ? "drops or moves text"
      : exact && log !== redactSecretsInText(text) ? "is not the masking of the whole text" : undefined);
    if (why && this.failures.length < 5) {
      this.failures.push(`${kind.name}, ${name}, between: ${scenario.between}, ${scenario.ending}, ${scenario.separate ? "separate" : "merged"}${scenario.flushes ? `, flush after ${scenario.flushes.join(" and ")}` : ""}: ${why}`);
    }
  }
}

const each = <T extends string>(of: Record<T, unknown>) => Object.keys(of) as T[];

describe("the event log of a streamed text, through the bus", () => {
  it("never shows a secret cut into two texts, whatever is published between them and however the turn ends", async () => {
    const run = new Run();
    for (const kind of ALL_CASES) {
      const { text, valueAt } = messageOf(kind);
      const valueEnd = valueAt + kind.value.length;
      const cuts = [valueAt - kind.intro.length, valueAt - 1, valueAt, valueAt + 3, valueEnd, valueEnd + kind.close.length];
      for (const cut of cuts) {
        for (const between of each(BETWEEN)) {
          for (const ending of each(ENDINGS)) {
            for (const separate of [true, false]) await run.check(`cut at ${cut}`, kind, { pieces: cutAt(text, [cut]), between, ending, separate });
          }
        }
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(11280);
  });

  it("never shows a secret cut into three texts, an empty value at a cut included", async () => {
    const run = new Run();
    for (const kind of ALL_CASES) {
      const { text, valueAt } = messageOf(kind);
      const pairs = [[valueAt - 1, valueAt], [valueAt, valueAt], [valueAt, valueAt + 3], [valueAt - kind.intro.length, valueAt], [valueAt + 2, valueAt + kind.value.length - 2]];
      for (const cuts of pairs) {
        for (const between of each(BETWEEN)) {
          for (const ending of ["the turn ends well", "a terminal error", "the server stops"] as const) {
            for (const separate of [true, false]) await run.check(`cuts at ${cuts.join(" and ")}`, kind, { pieces: cutAt(text, cuts), between, ending, separate });
          }
        }
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(5640);
  });

  it("never shows a secret when the log is flushed between its texts", async () => {
    const run = new Run();
    for (const kind of ALL_CASES) {
      const { text, valueAt } = messageOf(kind);
      for (const cuts of [[valueAt - 1], [valueAt], [valueAt + 3], [valueAt - 1, valueAt], [valueAt, valueAt + 3]]) {
        const pieces = cutAt(text, cuts);
        for (const flushes of pieces.length === 2 ? [[0], [1]] : [[0], [1], [0, 1]]) {
          for (const between of ["nothing", "a tool call"] as const) {
            for (const ending of ["the turn ends well", "the server stops"] as const) {
              await run.check(`cuts at ${cuts.join(" and ")}`, kind, { pieces, between, ending, separate: true, flushes });
            }
          }
        }
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(2256);
  });

  it("never shows a value that opens the text after one of 4095, 4096, 4097 or 8200 characters", async () => {
    const run = new Run();
    const words = (length: number) => "lorem ipsum dolor ".repeat(Math.ceil(length / 18)).slice(0, Math.max(0, length - 1)) + " ";
    for (const kind of INTRODUCED) {
      const secret = kind.intro + kind.value + kind.close;
      for (const size of [4095, 4096, 4097, 8200]) {
        const layouts: Array<[string, string[]]> = [
          [`a text of ${size} ends after the introducer`, [words(size - kind.intro.length) + kind.intro, kind.value + kind.close + TAIL]],
          [`a message of ${size} is cut after the introducer`, [words(size - secret.length - TAIL.length) + kind.intro, kind.value + kind.close + TAIL]],
          [`the introducer opens the text after ${size}`, [words(size), secret + TAIL]],
          [`a line of ${size} with the secret first`, [secret + " " + words(size - secret.length - 1), "more"]],
          [`a line of ${size} with the secret last`, [words(size - secret.length) + secret, ""]],
        ];
        for (const [layout, pieces] of layouts) {
          for (const between of ["nothing", "a tool call"] as const) {
            for (const ending of ["the turn ends well", "a terminal error"] as const) {
              for (const separate of [true, false]) await run.check(layout, kind, { pieces, between, ending, separate });
            }
          }
        }
      }
    }
    expect(run.failures).toEqual([]);
    expect(run.count).toBe(2720);
  });
});

describe("what ends a stream's hold", () => {
  const kind = INTRODUCED[0]!;
  const { text, valueAt } = messageOf(kind);
  const logged = (written: string[]) => written.join("").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as RuntimeEvent);
  const deltas = (lines: RuntimeEvent[], itemId: string) => lines.filter((line) => line.type === "content.delta" && line.itemId === itemId).map((line) => (line as { delta: string }).delta).join("");

  it("writes a turn's held text before the line of its end, and leaves another turn's and another thread's held", async () => {
    const written: string[] = [];
    const bus = new EventBus((_path, data) => { written.push(data); });
    bus.publish(textOf(text.slice(0, valueAt), "text-1"));
    bus.publish(textOf(text.slice(0, valueAt), "text-2", { turnId: "turn-2" }));
    bus.publish(textOf(text.slice(0, valueAt), "text-3", { threadId: "another-thread" }));
    bus.publish(event({ type: "turn.completed", ok: true } as Partial<RuntimeEvent>));
    bus.publish(textOf(text.slice(valueAt), "text-2", { turnId: "turn-2" }));
    bus.publish(event({ type: "turn.completed", ok: true, turnId: "turn-2" } as Partial<RuntimeEvent>));
    bus.publish(textOf(text.slice(valueAt), "text-3", { threadId: "another-thread" }));
    bus.publish(event({ type: "turn.completed", ok: true, threadId: "another-thread" } as Partial<RuntimeEvent>));
    await bus.flush();
    const lines = logged(written);
    // Changed with its reason (D-20261206-089): comparing the log itself made a failure print it.
    expect(deltas(lines, "text-1") === text.slice(0, valueAt), "text-1: drops or moves text").toBe(true);
    expect(deltas(lines, "text-2") === redactSecretsInText(text), "text-2: is not the masking of the whole text").toBe(true);
    expect(deltas(lines, "text-3") === redactSecretsInText(text), "text-3: is not the masking of the whole text").toBe(true);
    const own = lines.filter((line) => line.threadId === THREAD).map((line) => (line.type === "content.delta" ? line.itemId : line.type));
    expect(own.slice(0, 2)).toEqual(["text-1", "turn.completed"]);
    expect(own.at(-1)).toBe("turn.completed");
  });

  it("writes a text that names no turn when its thread's turn ends", async () => {
    const written: string[] = [];
    const bus = new EventBus((_path, data) => { written.push(data); });
    bus.publish(textOf(text, "text-1", { turnId: undefined }));
    bus.publish(event({ type: "turn.completed", ok: true } as Partial<RuntimeEvent>));
    await bus.flush();
    const lines = logged(written);
    // Changed with its reason (D-20261206-089): comparing the log itself made a failure print it.
    expect(deltas(lines, "text-1") === redactSecretsInText(text), "text that names no turn: is not the masking of the whole text").toBe(true);
    expect(lines.at(-1)?.type).toBe("turn.completed");
  });

  it("writes masked what a turn cut short still held: the start of a value is not written as it was read", async () => {
    for (const ending of ["the turn fails", "a terminal error", "the session exits"] as const) {
      const written: string[] = [];
      const bus = new EventBus((_path, data) => { written.push(data); });
      bus.publish(textOf(text.slice(0, valueAt + 6), "text-1"));
      for (const end of ENDINGS[ending]()) bus.publish(end);
      await bus.flush();
      const log = deltas(logged(written), "text-1");
      // Changed with its reason (D-20261206-089): the assertion used to receive the fragment a log showed.
      expect(shown(log, kind.marks) === undefined, `${ending}: shows a secret`).toBe(true);
      expect(accountsFor(log, text.slice(0, valueAt + 6)), `${ending}: drops or moves text`).toBe(true);
    }
  });

  it("on detach, writes masked what the detached instance's streams held, and keeps the other instances'", async () => {
    const fake = makeFakeDriver();
    await fake.driver.create({ instanceId: "inst-1", displayName: undefined, environment: {}, enabled: true, config: {} });
    const { instance, emit } = fake.created.get("inst-1")!;
    const written: string[] = [];
    const bus = new EventBus((_path, data) => { written.push(data); });
    bus.attach([instance]);
    emit(textOf(text.slice(0, valueAt + 6), "text-1"));
    bus.publish(textOf(text.slice(0, valueAt + 6), "text-2", { providerInstanceId: "inst-2", threadId: "another-thread" }));
    bus.detach("inst-1");
    bus.publish(textOf(text.slice(valueAt + 6), "text-2", { providerInstanceId: "inst-2", threadId: "another-thread" }));
    bus.publish(event({ type: "turn.completed", ok: true, providerInstanceId: "inst-2", threadId: "another-thread" } as Partial<RuntimeEvent>));
    await bus.flush();
    const lines = logged(written);
    // Changed with its reason (D-20261206-089): comparing the log itself made a failure print it.
    expect(deltas(lines, "text-1") === `«redacted ${valueAt + 6} chars»`, "detached stream: eviction did not write a mask").toBe(true);
    expect(deltas(lines, "text-2") === redactSecretsInText(text), "other instance: is not the masking of the whole text").toBe(true);
  });

  it("a stream that gives its place past the limit of open streams masks every kind of secret through the turn's end, and the listener's text is the message", async () => {
    // Changed with its reason (D-20261206-089): the module case used to evict one introducer and could not see a
    // listener. Each kind is cut inside its value. The eviction is confirmed before the stream resumes. The turn's
    // end is checked for a mask and for the accounting, and the listener's text is compared as a boolean. A failure
    // names the case, the cut and a category.
    const failures: string[] = [];
    const note = (name: string, at: number, category: string) => {
      if (failures.length < 5) failures.push(`${name} at ${at}: ${category}`);
    };
    const drain = () => new Promise((resolve) => setTimeout(resolve, 0));
    let count = 0;
    for (const kind of ALL_CASES) {
      count++;
      const { text, valueAt } = messageOf(kind);
      const cut = cutInsideValue(kind, valueAt);
      const prefix = text.slice(0, cut);
      const rest = text.slice(cut);
      const written: string[] = [];
      const seen: string[] = [];
      const bus = new EventBus((_path, data) => { written.push(data); });
      bus.subscribe((got) => { if (got.type === "content.delta" && got.threadId === THREAD && got.itemId === "text-1") seen.push(got.delta); });
      bus.publish(textOf(prefix, "text-1"));
      await drain();
      const before = logged(written).filter((line) => line.type === "content.delta" && line.itemId === "text-1").length;
      for (let other = 0; other < MAX_STREAMS; other++) bus.publish(textOf("hello", `other-${other}`));
      await drain();
      const flooded = logged(written).filter((line) => line.type === "content.delta" && line.itemId === "text-1");
      const eviction = flooded.slice(before);
      const evicted = eviction.length === 1 && /^«redacted \d+ chars»$/.test((eviction[0] as { delta: string }).delta);
      if (!evicted) note(kind.name, cut, "eviction did not write a mask");
      bus.publish(textOf(rest, "text-1"));
      bus.publish(event({ type: "turn.completed", ok: true } as Partial<RuntimeEvent>));
      await bus.flush();
      const log = deltas(logged(written), "text-1");
      if (shown(log, kind.marks) !== undefined) note(kind.name, cut, "shows a secret");
      if (!accountsFor(log, text)) note(kind.name, cut, "drops or moves text");
      if (seen.join("") !== text) note(kind.name, cut, "listener text differs");
      if (seen.some((piece) => piece.includes("«redacted") || piece.includes("••••••"))) note(kind.name, cut, "listener received a mask");
    }
    expect(failures).toEqual([]);
    expect(count).toBe(ALL_CASES.length);
  });
});

describe("what a listener receives", () => {
  // Changed with its reason (D-20261206-089): the cases above either empty the merge window before they look or
  // check the joined text only, so they do not show when each piece arrives. This case locks the timing the bus
  // already had: the first text at once, then texts inside the 50 ms window together, and the pieces put end to
  // end equal the message. It fails if a later text inside that window is handed over on its own.
  it("receives the texts put end to end, unchanged, on the existing timing, including the 50 ms merge window", () => {
    vi.useFakeTimers();
    const bus = new EventBus((_path, _data) => {});
    try {
      const seen: string[] = [];
      bus.subscribe((got) => { if (got.type === "content.delta" && got.itemId === "text-1") seen.push(got.delta); });
      bus.publish(textOf("Hel"));
      expect(seen).toEqual(["Hel"]);
      bus.publish(textOf("lo, "));
      vi.advanceTimersByTime(30);
      bus.publish(textOf("world"));
      expect(seen).toEqual(["Hel"]);
      vi.advanceTimersByTime(20);
      expect(seen).toEqual(["Hel", "lo, world"]);
      expect(seen.join("")).toBe("Hello, world");
    } finally {
      bus.flushPendingText();
      vi.useRealTimers();
    }
  });
});
