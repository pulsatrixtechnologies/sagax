// #6173: unit tests for the terminalAnswerExtras leaf. The leaf reads two
// fields off a request body and hands them back, filtered: a destination pick
// from the host parser, and a terminal size only when both of its numbers are
// whole and inside their bounds. These tests build a stub host with vi.fn(),
// call the leaf, and check what it returned and what it called.
import { describe, expect, it, vi } from "vitest";

import { createTerminalAnswerExtras } from "./terminalAnswerExtras.ts";

type Extras = (body: Record<string, unknown>) => Record<string, unknown>;

function world(pickResult: unknown = undefined): { extras: Extras; getHost: () => Record<string, any>; parsePick: ReturnType<typeof vi.fn> } {
  const parsePick = vi.fn(() => pickResult);
  const host: Record<string, any> = { parseTerminalDestinationPick: parsePick };
  const getHost = vi.fn(() => host);
  return { extras: createTerminalAnswerExtras(getHost) as Extras, getHost, parsePick };
}

describe("terminalAnswerExtras", () => {
  it("returns an empty answer when there is no pick and no terminal size", () => {
    const { extras, parsePick } = world(undefined);
    const body = { terminalDestination: undefined, terminalSize: undefined };
    expect(extras(body)).toEqual({});
    expect(parsePick).toHaveBeenCalledTimes(1);
    expect(parsePick).toHaveBeenCalledWith(undefined);
  });

  it("keeps the host's pick and nothing else when the body has no terminal size", () => {
    const pick = { kind: "room", id: "room-1" };
    const { extras, parsePick } = world(pick);
    expect(extras({ terminalDestination: { roomId: "room-1" } })).toEqual({ pick });
    expect(parsePick).toHaveBeenCalledWith({ roomId: "room-1" });
  });

  it("passes body.terminalDestination to parseTerminalDestinationPick", () => {
    const destination = { threadId: "thread-9", place: "computer" };
    const { extras, parsePick } = world({ kind: "computer" });
    extras({ terminalDestination: destination, terminalSize: { cols: 80, rows: 24 } });
    expect(parsePick).toHaveBeenCalledWith(destination);
    expect(parsePick).toHaveBeenCalledTimes(1);
  });

  it("returns the host's pick together with a valid terminal size", () => {
    const pick = { kind: "place", id: "place-3" };
    const { extras } = world(pick);
    expect(extras({ terminalDestination: "whatever", terminalSize: { cols: 80, rows: 24 } })).toEqual({
      pick,
      cols: 80,
      rows: 24,
    });
  });

  it("returns cols and rows for a terminal size with no destination", () => {
    const { extras } = world(undefined);
    expect(extras({ terminalSize: { cols: 80, rows: 24 } })).toEqual({ cols: 80, rows: 24 });
  });

  it.each([2, 1000])("accepts cols %i at the bound", (cols) => {
    const { extras } = world(undefined);
    expect(extras({ terminalSize: { cols, rows: 24 } })).toEqual({ cols, rows: 24 });
  });

  it.each([1, 500])("accepts rows %i at the bound", (rows) => {
    const { extras } = world(undefined);
    expect(extras({ terminalSize: { cols: 80, rows } })).toEqual({ cols: 80, rows });
  });

  it.each([
    ["cols 1, below the bound", { cols: 1, rows: 24 }],
    ["cols 1001, above the bound", { cols: 1001, rows: 24 }],
    ["rows 0, below the bound", { cols: 80, rows: 0 }],
    ["rows 501, above the bound", { cols: 80, rows: 501 }],
  ])("drops the size entirely for %s", (_label, size) => {
    const { extras } = world(undefined);
    expect(extras({ terminalSize: size })).toEqual({});
  });

  it.each([
    ["fractional cols", { cols: 1.5, rows: 24 }],
    ["fractional rows", { cols: 80, rows: 24.5 }],
    ["non-numeric cols", { cols: "wide", rows: 24 }],
    ["non-numeric rows", { cols: 80, rows: "tall" }],
    ["missing cols", { rows: 24 }],
    ["missing rows", { cols: 80 }],
    ["null cols", { cols: null, rows: 24 }],
    ["null rows", { cols: 80, rows: null }],
  ])("omits both cols and rows for %s, keeping the pick", (_label, size) => {
    const pick = { kind: "room", id: "room-2" };
    const { extras } = world(pick);
    const answer = extras({ terminalDestination: "whatever", terminalSize: size });
    expect(answer).toEqual({ pick });
    expect(answer).not.toHaveProperty("cols");
    expect(answer).not.toHaveProperty("rows");
  });

  it.each([
    ["a number", 80],
    ["a string", "80x24"],
    ["an array", [80, 24]],
    ["a boolean", true],
  ])("ignores a terminal size that is %s, keeping the pick", (_label, size) => {
    const pick = { kind: "room", id: "room-3" };
    const { extras } = world(pick);
    const answer = extras({ terminalDestination: "whatever", terminalSize: size });
    expect(answer).toEqual({ pick });
    expect(answer).not.toHaveProperty("cols");
    expect(answer).not.toHaveProperty("rows");
  });
});

// Defect found, not repaired
//
// The leaf keeps a numeric string size, where every other non-whole or
// non-number value is dropped. Smallest counterexample:
//   extras({ terminalSize: { cols: "80", rows: "24" } })
// returns { cols: 80, rows: 24 }, because Number("80") is a whole number.
// Left unfixed so a reviewer decides: either the rule is "the numbers are
// whole and in bounds" (a numeric string then passes, as it does) or it is
// "the size holds numbers" (then this should be dropped, and the case above
// would move into the it.fails list).