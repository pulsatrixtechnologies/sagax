import type { Point } from "../../../shared/board-art";
import type { BoardShape } from "../../../shared/board-operations";

export type Shapes = Record<string, BoardShape>;

export function position(shape: BoardShape, shapes: Shapes): Point {
  const parent = shape.art?.type === "stroke" && shape.art.parent ? shapes[shape.art.parent] : undefined;
  return [shape.x + (parent?.x ?? 0), shape.y + (parent?.y ?? 0)];
}

export function bounds(points: Point[], margin = 0) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const x = Math.min(...xs) - margin, y = Math.min(...ys) - margin;
  return { x, y, width: Math.max(...xs) + margin - x, height: Math.max(...ys) + margin - y };
}

export function enclosed(shapes: Shapes, start: Point, end: Point) {
  const box = bounds([start, end]);
  const hits = Object.keys(shapes).filter(id => {
    const shape = shapes[id]!;
    const [x, y] = position(shape, shapes);
    return shape.art?.type === "stroke" && shape.art.points.every(([a,b]) =>
      x+a >= box.x && x+a <= box.x+box.width && y+b >= box.y && y+b <= box.y+box.height);
  });
  // A note inside the marquee annotates the image behind the route.
  // It remains selectable directly, or by enclosing just the annotations.
  const strokes = hits.filter(id => {
    const art = shapes[id]?.art;
    return art?.type === "stroke" && !art.parent;
  });
  return strokes.length ? strokes : hits;
}

export function pathPoints(shapes: Shapes, ids: string[]): Point[] {
  return ids.flatMap(id => {
    const shape = shapes[id];
    if (shape?.art?.type !== "stroke") return [];
    const [x,y] = position(shape, shapes);
    return shape.art.points.map(([a,b]): Point => [x+a,y+b]);
  });
}
