// @vitest-environment happy-dom
// #10754: the drawing page says how small a drawing's smallest words are, so a
// phone can draw them 11 px or more.
import mermaid from "mermaid";
import { expect, it, vi } from "vitest";

vi.mock("../styles.css", () => ({}));

it("says how small the drawing's smallest words are", async () => {
  vi.spyOn(mermaid, "initialize").mockImplementation(() => undefined);
  vi.spyOn(mermaid, "render").mockResolvedValue({ diagramType: "gantt", svg: '<svg id="g" viewBox="0 0 9 9"><text style="font-size: 14px">Plan</text><text style="font-size: 10px"><tspan style="font-size: 9.5px">1 Jan</tspan></text><text style="font-size: 2px"> </text><title style="font-size: 3px">Gantt</title></svg>' });
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [] } });
  await import("./diagram-frame.ts");
  const before = document.body.childElementCount;
  expect(await window.drawDiagram!("g", "gantt", "{}")).toMatch(/^<svg data-text-px="9.5" id="g"/);
  expect(document.body.childElementCount).toBe(before);
});
