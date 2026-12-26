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
