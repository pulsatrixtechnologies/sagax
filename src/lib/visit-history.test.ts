// #8697: Cmd/Ctrl+[ and ] walk the conversations visited in the window, as
// a browser's back and forward do.
import { describe, expect, it } from "vitest";

import { NO_VISITS, stepVisit, visit } from "./visit-history";

const all = () => true;
const walk = (...ids: string[]) => ids.reduce(visit, NO_VISITS);

describe("visit history", () => {
  it("keeps the conversations in the order they were opened, once in a row", () => {
    expect(walk("a", "b", "b", "c")).toEqual({ entries: ["a", "b", "c"], index: 2 });
    expect(visit(NO_VISITS, "")).toBe(NO_VISITS);
  });

  it("steps back, then forward again, and stops at either end", () => {
    const history = walk("a", "b", "c");
    const back = stepVisit(history, -1, all)!;
    expect(back.id).toBe("b");
    expect(stepVisit(back.history, 1, all)!.id).toBe("c");
    expect(stepVisit(history, 1, all)).toBeNull();
    expect(stepVisit(walk("a"), -1, all)).toBeNull();
    expect(stepVisit(NO_VISITS, -1, all)).toBeNull();
  });

  it("does not record the conversation a step lands on, so forward stays", () => {
    const back = stepVisit(walk("a", "b", "c"), -1, all)!;
    const landed = visit(back.history, back.id);
    expect(landed).toBe(back.history);
    expect(stepVisit(landed, 1, all)!.id).toBe("c");
  });

  it("drops what was ahead when another conversation is opened after a step back", () => {
    const back = stepVisit(walk("a", "b", "c"), -1, all)!;
    expect(visit(back.history, "d")).toEqual({ entries: ["a", "b", "d"], index: 2 });
  });

  it("skips a conversation that is gone, and the one already on screen", () => {
    const history = walk("a", "b", "c");
    expect(stepVisit(history, -1, (id) => id !== "b")!.id).toBe("a");
    expect(stepVisit(walk("a", "b", "a", "b"), -1, (id) => id !== "a")).toBeNull();
  });

  it("keeps the last hundred", () => {
    const history = walk(...Array.from({ length: 130 }, (_, n) => `c${n}`));
    expect(history.entries).toHaveLength(100);
    expect(history.entries.at(-1)).toBe("c129");
    expect(history.index).toBe(99);
  });
});
