import { describe, expect, it, vi } from "vitest";

import { batchSaves, beginSaves, endSaves, flushSaves, SaveStretches, saveSoon } from "./save-batch.ts";

describe("batchSaves", () => {
  it("writes at once outside a batch, and once per file when the outermost batch returns", () => {
    const writes: string[] = [];
    const a = {}, b = {};
    saveSoon(a, () => writes.push("a0"));
    expect(writes).toEqual(["a0"]);
    batchSaves(() => {
      saveSoon(a, () => writes.push("a1"));
      batchSaves(() => saveSoon(b, () => writes.push("b1")));
      saveSoon(a, () => writes.push("a2"));
      expect(writes).toEqual(["a0"]);
    });
    expect(writes).toEqual(["a0", "a2", "b1"]);
  });

  it("writes what was asked for when the batch throws, and a failed write never stops the others", () => {
    const writes: string[] = [];
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => batchSaves(() => {
      saveSoon({}, () => { throw new Error("disk full"); });
      saveSoon({}, () => writes.push("b"));
      throw new Error("listener");
    })).toThrow("listener");
    expect(writes).toEqual(["b"]);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("hands back what the batch returned", () => {
    expect(batchSaves(() => 42)).toBe(42);
  });

  // upstream #4260: a pass that yields opens the batch by hand, one stretch at a time, and writes what it shows first.
  it("opens and closes by hand, writes one owner's save at once when asked, and never closes below zero", () => {
    const writes: string[] = [];
    const a = {}, b = {};
    beginSaves();
    saveSoon(a, () => writes.push("a1"));
    saveSoon(b, () => writes.push("b1"));
    flushSaves(a);
    expect(writes).toEqual(["a1"]);
    flushSaves(a);
    expect(writes).toEqual(["a1"]);
    endSaves();
    expect(writes).toEqual(["a1", "b1"]);
    endSaves();
    saveSoon(a, () => writes.push("a2"));
    expect(writes).toEqual(["a1", "b1", "a2"]);
  });

  it("throws a failed flush to the caller, as a save outside a batch would", () => {
    const owner = {};
    beginSaves();
    try {
      saveSoon(owner, () => { throw new Error("disk full"); });
      expect(() => flushSaves(owner)).toThrow("disk full");
    } finally { endSaves(); }
  });
});

// #5956: the routine scheduler's pass holds its writes to its own boundaries, so a whole group of rows it changed
// rides one rewrite of routines.json instead of one rewrite per change. What the hold may never break is the rule
// the batch was built on: nothing the person can see goes out before a write the file took.
describe("a pass that holds its writes", () => {
  it("keeps its own save for its own boundary, and lands the other owners' as they always did", () => {
    const writes: string[] = [];
    const pass = {}, other = {};
    const stretches = new SaveStretches(pass);
    stretches.hold();
    stretches.begin();
    saveSoon(pass, () => writes.push("pass"));
    saveSoon(other, () => writes.push("other"));
    // Closing a stretch around an await: the other owner lands, the held pass does not.
    stretches.end();
    expect(writes).toEqual(["other"]);
    // Its own boundary then: one write for the group. The pending save it was carrying rides that write, it does
    // not cost a second one (the store's own save builds the same bytes).
    stretches.begin();
    saveSoon(pass, () => writes.push("pass again"));
    stretches.commit(() => writes.push("group"));
    expect(writes).toEqual(["other", "group"]);
    stretches.finish();
    expect(writes).toEqual(["other", "group"]);
  });

  it("publishes a held pass's rows only after the write took them, in the order they were asked", () => {
    const writes: string[] = [];
    const shown: string[] = [];
    const owner = {};
    const stretches = new SaveStretches(owner);
    stretches.hold();
    stretches.begin();
    stretches.show(() => shown.push("first"));
    stretches.show(() => shown.push("second"));
    expect(stretches.queued()).toBe(2);
    expect(shown).toEqual([]);
    expect(writes).toEqual([]);
    stretches.commit(() => writes.push("group"));
    expect(shown).toEqual(["first", "second"]);
    expect(stretches.queued()).toBe(0);
    stretches.finish();
    // Out of the hold, a row goes out as it always did: the save first, the row right after.
    stretches.begin();
    saveSoon(owner, () => writes.push("next"));
    stretches.show(() => shown.push("third"));
    expect(writes).toEqual(["group", "next"]);
    expect(shown).toEqual(["first", "second", "third"]);
    stretches.finish();
  });

  it("publishes none of a group whose write failed, hands the failure to the caller, and still closes the pass", () => {
    const shown: string[] = [];
    const stretches = new SaveStretches({});
    stretches.hold();
    stretches.begin();
    stretches.show(() => shown.push("row"));
    expect(() => stretches.commit(() => { throw new Error("disk full"); })).toThrow("disk full");
    expect(shown).toEqual([]);
    // The pass closes anyway: its rows wait for the next write the file takes, which is what a save whose write
    // failed always meant (the change stays in memory, the next save of the file writes it).
    stretches.finish();
    expect(shown).toEqual(["row"]);
  });
});
