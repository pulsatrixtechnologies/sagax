import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ToolActivity } from "./ToolActivity";

describe("Asked by sits on the step row (#6647)", () => {
  it("draws the asker on the same row as the step, and nowhere when nobody asked", () => {
    const marked = renderToStaticMarkup(createElement(ToolActivity, { tool: { name: "Read", ok: true }, askedBy: "Wren" }));
    const row = marked.slice(marked.indexOf("data-step-row"));
    expect(row.indexOf("data-step-label")).toBeGreaterThan(-1);
    expect(row.indexOf("data-step-label")).toBeLessThan(row.indexOf('data-step-asked-by="Wren"'));
    const plain = renderToStaticMarkup(createElement(ToolActivity, { tool: { name: "Read", ok: true } }));
    expect(plain).not.toContain("data-step-asked-by");
  });
});
