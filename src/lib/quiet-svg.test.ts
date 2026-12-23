// The sheet of a diagram, on its own: happy-dom does not read a <style> inside
// an <svg>. The whole drawing is in ChatMarkdown.outside-address.dom.test.ts,
// and in a real browser in scripts/testing/outside-addresses.chrome.test.ts.
import { describe, expect, it } from "vitest";
import { quietSheet } from "./quiet-svg";

const OUT = "https://pictures.example.test/note.png";

describe("a diagram's sheet", () => {
  it.each([
    `.x{background:url("${OUT}")}`,
    `.x{background:url(${OUT})}`,
    `.x{background:\\75 rl(${OUT})}`,
    `.x{background:u\\72l(//pictures.example.test/note.png)}`,
    `.x{background:url(/**/"${OUT}")}`,
    `.x{background:image-set("${OUT}" 1x)}`,
    `@import "${OUT}";`,
    `@\\69mport url(${OUT});`,
    `@font-face{font-family:q;src:url("${OUT}")}`,
    `.x{--a:url(${OUT});background:var(--a)}`,
    `.x{background:url(/api/health)}`,
    `.x{content:"\\5c 75rl(";background:url(${OUT}`,
  ])("keeps nothing of %s", (rule) => {
    const kept = quietSheet(`${rule} .node{fill:#eee}`);
    expect(kept).not.toMatch(/example\.test|api\/health/);
  });

  it("keeps the other rules of the sheet", () => {
    expect(quietSheet(`.node{fill:#eee}.x{color:red;background:url("${OUT}")}.edge{stroke:#333}`))
      .toBe(".node{fill:#eee}.x{color:red;}.edge{stroke:#333}");
  });

  it("changes nothing in a sheet that stays inside", () => {
    const sheet = `#d .node{fill:url(#g);filter:url("#f")}.i{background:url("data:image/png;base64,AA//")}/* https://docs.example.test */`;
    expect(quietSheet(sheet)).toBe(sheet);
  });
});
