// Room for the words of a diagram, so Mermaid never cuts one in its middle
// (#10173). A sequence diagram's own wrapping breaks a word that is wider than
// its line with a hyphen ("[urgen-t]"), and it always wraps the condition of a
// block. Texts are therefore broken here, at their spaces only, and a block
// whose condition holds a long word is given the width that word needs.

export const MERMAID_FONT = '"Geist Variable", -apple-system, BlinkMacSystemFont, "SF UI Text", "Segoe UI", system-ui, sans-serif';

export type Measure = (text: string, px: number) => number;

let canvas: CanvasRenderingContext2D | null | undefined;

/** How wide Mermaid finds a text, on the safe side: it measures the page's
 * sans-serif too. Without a canvas (static markup), a wide estimate. */
export const textWidth: Measure = (text, px) => {
  canvas ??= typeof document === "undefined" ? null : document.createElement("canvas").getContext?.("2d") ?? null;
  if (!canvas?.measureText) return text.length * px * 0.62;
  const widths = [MERMAID_FONT, "sans-serif"].map((font) => {
    canvas!.font = `400 ${px}px ${font}`;
    return canvas!.measureText(text).width;
  });
  return Math.max(...widths) * 1.03;
};

const BREAK = /<br\s*\/?>/i;
const NAME_PX = 14;
const NOTE_PX = 14;
const MESSAGE_PX = 16;
/** What Mermaid keeps for the tag of a block ("alt", "loop") beside its condition. */
const TAG_WIDTH = 50;
/** An arrow stops short of the two lifelines, or of the bars over them. */
const ARROW_SLACK = 16;

interface Layout { width: number; actorMargin: number; wrapPadding: number }
/** Mermaid's own, on a wide column. */
const WIDE: Layout = { width: 150, actorMargin: 50, wrapPadding: 10 };
/** Closed up for a phone's column. */
export const NARROW_SEQUENCE: Layout = { width: 74, actorMargin: 36, wrapPadding: 5 };

/** A text on as many lines as it takes, broken at its spaces only. */
function breakLines(text: string, room: number, px: number, measure: Measure): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && measure(longer, px) <= room) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

const ARROW = /^(.+?)(\s*(?:\(\))?\s*(?:<<)?(?:--?(?:>>|>|x|\)|\|?[\\/]{1,2})|[\\/]{1,2}\|?--?)\s*(?:\(\))?\s*[+-]?\s*)([^:]+?)(\s*:)(.*)$/;
const NOTE = /^(note\s+(?:left of|right of|over)\s+)([^:]+?)(\s*:)(.*)$/i;
const NAME = /^((?:create\s+)?(?:participant|actor)\s+)(.+?)(?:(\s+as\s+)(.+))?$/i;
const BLOCK = /^(?:loop|alt|opt|par_over|par|critical|break|rect|box)\b\s*(.*)$/i;
const SECTION = /^(?:else|and|option)\b\s*(.*)$/i;

/** A message or a note: what is drawn, and what a condition around it needs. */
interface Drawn { at: number; before: string; lines: string[]; px: number; padding: number; room: number; apart: number; need: number }

export interface SequenceFit { source: string; sequence: Record<string, number> }

/** A sequence diagram's source with its texts broken between words, and the
 * settings that leave its conditions their room. On a wide column the source
 * is Mermaid's own unless a condition would be cut. */
