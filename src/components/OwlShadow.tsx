import type { OwlPath } from "@/lib/owl/owl-art";

/** The owl's viewBox side, in its own units. */
const BOX = 256;
/** How far the shadow reaches past the owl's box, in screen px. */
const REACH = 24;

/** The light skins' three drop shadows: screen px dropped and blurred, and
 * each one's strength against the near shadow colour. */
const LAYERS = [
  { drop: 0, blur: 1, strength: 1 },
  { drop: 1, blur: 2, strength: 1 },
  { drop: 3, blur: 8, strength: 0.5 },
] as const;

const masks = new Map<number, string>();

/** The blurred silhouette at one owl size, as an image: the browser blurs it
 * when it decodes it, once, whatever moves on the page afterwards. */
export function owlShadowMask(silhouette: OwlPath[], size: number): string {
  const known = masks.get(size);
  if (known) return known;
  const unit = BOX / Math.max(size, 1);
  const round = (value: number) => Math.round(value * 100) / 100;
  const pad = round(REACH * unit);
  const side = round(BOX + 2 * pad);
  const area = `x="${-pad}" y="${-pad}" width="${side}" height="${side}"`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${side} ${side}" width="${size + 2 * REACH}" height="${size + 2 * REACH}"><defs>`
    + `<path id="o" d="${silhouette.map((path) => path.d).join(" ")}"/>`
    + LAYERS.map((layer, index) => `<filter id="b${index}" filterUnits="userSpaceOnUse" ${area}><feGaussianBlur stdDeviation="${round(layer.blur * unit)}"/></filter>`).join("")
    + `</defs>`
    + LAYERS.map((layer, index) => `<g filter="url(#b${index})" opacity="${layer.strength}"><use href="#o" y="${round(layer.drop * unit)}"/></g>`).join("")
    + `</svg>`;
  const mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  masks.set(size, mask);
  return mask;
}

/** The owl's shadow on a light skin (#10188): a still element under it, in the
 * skin's shadow colour, cut to a blurred silhouette. A `filter` around a mascot
 * that breathes is blurred again on every frame, and kept the graphics chip
 * busy two thirds of the time. A dark skin's shadow colour is transparent. */
export function OwlShadow({ silhouette, size }: { silhouette: OwlPath[]; size: number }) {
  const mask = owlShadowMask(silhouette, size);
  return (
    <span
      data-owl-shadow=""
      aria-hidden="true"
      style={{
        position: "absolute",
        inset: -REACH,
        pointerEvents: "none",
        backgroundColor: "var(--mascot-shadow-color, transparent)",
        maskImage: mask,
        WebkitMaskImage: mask,
        maskSize: "100% 100%",
        WebkitMaskSize: "100% 100%",
      }}
    />
  );
}
