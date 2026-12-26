// The skin's own colours as plain numbers, for the drawings that cannot read a
// CSS variable: Mermaid computes shades from hex values, and a chart must know
// that two of the skin's inks are far enough apart to tell two series (#10173).
import { CHART_PALETTE } from "./chart-palette";

export type Rgb = readonly [number, number, number];

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
let canvas: CanvasRenderingContext2D | null | undefined;

/** Any CSS colour as red, green, blue and alpha; null when it is none. */
export function parseColor(value: string): [number, number, number, number] | null {
  const hex = HEX.exec(value)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const part = (at: number) => Number.parseInt(full.slice(at, at + 2), 16);
    return [part(0), part(2), part(4), full.length === 8 ? part(6) / 255 : 1];
  }
  if (!value || (typeof CSS !== "undefined" && CSS.supports && !CSS.supports("color", value))) return null;
  // color-mix(), rgb(), oklch(): the browser paints one pixel of it
  canvas ??= document.createElement("canvas").getContext?.("2d", { willReadFrequently: true }) ?? null;
  if (!canvas?.getImageData) return null;
  canvas.clearRect(0, 0, 1, 1);
  canvas.fillStyle = value;
  canvas.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
  return [r!, g!, b!, a! / 255];
}

export function mixColors(color: Rgb, other: Rgb, share: number): Rgb {
  return [0, 1, 2].map((at) => Math.round(color[at]! * share + other[at]! * (1 - share))) as unknown as Rgb;
}

export function toHex(color: Rgb): string {
  return `#${color.map((part) => Math.max(0, Math.min(255, part)).toString(16).padStart(2, "0")).join("")}`;
}

/** Reads the skin's tokens where an element sits, laid over `ground` when one is translucent. */
export function skinReader(element: Element): (name: string, ground?: Rgb) => Rgb | null {
  const style = window.getComputedStyle(element);
  return (name, ground = [255, 255, 255]) => {
    const parsed = parseColor(style.getPropertyValue(name).trim());
    if (!parsed) return null;
    const [r, g, b, a] = parsed;
    return a >= 1 ? [r, g, b] : mixColors([r, g, b], ground, a);
  };
}

type Triple = readonly [number, number, number];

const linear = (color: Rgb) => color.map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4)) as unknown as Triple;

/** WCAG contrast between two colours, 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [first, second] = [a, b].map((color) => {
    const [r, g, bl] = linear(color);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05;
  }) as [number, number];
  return Math.max(first, second) / Math.min(first, second);
}

function oklab([r, g, b]: Triple): Triple {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459945 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** The colour of an OKLab point; null when no screen shows it. */
function fromOklab([light, a, b]: Triple): Rgb | null {
  const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const parts = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  if (parts.some((part) => part < -0.002 || part > 1.002)) return null;
  return parts.map((part) => {
    const at = Math.min(1, Math.max(0, part));
    return Math.round(255 * (at <= 0.0031308 ? 12.92 * at : 1.055 * at ** (1 / 2.4) - 0.055));
  }) as unknown as Rgb;
}

/** How a colour is seen: normal vision, then deuteranopia, protanopia and
 * tritanopia (Machado, Oliveira and Fernandes 2009, full severity, on linear
 * light). */
const VISIONS = {
  normal: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
} as const;
export type Vision = keyof typeof VISIONS;
export const VISION_NAMES = Object.keys(VISIONS) as Vision[];

/** Where each vision sees a colour, in OKLab. */
const seen = (color: Rgb): readonly Triple[] => {
  const [r, g, b] = linear(color);
  return VISION_NAMES.map((vision) => {
    const m = VISIONS[vision];
    return oklab([0, 3, 6].map((at) => Math.min(1, Math.max(0, m[at]! * r + m[at + 1]! * g + m[at + 2]! * b))) as unknown as Triple);
  });
};
const apart = (a: Triple, b: Triple) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** How far apart two colours look to that vision (OKLab, 0 to about 1). */
export function colorDistance(a: Rgb, b: Rgb, vision: Vision = "normal"): number {
  const at = VISION_NAMES.indexOf(vision);
  return apart(seen(a)[at]!, seen(b)[at]!);
}

/** A bar or a line against the ground it is drawn on (WCAG 1.4.11). */
export const SERIES_MIN_CONTRAST = 3;

/** The skin's chart colours, in the order an HTML widget names them
 * (--chart-1 to --chart-5 in widget-kit.ts), each softened by the shared hue
 * of its slot since these inks are made for text. */
