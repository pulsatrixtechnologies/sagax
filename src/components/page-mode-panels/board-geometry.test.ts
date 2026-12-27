import { expect, it } from "vitest";
import { position, enclosed, type Shapes } from "./board-geometry";
import type { BoardShape } from "../../../shared/board-operations";

it("keeps ink relative to its image and selects only fully enclosed strokes", () => {
  const shapes: Record<string, BoardShape> = {
    photo: { version: 1, x: 40, y: 50, art: { type: "image", src: "", height: 400, name: "Lake" } },
    ink: { version: 1, x: 3, y: 4, art: { type: "stroke", parent: "photo", points: [[0,0],[10,10]] } },
    road: { version: 1, x: 3, y: 4, art: { type: "stroke", points: [[0,0],[10,10]] } },
  };
  expect(position(shapes.ink!, shapes)).toEqual([43,54]);
  shapes.photo!.x += 80;
  expect(position(shapes.ink!, shapes)).toEqual([123,54]);
  expect(enclosed(shapes, [140,70], [120,50])).toEqual(["ink"]);
  expect(enclosed(shapes, [0,0], [10,10])).toEqual([]);
});

it("keeps image notes out of a route selection even when enclosed", () => {
  const points: [number,number][] = [[0,0],[5,5]];
  const shapes: Shapes = {
    road: { x: 0, y: 0, version: 1, art: {type:"stroke",points} },
    note: { x: 0, y: 0, version: 1, art: {type:"stroke",points,parent:"image"} },
    image: { x: 0, y: 0, version: 1, art: {type:"image",height:480,src:"",name:"Plan"} },
  };
  expect(enclosed(shapes,[0,0],[10,10])).toEqual(["road"]);
});

it("keeps an image caption at the same offset as freehand ink", () => {
  const shapes: Shapes = {
    photo: { version: 2, x: 30, y: 10, art: { type: "image", src: "", height: 400, name: "Lake" } },
    label: { version: 1, x: 3, y: 4, art: { type: "text", parent: "photo", text: "No bridge" } },
  };
  expect(position(shapes.label!, shapes)).toEqual([33,14]);
});
