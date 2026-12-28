export type Point = [number, number];
export type Stroke = { type: "stroke"; points: Point[]; parent?: string };
export type Art = Stroke | { type: "image"; src: string; name: string; height: number } | { type: "text"; text: string; parent?: string };

export function validPoints(points: unknown): points is Point[] {
  return Array.isArray(points) && points.length > 0 && points.length <= 4096 &&
    points.every(p => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === "number" && Math.abs(n) <= 10000));
}

export function validArt(value: unknown): value is Art {
  if (!value || typeof value !== "object") return false;
  const art = value as Art;
  if (art.type !== "image" && art.parent !== undefined &&
    (typeof art.parent !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(art.parent))) return false;
  switch (art.type) {
    case "stroke": return validPoints(art.points);
    case "text": return typeof art.text === "string" && art.text.length <= 500;
    case "image": return typeof art.src === "string" && /^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/.test(art.src)
      && typeof art.name === "string" && art.name.length <= 255 && Number.isFinite(art.height) && art.height > 0 && art.height <= 10000;
    default: return false;
  }
}