const CHART_SLOTS: ReadonlyArray<{ token: string; hue: number }> = [
  { token: "--color-unread", hue: -1 },
  { token: "--color-warning", hue: 3 },
  { token: "--color-success", hue: 2 },
  { token: "--identity-purple", hue: 6 },
  { token: "--color-danger", hue: 7 },
];

const parsed = (hex: string) => parseColor(hex)!.slice(0, 3) as unknown as Rgb;

/** What the shared palette, checked for colour blindness, keeps between its
 * colours in each vision: `pair[i]` between series i and i + 1, `any[i]`
 * between any two of the first i + 1, `closing[i]` between series i and the
 * first, which touch in a ring. No skin's palette may keep less. */
interface Distances { pair: number[][]; any: number[][]; closing: number[][] }
function sharedDistances(scheme: "light" | "dark"): Distances {
  return distances(CHART_PALETTE[scheme].map(parsed));
}

function distances(colors: readonly Rgb[]): Distances {
  const looks = colors.map(seen);
  const pair = looks.slice(1).map((look, at) => look.map((point, vision) => apart(point, looks[at]![vision]!)));
  const any = looks.map((_look, last) => VISION_NAMES.map((_name, vision) =>
    Math.min(...looks.slice(0, last + 1).flatMap((look, at) => looks.slice(0, at).map((other) => apart(look[vision]!, other[vision]!))))));
  const closing = looks.map((look) => look.map((point, vision) => apart(point, looks[0]![vision]!)));
  return { pair, any, closing };
}

/** The series that touch the first one in a ring of so many slices: the last,
 * and the last of each turn of the palette when it is used again. */
function ringEnds(slices: number, size: number): ReadonlySet<number> {
  if (slices < 3) return new Set();
  return new Set([(slices - 1) % size, ...(slices > size ? [size - 1] : [])].filter((at) => at > 0));
}

interface Candidate { color: Rgb; look: readonly Triple[]; base: number; cost: number }

/** Below this lightness a hue reads as black. */
const DARK_EDGE = 0.36;
/** Above it, on a dark ground, as white. */
const PALE_EDGE = 0.8;

/** A colour and its lighter, darker, stronger and paler steps that stand out
 * on the ground. A step costs what it loses of the colour. */
function steps(color: Rgb, base: number, ground: Rgb, wide = false): Candidate[] {
  const [light, a, b] = oklab(linear(color));
  const found: Candidate[] = [];
  // a light ground leaves only the darker half of a hue: finer steps through it
  const stride = oklab(linear(ground))[0] > 0.6 ? 0.03 : 0.05;
  const reach = wide ? 0.5 : 0.3;
  for (let shift = -Math.round(reach / stride); shift * stride <= reach; shift += 1) for (const strength of wide ? [1, 1.25, 1.5, 0.75, 2, 0.4] : [1, 1.25, 1.5, 0.75]) {
    const at = light + shift * stride;
    const step = shift || strength !== 1 ? fromOklab([at, a * strength, b * strength]) : color;
    if (!step || found.some(({ color: [r, g, bl] }) => Math.abs(r - step[0]) + Math.abs(g - step[1]) + Math.abs(bl - step[2]) < 12) || (shift && at < 0.17) || contrastRatio(step, ground) < SERIES_MIN_CONTRAST) continue;
    const cost = Math.abs(shift) * stride + (strength > 1 ? strength - 1 : (1 - strength) * 0.5) * 0.8 + Math.max(0, DARK_EDGE - at) * 2 + Math.max(0, at - PALE_EDGE) * 5;
    found.push({ color: step, look: seen(step), base, cost });
  }
  return found;
}

/** How many ways to each candidate are kept open at each series. */
const WAYS = 8;
/** The same in a ring, from each first colour. */
const RING_WAYS = 2;
/** Most charts have a few series: the first ones keep the skin's look first. */
const SLOT_WEIGHT = [8, 4, 3, 2, 1, 1, 1, 1];

/** The series' colours that keep every distance and lose the least of the
 * skin's look: the best ways through the candidates, one series at a time. */
