import { localeTags } from "@/locales";
import { describe, expect, it } from "vitest";
import {
  clockValue,
  formatTimeOfDay,
  highlightedIndex,
  minutesOfClock,
  minutesOfTime,
  nearestQuarter,
  parseTimeOfDay,
  placeTimeList,
  steppedMinutes,
  timeChoices,
} from "./time-of-day";

describe("parseTimeOfDay", () => {
  it("reads the ways a person types a time", () => {
    expect(parseTimeOfDay("930")).toBe(9 * 60 + 30);
    expect(parseTimeOfDay("9 h 30")).toBe(9 * 60 + 30);
    expect(parseTimeOfDay("9\u00a0h\u00a030")).toBe(9 * 60 + 30);
    expect(parseTimeOfDay("21.30")).toBe(21 * 60 + 30);
    expect(parseTimeOfDay("9h37")).toBe(9 * 60 + 37);
    expect(parseTimeOfDay("midi")).toBe(12 * 60);
    expect(parseTimeOfDay("noon")).toBe(12 * 60);
    expect(parseTimeOfDay("minuit")).toBe(0);
    expect(parseTimeOfDay("midnight")).toBe(0);
    expect(parseTimeOfDay("9pm")).toBe(21 * 60);
    expect(parseTimeOfDay("9:30 AM")).toBe(9 * 60 + 30);
    expect(parseTimeOfDay("930pm")).toBe(21 * 60 + 30);
    expect(parseTimeOfDay("12am")).toBe(0);
    expect(parseTimeOfDay("12pm")).toBe(12 * 60);
    expect(parseTimeOfDay("1415")).toBe(14 * 60 + 15);
    expect(parseTimeOfDay("0930")).toBe(9 * 60 + 30);
    expect(parseTimeOfDay("9h3")).toBe(9 * 60 + 30);
    expect(parseTimeOfDay("9 h")).toBe(9 * 60);
  });

  it("returns null for empty text and undefined for a time that is not one", () => {
    expect(parseTimeOfDay("")).toBeNull();
    expect(parseTimeOfDay("   ")).toBeNull();
    expect(parseTimeOfDay("soon")).toBeUndefined();
    expect(parseTimeOfDay("25")).toBeUndefined();
    expect(parseTimeOfDay("9h60")).toBeUndefined();
  });
});

describe("formatTimeOfDay", () => {
  it("follows the app language, with French dropping a zero minute", () => {
    expect(formatTimeOfDay(9 * 60 + 30, "fr")).toBe("9\u00a0h\u00a030");
    expect(formatTimeOfDay(21 * 60, "fr")).toBe("21\u00a0h");
    expect(formatTimeOfDay(9 * 60 + 30, "en")).toBe("9:30 AM");
    expect(formatTimeOfDay(21 * 60, "en")).toBe("9:00 PM");
    expect(formatTimeOfDay(0, "en")).toBe("12:00 AM");
    expect(formatTimeOfDay(9 * 60 + 30, "de")).not.toBe("9:30 AM");
  });

  it("round-trips every displayed minute in every shipped locale", () => {
    // An editable localized label must survive Enter or blur without changing its time.
    for (const locale of localeTags) {
      for (let minutes = 0; minutes < 24 * 60; minutes++) {
        const label = formatTimeOfDay(minutes, locale);
        expect(parseTimeOfDay(label, locale), `${locale}: ${label}`).toBe(minutes);
      }
    }
    for (const minutes of [0, 9 * 60 + 30, 21 * 60, 21 * 60 + 30]) {
      expect(clockValue(minutes)).toMatch(/^\d{2}:\d{2}$/);
      expect(minutesOfClock(clockValue(minutes))).toBe(minutes);
    }
  });
});

describe("timeChoices", () => {
  it("keeps a time off the quarter and marks the nearest quarter", () => {
    const typed = 9 * 60 + 37;
    const choices = timeChoices(9 * 60 + 30, typed);
    expect(choices).toHaveLength(97);
    const row = choices.find((choice) => choice.typed);
    expect(row?.minutes).toBe(typed);
    expect(choices.find((choice) => choice.nearest)?.minutes).toBe(nearestQuarter(typed));
    expect(highlightedIndex(9 * 60 + 30, typed)).toBe(choices.findIndex((choice) => choice.typed));
  });

  it("opens on the quarter nearest the current time", () => {
    const choices = timeChoices(9 * 60 + 37, null);
    expect(choices).toHaveLength(96);
    expect(choices.some((choice) => choice.typed)).toBe(false);
    expect(highlightedIndex(9 * 60 + 37, null)).toBe(choices.findIndex((choice) => choice.minutes === nearestQuarter(9 * 60 + 37)));
  });
});

describe("steppedMinutes", () => {
  it("steps from min to max and keeps a held time that falls between two steps", () => {
    expect(steppedMinutes(9 * 60, 10 * 60, 30, 9 * 60 + 40)).toEqual([9 * 60, 9 * 60 + 30, 9 * 60 + 40, 10 * 60]);
    expect(steppedMinutes(0, 24 * 60 - 1, 15)).toHaveLength(96);
    expect(minutesOfTime("8:05")).toBe(8 * 60 + 5);
    expect(minutesOfTime("24:00")).toBeUndefined();
    expect(minutesOfClock("8:05")).toBeUndefined();
  });
});

describe("placeTimeList", () => {
  it("opens below the field when there is room, and above it when there is not", () => {
    const box = { left: 40, right: 168, top: 100, bottom: 132, width: 128 };
    const below = placeTimeList(box, { width: 1200, height: 800 }, { count: 4, width: 210, pad: 12, listMax: 232, flipAt: 120 });
    expect(below).toMatchObject({ left: 40, width: 210, top: 136 });
    expect(below.bottom).toBeUndefined();
    const above = placeTimeList({ ...box, top: 760, bottom: 792 }, { width: 1200, height: 800 }, { count: 20, width: 210, pad: 12, listMax: 232, flipAt: 120 });
    expect(above.bottom).toBe(800 - 760 + 4);
    expect(above.top).toBeUndefined();
  });
});
