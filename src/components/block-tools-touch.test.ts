// #10175: the code and table tools a layout reveals on hover stay in their row
// on a touch screen, which has no hover to reveal them with.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("code and table tools are within reach (#10175)", () => {
  it("hides the revealed tools only where a mouse can reveal them", () => {
    const css = readFileSync(join(__dirname, "..", "styles.css"), "utf8");
    const block = css.split("[data-reveal-tools] {")[1]!.split('[data-reveal-tools="table"] {')[0]!;
    const media = "@media (hover: hover) and (pointer: fine) {";
    expect(block).toContain(media);
    // nothing takes the pointer away or fades a tool outside that query
    const outside = block.slice(0, block.indexOf(media));
    expect(outside).not.toContain("pointer-events: none");
    expect(outside).not.toContain("opacity: 0");
    expect(block.slice(block.indexOf(media))).toContain("pointer-events: none");
  });

});
