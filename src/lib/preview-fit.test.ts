import { describe, expect, it } from "vitest";

import { fitPreview } from "./preview-fit";

// one unit per character; the columns are what the preview line holds at each window width
const measure = (text: string) => Array.from(text).length;
const COLUMNS = [["1440", 72], ["500", 48], ["390", 32]] as const;
const LONG = "the team finished the accessibility review and then scheduled the whole release for ";
const TRAIL = " milestone which the whole team agreed to move until after the accessibility review";

const fit = (prefix: string, term: string, suffix: string, width: number) => {
  const out = fitPreview(prefix, term, suffix, width, measure);
  return { ...out, line: out.before + out.match + out.after };
};

/** What the rule promises for any snippet. */
function check(prefix: string, term: string, suffix: string, width: number) {
  const out = fit(prefix, term, suffix, width);
  expect(out.match).toBe(term);
  if (!out.wrap) expect(measure(out.line)).toBeLessThanOrEqual(width);
  const sides = [[prefix, out.before, true], [suffix, out.after, false]] as const;
  for (const [full, shown, start] of sides) {
    if (shown === full) continue;
    // cut: an ellipsis on that side, on the far end, between two words
    const kept = start ? shown.slice(1) : shown.slice(0, -1);
    expect(start ? shown[0] : shown.at(-1)).toBe("…");
    expect(start ? full.endsWith(kept) : full.startsWith(kept)).toBe(true);
    const beyond = start ? full.slice(0, full.length - kept.length) : full.slice(kept.length);
    if (kept.trim()) {
      expect(start ? /[\s.,;:!?…)\]}»\-–—·|/]$/u : /^[\s.,;:!?…([{«\-–—·|/$&+=]/u).toSatisfy((edge: RegExp) => edge.test(beyond));
      expect(kept.trim()).not.toMatch(start ? /^[.,;:!?)-]/u : /[.,;:(-]$/u);
    }
  }
  return out;
}

describe.each(COLUMNS)("search preview at %s", (_window, width) => {
  it("short before, long after: the start is whole and the end takes the rest", () => {
    const out = check("On ", "zephyr", TRAIL, width);
    expect(out.before).toBe("On ");
    expect(out.after.endsWith("…")).toBe(true);
    expect(measure(out.line)).toBeGreaterThan(width - 14);
  });

  it("long before, short after: the end is whole and the start takes the rest", () => {
    const out = check(LONG, "zephyr", " day.", width);
    expect(out.after).toBe(" day.");
    expect(out.before.startsWith("…")).toBe(true);
    expect(measure(out.line)).toBeGreaterThan(width - 14);
  });

  it("both short: nothing is cut", () => {
    const out = check("The ", "zephyr", " is due?", width);
    expect(out).toMatchObject({ before: "The ", after: " is due?", wrap: false });
  });

  it("both long: the room is shared", () => {
    const out = check(LONG, "zephyr", TRAIL, width);
    expect(out.before.startsWith("…")).toBe(true);
    expect(out.after.endsWith("…")).toBe(true);
    expect(Math.abs(measure(out.before) - measure(out.after))).toBeLessThan(14);
  });

  it("term at the very start: no ellipsis before it", () => {
    expect(check("", "zephyr", TRAIL, width).before).toBe("");
  });

  it("term at the very end: no ellipsis after it", () => {
    expect(check(LONG, "zephyr", "", width).after).toBe("");
  });

  it("term wider than the line: it wraps, whole", () => {
    const term = "zephyr".repeat(16);
    expect(check("see ", term, " now", width)).toMatchObject({ before: "…", match: term, after: "…", wrap: true });
    expect(check(LONG, term, TRAIL, width)).toMatchObject({ before: "…", after: "…", wrap: true });
  });

  it("several occurrences: the first is marked and the others are plain context", () => {
    const out = check("", "zephyr", " first, then zephyr again, and a third zephyr before the very end of it: zephyr", width);
    expect(out.before).toBe("");
    expect(out.after.startsWith(" first, then")).toBe(true);
  });

  it("punctuation glued to the term stays with it", () => {
    expect(check(LONG + "(", "zephyr", "?): " + TRAIL, width).line).toContain("(zephyr?):");
    expect(check("On ", "zephyr", "?", width).line).toBe("On zephyr?");
  });
});

describe("search preview cuts", () => {
  it("leaves no stray punctuation beside an ellipsis", () => {
    expect(fit("12/18 - ", "zephyr", ": paid, then closed", 16).line).toBe("… zephyr: paid…");
  });

  it("keeps the rest of a matched word", () => {
    expect(fit(LONG, "zeph", "yr" + TRAIL, 30).line).toContain("zephyr");
  });

  it("shows part of an address too long to fit, not an empty side", () => {
    const out = fit("https://example.invalid/releases/notes/december ", "zephyr", "", 30);
    expect(out.before).toMatch(/^….+\/notes\/december $/);
    expect(measure(out.line)).toBe(30);
  });

  it("cuts an ordinary word out whole", () => {
    expect(fit("administration of ", "zephyr", "", 16).line).toBe("…of zephyr");
  });
});
