import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MemoryLeanRefs } from "./MemoryLeanRefs";

describe("MemoryLeanRefs", () => {
  it("draws one chip per record, the name and the first fact, with no heading", () => {
    const html = renderToStaticMarkup(createElement(MemoryLeanRefs, { entries: [
      { id: "people/ada-example", title: "Ada Example", facts: [{ mark: "a1b2", date: "2026-12-02", text: "Approves purchases" }] },
      { id: "companies/acme-furniture", title: "Acme Furniture", facts: [{ mark: "c3d4", date: "2026-11-28", text: "Renewal" }] },
      { id: "projects/empty", title: "Empty", facts: [] },
    ] }));
    expect(html).toContain("Ada Example");
    expect(html).toContain("Acme Furniture");
    expect(html).toContain('data-record-id="people/ada-example"');
    expect(html).toContain('data-fact-mark="a1b2"');
    expect(html).toContain('data-record-id="companies/acme-furniture"');
    expect(html).toContain('data-fact-mark="c3d4"');
    expect(html).not.toContain("Empty");
    expect(html).not.toContain("What I already knew");
    // a screen reader hears what the names are: one named group, as the chips beside it
    expect(html).toMatch(/<div role="group" aria-label="[^"]+"/);
    expect(html).not.toContain("Approves purchases");
  });
});
