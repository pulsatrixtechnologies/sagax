// #8696: a search goes on into older messages, a page at a time.
import { describe, expect, it } from "vitest";
import { appendOlderHits, type SearchHit } from "./search-hit";

const hit = (id: string, at: number): SearchHit => ({
  botId: "b", name: "Scout", threadId: "t", messageId: id, role: "user", kind: "text", at,
  snippet: "hello", matchStart: 0, matchLength: 5, onActivePath: true,
});

describe("appendOlderHits", () => {
  it("adds the older page under the rows shown, without the row the page started from", () => {
    const next = appendOlderHits([hit("m9", 9), hit("m8", 8)], { hits: [hit("m8", 8), hit("m7", 7), hit("m6", 6)], older: 6 }, 8);
    expect(next.hits.map((row) => row.messageId)).toEqual(["m9", "m8", "m7", "m6"]);
    expect(next.older).toBe(6);
  });

  it("says nothing older is left once the server stops naming a next page", () => {
    const next = appendOlderHits([hit("m8", 8)], { hits: [hit("m8", 8), hit("m7", 7)] }, 8);
    expect(next.hits.map((row) => row.messageId)).toEqual(["m8", "m7"]);
    expect(next.older).toBeUndefined();
  });

  it("steps one instant back when a whole page repeats rows shown at the same instant", () => {
    const shown = [hit("a", 5), hit("b", 5)];
    const next = appendOlderHits(shown, { hits: [hit("a", 5), hit("b", 5)], older: 5 }, 5);
    expect(next.hits).toHaveLength(2);
    expect(next.older).toBe(4);
  });

  it("keeps the rows shown when the page is empty", () => {
    expect(appendOlderHits([hit("m8", 8)], {}, 8)).toEqual({ hits: [hit("m8", 8)], older: undefined });
  });
});
