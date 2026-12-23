// @vitest-environment happy-dom
// The sheet of a diagram, on its own: happy-dom does not read a <style> inside
// an <svg>. The whole drawing is in ChatMarkdown.outside-address.dom.test.ts,
// and in a real browser in scripts/testing/outside-addresses.chrome.test.ts.
import { describe, expect, it } from "vitest";
import { quietSheet, quietSvg } from "./quiet-svg";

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
    // a text that looks like a reference inside the drawing hides nothing after it
    `.x{content:"url('#"; background-image:url(${OUT}); --x:"')"}`,
    `.x{content:"url(#"; background-image:url(${OUT})}`,
    // nor does a text that looks like a comment
    `.x{content:"/*"; background-image:url(${OUT}); --x:"*/"}`,
    `.x{fill:url(#/*); background-image:url(${OUT}); --x:url(#*/)}`,
    `.x{content:'url("data:'; background-image:url(${OUT}); --x:'")'}`,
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

describe("a drawing's attributes", () => {
  it.each([
    `<p style="content:&quot;url('#&quot;; background-image:url(${OUT}); --x:&quot;')&quot;">x</p>`,
    `<img srcset="data:image/png;base64,AAAA 1w, ${OUT} 2000w">`,
    `<img srcset="data:image/png;base64,AAAA 1w,${OUT} 2000w">`,
    `<img srcset="data:image/png;base64,AAAA, ${OUT} 2x">`,
  ])("keep nothing of %s", (markup) => {
    const quiet = quietSvg(markup);
    expect(quiet.svg).not.toContain("example.test");
    expect(quiet.outside).toBe(true);
  });

  it("keep a picture the drawing holds itself", () => {
    const markup = `<img srcset="data:image/png;base64,AAAA 1x, data:image/png;base64,BBBB 2x">`;
    expect(quietSvg(markup)).toEqual({ svg: markup, outside: false });
  });
});
