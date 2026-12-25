// The phone drawer menu button and the room it needs (#10001): the button is a
// 36px disc at left-3 top-2.5, so it owns x = 12..48 of the window's top-left
// corner. Every header that shares that corner must reserve past it, and the
// drag region's no-drag twin must cover the whole disc, not a smaller square:
// a twin narrower than the button leaves its rim draggable, so a click on the
// rim moves the window instead of opening the drawer.
//
// Read from the sources, the way the other guard tests read them: the reserve
// is the `pl-N` a header wears below the drawer boundary, and N*4px must clear
// the disc's right edge (12 + 36) with room to spare.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

/** The disc's right edge: left-3 (12px) plus its size (size-9, 36px). */
const DISC_RIGHT = 12 + 36;

describe("the headers that share the drawer button's corner reserve past it (#10001)", () => {
  it("the chat header reserves past the disc below the drawer boundary", () => {
    const source = read("src/components/ChatHeaderBar.tsx");
    const match = /"pl-(\d+) drawer:pl-\d+"/.exec(source);
    expect(match, "ChatHeaderBar wears a `pl-N drawer:pl-N` reserve").not.toBeNull();
    expect(Number(match![1]) * 4).toBeGreaterThanOrEqual(DISC_RIGHT + 2);
  });

  it("the page header reserves past the disc below the drawer boundary", () => {
    const source = read("src/components/PageHeader.tsx");
    const match = /"max-drawer:pl-(\d+)"/.exec(source);
    expect(match, "PageHeader wears a `max-drawer:pl-N` reserve").not.toBeNull();
    expect(Number(match![1]) * 4).toBeGreaterThanOrEqual(DISC_RIGHT + 2);
  });

  it("the new-message header reserves past the disc below the drawer boundary", () => {
    const source = read("src/components/ComposeToPicker.tsx");
    const match = /max-drawer:pl-(\d+)/.exec(source);
    expect(match, "ComposeToPicker wears a `max-drawer:pl-N` reserve").not.toBeNull();
    expect(Number(match![1]) * 4).toBeGreaterThanOrEqual(DISC_RIGHT + 2);
  });

  it("the no-drag twin covers the whole disc, at the same corner", () => {
    const sidebar = read("src/components/AppSidebar.tsx");
    const shell = read("src/App.tsx-parts/ShellLayout.tsx");
    const button = /className=\{cn\(CIRCLE_BUTTON, "([^"]+)"/.exec(sidebar)?.[1] ?? "";
    const twin = /data-drawer-button-no-drag[\s\S]{0,200}?className="([^"]+)"/.exec(shell)?.[1] ?? "";
    expect(sidebar, "the menu button is CIRCLE_BUTTON's 36px disc at left-3 top-2.5").toContain("CIRCLE_BUTTON");
    expect(button).toContain("left-3 top-2.5");
    expect(twin, "the twin sits at the same corner and covers the disc").toContain("left-3 top-2.5");
    expect(twin).toContain("size-9");
  });
});