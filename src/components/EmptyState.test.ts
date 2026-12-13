import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("draws one line illustration, a title, a sentence and one action", () => {
    const onClick = vi.fn();
    const html = renderToStaticMarkup(createElement(EmptyState, {
      art: "inbox",
      title: "Nothing is waiting.",
      action: { label: "See the history", onClick, "data-history": "" },
    }, "When a bot needs you, its request lands here."));
    expect(html).toContain("<svg");
    expect(html).toContain('class="empty-art"');
    expect(html).toContain('class="a"');
    expect(html).toContain("Nothing is waiting.");
    expect(html).toContain("When a bot needs you, its request lands here.");
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain("See the history");
    expect(html).toContain("data-history");
    expect(html).toContain("ui-button");
  });

  it("omits the action when the surface has none", () => {
    const html = renderToStaticMarkup(createElement(EmptyState, { art: "library", title: "The library is empty." }, "Files and apps from this chat show up here."));
    expect(html).not.toContain("<button");
    expect(html).toContain("Files and apps from this chat show up here.");
  });
});