export function fitSequence(code: string, narrow: boolean, measure: Measure = textWidth): SequenceFit | null {
  const head = /^[ \t]*sequenceDiagram\b/m.exec(code);
  if (!head) return null;
  const layout = narrow ? NARROW_SEQUENCE : WIDE;
  const { width, wrapPadding } = layout;
  const gap = width + layout.actorMargin;
  const start = head.index + head[0].length;
  // a semicolon ends a statement, unless it closes an entity (#59;)
  const lines = code.slice(start).split("\n").flatMap((line) => (/^\s*%%/.test(line) ? [line] : line.split(/(?<!#\w+);/)));

  const order: string[] = [];
  const place = (name: string) => {
    const id = name.trim();
    if (!order.includes(id)) order.push(id);
    return order.indexOf(id);
  };
  let nameLines = 1;
  let actorMargin = layout.actorMargin;
  const drawn: Drawn[] = [];
  const blocks: { need: number; from: number }[] = [];

  /** The lines of a text, or null when it must stay as it was written. */
  const broken = (text: string, room: number, px: number): string[] | null => {
    const words = text.trim().replace(/^wrap:/i, "").trim();
    if (!words || BREAK.test(words) || words.includes("$$") || /^nowrap:/i.test(words)) return null;
    return narrow ? breakLines(words, room, px, measure) : [words];
  };
  const widest = (texts: readonly string[], px: number) => Math.max(0, ...texts.map((text) => measure(text, px)));
  /** The width a block needs for the longest word of its condition. */
  const conditionNeed = (text: string) => {
    if (!text.trim() || BREAK.test(text)) return 0;
    return widest(`[${text.trim()}]`.split(/\s+/).map((word) => `${word} `), MESSAGE_PX) + TAG_WIDTH + 2 * wrapPadding + 2;
  };
  const draw = (at: number, before: string, text: string, px: number, padding: number, apart: number, own: number) => {
    const written = broken(text, own - 2 * padding, px);
    const shown = written ?? text.trim().split(BREAK);
    const room = Math.max(width, widest(shown, px) + 2 * padding, px === MESSAGE_PX && apart ? apart * gap - ARROW_SLACK : 0);
    drawn.push({ at, before, lines: written ?? [], px, padding, room, apart, need: 0 });
  };

  const out = lines.map((line, at) => {
    const indent = /^\s*/.exec(line)![0];
    const text = line.trim();
    if (!text || text.startsWith("%%")) return line;
    const name = NAME.exec(text);
    if (name) {
      const [, keyword, id, as, label] = name as unknown as [string, string, string, string?, string?];
      place(id.split("@{")[0]!);
      if (id.includes("@{") || (!label && !/^[\p{L}\p{N}_]+(?: [\p{L}\p{N}_]+)+$/u.test(id))) return line;
      const written = broken(label ?? id, width - 2 * wrapPadding, NAME_PX);
      if (!written) return line;
      nameLines = Math.max(nameLines, written.length);
      return narrow ? `${indent}${keyword}${id}${as ?? " as "}${written.join("<br/>")}` : line;
    }
    const block = BLOCK.exec(text);
    if (block) {
      const quiet = /^(?:rect|box)\b/i.test(text);
      blocks.push({ need: quiet ? 0 : conditionNeed(block[1]!), from: drawn.length });
      return line;
    }
    const section = SECTION.exec(text);
    if (section && blocks.length) {
      const open = blocks.at(-1)!;
      open.need = Math.max(open.need, conditionNeed(section[1]!));
      return line;
    }
    if (/^end$/i.test(text)) {
      // Mermaid gives a condition the width of the last thing its block draws
      const closed = blocks.pop();
      const last = drawn.at(-1);
      if (closed && last && drawn.length > closed.from) last.need = Math.max(last.need, closed.need);
      return line;
    }
    const note = NOTE.exec(text);
    if (note) {
      const [, before, over, colon, words] = note as unknown as string[];
      const seats = over!.split(",").map(place);
      const apart = Math.max(...seats) - Math.min(...seats);
      draw(at, `${indent}${before}${over}${colon} `, words!, NOTE_PX, 10, apart, apart ? apart * gap + layout.actorMargin : width + 20);
      return line;
    }
    const message = ARROW.exec(text);
    if (message) {
      const [, from, arrow, to, colon, words] = message as unknown as string[];
      const apart = Math.abs(place(from!) - place(to!));
      draw(at, `${indent}${from}${arrow}${to}${colon} `, words!, MESSAGE_PX, wrapPadding, apart, apart ? apart * gap - ARROW_SLACK + 2 * wrapPadding : width + 30);
    }
    return line;
  });

  for (const { at, before, lines: shown, px, padding, room, apart, need } of drawn) {
    if (!shown.length) continue;
    const texts = [...shown];
    if (need > room && px === NOTE_PX && apart) {
      // a note over two people is as wide as they are apart
      actorMargin = Math.max(actorMargin, Math.ceil((need - apart * width) / (apart + 1)));
    } else if (need > room) {
      // spaces no line breaks at, around the longest line; Mermaid trims plain ones
      const longest = texts.reduce((best, text, index) => (measure(text, px) > measure(texts[best]!, px) ? index : best), 0);
      const side = " ".repeat(Math.ceil((need - 2 * padding - measure(texts[longest]!, px)) / 2 / Math.max(1, measure(" ", px) / 1.03)));
      texts[longest] = `⁠${side}${texts[longest]}${side}⁠`;
    }
    if (narrow || texts.some((text, index) => text !== shown[index])) out[at] = `${before}${texts.join("<br/>")}`;
  }
  const sequence: Record<string, number> = narrow || actorMargin !== layout.actorMargin ? { actorMargin } : {};
  if (narrow) Object.assign(sequence, { width, wrapPadding, ...(nameLines > 3 ? { height: nameLines * 17 + 14 } : {}) });
  return { source: code.slice(0, start) + out.join("\n"), sequence };
}

/** The settings of the two types that lay a word out in a box of a set width
 * and hide or break what is past it: a service's name, one and a half times
 * its icon, and a kanban card. Null when Mermaid's own width holds them. */
export function roomForWords(code: string, measure: Measure = textWidth): { architecture: { iconSize: number } } | { kanban: { sectionWidth: number } } | null {
  const longest = (texts: readonly string[], px: number) => Math.max(0, ...texts.flatMap((text) => text.split(/\s+/)).map((word) => measure(word, px)));
  if (/^[ \t]*architecture(?:-beta)?\b/m.test(code)) {
    const names = [...code.matchAll(/^[ \t]*service\b[^[\n]*\[([^\]\n]*)\]/gm)].map(([, name]) => name!);
    const iconSize = Math.ceil((longest(names, MESSAGE_PX) + 8) / 1.5);
    return iconSize > 80 ? { architecture: { iconSize } } : null;
  }
  if (/^[ \t]*kanban\b/m.test(code)) {
    const cards = code.split("\n").slice(1).map((line) => /[[({]+"?([^\])}"]*)/.exec(line)?.[1] ?? line);
    const sectionWidth = Math.ceil(longest(cards, MESSAGE_PX) + 40);
    return sectionWidth > 200 ? { kanban: { sectionWidth } } : null;
  }
  return null;
}
