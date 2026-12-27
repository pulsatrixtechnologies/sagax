import type { EyeMark } from "open-bot-avatar";
import type { StillFrame } from "./shape-avatar";

// One transparent surface per seated flat body. Leave room around the
// original 84% viewport for turns and waiting marks, as overflow:visible
// does on the SVG. Keep paths only for the lifetime of this canvas.
const paths = new WeakMap<HTMLCanvasElement, Map<string, Path2D>>();

function paintEye(ctx: CanvasRenderingContext2D, mark: EyeMark, ink: string) {
  if (mark.shape === "arc") {
    ctx.strokeStyle = ink;
    ctx.lineWidth = mark.strokeWidth;
    ctx.lineCap = "round";
    ctx.stroke(new Path2D(mark.d));
    return;
  }
  ctx.fillStyle = ink;
  if (mark.shape === "path") {
    ctx.fill(new Path2D(mark.d));
    return;
  }
  ctx.beginPath();
  ctx.roundRect(mark.x, mark.y, mark.width, mark.height, mark.radius);
  ctx.fill();
}

export function paintBitmap(canvas: HTMLCanvasElement, frame: StillFrame, color: string, ink: string) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let cache = paths.get(canvas);
  if (!cache) paths.set(canvas, cache = new Map());
  const sections = new Map(frame.paths.map(path => [path[0], path]));
  ctx.resetTransform();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const scale = canvas.width / 150;
  ctx.setTransform(scale, 0, 0, scale, 25 * scale, 25 * scale);
  ctx.transform(...frame.root);
  for (const shape of frame.shapes) {
    ctx.save();
    ctx.transform(...shape.matrix);
    if (shape.kind === "eye") paintEye(ctx, shape.mark, ink);
    if (shape.kind === "slice") {
      const section = sections.get(shape.path);
      if (section) {
        const [, d, evenOdd] = section;
        let path = cache.get(d);
        if (!path) cache.set(d, path = new Path2D(d));
        ctx.fillStyle = color;
        ctx.fill(path, evenOdd ? "evenodd" : "nonzero");
      }
    }
    ctx.restore();
  }
}
