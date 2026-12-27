// @vitest-environment happy-dom
// #10173: diagrams drawn at once each keep their own settings, and one that
// fails does not stop the next.
import mermaid from "mermaid";
import { expect, it, vi } from "vitest";

const page = { theme: "" };
vi.mock("../styles.css", () => ({}));

it("draws several diagrams at once, each with its own theme", async () => {
  vi.spyOn(mermaid, "initialize").mockImplementation((config) => { page.theme = String(config.theme); });
  // like Mermaid, which reads its settings when the drawing's turn comes
  vi.spyOn(mermaid, "render").mockImplementation(async (_id, code) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (code === "broken") throw new Error("parse");
    return { svg: `${code}:${page.theme}`, diagramType: "flowchart" };
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [] } });
  await import("./diagram-frame.ts");
  const draw = (code: string, theme: string) => window.drawDiagram!(code, code, JSON.stringify({ theme }));
  const drawn = await Promise.allSettled([draw("own", "dark"), draw("broken", "base"), draw("skin", "base")]);
  expect(drawn.map((one) => (one.status === "fulfilled" ? one.value : one.status))).toEqual(["own:dark", "rejected", "skin:base"]);
});

it("says how small the drawing's smallest words are", async () => {
  vi.spyOn(mermaid, "initialize").mockImplementation(() => undefined);
  vi.spyOn(mermaid, "render").mockResolvedValue({ diagramType: "gantt", svg: '<svg id="g" viewBox="0 0 9 9"><text style="font-size: 14px">Plan</text><text style="font-size: 10px"><tspan style="font-size: 9.5px">1 Jan</tspan></text><text style="font-size: 2px"> </text><title style="font-size: 3px">Gantt</title></svg>' });
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [] } });
  await import("./diagram-frame.ts");
  const before = document.body.childElementCount;
  expect(await window.drawDiagram!("g", "gantt", "{}")).toMatch(/^<svg data-text-px="9.5" id="g"/);
  expect(document.body.childElementCount).toBe(before);
});
// three dates 40 px apart, 60 px wide each; the last one is written twice
const TICKS = ["2026-01-05", "2026-01-07", "2026-01-09", "2026-01-09"];
const AXIS = `<svg id="g" viewBox="0 0 960 200"><g class="grid">${TICKS.map((date, at) => `<g class="tick"><text style="font-size: 10px" data-at="${at * 40}">${date}</text></g>`).join("")}</g></svg>`;

it("keeps only the dates of a phone's Gantt axis that neither touch nor repeat", async () => {
  vi.spyOn(mermaid, "initialize").mockImplementation(() => undefined);
  vi.spyOn(mermaid, "render").mockResolvedValue({ diagramType: "gantt", svg: AXIS });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const left = Number(this.getAttribute("data-at") ?? 0);
    return { left, right: left + 60, width: 60, height: 12 } as DOMRect;
  });
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [] } });
  await import("./diagram-frame.ts");
  const shown = (svg: string) => [...new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll(".tick text")].map((text) => text.textContent);
  const phone = await window.drawDiagram!("g", "gantt", JSON.stringify({ gantt: { useWidth: 960 } }));
  expect(shown(phone)).toEqual(["2026-01-05", "", "2026-01-09", ""]);
  expect(phone).toMatch(/^<svg data-text-px="10"/);
  // a wide column keeps Mermaid's own axis
  expect(shown(await window.drawDiagram!("g", "gantt", "{}"))).toEqual(TICKS);
});

it("includes the bottom row when the narrow flowchart extends beyond its viewBox", async () => {
  vi.spyOn(mermaid, "initialize").mockImplementation(() => undefined);
  vi.spyOn(mermaid, "render").mockResolvedValue({ diagramType: "flowchart-v2", svg: '<svg class="flowchart" viewBox="0 0 900 140"><g class="node"/></svg>' });
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: async () => [] } });
  await import("./diagram-frame.ts");
  const bounds = { x: 4, y: 4, width: 892, height: 180 };
  const original = Object.getOwnPropertyDescriptor(SVGSVGElement.prototype, "getBBox");
  Object.defineProperty(SVGSVGElement.prototype, "getBBox", { configurable: true, value: () => bounds });
  try {
    const drawing = await window.drawDiagram!("f", "flowchart TD", JSON.stringify({ htmlLabels: false, flowchart: { diagramPadding: 4 } }));
    expect(drawing).toContain('viewBox="0 0 900 188"');
  } finally {
    if (original) Object.defineProperty(SVGSVGElement.prototype, "getBBox", original);
    else Reflect.deleteProperty(SVGSVGElement.prototype, "getBBox");
  }
});
