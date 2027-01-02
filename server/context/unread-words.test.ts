import { describe, expect, it } from "vitest";

import type { RuntimeEvent } from "../contracts.ts";
import { renderUnseen } from "./delta-context.ts";
import { UnreadWords } from "./unread-words.ts";

const event = (type: string, turnId: string, extra: Record<string, unknown> = {}) =>
  ({ type, threadId: "t", turnId, providerInstanceId: "grok", ...extra }) as unknown as RuntimeEvent;
const unread = (words: UnreadWords) => Object.fromEntries(words.of("t"));

describe("UnreadWords", () => {
  it("keeps the words of a turn cut during setup until a turn that carries them acts", () => {
    const words = new UnreadWords();
    words.begin("t", "c1", "grok", ["a"]);
    words.abandon("t", "c1");
    expect(unread(words)).toEqual({ a: false });
    // the turn that carries them is cut too: both wait
    words.begin("t", "c2", "grok", ["b"]);
    words.carry("t", "c2", ["a"]);
    words.abandon("t", "c2");
    expect(unread(words)).toEqual({ a: false, b: false });
    words.begin("t", "c3", "grok", ["c"]);
    words.carry("t", "c3", ["a", "b"]);
    words.dispatching("t", "c3");
    words.bindTurn("t", "c3", "turn3");
    words.onEvent(event("content.delta", "turn3"), true);
    words.onEvent(event("turn.completed", "turn3", { ok: true }), true);
    expect(unread(words)).toEqual({});
  });

  it("says the session may hold the words once they went to the engine", () => {
    const words = new UnreadWords();
    words.begin("t", "c1", "grok", ["a"]);
    words.dispatching("t", "c1");
    words.bindTurn("t", "c1", "turn1");
    words.cutByServer("t");
    words.onEvent(event("turn.completed", "turn1", { ok: false }), false);
    expect(unread(words)).toEqual({ a: true });
    expect(renderUnseen([{ id: "a", role: "user", text: "make it UTF-8", cut: true }]).block).toContain("you may already have it");
  });

  it("offers nothing of a turn its engine failed by itself: the session owns what it was sent", () => {
    const words = new UnreadWords();
    words.begin("t", "c1", "grok", ["a"]);
    words.dispatching("t", "c1");
    words.bindTurn("t", "c1", "turn1");
    words.onEvent(event("turn.completed", "turn1", { ok: false, stopReason: "error" }), false);
    expect(unread(words)).toEqual({});
  });

  it("offers the words of a turn that ended before its prompt went out, as never seen (#11653)", () => {
    const words = new UnreadWords();
    const opening = (claim: string, id: string) => {
      words.begin("t", claim, "grok", [id]);
      words.dispatching("t", claim);
      words.bindTurn("t", claim, `turn-${claim}`);
    };
    const unsent = { ok: false, stopReason: "rpc_error", promptUnsent: true };
    opening("c1", "a");
    words.onEvent(event("turn.completed", "turn-c1", unsent), false);
    expect(unread(words)).toEqual({ a: false });
    // cut by the server while the engine opened its session: same
    opening("c2", "b");
    words.cutByServer("t");
    words.onEvent(event("turn.completed", "turn-c2", unsent), false);
    expect(unread(words)).toEqual({ a: false, b: false });
    // the person's own Stop still withdraws them
    opening("c3", "c");
    words.stoppedByPerson("t");
    words.onEvent(event("turn.completed", "turn-c3", unsent), false);
    expect(unread(words)).toEqual({});
    // sendTurn refused: the one who knows says whether the prompt went out
    opening("c4", "d");
    words.abandon("t", "c4", true);
    opening("c5", "e");
    words.abandon("t", "c5");
    expect(unread(words)).toEqual({ d: false });
  });

  it("withdraws everything unread when the person stops, even before the turn carries it", () => {
    const words = new UnreadWords();
    words.begin("t", "c1", "grok", ["a"]);
    words.abandon("t", "c1");
    words.begin("t", "c2", "grok", ["b"]);
    words.stoppedByPerson("t");
    // Stop frees the conversation at once: the next message can start first
    words.begin("t", "c3", "grok", ["c"]);
    words.abandon("t", "c2");
    expect(unread(words)).toEqual({});
    words.abandon("t", "c3");
    expect(unread(words)).toEqual({ c: false });
  });

  it("ignores a late end of a replaced turn and the events of another turn or engine", () => {
    const words = new UnreadWords();
    words.begin("t", "c1", "grok", ["a"]);
    words.begin("t", "c2", "grok", ["b"]);
    words.abandon("t", "c1");
    words.dispatching("t", "c2");
    words.bindTurn("t", "c2", "turn2");
    words.cutByServer("t");
    words.onEvent(event("content.delta", "turn1"), true);
    words.onEvent(event("content.delta", "turn2", { providerInstanceId: "pi" }), true);
    words.onEvent(event("turn.completed", "turn2", { ok: false }), false);
    expect(unread(words)).toEqual({ b: true });
    words.forget("t");
    expect(unread(words)).toEqual({});
  });

  it("counts nothing of a turn answered without its engine, unless the engine runs it after all", () => {
    const words = new UnreadWords();
    words.begin("t", "c1", "grok", ["a"]);
    words.withhold("t");
    words.onEvent(event("turn.completed", "turn1", { ok: true }), true);
    expect(unread(words)).toEqual({});
    words.begin("t", "c2", "grok", ["b"]);
    words.dispatching("t", "c2");
    words.cutByServer("t");
    words.withhold("t")("turn2");
    words.onEvent(event("turn.completed", "turn2", { ok: false }), false);
    expect(unread(words)).toEqual({ b: true });
  });
});

it("reports dispatch only for the current claim and thread", () => {
  const words = new UnreadWords();
  words.begin("t", "current", "grok", ["a"]);
  words.dispatching("t", "old");
  expect(words.dispatched("t")).toBe(false);
  words.dispatching("t", "current");
  expect(words.dispatched("t")).toBe(true);
  expect(words.dispatched("other")).toBe(false);
  words.abandon("t", "current");
  expect(words.dispatched("t")).toBe(false);
});
