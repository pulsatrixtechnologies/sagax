import { describe, expect, it } from "vitest";

import { diagramIsSaveable } from "./diagram-save.ts";

const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>';
const code = "flowchart LR\n  Lamp-->Harbor";

describe("save a rendered diagram as a vector file", () => {
  it("saves the drawing when it still matches the source", () => {
    expect(diagramIsSaveable(svg, code, code)).toBe(true);
  });

  it("refuses a diagram that has not rendered and a drawing of an older source", () => {
    expect(diagramIsSaveable(null, null, code)).toBe(false);
    expect(diagramIsSaveable("", code, code)).toBe(false);
    expect(diagramIsSaveable(svg, null, code)).toBe(false);
    expect(diagramIsSaveable(svg, "flowchart LR\n  Lamp-->Pier", code)).toBe(false);
  });
});
