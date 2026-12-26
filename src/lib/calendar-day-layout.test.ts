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
    expect(day.overflow[0]!.edge).toBe(true);
    // the marker's room comes from every card it sits beside, not from one of them
    expect([...day.besideEdge].sort()).toEqual(["a", "b"]);
    expect(day.crowded.size).toBe(0);
  });

  it("lets one wait take the free column beside one routine", () => {
    const day = layoutCalendarDay([item("a", "routine", at(13, 0)), item("w", "wait", at(13, 0))], 2);
    expect(ids(day.shown)).toEqual(["a", "w"]);
    expect(day.overflow).toEqual([]);
  });

  it("draws every one of them where there is width", () => {
    const day = layoutCalendarDay([item("a", "routine", at(13, 0)), item("b", "routine", at(13, 0)), item("w", "wait", at(12, 47)), item("c", "wait", at(13, 0))], 4);
    expect(ids(day.shown).sort()).toEqual(["a", "b", "c", "w"]);
    expect(day.overflow).toEqual([]);
  });

  it("adds a wait to the +N a crowded half hour of routines already has", () => {
    const day = layoutCalendarDay([item("a", "routine", at(13, 0)), item("b", "routine", at(13, 0)), item("d", "call", at(13, 0)), item("w", "wait", at(13, 5))], 2);
    expect(ids(day.shown)).toEqual(["a"]);
    expect(day.overflow).toHaveLength(1);
    expect(ids(day.overflow[0]!.items)).toEqual(["b", "d", "w"]);
    expect(day.overflow[0]!.edge).toBe(false);
    expect([...day.crowded]).toEqual(["a"]);
  });

  it("draws one of many waits and lists the rest", () => {
    const day = layoutCalendarDay(["p", "q", "r", "s"].map((id) => item(id, "wait", at(9, 0))), 2);
    expect(ids(day.shown)).toEqual(["p"]);
    expect(ids(day.overflow[0]!.items)).toEqual(["q", "r", "s"]);
  });
});
