// Leaving a mode posts the page's place back. The preview frame scrolls
// only when that message comes from the app window (D-20261210-029).
import { describe, expect, it } from "vitest";

import { PAGE_SCROLL_MAX, PAGE_SCROLL_MESSAGE } from "../../shared/published-pages.ts";
import { keepScrollSource } from "./published-pages-render.ts";

describe("keepScrollSource", () => {
  it("scrolls to a place the app posts, and ignores every other message", () => {
    const source = keepScrollSource(640);
    expect(source).toContain("var y=640");
    expect(source).toContain(`"${PAGE_SCROLL_MESSAGE}"`);
    expect(source).toContain("e.source!==window.top");
    expect(source).toContain("window===window.top");
    expect(source).toContain("window.scrollTo(0,y)");
    expect(source).toContain(String(PAGE_SCROLL_MAX));
    expect(source).toContain("!Number.isSafeInteger(d.y)");
  });

  it("still starts at the place the server checked", () => {
    expect(keepScrollSource(0)).toContain("var y=0");
    expect(keepScrollSource(-4)).toContain("var y=0");
    expect(keepScrollSource(PAGE_SCROLL_MAX + 1)).toContain("var y=0");
  });
});
