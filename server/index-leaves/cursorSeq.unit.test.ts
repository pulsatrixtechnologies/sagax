import { describe, expect, it, vi } from "vitest";

import { createCursorSeq } from "./cursorSeq.ts";

// Unit tests for the stream-cursor leaf: only the `stream:seq` parsing rules.
// The leaf is pure: it reads STREAM_ID from the host it is given and returns
// the sequence number for that stream or null.
describe("createCursorSeq stream cursor parsing", () => {
  const build = (streamId: string | undefined = "s1") => {
    const getHost = vi.fn(() => ({ STREAM_ID: streamId }));
    return { getHost, cursorSeq: createCursorSeq(getHost) };
  };

  it("reads the sequence number from a matching stream value", () => {
    const { getHost, cursorSeq } = build("s1");
    expect(cursorSeq("s1:42")).toBe(42);
    expect(getHost).toHaveBeenCalled();
  });

  it("takes the first element when the query gave an array", () => {
    const { cursorSeq } = build("s1");
    expect(cursorSeq(["s1:7", "s1:9"])).toBe(7);
  });

  it("returns null for an absent or empty value", () => {
    const { cursorSeq } = build("s1");
    expect(cursorSeq(undefined)).toBeNull();
    expect(cursorSeq("")).toBeNull();
  });

  it("returns null for a value naming another stream", () => {
    const { cursorSeq } = build("s1");
    expect(cursorSeq("s2:5")).toBeNull();
  });

  it("returns null for a sequence that is not a non-negative safe integer", () => {
    const { cursorSeq } = build("s1");
    expect(cursorSeq("s1:-1")).toBeNull();
    expect(cursorSeq("s1:1.5")).toBeNull();
    expect(cursorSeq("s1:abc")).toBeNull();
    expect(cursorSeq("s1:9007199254740993")).toBeNull();
  });

  it("accepts zero as a valid sequence", () => {
    const { cursorSeq } = build("s1");
    expect(cursorSeq("s1:0")).toBe(0);
  });
});