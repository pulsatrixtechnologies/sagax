import { describe, expect, it } from "vitest";
import { noteGroupTurn, turnsSince } from "./room-round-turns.ts";

describe("room round turns", () => {
  it("counts turns per bot since a snapshot, so a repeat mention is answered once per reply", () => {
    const spoken = new Set<string>();
    noteGroupTurn(spoken, "atlas");
    noteGroupTurn(spoken, "juniper");
    const since = turnsSince(spoken);
    expect(since("atlas")).toBe(0);
    noteGroupTurn(spoken, "atlas");
    expect(since("atlas")).toBe(1);
    expect(since("juniper")).toBe(0);
    expect(spoken.has("atlas")).toBe(true);
  });
});
