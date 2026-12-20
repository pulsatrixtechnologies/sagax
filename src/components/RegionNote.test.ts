import { expect, it } from "vitest";
import { INTERFACE_LAYOUTS } from "@/lib/interface-layout";
import { framePoint } from "@/lib/screen-marks";
import { pixelBounds } from "./RegionNote";

it("only offers commented regions in the Dots layout", () => {
  expect(Object.values(INTERFACE_LAYOUTS).filter(layout => layout.regionNotes).map(layout => layout.id)).toEqual(["dots"]);
});

it("maps a reverse drag on a scaled page to native pixels and clamps outside movement", () => {
  const box = { left: 40, top: 100, width: 400, height: 200 };
  const start = framePoint(box, 340, 250)!;
  const end = framePoint(box, 0, 150)!;
  expect(pixelBounds({ start, end }, 1600, 800)).toEqual({ x: 0, y: 200, w: 1200, h: 400 });
});

it("rounds outward to preserve partially selected pixels", () => {
  expect(pixelBounds({ start: { x: 0.25, y: 0.25 }, end: { x: 0.75, y: 0.75 } }, 11, 17))
    .toEqual({ x: 2, y: 4, w: 7, h: 9 });
});
