import { afterEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { sidebarRowDate } from "./sidebar-row-date";

const now = new Date(2026, 11, 20, 15, 0).getTime();
const at = (year: number, month: number, day: number) => new Date(year, month, day, 9, 5).getTime();

afterEach(() => setLocale("en"));

describe("a sidebar row's date", () => {
  it("is the time today, then yesterday, then the day, with the year once it differs", () => {
    setLocale("en");
    expect(sidebarRowDate(at(2026, 11, 20), now)).toMatch(/9:05/);
    expect(sidebarRowDate(at(2026, 11, 19), now)).toBe("Yesterday");
    expect(sidebarRowDate(at(2026, 11, 2), now)).toBe("Dec 2");
    expect(sidebarRowDate(at(2025, 4, 2), now)).toBe("May 2, 2025");
  });

  it("speaks the person's language", () => {
    setLocale("fr");
    expect(sidebarRowDate(at(2026, 11, 19), now)).toBe("Hier");
  });
});