function pick(candidates: readonly Candidate[], count: number, floors: Distances, ends: ReadonlySet<number>, starts: number): Candidate[] | null {
  if (!candidates.length) return null;
  const size = candidates.length;
  const far = VISION_NAMES.map((_name, vision) => {
    const table = new Float64Array(size * size);
    for (let i = 0; i < size; i += 1) for (let j = 0; j < i; j += 1) {
      table[i * size + j] = table[j * size + i] = apart(candidates[i]!.look[vision]!, candidates[j]!.look[vision]!);
    }
    return table;
  });
  /** For every two candidates, whether they are closer than that floor. */
  const close = (floor: readonly number[]) => {
    const table = new Uint8Array(size * size);
    for (let at = 0; at < table.length; at += 1) if (far.some((seenApart, vision) => seenApart[at]! < floor[vision]!)) table[at] = 1;
    return table;
  };
  interface Way { at: number; first: number; before: Way | null; cost: number }
  let ways: Way[] = [];
  for (let slot = 0; slot < count; slot += 1) {
    const next: Way[] = [];
    const beside = slot ? close(floors.pair[slot - 1]!) : null;
    const among = close(floors.any[slot]!);
    const closing = ends.has(slot) ? close(floors.closing[slot]!) : null;
    for (let at = 0; at < size; at += 1) {
      const { base, cost: own } = candidates[at]!;
      // the first series is the skin's own colour, the next follow its order
      const place = own + (slot ? base * 0.012 : base ? 100 : 0);
      if (!slot) { next.push({ at, first: at, before: null, cost: place * SLOT_WEIGHT[0]! }); continue; }
      const row = at * size;
      let open = 0;
      const opened = new Uint8Array(ends.size ? size : 0);
      // what comes next hangs on the last colour: the best ways to each stay
      // open, and in a ring, which ends on its first colour, to each from each
      for (const way of ways) {
        if (beside![row + way.at] || closing?.[row + way.first] || (ends.size && opened[way.first]! >= RING_WAYS)) continue;
        let again = 0;
        let clear = true;
        for (let step: Way | null = way; step && clear; step = step.before) {
          if (candidates[step.at]!.base === base) again = 0.12;
          clear = !among[row + step.at];
        }
        if (!clear) continue;
        next.push({ at, first: way.first, before: way, cost: way.cost + (place + again) * (SLOT_WEIGHT[slot] ?? 1) });
        if (ends.size) opened[way.first]! += 1;
        else if ((open += 1) === WAYS) break;
      }
    }
    ways = next.sort((first, second) => first.cost - second.cost);
    if (!slot && ends.size) ways = ways.slice(0, starts);
    if (!ways.length) return null;
  }
  const kept: Candidate[] = [];
  for (let step: Way | null = ways[0] ?? null; step; step = step.before) kept.unshift(candidates[step.at]!);
  return kept;
}

const palettes = new Map<string, string[]>();
function keepPalette(key: string, colors: string[]) {
  if (palettes.size > 40) palettes.clear();
  palettes.set(key, colors);
}

/** What a palette starts from: the skin's chart colours, then the shared hues,
 * and the ground they are drawn on. Null when the skin cannot be read. */
function skinInks(read: ReturnType<typeof skinReader>, scheme: "light" | "dark"): { own: Rgb[]; shared: Rgb[]; ground: Rgb } | null {
  const shared = CHART_PALETTE[scheme].map(parsed);
  const own = CHART_SLOTS.flatMap(({ token, hue }) => {
    const color = read(token);
    return color ? [hue < 0 ? color : mixColors(color, shared[hue]!, 0.5)] : [];
  });
  if (!own.length) return null;
  return { own, shared, ground: read("--color-inset") ?? (scheme === "dark" ? [0, 0, 0] : [255, 255, 255]) };
}

/** The colours of a chart's series in this skin: the skin's own first, then the
 * shared hues, each a step lighter or darker where it has to be. Every one
 * stands out on the chart's ground, and two series are never harder to tell
 * apart than in the shared palette, colour blind or not (#10173). A chart of a
 * few series (two, or four) keeps closer to the skin than one of eight. In a
 * ring the last slice touches the first, so that pair is held apart too. */
