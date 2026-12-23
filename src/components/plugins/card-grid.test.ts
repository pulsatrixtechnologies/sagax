import { describe, expect, it } from "vitest";

import type { PluginItem } from "@/lib/plugins-model";
import { CARD_BOX, CARD_GRID } from "./plugins-style";

describe("the one card grid of Yours and Discover", () => {
  it("stretches the cards of a row to one height with their content centred", () => {
    // a grid item stretches by default; a list item that only wraps a card is `display: contents`, so the card itself is the item
    expect(CARD_GRID).toContain("[&>li:not([data-item-row])]:contents");
    expect(CARD_GRID).not.toMatch(/items-(start|center)/);
    expect(CARD_BOX).toContain("items-center");
    expect(CARD_BOX).not.toContain("items-start");
  });
  // [M-20261211-003, D-20261206-088] the reference's borderless rows are narrower than the old cards (a name,
  // its line and one action): one column below 560px (was 760px)
  it("is one column while a card would be narrower than a typical name needs", () => {
    expect(CARD_GRID).toContain("grid-cols-2");
    expect(CARD_GRID).toContain("*:@max-[560px]:col-span-full");
    // the card inside a transparent list item is the grid item: it follows the same rule
    expect(CARD_GRID).toContain("[&>li:not([data-item-row])>*]:@max-[560px]:col-span-full");
  });
  // a category section wraps each row (and what sits under it) in a `contents` div: the row inside is the grid item,
  // and without its own rule it kept half of a phone's width, its name and line squeezed to nothing
  it("is one column for a row inside a transparent wrapper of a category section too", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { DiscoverView } = await import("./DiscoverView");
    const noop = () => {};
    const item = { key: "featured:linear", kind: "featured", source: "catalog", name: "Linear", description: "Issues", category: "code", installed: false, action: "connect" } as unknown as PluginItem;
    const html = renderToStaticMarkup(createElement(DiscoverView, {
      items: [item], filter: "code", onFilter: noop, type: "any", onType: noop, sourceLabel: (source: string) => source, onOpenItem: noop, renderAction: () => null,
    }));
    expect(html).toMatch(/<div class="contents"><div data-plugin-row="featured:linear"/);
    expect(CARD_GRID).toContain("[&>.contents>*]:min-w-0");
    expect(CARD_GRID).toContain("[&>.contents>*]:@max-[560px]:col-span-full");
  });
});

describe("the Claude Code block on a solo installation", () => {
  it("is a group of the page: the shared heading, its one line under it, nothing drawn as a loose block", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { AccountsView } = await import("./AccountsView");
    const html = renderToStaticMarkup(createElement(AccountsView, { claudeCode: createElement("p", { className: "px-1" }, "Developer settings") }));
    expect(html).toContain("data-plugins-claude-code");
    // [M-20261211-003, D-20261206-088] the reference's group title: 15px regular on the catalog, the grey 14px label on the manage page
    expect(html).toMatch(/<h3 class="[^"]*text-\[15px\][^"]*font-normal[^"]*\[\[data-plugins-manage=installed\]_&amp;\]:text-\[14px\][^"]*">/);
    expect(html).toContain("[&amp;_p]:!px-0");
    expect(html).not.toContain("mb-2 text-[13px] font-semibold");
  });
});
