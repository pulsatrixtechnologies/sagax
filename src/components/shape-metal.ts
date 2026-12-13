import type { CanvasMaterial } from "open-bot-avatar/dom";
import { glass } from "open-bot-avatar/materials/glass";

// Keep the engine's projected silhouette, eyes and lighting. A sharp horizon
// between two broad highlights gives polished metal its reflection.
let scratch: HTMLCanvasElement | undefined;
export const metal: CanvasMaterial = {
  id: "metal",
  margin: glass.margin,
  render(...args) {
    const image = glass.render(...args);
    if (!image) return null;
    const canvas = scratch ??= document.createElement("canvas");
    // The renderer reuses a larger canvas after drawing the header.
    // Its thumbnail can occupy just the lower left corner.
    const { x, y, size } = image;
    const width = size;
    const height = size;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image.canvas, x, y, size, size, 0, 0, size, size);
    ctx.save();
    // Build an opaque undercoat from the translucent silhouette. The eyes
    // in the engine image are opaque, so compositing it last keeps them crisp.
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = args[2].color;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
    for (let pass = 0; pass < 4; pass++) ctx.drawImage(canvas, 0, 0);
    ctx.globalCompositeOperation = "source-atop";
    const sheen = ctx.createLinearGradient(width * 0.46, 0, width * 0.54, height);
    sheen.addColorStop(0, "rgba(0,0,0,0.38)");
    sheen.addColorStop(0.34, "rgba(255,255,255,0.12)");
    sheen.addColorStop(0.44, "rgba(255,255,255,0.94)");
    sheen.addColorStop(0.49, "rgba(0,0,0,0.58)");
    sheen.addColorStop(0.68, "rgba(255,255,255,0.36)");
    sheen.addColorStop(0.85, "rgba(0,0,0,0.22)");
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    ctx.drawImage(image.canvas, x, y, size, size, 0, 0, size, size);
    return { ...image, canvas, x: 0, y: 0 };
  },
};