export function skinChartColors(read: ReturnType<typeof skinReader>, scheme: "light" | "dark", count: number = CHART_PALETTE.light.length, ring = false): string[] {
  const inks = skinInks(read, scheme);
  if (!inks) return [...CHART_PALETTE[scheme]];
  const { own, shared, ground } = inks;
  const size = count <= 2 ? 2 : count <= 4 ? 4 : shared.length;
  const floors = sharedDistances(scheme);
  // a skin made by hand may sit too close to its ground for all of it: a
  // little less distance then, never less contrast
  const search = (name: string, look: (held: Distances, share: number) => Candidate[] | null) => {
    const key = [name, scheme, ground, ...own].join("|");
    const kept = palettes.get(key);
    if (kept) return kept;
    let found: Candidate[] | null = null;
    for (const share of [1, 0.8, 0.6, 0.4, 0]) {
      const less = (rows: number[][]) => rows.map((row) => row.map((floor) => floor * share));
      found ??= look({ pair: less(floors.pair), any: less(floors.any), closing: less(floors.closing) }, share);
    }
    const colors = found?.map(({ color }) => toHex(color)) ?? [...CHART_PALETTE[scheme]];
    keepPalette(key, colors);
    return colors;
  };
  const candidates = (wide: boolean) => [...own, ...shared].flatMap((color, base) => steps(color, base, ground, wide));
  const colors = search(String(size), (held) => pick(candidates(false), size, held, new Set(), 0));
  const ends = ring ? ringEnds(count, size) : new Set<number>();
  const looks = colors.map((hex) => seen(parsed(hex)));
  if (![...ends].some((at) => looks[at]!.some((point, vision) => apart(point, looks[0]![vision]!) < floors.closing[at]![vision]!))) return colors;
  // the ring closes on a colour too near its first: one of its own, for the
  // slices it has. Its first slice stays the skin's own colour while it can.
  const slices = Math.min(count, shared.length);
  // Few slices leave room for no two of them to look alike, touching or not.
  const plain = (held: Distances, normal: number): Distances => ({ ...held, any: held.any.map((row) => row.map((floor, vision) => (vision ? floor : Math.max(floor, normal)))) });
  return search(`ring ${count}`, (held, share) => (share === 1 && slices <= 6
    ? pick(candidates(false), slices, plain(held, 0.17), ends, 16) ?? pick(candidates(false), slices, plain(held, 0.14), ends, 16) : null)
    ?? pick(candidates(false), slices, held, ends, 4) ?? pick(candidates(false), slices, held, ends, 16)
    ?? (share === 1 ? pick(candidates(true), slices, held, ends, 24) : null)
    ?? pick(candidates(share === 1), slices, held, ends, 120));
}

/** The twelve slices of Mermaid's own pies, light and dark: what a pie in the
 * skin's colours is held against. */
const MERMAID_PIE = {
  light: ["#ececff", "#ffffde", "#b5ff20", "#b9b9ff", "#ffff45", "#d7ff86", "#ff86ff", "#20ffff", "#ff2020", "#ff20ff", "#20ff90", "#ff5353"],
  dark: ["#0b0000", "#4d1037", "#3f5258", "#4f2f1b", "#6e0a0a", "#3b0048", "#995a01", "#154706", "#161722", "#00296f", "#01629c", "#cccccc"],
} as const;

/** Mermaid lays them over the ground at 70 %. */
const MERMAID_PIE_SHARE = 0.7;

/** The colours of a Mermaid pie in this skin, for its drawn slices in their
 * order; `drawn` says which of the source's slices those are, since Mermaid
 * hides one under 1 %. No two that touch are closer than in Mermaid's own pie,
 * the last and the first included; a skin with no room for that wears
 * Mermaid's. Past twelve they start over, as Mermaid's do. */
export function skinPieColors(read: ReturnType<typeof skinReader>, scheme: "light" | "dark", drawn: readonly number[]): string[] | null {
  const inks = skinInks(read, scheme);
  if (!inks || !drawn.length) return null;
  const { own, shared, ground } = inks;
  const key = ["pie", scheme, drawn, ground, ...own].join("|");
  let colors = palettes.get(key);
  if (!colors) {
    const mermaid = MERMAID_PIE[scheme];
    const worn = drawn.slice(0, mermaid.length).map((at) => mixColors(parsed(mermaid[at % mermaid.length]!), ground, MERMAID_PIE_SHARE));
    const { pair, any, closing } = distances(worn);
    // two slices that do not touch still have their own line in the legend: as
    // plainly another colour as they can be
    const held = (normal: number) => ({ pair, closing, any: any.map((row) => row.map((floor, vision) => (vision ? Math.min(floor, 0.05) : normal))) });
    const ends = ringEnds(drawn.length, worn.length);
    const candidates = (wide: boolean) => [...own, ...shared].flatMap((color, base) => steps(color, base, ground, wide));
    const look = (wide: boolean, normal: number) => pick(candidates(wide), worn.length, held(normal), ends, 8);
    const found = look(false, 0.17) ?? look(false, 0.12) ?? look(false, 0.05)
      // more steps to choose from, where the search stays short
      ?? (worn.length <= 10 ? look(true, 0.05) : null);
    colors = (found?.map(({ color }) => color) ?? worn).map(toHex);
    keepPalette(key, colors);
  }
  return colors;
}
