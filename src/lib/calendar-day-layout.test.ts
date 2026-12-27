// #9814: a wait never costs a routine or a call its place on the calendar.
import { describe, expect, it } from "vitest";
import { layoutCalendarDay } from "./calendar-day-layout";

const at = (hour: number, minute: number) => new Date(2026, 9, 19, hour, minute).getTime();
const item = (id: string, kind: "routine" | "call" | "wait", time: number) => ({ id, kind, at: time, durationMinutes: 30 });
const ids = (list: { id: string }[]) => list.map((entry) => entry.id);

describe("layoutCalendarDay", () => {
  it("keeps two routines side by side and lists the waits around them in one +N", () => {
    const day = layoutCalendarDay([item("a", "routine", at(13, 0)), item("b", "routine", at(13, 0)), item("w", "wait", at(12, 47)), item("c", "wait", at(13, 0))], 2);
    expect(ids(day.shown)).toEqual(["a", "b"]);
    expect(day.layouts.get("a")!.columns).toBe(2);
    expect(day.overflow).toHaveLength(1);
    expect(ids(day.overflow[0]!.items)).toEqual(["w", "c"]);
    expect(day.overflow[0]!.own).toBe(true);
    // its row stands under the routines, so it takes none of their width
    expect(day.overflow[0]!.top).toBe(at(13, 30));
    expect(day.crowded.size).toBe(0);
  });

  it.each([1, 2, 4])("never splits a column with a routine, whatever the %i column room", (maxColumns) => {
    const day = layoutCalendarDay([item("a", "routine", at(13, 0)), item("b", "call", at(13, 0)), item("w", "wait", at(13, 0))], maxColumns);
    expect(ids(day.shown)).toEqual(["a", "b"]);
    expect(day.layouts.get("a")!.columns).toBe(2);
    expect(ids(day.overflow[0]!.items)).toEqual(["w"]);
    expect(day.overflow[0]!.top).toBe(at(13, 30));
  });

  it("puts waits side by side only among themselves, where there is width", () => {
    const day = layoutCalendarDay([item("w", "wait", at(9, 0)), item("c", "wait", at(9, 0))], 2);
    expect(ids(day.shown)).toEqual(["c", "w"]);
    expect(day.overflow).toEqual([]);
  });

  it("adds a wait to the +N a crowded half hour of routines already has", () => {
    const day = layoutCalendarDay([item("a", "routine", at(13, 0)), item("b", "routine", at(13, 0)), item("d", "call", at(13, 0)), item("w", "wait", at(13, 5))], 2);
    expect(ids(day.shown)).toEqual(["a"]);
    expect(day.overflow).toHaveLength(1);
    expect(ids(day.overflow[0]!.items)).toEqual(["b", "d", "w"]);
    expect(day.overflow[0]!.own).toBe(false);
    expect([...day.crowded]).toEqual(["a"]);
  });

  it("keeps a late wait beside its due time instead of wrapping over the midnight call", () => {
    const day = layoutCalendarDay([
      item("early", "call", at(0, 0)), item("late", "routine", at(23, 30)), item("w", "wait", at(23, 30)),
    ], 1);
    expect(day.overflow[0]!.at).toBe(at(23, 30));
    expect(day.overflow[0]!.top).toBe(at(23, 0));
  });

  it("draws one of many waits and lists the rest", () => {
    const day = layoutCalendarDay(["p", "q", "r", "s"].map((id) => item(id, "wait", at(9, 0))), 1);
    expect(ids(day.shown)).toEqual(["p"]);
    expect(ids(day.overflow[0]!.items)).toEqual(["q", "r", "s"]);
  });
});
