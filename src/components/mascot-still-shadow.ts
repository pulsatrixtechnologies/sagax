// The shadow of a small character drawn in SVG (Bunbu, Shiba, Grump, Ogre, Frog, Crab) while it breathes
// (mascot-shadow.ts, #10188). Its still is blurred once, and the picture goes under the whole drawing, skin glow
// included, in a group that moves in step with the character's own: the page blurs nothing again.
import { useLayoutEffect, type RefObject } from "react";
import { castShadows, onSkinTurn, shadowInk, SHADOW_REACH, surface } from "./mascot-shadow";

/** The largest character that carries its own shadow. A larger one's ears and tail swing past their outline by more
 * than a pixel, which a still shadow would show: it keeps the skin's filter. */
export const STILL_SHADOW_MAX = 48;

const SVG = "http://www.w3.org/2000/svg";

/** The square a drawing's box stands for on the page: its viewBox, centred with room to spare on its short side. */
function squareOf(svg: SVGSVGElement): { x: number; y: number; side: number } | null {
  const [x, y, width, height] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (!width || !height) return null;
  const side = Math.max(width, height);
  return { x: x! - (side - width) / 2, y: y! - (side - height) / 2, side };
}

/** The particles of a premium skin (skin-fx.css) that come and go around the character. They cast nothing here: a still
 * shadow would stay behind as a grey spot once its star is out. On a small mascot they stand still, and cast. */
const PARTICLES = ".skin-fx-live :is(.fx-twinkle, .fx-glint, .fx-ember, .fx-heat)";

/** The drawing at rest as an SVG document, `room` units wider on every side. The page's own stylesheet does not reach
 * a picture, so what it hides by opacity is written on the copy. */
function stillDocument(svg: SVGSVGElement, square: { x: number; y: number; side: number }, room: number, side: number): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const parts = svg.querySelectorAll("[class]");
  const gone: Element[] = [];
  copy.querySelectorAll("[class]").forEach((part, i) => {
    const opacity = getComputedStyle(parts[i]!).opacity;
    if (opacity && opacity !== "1") part.setAttribute("opacity", opacity);
    if (parts[i]!.matches(PARTICLES)) gone.push(part);
  });
  for (const particle of gone) particle.remove();
  // the drawing keeps its own box inside the wider one, so what that box cuts off casts nothing either
  for (const [name, value] of Object.entries({ x: square.x, y: square.y, width: square.side, height: square.side, viewBox: `${square.x} ${square.y} ${square.side} ${square.side}`, overflow: clips(svg) ? "hidden" : "visible" })) copy.setAttribute(name, String(value));
  copy.removeAttribute("class");
  copy.removeAttribute("style");
  const wide = document.createElementNS(SVG, "svg");
  wide.setAttribute("viewBox", `${square.x - room} ${square.y - room} ${square.side + 2 * room} ${square.side + 2 * room}`);
  wide.setAttribute("width", String(side));
  wide.setAttribute("height", String(side));
  wide.append(copy);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(wide))}`;
}

/** Whether the drawing's own box cuts it (the crab's does). */
const clips = (svg: SVGSVGElement) => getComputedStyle(svg).overflow !== "visible";

/** Whether a skin's own effect moves the outline: the Glitch skin's two ghosts jump from side to side, two steps a
 * second, and one still picture cannot follow them. */
const outlineJumps = (host: HTMLElement) => host.querySelector(".skin-fx-live :is(.fx-glitch-r, .fx-glitch-b)") !== null;

/** A drawing of the same box, uncut, put under the character's own: its one group carries `image` and moves in step
 * with the character's (the same class, so the same breath or bob). */
function under(svg: SVGSVGElement, group: SVGGElement, image: SVGImageElement): SVGSVGElement {
  const below = svg.cloneNode(false) as SVGSVGElement;
  below.setAttribute("style", "position: absolute; inset: 0; z-index: -1; overflow: visible; pointer-events: none");
  below.removeAttribute("class");
  const step = group.cloneNode(false) as SVGGElement;
  step.append(image);
  below.append(step);
  svg.before(below);
  const own = group.getAnimations?.() ?? [];
  step.getAnimations?.().forEach((animation, i) => {
    if (!own[i]) return;
    // one that is paused (off screen) has no start time, only the moment it stopped at
    if (own[i].startTime === null) animation.currentTime = own[i].currentTime;
    else animation.startTime = own[i].startTime;
  });
  return below;
}

async function shadowUrl(svg: SVGSVGElement, square: { x: number; y: number; side: number }, room: number, side: number, ratio: number, colors: readonly string[]): Promise<string> {
  const still = new Image();
  still.src = stillDocument(svg, square, room, side);
  await still.decode();
  const cast = surface(side);
  cast.getContext("2d")?.drawImage(still, 0, 0, side, side);
  return castShadows(cast, ratio, colors).toDataURL();
}

/** Puts the character's own shadow under its drawing while `on`, moving with its group `body`, in place of the skin's
 * filter around it. `look` names everything that changes the outline. Until the picture is ready, and in every other state, the filter
 * is there: a mascot is never without its shadow. */
export function useStillShadow(root: RefObject<HTMLElement | null>, body: string, on: boolean, size: number, look: string) {
  useLayoutEffect(() => {
    const host = root.current;
    if (!on || !host || size > STILL_SHADOW_MAX) return;
    let turn = 0;
    let shadow: SVGElement | null = null;
    let cast = "";
    const clear = () => {
      shadow?.remove();
      shadow = null;
      host.removeAttribute("data-own-shadow");
    };
    const draw = async () => {
      const colors = shadowInk(host);
      // the page changed something else than the skin's shadow
      if (cast === String(colors)) return;
      cast = String(colors);
      const mine = ++turn;
      clear();
      const svg = host.querySelector("svg");
      const group = svg?.querySelector<SVGGElement>(body);
      const square = svg && squareOf(svg);
      if (!svg || !group || !colors || !square || outlineJumps(host)) return;
      const ratio = window.devicePixelRatio || 1;
      const edge = Math.ceil(SHADOW_REACH * ratio);
      const unit = square.side / (size * ratio);
      const room = edge * unit;
      const side = Math.round(size * ratio) + 2 * edge;
      const href = await shadowUrl(svg, square, room, side, ratio, colors).catch(() => null);
      if (!href || mine !== turn || !group.isConnected) return;
      const image = document.createElementNS(SVG, "image");
      image.setAttribute("href", href);
      image.setAttribute("x", String(square.x - room));
      image.setAttribute("y", String(square.y - room));
      image.setAttribute("width", String(square.side + 2 * room));
      image.setAttribute("height", String(square.side + 2 * room));
      shadow = under(svg, group, image);
      shadow.setAttribute("data-still-shadow", "");
      host.setAttribute("data-own-shadow", "");
    };
    void draw();
    const quiet = onSkinTurn(() => void draw());
    return () => {
      turn += 1;
      quiet();
      clear();
    };
  }, [root, body, on, size, look]);
}
