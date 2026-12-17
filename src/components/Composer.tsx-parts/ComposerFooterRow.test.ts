// #8107: a long message wrapped in a narrow column beside the right-side
// controls, so the box wasted its width and the text wrapped early. The
// controls move to a footer row: the field keeps the full width at every box
// width, the + stays bottom-left and the action bar sits bottom-right.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) => readFileSync(join(import.meta.dirname, name), "utf8");
/** The tokens of a className string that are not prefixed by a container query. */
const plainTokens = (className: string) =>
  className.split(/\s+/).filter((token) => token && !token.includes("/"));

describe("the composer's footer row (#8107)", () => {
  it("the text field takes the full width of the box at every box width", () => {
    const editor = read("ComposerEditor.tsx");
    // the field sits in its own positioning div, the row's flex child
    // (M-20261216-012), so the row classes are read from the div's className
    const wrapper = editor.match(/<div className="([^"]*)">\s*<ComposerDraftField/)?.[1] ?? "";
    // order-first and full width, said plainly: no container-width prefix
    expect(plainTokens(wrapper)).toEqual(expect.arrayContaining(["order-first", "basis-full"]));
  });

  it("the row wraps, so the controls sit below the field in a footer", () => {
    const editor = read("ComposerEditor.tsx");
    const row = editor.match(/data-composer-row className="([^"]*)"/)?.[1] ?? "";
    expect(plainTokens(row)).toContain("flex-wrap");
  });

  it("the action bar sits at the end of the footer row at every box width", () => {
    const bar = read("ComposerActionBar.tsx");
    const cls = bar.match(/data-composer-actions className="([^"]*)"/)?.[1] ?? "";
    expect(plainTokens(cls)).toContain("ml-auto");
  });
});