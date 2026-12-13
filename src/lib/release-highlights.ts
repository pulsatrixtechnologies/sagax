const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Optional "à la une" blocks in docs/releases/X.Y.Z.md. Each block is one
// highlighted change (a title, two lines, an image shipped beside the notes,
// and an optional second image for a dark theme).
// The long notes hide the blocks: they are HTML comments, and the notes
// window already strips comments. A file with none is unchanged.

export interface ReleaseHighlight {
  title: string;
  /** Exactly two lines, in order. */
  lines: readonly [string, string];
  /** Path relative to docs/releases/, for example images/0.9.0/tools.svg. */
  image: string;
  /** Optional dark-theme path. Absent: the light image is used. */
  imageDark?: string;
}

const ENGLISH = /^(?:## English|<h2[^>]*>\s*English\s*<\/h2>)[ \t]*$/m;
// Complete comments only. An opener with no `-->` is reported below.
const BLOCK = /<!--[ \t]*une\b[^\n]*\n([\s\S]*?)-->/g;
const HIGHLIGHT_OPEN = /<!--[ \t]*une\b/;
const IMAGE_PATH = /^images\/(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*\.(?:svg|png|webp|jpg|jpeg)$/;
const TITLE_MAX = 100;
const LINE_MAX = 200;

export interface HighlightRead {
  highlights: ReleaseHighlight[];
  /** Empty when every block in this section is well formed. */
  problems: string[];
}

function readBlock(body: string): { highlight: ReleaseHighlight } | { problem: string } {
  const rows = body.split("\n").map((row) => row.trim()).filter(Boolean);
  const title: string[] = [];
  const lines: string[] = [];
  const image: string[] = [];
  const imageDark: string[] = [];
  for (const row of rows) {
    const match = /^(title|line|image-dark|image):\s*(.*)$/.exec(row);
    if (!match) return { problem: "has an unrecognized line" };
    const value = match[2]!.trim();
    if (!value) return { problem: `has an empty ${match[1]}` };
    if (match[1] === "title") title.push(value);
    else if (match[1] === "line") lines.push(value);
    else if (match[1] === "image-dark") imageDark.push(value);
    else image.push(value);
  }
  const optionalDark = rows.length === 5 && rows[4]?.startsWith("image-dark:") === true;
  if (title.length !== 1 || lines.length !== 2 || image.length !== 1 || imageDark.length > 1 || rows[0]?.startsWith("title:") !== true
    || rows[1]?.startsWith("line:") !== true || rows[2]?.startsWith("line:") !== true || rows[3]?.startsWith("image:") !== true
    || (rows.length !== 4 && !optionalDark)) {
    return { problem: "must be title, line, line, image, in that order" };
  }
  if (title[0]!.length > TITLE_MAX) return { problem: `has a title longer than ${TITLE_MAX} characters` };
  if (lines.some((line) => line.length > LINE_MAX)) return { problem: `has a line longer than ${LINE_MAX} characters` };
  const outside = "has an image path outside the notes folder (images/name.svg, png, webp or jpg, no parent segment, no URL)";
  if (!IMAGE_PATH.test(image[0]!)) return { problem: outside };
  if (imageDark[0] && !IMAGE_PATH.test(imageDark[0])) return { problem: outside };
  const highlight: ReleaseHighlight = { title: title[0]!, lines: [lines[0]!, lines[1]!], image: image[0]! };
  if (imageDark[0]) highlight.imageDark = imageDark[0];
  return { highlight };
}

/** True when a highlight opener has no closing `-->`. Complete comments are skipped. */
function unmatchedHighlightOpener(text: string): boolean {
  let from = 0;
  while (from < text.length) {
    const open = text.indexOf("<!--", from);
    if (open < 0) return false;
    const close = text.indexOf("-->", open + 4);
    if (close < 0) return HIGHLIGHT_OPEN.test(text.slice(open));
    from = close + 3;
  }
  return false;
}

/** Highlight blocks in one language section. Invalid blocks are reported and not returned. */
export function readReleaseHighlights(section: string, side = "notes"): HighlightRead {
  const text = String(section ?? "").replace(/\r\n/g, "\n");
  const highlights: ReleaseHighlight[] = [];
  const problems: string[] = [];
  let index = 0;
  for (const match of text.matchAll(BLOCK)) {
    index += 1;
    const read = readBlock(match[1] ?? "");
    if ("problem" in read) problems.push(`${side} highlight block ${index} ${read.problem}.`);
    else highlights.push(read.highlight);
  }
  // The loop above never sees an opener that has no closing comment.
  if (unmatchedHighlightOpener(text)) problems.push(`${side} has an unmatched highlight opener.`);
  return { highlights, problems };
}

/**
 * Problems for a whole notes file. None when the file has no highlight
 * blocks. When it has any, both languages need the same count, every block
 * must be well formed, and every image must exist under docs/releases/.
 */
export function releaseHighlightProblems(
  markdown: string,
  imageExists: (relativePath: string) => boolean,
): string[] {
  const text = String(markdown ?? "").replace(/\r\n/g, "\n");
  const match = ENGLISH.exec(text);
  if (!match) return [];
  const french = readReleaseHighlights(text.slice(0, match.index), "French");
  const english = readReleaseHighlights(text.slice(match.index + match[0].length), "English");
  if (french.problems.length || english.problems.length) return [...french.problems, ...english.problems];
  if (french.highlights.length === 0 && english.highlights.length === 0) return [];
  if (french.highlights.length !== english.highlights.length) {
    const side = (count: number, name: string) => `${count} ${name} highlight${count === 1 ? "" : "s"}`;
    return [`has ${side(french.highlights.length, "French")} and ${side(english.highlights.length, "English")}. Write the same changes on both sides.`];
  }
  const seen = new Set<string>();
  for (const item of [...french.highlights, ...english.highlights]) {
    for (const path of [item.image, item.imageDark]) {
      if (!path || seen.has(path)) continue;
      seen.add(path);
      if (!imageExists(path)) {
        return [`highlight image ${path} is missing. Ship the file under docs/releases/.`];
      }
    }
  }
  return [];
}

/**
 * Two to four plain lines from a release's notes, for the update card.
 *
 * The notes come from the update feed as published: the GitHub provider
 * gives the release body as HTML, a generic feed often gives Markdown. Each
 * release here opens its items with a bold lead ("**Faster start.** After the
 * first launch…"), so an item reads as its lead when it has one and as its
 * first sentence when not. Group labels ("**Chats:**"), headings and
 * references (#1234, by @someone in a link) are not highlights.
 */
export function releaseHighlights(notes: string | undefined, max = 4): string[] {
  if (!notes?.trim()) return [];
  let stripped = notes
    .replace(/\r\n?/g, "\n")
    .replace(/<\s*(strong|b)\s*>/gi, "**")
    .replace(/<\s*\/\s*(strong|b)\s*>/gi, "**")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\s*\/\s*(li|p|h[1-6]|ul|ol)\s*>|<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*h[1-6][^>]*>/gi, "\n# ");
  // repeat until stable: removing one tag can join the halves of another
  for (let prev = ""; prev !== stripped; ) {
    prev = stripped;
    stripped = stripped.replace(/<[^>]+>/g, "");
  }
  const markdown = stripped
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
  const out: string[] = [];
  for (const raw of markdown.split("\n")) {
    const item = /^\s*[-*+]\s+(.*)$/.exec(raw)?.[1]?.trim();
    if (!item) continue;
    const lead = /^\*\*(.+?)\*\*/.exec(item)?.[1]?.trim();
    // a bold label that only names a group of sub-items
    if (lead?.endsWith(":") && item.replace(/^\*\*.+?\*\*/, "").trim() === "") continue;
    let line = lead ?? (/^(.+?[.!?])(\s|$)/.exec(item)?.[1] ?? item);
    line = line
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\s+by @[\w-]+ in \S+$/i, "")
      .replace(/\s*\((?:#\d+(?:,\s*)?)+\)/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[*_`~]+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (line.length < 3) continue;
    if (line.length > 110) {
      const cut = graphemes.segment(line).containing(107)?.index ?? 107;
      line = `${line.slice(0, cut).trimEnd()}…`;
    }
    if (!out.includes(line)) out.push(line);
    if (out.length >= max) break;
  }
  return out;
}
