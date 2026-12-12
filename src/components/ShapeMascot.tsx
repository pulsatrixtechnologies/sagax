// The mascot shapes, drawn by the open-bot-avatar engine (#4145, MIT, see
// NOTICE): one body per shape (shape-avatar.ts) in the bot's colour, with two
// eyes on it, its volume inferred from the outline. One component for every
// place a shape shows (the sidebar rows and rail, the pinned tile, the chat
// header pill, the bot page, the pickers, the Appearance page, the desktop
// mascot):
// - a still (small avatars, lists, reduced motion) is the shape's baked
//   frame (shape-stills.ts), one image shared by every avatar of the same
//   shape, colour and mood: no volume inference and no animation loop on the
//   page for a sidebar of bots; a Fluffy or Glass body at rest is the same
//   idea as a painted PNG (shape-material-still.ts, #5414), never a resting
//   canvas;
// - the large mascot (LIVE_MIN and up, animated, or asked for in full) is
//   live: the engine's frames (avatarFrame) on the engine's one shared clock
//   (subscribeFrames), written straight onto one SVG: it breathes, blinks,
//   turns toward the pointer, takes the bot's mood and rests off screen;
// - a skin paints the body's face (the largest cross-section, under its own
//   projection) with its fill, texture, edge and the effects around it
//   (skin-fx/shape-skins.tsx), the eyes on top, still or live;
// - the fourteen Shapes moves (SHAPE_MOVES) play over the engine at any size,
//   then the mascot rests again: the body's motion, the eyes closing or
//   opening, its turn into the egg, the hexagon or the triangle, and what the
//   move adds beside it (thought dots, a mark, a badge, rings, ribbons,
//   specks), all from the moves' own timelines (shape-moves.ts);
// - on a stage (shape-stage.ts, #5384: the bot page's hero, the bot panel's
//   avatar) the person turns the large mascot by hand, as on the engine's own
//   site: the stage's view is added to every frame, the gaze holds while the
//   body is dragged, and under reduced motion the mascot stays the moving
//   drawing (the engine's reduced motion: no idle life, but it turns and its
//   eyes follow), where off a stage it is the still image.
import "./shape-mascot.css";
import { cloneElement, Fragment, isValidElement, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { avatarFrame, createAnimator, pointerGaze, type AvatarDefinition, type AvatarState, type EyeMark, type FrameShape, type Matrix } from "open-bot-avatar";
import { requestFrame, subscribeFrames, trackPointer } from "open-bot-avatar/dom";
import { isHexColor } from "@/lib/mascot";
import { cn } from "@/lib/cn";
import { DEFAULT_ENGINE_LOOK, isBodyShape, type BodyShape, type EngineLook, type MascotShape, type ShapeSkin } from "../../shared/mascot-look";
import type { MascotAvatarDef } from "../../shared/mascot-look";
import { engineFrame, eyeMarkup, isMarkSlice, liveCssMatrix, livePictureOf, lookDefinition, moodFrame, paintEyeLayer, paintShapes, pathsMarkup, runtimeStill, sameLivePicture, shapesMarkup, stateStill, stillUrl, writeMarkup, type BakedStill, type EnginePose, type LivePicture, type ShapeMood, type StillFrame, type StillPath } from "./shape-avatar";
import { motionNumbers } from "./shape-volume";
import { shapeLook } from "./shape-look";
import { ShapeCanvas, ShapeMaterialStill, useShapeMaterial } from "./shape-material";
import { ShapeStageContext } from "./shape-stage";
import { mixHex, MOVE_TIMING, ShapeEngine, stillFrame as restFrame, isShapeMove, rainbowStops, type ShapeFrame, type ShapeMove } from "./shape-engine";
import { loadBakedStill, useBakedStill } from "./shape-stills";
import { shapeSkinLayers, type ShapeSkinBase, type ShapeSkinLayers } from "./skin-fx/shape-skins";
import { useAliveSeat } from "./shape-alive";
import { EquipFx, MoveFx } from "./skin-fx/SkinFx";
import { fxDetail, fxPalette, useEquipBurst, useFxVisibility, useMoveBurst, useReducedMotion, useReplayMove, type FxDetail, type FxMoveRequest } from "./skin-fx/skin-fx";

export type { ShapeMood };

export interface ShapeMascotProps {
  shape?: MascotShape;
  skin?: ShapeSkin;
  /** A bot color name (green) or any hex. */
  color: string;
  size?: number;
  mood?: ShapeMood;
  /**
   * What the bot is doing, one of the engine's six states (#5349), from its
   * activity (agentStateForBot); idle by default. Never a stored choice.
   */
  agentState?: AvatarState;
  /** The look settings the person chose for this mascot (shared/mascot-look.ts engineLookOf); none is today's drawing. */
  engineLook?: Partial<EngineLook>;
  /** Off draws the still (thumbnails, lists); a move still plays. */
  animated?: boolean;
  /**
   * Alive at any size, whatever `animated` says (the sidebar's rows and
   * tiles, #5404): the idle life and the six states, as the large mascot,
   * on the same loop; still under reduced motion, off screen, and while it
   * waits for one of the page's seats (shape-alive.ts).
   */
  alive?: boolean | undefined;
  /** The size the mascot is laid out and painted at when its holder draws it larger than `size` (BotAvatar fillBox); `size` keeps deciding what it is (still, live, a skin's detail). */
  drawSize?: number | undefined;
  /** "static" forces the still at any size (pickers, thumbnails); "full" asks for the live mascot at any size (skin cards, the desktop mascot). */
  detail?: FxDetail;
  /** A one-shot move: one of the fourteen Shapes moves, or a skin's move (wave, dance...) that plays its effect. */
  move?: FxMoveRequest | null;
  /** The body plays a skin move itself (app avatars); the desktop mascot moves the body on its own. */
  moveBody?: boolean;
  /** The face turns toward the pointer (on by default while live). */
  trackPointer?: boolean;
  /** A person's own drawing (mascotLook.avatarDef): the older portable format or a pasted open-bot-avatar definition. */
  avatarDef?: MascotAvatarDef;
  /** The accessible name (the bot's name); none marks the mascot decorative. */
  label?: string | null;
  className?: string;
}

// The engine draws a body across its whole 0..100 box (and turns it a little
// past it): the drawing takes 84% of the mascot's box, centred, the room the
// shapes had before, so a mascot never runs into its name or its badge.

/** The smallest mascot drawn live: the bot page's and the Appearance page's (92 px and up); smaller ones are stills. */
export const LIVE_MIN = 88;
/** Live mascots under this size redraw at 30 frames a second, as the engine's own small avatars do. */
const SMALL_LIVE = 128;
const SMALL_FRAME_S = 1 / 30 - 0.004;

/**
 * Whether a shape is live: animated and large (LIVE_MIN), or asked for in
 * full (the Appearance page's skin cards, the desktop mascot); never forced
 * still, never under reduced motion. A move makes any size live while it plays.
 */
export function shapeIsLive(size: number, animated: boolean, detail: FxDetail | undefined, reduced: boolean): boolean {
  if (!animated || reduced || detail === "static") return false;
  return detail === "full" || size >= LIVE_MIN;
}

/** Whether a skin draws anything over the flat body (a fill of its own, texture, edge, glow, shine): such a skin is drawn as SVG, a flat one as the shared image. */
export function skinIsFlat(layers: ShapeSkinLayers, paint: ShapeSkinBase): boolean {
  return !layers.defs && !layers.under && !layers.inner && !layers.edge && !layers.around && isHexColor(layers.fill) && !paint.stroke && !paint.shine;
}

/* ------------------------------------------------------------ drawing */

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const matrixAttr = (m: Matrix) => `matrix(${m.map((v, i) => (i < 4 ? Math.round(v * 10000) / 10000 : Math.round(v * 100) / 100)).join(" ")})`;
const writtenRoot = new WeakMap<Element, string>();
function writeRootTransform(el: Element, value: string): void {
  if (writtenRoot.get(el) === value && el.getAttribute("transform") === value) return;
  writtenRoot.set(el, value);
  if (el.getAttribute("transform") !== value) el.setAttribute("transform", value);
}

/** The body's 2D motion as a CSS transform. The SVG transform attribute restyles
 * every slice it moves; a promoted CSS transform does not (#7154). The svg is
 * 84% of the drawing's laid-out box (`drawn`, the viewBox is 100 units wide), so
 * the move scales with the size the box really takes, not `size` alone. */
const writtenCss = new WeakMap<Element, string>();
function writeCssRoot(el: HTMLElement | SVGElement, m: Matrix, drawn: number): void {
  const value = liveCssMatrix(m, drawn);
  // React may put the SVG attribute back on a later commit. Both would apply.
  if (el.hasAttribute("transform")) el.removeAttribute("transform");
  if (writtenCss.get(el) === value) return;
  writtenCss.set(el, value);
  if (el instanceof SVGElement) el.style.transformBox = "view-box";
  el.style.transformOrigin = "0px 0px";
  el.style.willChange = "transform";
  el.style.transform = value;
}

/** Drop a CSS root written earlier, so a skin and a flat body do not both apply it. */
function releaseCssRoot(el: HTMLElement | SVGElement): void {
  if (writtenCss.get(el) === undefined && !el.style.transform) return;
  if (writtenCss.get(el) === "") return;
  writtenCss.set(el, "");
  el.style.transform = "";
  el.style.willChange = "";
}

/**
 * The face a skin paints: the frame's largest cross-section facing the
 * viewer (the body's full outline), placed with its projection and the
 * frame's root motion. A body of several parts (a hat, its brim and the
 * head) draws them all in that same front plane: `parts` holds each one's
 * outline and `union` all of them as one path, so a skin outlines the whole
 * shape once (#4585). Null when the body is turned side on.
 */
export function skinFace(frame: StillFrame): { d: string; transform: string; slice: string; parts: string[]; union: string } | null {
  const area = new Map<string, StillPath>(frame.paths.map((path) => [path[0], path]));
  let best: { path: StillPath; matrix: Matrix } | null = null;
  for (const shape of frame.shapes) {
    // a state's mark (the dots of thinking, the exclamation mark of blocked) is no face: a skin paints the body only
    if (shape.kind !== "slice" || /^\d+x\d+$/.test(shape.key) || isMarkSlice(shape)) continue;
    const path = area.get(shape.path);
    if (path && (!best || path[3] >= best.path[3])) best = { path, matrix: shape.matrix };
  }
  if (!best) return null;
  const front = best.matrix;
  const parts: string[] = [];
  for (const shape of frame.shapes) {
    if (shape.kind !== "slice" || /^\d+x\d+$/.test(shape.key) || !shape.matrix.every((v, i) => Math.abs(v - front[i]!) < 1e-6)) continue;
    const path = area.get(shape.path);
    if (path && !parts.includes(path[1])) parts.push(path[1]);
  }
  if (!parts.includes(best.path[1])) parts.push(best.path[1]);
  return { d: best.path[1], transform: matrixAttr(mul(frame.root, front)), slice: matrixAttr(front), parts, union: parts.join("") };
}

/** A layer with every stroke widened: the outline drawn under the fills shows only its outer half, so it is drawn twice as wide. */
function widenStrokes(node: ReactNode, factor: number): ReactNode {
  if (Array.isArray(node)) return node.map((child, i) => <Fragment key={i}>{widenStrokes(child, factor)}</Fragment>);
  if (!isValidElement<{ strokeWidth?: number | string; children?: ReactNode }>(node)) return node;
  const { strokeWidth, children } = node.props;
  const next: { strokeWidth?: number; children?: ReactNode } = {};
  if (typeof strokeWidth === "number") next.strokeWidth = strokeWidth * factor;
  if (children !== undefined) next.children = widenStrokes(children, factor);
  return cloneElement(node, next);
}

/** Eyes of a still, over a skin. They sit outside the body group, so the root
 * motion is theirs. The live loop clears this group and draws the eyes on the
 * HTML box, which already carries that root. */
function eyesMarkup(frame: StillFrame, ink: string): string {
  return frame.shapes.map((shape) => (shape.kind === "eye" ? `<g transform="${matrixAttr(mul(frame.root, shape.matrix))}">${eyeMarkup(shape.mark, ink)}</g>` : "")).join("");
}

/**
 * The skin's layers on the face, under the eyes (inner layers clipped to the face).
 * A body of several parts is outlined once: the outline of every part is drawn
 * first, twice as wide, and the parts' fills over it hide what lies inside the
 * shape (where two parts meet), leaving one continuous line around the union.
 */
function SkinFace({ uid, d, parts, layers, paint }: { uid: string; d: string; parts: readonly string[]; layers: ShapeSkinLayers; paint: ShapeSkinBase }) {
  const stroke = !layers.ownEdge && paint.stroke ? paint.stroke : undefined;
  const strokeWidth = stroke ? paint.strokeWidth : undefined;
  if (parts.length < 2) {
    return (
      <>
        <path d={d} fill={layers.fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" data-skin-face="" />
        {paint.shine && <path d={d} fill={`url(#${uid}-shine)`} />}
        {layers.inner && <g clipPath={`url(#${uid}-face)`}>{layers.inner}</g>}
        {layers.edge}
      </>
    );
  }
  return (
    <>
      <g data-skin-outline="">
        {stroke && <path d={d} fill="none" stroke={stroke} strokeWidth={(strokeWidth ?? 0) * 2} strokeLinejoin="round" />}
        {widenStrokes(layers.edge, 2)}
      </g>
      {/* one rectangle clipped to every part: a gradient fill runs across the whole shape, not once per part */}
      <g clipPath={`url(#${uid}-face)`} data-skin-face="">
        <rect x={0} y={0} width={100} height={100} fill={layers.fill} />
        {paint.shine && <rect x={0} y={0} width={100} height={100} fill={`url(#${uid}-shine)`} />}
      </g>
      {layers.inner && <g clipPath={`url(#${uid}-face)`}>{layers.inner}</g>}
    </>
  );
}

/**
 * One SVG for a shape: the body (the engine's cross-sections and eyes, in
 * the body's colour), the skin on its face with the eyes over it, and the
 * move's extras behind and in front. Drawn from a still frame; the live loop
 * writes each frame onto the same nodes (refs).
 */
interface DrawRefs {
  /** HTML box around the svg. Its CSS transform is the flat body's root motion. */
  box: React.RefObject<HTMLSpanElement | null>;
  /** Eyes of a flat body, outside the slice svg so a blink does not restyle it. */
  eyeLayer: React.RefObject<HTMLSpanElement | null>;
  paths: React.RefObject<SVGDefsElement | null>;
  back: React.RefObject<SVGGElement | null>;
  body: React.RefObject<SVGGElement | null>;
  face: React.RefObject<SVGGElement | null>;
  under: React.RefObject<SVGGElement | null>;
  eyes: React.RefObject<SVGGElement | null>;
  front: React.RefObject<SVGGElement | null>;
}

function ShapeSvg({ uid, frame, color, ink, layers, paint, faceD, refs, live }: { uid: string; frame: StillFrame; color: string; ink: string; layers: ShapeSkinLayers | null; paint: ShapeSkinBase; faceD: string | null; refs: DrawRefs; live: boolean }) {
  const face = layers ? skinFace(frame) : null;
  const at = face?.transform;
  return (
    <span ref={refs.box} className="relative block h-[84%] w-[84%]" data-shape-motion="">
    <svg viewBox="0 0 100 100" overflow="visible" className="block h-full w-full" data-shape-svg="" {...(live ? { "data-shape-live": "" } : {})}>
      <defs ref={refs.paths} dangerouslySetInnerHTML={{ __html: pathsMarkup(frame.paths, `${uid}-`) }} />
      {layers && faceD && (
        <defs>
          <clipPath id={`${uid}-face`}>
            {(face?.parts.length ?? 0) > 1 ? face!.parts.map((part, i) => <path key={i} d={part} />) : <path d={faceD} />}
          </clipPath>
          {paint.shine && (
            <radialGradient id={`${uid}-shine`} cx="0.32" cy="0.26" r="0.75">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
              <stop offset="0.45" stopColor="#ffffff" stopOpacity="0.08" />
              <stop offset="1" stopColor="#000000" stopOpacity="0.18" />
            </radialGradient>
          )}
          {layers.defs}
        </defs>
      )}
      <g data-shape-move="">
        <g ref={refs.back} />
        {layers?.under && faceD && (
          <g ref={refs.under} transform={at}>
            {layers.under}
          </g>
        )}
        <g ref={refs.body} fill={color} transform={matrixAttr(frame.root)} dangerouslySetInnerHTML={{ __html: shapesMarkup(frame.shapes, ink, `${uid}-`) }} data-shape-body="" />
        {layers && faceD && (
          <>
            <g ref={refs.face} transform={at} style={at ? undefined : { display: "none" }} data-shape-skin-face="">
              <SkinFace uid={uid} d={faceD} parts={face?.parts ?? []} layers={layers} paint={paint} />
            </g>
            <g ref={refs.eyes} dangerouslySetInnerHTML={{ __html: eyesMarkup(frame, ink) }} />
            {layers.around && (
              <g className="skin-fx-around" transform={at} data-skin-around="">
                {layers.around}
              </g>
            )}
          </>
        )}
        <g ref={refs.front} />
      </g>
    </svg>
    <span ref={refs.eyeLayer} className="pointer-events-none absolute inset-0" data-shape-eyes="" />
    </span>
  );
}

/* -------------------------------------------------------------- moves */

/** The body a move turns into for a while (shape-moves.ts moveBodies), as one of the shapes. */
const MOVE_BODY: Partial<Record<ShapeMove, MascotShape>> = { egg: "egg", hexagon: "hexagon", play: "pick", orbit: "pick" };

/**
 * What a move draws beside the body at one moment of its timeline (the
 * moves' own frame, shape-engine.ts): the parts behind it (the back of the
 * rings) and in front of it (thought dots, a mark, specks, the front of the
 * rings, ribbons, a badge), as SVG in the 0..100 box.
 */
export function moveExtrasMarkup(frame: ShapeFrame, uid: string, color: string): { back: string; front: string } {
  const lines = [...frame.rings, ...frame.ribbons];
  const gradients = lines
    .map((line, i) => `<linearGradient id="${uid}-ring${i}" gradientUnits="userSpaceOnUse" x1="${line.x1}" y1="0" x2="${line.x2}" y2="0">${rainbowStops(line.hue, line.hueSpan).map((stop, k) => `<stop offset="${k / 2}" stop-color="${stop}"/>`).join("")}</linearGradient>`)
    .join("");
  const ring = (side: "back" | "front") =>
    frame.rings.map((r, i) => (r[side] ? `<path d="${r[side]}" fill="none" stroke="url(#${uid}-ring${i})" stroke-width="${r.width}" stroke-linecap="round" stroke-linejoin="round" opacity="${r.opacity}"/>` : "")).join("");
  const dots = frame.dots.map((dot) => `<circle cx="${dot.x}" cy="${dot.y}" r="${dot.r}" fill="${color}" opacity="${dot.opacity}"/>`).join("");
  const marks = frame.marks.map((mark) => `<path d="${mark.d}" fill="${color}" opacity="${mark.opacity}"/>`).join("");
  const specks = frame.specks.map((speck) => `<circle cx="${speck.x}" cy="${speck.y}" r="${speck.r}" fill="${mixHex(color, "#0b0b0e", 0.62)}" opacity="${speck.opacity}"/>`).join("");
  const ribbons = frame.ribbons
    .map((ribbon, i) => {
      const dash = ribbon.dash >= 1 ? "" : ` stroke-dasharray="${ribbon.dash} ${1 + ribbon.dash}" stroke-dashoffset="${-ribbon.offset}"`;
      return `<path d="${ribbon.d}" fill="none" stroke="url(#${uid}-ring${frame.rings.length + i})" stroke-width="${ribbon.width}" stroke-linecap="round" pathLength="1"${dash} opacity="${ribbon.opacity}"/>`;
    })
    .join("");
  const badge = frame.badge ? `<circle cx="${frame.badge.x}" cy="${frame.badge.y}" r="${frame.badge.r}" fill="#2a8fe8"/>` : "";
  return { back: (gradients ? `<defs>${gradients}</defs>` : "") + ring("back"), front: dots + marks + specks + ring("front") + ribbons + badge };
}

/** How open each eye is during a move (left, right; 1 at rest), from the moves' own faces against the resting one. */
export function moveEyeOpen(frame: ShapeFrame, rest: ShapeFrame): [number, number] {
  const [a, b] = [...frame.eyeShapes].sort((p, q) => p.x - q.x);
  const [ra, rb] = [...rest.eyeShapes].sort((p, q) => p.x - q.x);
  const open = (eye: { h: number } | undefined, base: { h: number } | undefined) => (eye && base && base.h > 0 ? Math.min(1.5, Math.max(0.08, eye.h / base.h)) : 1);
  return [open(a, ra), open(b, rb)];
}

/** An engine eye opened or closed around its middle (a pill; the happy arc stays). */
function openEye(mark: EyeMark, open: number): EyeMark {
  if (mark.shape !== "pill" || open === 1) return mark;
  const height = Math.max(0.6, mark.height * open);
  return { ...mark, y: mark.y + (mark.height - height) / 2, height, radius: Math.min(mark.width, height) / 2 };
}

/** A frame's eyes opened per the move (the left eye is the one further left on screen). */
function withEyes(frame: StillFrame, open: [number, number]): StillFrame {
  if (open[0] === 1 && open[1] === 1) return frame;
  const eyes = frame.shapes.filter((shape): shape is Extract<FrameShape, { kind: "eye" }> => shape.kind === "eye");
  const xs = eyes.map((eye) => eye.matrix[4] + (eye.mark.shape === "pill" ? eye.mark.x : 0));
  const leftmost = xs.length > 1 && xs[1]! < xs[0]! ? 1 : 0;
  return {
    ...frame,
    shapes: frame.shapes.map((shape) => {
      if (shape.kind !== "eye") return shape;
      const side = eyes.indexOf(shape) === leftmost ? 0 : 1;
      return { ...shape, mark: openEye(shape.mark, open[side]) };
    }),
  };
}

/**
 * The engine's frame of a state, live. The body's colour goes with it: the
 * ribbons of working and done are shades of that colour, and without it the
 * engine shades its own default orange (#5384).
 */
export function liveStateFrame(definition: AvatarDefinition, options: Parameters<typeof avatarFrame>[1] & { color: string }) {
  return avatarFrame(definition, { ...options, ...(isHexColor(options.color) ? { color: options.color } : { color: undefined }) });
}

const seconds = () => (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;

/* --------------------------------------------------------------- live */

interface LiveInput {
  definition: AvatarDefinition;
  still: BakedStill | undefined;
  color: string;
  ink: string;
  pose: EnginePose;
  depth: number | undefined;
  followPointer: boolean;
  size: number;
  /** The size the box is laid out and painted at (`drawSize ?? size`): the CSS
   * root and eye moves scale with it, so a holder that lays the mascot out
   * larger than its box (#5426) moves the drawing by the pixels it really takes.
   * `size` alone stays the live threshold and the skin's detail. */
  drawn: number;
  /** The move playing (a Shapes move), its body for the moves' timelines. */
  move: { clip: ShapeMove; key: number } | null;
  moveShape: BodyShape;
  skinned: boolean;
  /** The stage's turn of the body (none off a stage or facing front) and its held gaze. */
  view: { yaw: number; pitch: number } | undefined;
  holdGaze: boolean;
  /** Reduced motion on a stage: the engine's own (no idle life, the look snaps), the loop resting once settled. */
  reduced: boolean;
}

/** The live loop of one mascot: the engine's frames on its shared clock, written onto the SVG; off screen it rests. */
function useLiveShape(host: React.RefObject<HTMLSpanElement | null>, refs: DrawRefs, uid: string, live: boolean, input: LiveInput) {
  const latest = useRef(input);
  latest.current = input;
  // each React draw puts the still back on the nodes: the loop draws its frame over it on the next tick
  const rendered = useRef(0);
  useEffect(() => {
    rendered.current += 1;
    if (live) requestFrame();
  });
  useEffect(() => {
    const el = host.current;
    if (!live || !el) return;
    const animator = createAnimator();
    let rect: DOMRect | null = null;
    let visible = true;
    let started = false;
    let drawnPaths = "";
    // the moves' own timeline, while one plays
    let moves: { engine: ShapeEngine; rest: ShapeFrame } | null = null;
    let lastKey = 0;
    let seenRender = -1;
    let picture: LivePicture | null = null;
    const intersect = typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
        const next = entries[entries.length - 1]!.isIntersecting;
        if (next === visible) return;
        visible = next;
        if (visible) requestFrame();
      }, { rootMargin: "100px" });
    intersect?.observe(el);
    const release = latest.current.followPointer ? trackPointer() : null;
    // the first live frame infers the body's volume: after the page has drawn, never in the mount
    const start = window.setTimeout(() => {
      started = true;
      requestFrame();
    }, 0);
    const unsubscribe = subscribeFrames({
      measure: () => {
        rect = started && visible && latest.current.followPointer && !latest.current.holdGaze ? el.getBoundingClientRect() : null;
      },
      draw: (time, pointer) => {
        if (!started || !visible || document.hidden) return false;
        const input = latest.current;
        const now = seconds();
        if (input.move && input.move.key !== lastKey) {
          lastKey = input.move.key;
          const state = { shape: input.moveShape, expression: "neutral" as const, color: input.color };
          const engine = new ShapeEngine(state, now, 7);
          engine.play(input.move.clip, now);
          moves = { engine, rest: restFrame(state) };
        }
        const playing = moves && moves.engine.playing(now) ? moves.engine.frame(now) : null;
        if (!playing) moves = null;

        const target = input.followPointer && pointer && rect && rect.width > 0 ? pointerGaze(pointer, rect, { x: input.definition.eyes.x / 100, y: input.definition.eyes.y / 100 }) : null;
        // at work the pose is the app's own over the engine's idle (engineFrame): the engine eases between idle and happy only
        const { pose } = input;
        const { view, reduced } = input;
        const step = animator.step({ now: now * 1000, state: pose.state, mood: pose.mood, target, hold: input.holdGaze, reducedMotion: reduced });
        // the move's body (the egg, the hexagon, the triangle) once it has turned more than half way
        const into = playing && input.move ? MOVE_BODY[input.move.clip] : undefined;
        const morphStill = into && playing && playing.morphed >= 0.5 ? morphStills.get(into) : undefined;
        let frame: StillFrame;
        let nextPicture: LivePicture | null = null;
        let gaze: { dx: number; dy: number }[] = [];
        if (morphStill) {
          frame = moodFrame(morphStill, pose.motion ?? (pose.mood === "happy" ? "happy" : "idle"));
        } else {
          // at rest, the app's own pose (engineFrame); in a state, the engine's own frame for it, its age counted by the animator
          const flat = pose.motion
            ? engineFrame(input.definition, pose.motion, { motionBlend: step.motionBlend, time, gaze: step.gaze, reducedMotion: reduced, depth: input.depth, view })
            : liveStateFrame(input.definition, { state: pose.state, mood: pose.mood, stateAge: step.stateAge, motionBlend: step.motionBlend, time, gaze: step.gaze, reducedMotion: reduced, color: input.color, ...(input.depth === undefined ? {} : { depth: input.depth }), ...(view ? { view } : {}) });
          // thinking squints by a fixed lid on the same slices; the picture can still be held
          nextPicture = livePictureOf(flat);
          // surface.eyes is both eyes, in definition order. The drawn shapes
          // drop an eye that faces away and sort the rest by depth, so the
          // gaze has to follow the shape key.
          gaze = flat.shapes.flatMap((shape) => {
            if (shape.kind !== "eye") return [];
            const idx = shape.key === "eye-0" ? 0 : shape.key === "eye-1" ? 1 : -1;
            const eye = idx < 0 ? undefined : flat.surface.eyes[idx];
            return [{ dx: eye?.dx ?? 0, dy: eye?.dy ?? 0 }];
          });
          frame = { paths: flat.paths.map((path): StillPath => [path.id, path.d, path.evenOdd, path.box.w * path.box.h]), root: flat.root, shapes: flat.shapes };
        }
        if (playing && moves) frame = withEyes(frame, moveEyeOpen(playing, moves.rest));

        // the cross-sections' outlines only when the set changes (a turn side on, a move's body) or React drew the still again
        if (rendered.current !== seenRender) {
          seenRender = rendered.current;
          drawnPaths = "";
          picture = null;
        }
        const overlay = frame.shapes.some((shape) => shape.kind === "ribbon" || (shape.kind === "slice" && shape.key.startsWith("mark-")));
        const hold = !playing && picture !== null && nextPicture !== null && sameLivePicture(picture, nextPicture, input.size, overlay);
        const eyesMoved = hold && nextPicture !== null && picture !== null && picture.eyes !== nextPicture.eyes;
        if (!hold) picture = playing ? null : nextPicture;
        else if (eyesMoved && nextPicture && picture) picture = { ...picture, eyes: nextPicture.eyes, scale: nextPicture.scale };
        const pathKey = frame.paths.map((path) => path[0]).join(",");
        if (!hold && pathKey !== drawnPaths && refs.paths.current) {
          writeMarkup(refs.paths.current, pathsMarkup(frame.paths, `${uid}-`));
          drawnPaths = pathKey;
        }
        const body = refs.body.current;
        // Eyes of a flat body and of a skin sit on HTML boxes. Rewriting them
        // inside the svg (a blink, a glance) restyles every slice on the page.
        const eyeLayer = refs.eyeLayer.current;
        if (body) {
          // The root (breath, roll, lift) is a CSS transform on the HTML box.
          // An SVG transform here restyles every slice on every frame. It scales
          // with the laid-out size (input.drawn), the pixels the box really takes.
          // The old svg move group was inside the root. Keep that order on
          // the common box so the eyes, skin and move effects turn together.
          const root = playing ? mul(frame.root, motionNumbers(playing.motion)) : frame.root;
          const box = refs.box.current;
          if (box) {
            writeCssRoot(box, root, input.drawn);
            if (body.hasAttribute("transform")) body.removeAttribute("transform");
            releaseCssRoot(body);
          } else writeCssRoot(body, root, input.drawn);
          if (!hold) paintShapes(body, eyeLayer ? frame.shapes.filter((shape) => shape.kind !== "eye") : frame.shapes, input.ink, `${uid}-`);
        }
        if (eyeLayer && (!hold || eyesMoved)) paintEyeLayer(eyeLayer, frame.shapes, input.ink, input.drawn, gaze);
        if (input.skinned) {
          const face = skinFace(frame);
          for (const node of [refs.face.current, refs.under.current, host.current?.querySelector<SVGGElement>("[data-skin-around]") ?? null]) {
            if (!node) continue;
            if (face) writeRootTransform(node, !hold ? face.slice : writtenRoot.get(node) ?? face.slice);
            const shown = face ? "" : "none";
            if (node.style.display !== shown) node.style.display = shown;
          }
          // The still paints eyes in this group. The loop's eyes are the HTML
          // layer, so the group stays empty and a blink does not rewrite it.
          if (refs.eyes.current) writeMarkup(refs.eyes.current, "");
        }
        const extras = playing ? moveExtrasMarkup(playing, uid, input.color) : { back: "", front: "" };
        if (refs.back.current) writeMarkup(refs.back.current, extras.back);
        if (refs.front.current) writeMarkup(refs.front.current, extras.front);
        // reduced motion (a stage only): frames while the look or a change still eases, then the loop rests until the pointer or the view moves
        if (reduced) return step.moving;
        return input.size < SMALL_LIVE && !playing ? SMALL_FRAME_S : true;
      },
    });
    return () => {
      window.clearTimeout(start);
      unsubscribe();
      intersect?.disconnect();
      release?.();
      for (const node of [refs.back.current, refs.front.current]) if (node) node.innerHTML = "";
    };
    // the loop reads the latest input on every frame
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, uid]);
}

/** The move bodies' stills, loaded when a move that turns into one starts. */
const morphStills = new Map<MascotShape, BakedStill>();
function preloadMoveBody(clip: ShapeMove) {
  const into = MOVE_BODY[clip];
  if (!into || morphStills.has(into)) return;
  void loadBakedStill(into).then((still) => {
    if (still) morphStills.set(into, still);
  });
}

/** The frame of a body turned by hand, at rest (no idle life): what the page draws before the loop's first frame. */
function turnedFrame(definition: AvatarDefinition, pose: EnginePose, depth: number | undefined, view: { yaw: number; pitch: number }): StillFrame {
  const flat = pose.motion
    ? engineFrame(definition, pose.motion, { reducedMotion: true, depth, view })
    : avatarFrame(definition, { state: pose.state, mood: pose.mood, reducedMotion: true, view, ...(depth === undefined ? {} : { depth }) });
  return { paths: flat.paths.map((path): StillPath => [path.id, path.d, path.evenOdd, path.box.w * path.box.h]), root: flat.root, shapes: flat.shapes.filter((shape) => shape.kind !== "ribbon") };
}

/* ---------------------------------------------------------- component */

export function ShapeMascot({
  shape = "circle",
  skin = "plain",
  color,
  size = 44,
  mood = "idle",
  agentState = "idle",
  engineLook,
  animated = true,
  alive = false,
  drawSize,
  detail,
  move,
  moveBody = false,
  trackPointer: followPointer = true,
  avatarDef,
  label = null,
  className,
}: ShapeMascotProps) {
  // a material is the engine's own finish (shape-material.tsx): it takes the bot's colour, in place of the skin
  const material = useShapeMaterial(engineLook?.material ?? DEFAULT_ENGINE_LOOK.material);
  // the person's motion preference for this mascot (the picker's gear, #5369), else the device's
  const systemReduced = useReducedMotion();
  // on a stage the large mascot is turned by hand (#5384); a thumbnail inside one is not
  const stage = useContext(ShapeStageContext);
  const stageBusy = stage !== null && (stage.holdGaze || stage.previewState !== null || Math.abs(stage.view.yaw) > 0.01 || Math.abs(stage.view.pitch) > 0.01);
  const onStage = stage !== null && animated && detail !== "static" && (size >= LIVE_MIN || (stage.small === true && stageBusy));
  const view = onStage && (Math.abs(stage.view.yaw) > 0.01 || Math.abs(stage.view.pitch) > 0.01) ? stage.view : undefined;
  const shownState = onStage && stage.previewState ? stage.previewState : agentState;
  const uid = `shape-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  // the look: the shape and skin it draws, the body's colour and the eyes' ink, the depth it is drawn at, the still
  // it starts from and the pose it holds at rest. shape-look.ts writes these rules once, for this component and for
  // every drawing that paints a bot's shape itself (the Heavy row's cell division); shape-look.test.ts holds the two
  // together, so they never drift apart (#5426).
  const { shape: known, skin: knownSkin, settings, hex, paint, body, ink, chosenDepth, depth, bakedId, pose } = shapeLook({ shape, skin, color, engineLook, avatarDef, material: material !== null, mood, agentState: shownState });
  const definition = lookDefinition(known, avatarDef);
  const reduced = settings.motion === "reduced" || (settings.motion === "system" && systemReduced);
  // the still: the shape's baked frames, or (a person's own drawing, the flat Outline skin) inferred once here
  const baked = useBakedStill(bakedId);
  const still = bakedId ? baked : runtimeStill(definition, depth);
  // what the bot is doing and how it feels, in the engine's terms; at rest the app's own pose (one of the baked moods)
  const motion = pose.motion;
  const atRest = motion ? (still ? moodFrame(still, motion) : null) : stateStill(definition, pose.state, pose.mood, depth);
  // turned by hand: the engine's frame under that view, until the loop draws over it
  const frame = useMemo(() => (view && atRest ? turnedFrame(definition, pose, depth, view) : atRest), [atRest, definition, pose.state, pose.mood, pose.motion, depth, view?.yaw, view?.pitch]); // eslint-disable-line react-hooks/exhaustive-deps

  // a Shapes move plays at any size, then the mascot rests again
  const shapeMove = move && isShapeMove(move.clip) ? { clip: move.clip, key: move.key } : null;
  const [playing, setPlaying] = useState<{ clip: ShapeMove; key: number } | null>(null);
  const timer = useRef(0);
  const play = (clip: ShapeMove, key: number) => {
    // the moves are written onto the app's own drawing: a body the engine paints in a material plays none
    if (material) return;
    preloadMoveBody(clip);
    setPlaying({ clip, key });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPlaying(null), MOVE_TIMING[clip].duration * 1000 + 120);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // alive at any size (the sidebar, #5404): while on screen and holding one of the page's seats (shape-alive.ts)
  const root = useRef<HTMLSpanElement>(null);
  // the engine holds a body in a material still under the device's reduced motion, whatever the bot's Motion
  // says: it would not move, so it takes no seat
  const engineStill = material !== null && systemReduced;
  const seated = useAliveSeat(root, alive && !reduced && !engineStill, pose.state !== "idle");
  const seen = useRef(0);
  useEffect(() => {
    if (!shapeMove || shapeMove.key === seen.current || reduced) return;
    seen.current = shapeMove.key;
    play(shapeMove.clip, shapeMove.key);
  }, [shapeMove?.key, shapeMove?.clip, reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  const live = !reduced && (seated || shapeIsLive(size, animated, detail, reduced) || playing !== null);
  // the loop also runs for a reduced mascot on a stage: it turns and its eyes follow, with no idle life
  const looping = live || onStage;
  // the skin's full look (filters, its moving layers) when large or asked for; it moves only while live
  const full = fxDetail(size, animated, detail) === "full";
  const faceD = frame ? skinFace(frame)?.union ?? null : null;
  const layers = useMemo(() => (faceD ? shapeSkinLayers(knownSkin, faceD, hex, uid, full) : null), [knownSkin, faceD, hex, uid, full]);
  const flatSkin = layers ? skinIsFlat(layers, paint) : knownSkin === "plain";

  useFxVisibility(root, live);
  const equip = useEquipBurst(knownSkin, live);
  const burst = useMoveBurst(shapeMove ? null : move, live);
  useReplayMove(root, burst && moveBody ? burst.key : null);
  const refs: DrawRefs = {
    box: useRef<HTMLSpanElement>(null),
    eyeLayer: useRef<HTMLSpanElement>(null),
    paths: useRef<SVGDefsElement>(null),
    back: useRef<SVGGElement>(null),
    body: useRef<SVGGElement>(null),
    face: useRef<SVGGElement>(null),
    under: useRef<SVGGElement>(null),
    eyes: useRef<SVGGElement>(null),
    front: useRef<SVGGElement>(null),
  };
  useLiveShape(root, refs, uid, looping && frame !== null && !material, {
    definition,
    still,
    color: body,
    ink,
    pose,
    depth,
    followPointer: followPointer && settings.followPointer,
    size,
    drawn: drawSize ?? size,
    move: playing,
    moveShape: isBodyShape(known) ? known : "circle",
    skinned: !flatSkin,
    view,
    holdGaze: onStage && stage.holdGaze,
    reduced,
  });

  const palette = fxPalette(paint.fx, hex);
  let drawing: ReactNode = null;
  if (material) {
    // at rest: a painted still image; canvas only while live or moving (#5414)
    // live canvas and still both take pose through mountPose (#5539, #5540)
    drawing = looping
      ? <ShapeCanvas definition={definition} material={material} color={body} ink={ink} depth={chosenDepth} pose={pose} followPointer={followPointer && settings.followPointer} live reduced={reduced} view={view} holdGaze={onStage && stage.holdGaze} />
      : <ShapeMaterialStill definition={definition} material={material} color={body} ink={ink} depth={chosenDepth} pose={pose} size={drawSize ?? size} />;
  } else if (frame) {
    // A stopped skin needs fresh still markup, free of the loop's CSS and HTML eyes.
    drawing = looping || !flatSkin
      ? <ShapeSvg key={looping ? "live" : "still"} uid={uid} frame={frame} color={body} ink={ink} layers={flatSkin ? null : layers} paint={paint} faceD={faceD} refs={refs} live={looping} />
      : <img src={stillUrl(`${bakedId ?? definition.id}|${depth ?? ""}|${motion ?? `${pose.state}+${pose.mood}`}|${body}|${ink}`, frame, body, ink)} alt="" width={size} height={size} draggable={false} decoding="async" className="block h-[84%] w-[84%] select-none" />;
  }
  return (
    <span
      ref={root}
      className={cn("shape-mascot relative inline-flex shrink-0 items-center justify-center", live && full && "skin-fx-live", burst && moveBody && `fx-body-move fx-body-${burst.move}`, equip && "fx-equip-pop", className)}
      style={{ width: drawSize ?? size, height: drawSize ?? size }}
      // a poke winks, on the click and never on the press (#4433): a move
      // turns a still image into the moving drawing, and doing it on
      // pointerdown took the pressed element off the page, so what holds the
      // mascot (a sidebar row, a pinned tile) never got its click
      onClick={!reduced && (live || animated) && !playing && !material ? () => play("wink", Date.now()) : undefined}
      data-shape={known}
      data-shape-skin={knownSkin}
      data-skin-tier={paint.tier}
      data-mood={motion ?? pose.mood}
      data-agent-state={pose.state}
      data-shape-alive={seated ? "" : undefined}
      data-shape-material={settings.material}
      data-fx={full ? "full" : "static"}
      data-shape-drawn={frame ? "" : undefined}
      data-shape-view={view ? `${Math.round(view.yaw * 1000) / 1000} ${Math.round(view.pitch * 1000) / 1000}` : undefined}
      {...(playing ? { "data-shape-move": playing.clip } : {})}
      role={label ? "img" : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label ? undefined : true}
    >
      {drawing}
      {equip && <EquipFx key={equip} palette={palette} uid={`${uid}-eq`} />}
      {burst && <MoveFx key={burst.key} move={burst.move} palette={palette} uid={`${uid}-mv`} path={definition.body.path} />}
    </span>
  );
}
