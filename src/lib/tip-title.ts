// What the tooltip layer (tip-layer.ts) does to a control's `title`: takes it
// away for the time the app's own tooltip stands for it, so the browser never
// draws its own over it, and gives it back. The attribute is emptied, never
// removed: `title=""` stops the browser's tooltip, its ancestors' included,
// and still matches the stylesheets' `[title]` selectors.
//
// A screen reader hears the same thing all along. A control named by its
// title alone carries the text as `aria-label` meanwhile, one described by it
// as `aria-description`.

/** The attributes a control's name, description or tooltip comes from. */
export const TITLE_ATTRIBUTES = ["title", "aria-label", "aria-labelledby", "aria-description", "aria-describedby"];

type StandIn = "aria-label" | "aria-description";

/** A title taken from its control, and what stands for it. */
export interface HeldTitle {
  title: string;
  /** null once the app wrote the attribute itself: it is no longer ours. */
  standIn: StandIn | null;
}

const filled = (value: string | null | undefined) => Boolean(value?.trim());

function referenced(element: Element, attribute: string): boolean {
  const ids = element.getAttribute(attribute)?.split(/\s+/).filter(Boolean) ?? [];
  return ids.some((id) => filled(element.ownerDocument.getElementById(id)?.textContent));
}

/** The words an element's own content gives its name (text, a picture's alt). */
function contentName(element: Element, matchingTitle?: string): string {
  let name = "";
  for (const node of element.childNodes) {
    let part: string;
    if (node.nodeType === Node.TEXT_NODE) part = node.nodeValue ?? "";
    else if (node instanceof Element) {
      if (node.getAttribute("aria-hidden") === "true" || node.checkVisibility?.({ visibilityProperty: true }) === false) continue;
      const own = [node.getAttribute("aria-label"), node.getAttribute("alt")].find(filled) ?? contentName(node, matchingTitle);
      part = ` ${filled(own) ? own : node.getAttribute("title") ?? ""} `;
    } else continue;
    // When testing a duplicate description, one visible fragment absent
    // from the title rules out a match, even inside a nested message.
    if (matchingTitle !== undefined) {
      const fragment = part.replace(/\s+/g, " ").trim();
      if (!matchingTitle.includes(fragment)) return fragment;
    }
    name += part;
  }
  return name.replace(/\s+/g, " ").trim();
}

// How the browser reads a title depends on the role: a control named by its
// words, a plain box or a run of text that takes no name at all, and the rest
// (a group, a list row, a status), whose title is the name.
const BY_CONTENT = /^(button|link|menuitem|menuitemcheckbox|menuitemradio|option|tab|treeitem|checkbox|radio|switch|heading|cell|gridcell|columnheader|rowheader|tooltip)$/;
const BY_CONTENT_TAGS = /^(BUTTON|A|SUMMARY|H[1-6]|TD|TH)$/;
const NAMELESS = /^(none|presentation|generic|paragraph|code|time|strong|emphasis)$/;
const NAMELESS_TAGS = /^(DIV|SPAN|P|TIME|CODE|KBD|EM|STRONG|B|I|SMALL|SUB|SUP|PRE|DEL|INS|MARK|U|S|LABEL)$/;

/** The name a control has without its title: null when it has none, and the
 * title is then its name. */
function nameWithoutTitle(element: Element): string | null {
  const label = element.getAttribute("aria-label");
  if (filled(label) || referenced(element, "aria-labelledby")) return label ?? "";
  if (element instanceof HTMLImageElement) return element.getAttribute("alt");
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    if (element instanceof HTMLInputElement && /^(button|submit|reset)$/.test(element.type) && filled(element.value)) return element.value;
    return [...element.labels ?? []].map((label) => contentName(label)).find(filled) ?? null;
  }
  const role = element.getAttribute("role")?.trim().split(/\s+/)[0];
  if (role ? NAMELESS.test(role) : NAMELESS_TAGS.test(element.tagName)) return "";
  const byContent = role === "row" || element.tagName === "TR"
    ? element.closest('[role="grid"], [role="treegrid"]') !== null
    : role ? BY_CONTENT.test(role) : BY_CONTENT_TAGS.test(element.tagName);
  return (byContent && contentName(element)) || null;
}

/** As the browser reads the attribute: the name of a control without one, else
 * its description, unless its words say the same or it has another. */
function standInFor(element: Element, title: string): StandIn | null {
  if (!filled(title)) return null;
  const name = nameWithoutTitle(element);
  if (name === null) return "aria-label";
  if (!(element instanceof HTMLImageElement) && !filled(element.getAttribute("aria-label")) &&
    (name || contentName(element, title)) === title.trim()) return null;
  return filled(element.getAttribute("aria-description")) || referenced(element, "aria-describedby") ? null : "aria-description";
}

export function holdTitle(element: Element, title = element.getAttribute("title") ?? ""): HeldTitle {
  const standIn = standInFor(element, title);
  if (standIn) element.setAttribute(standIn, title);
  element.setAttribute("title", "");
  return { title, standIn };
}

/** Takes the stand-in away and gives the title back; `null` when the app
 * removed the title meanwhile. */
export function releaseTitle(element: Element, held: HeldTitle, title: string | null = held.title): void {
  if (held.standIn) element.removeAttribute(held.standIn);
  if (title === null) element.removeAttribute("title");
  else element.setAttribute("title", title);
}

/** The most pieces of text read under one control. */
const MAX_TEXTS = 200;
const WORD = /[\p{L}\p{N}]/u;

interface VisibleText { node: Text; start: number; end: number }

/** The text a person sees in an element, blanks dropped, and where its words
 * start. Text kept for screen readers only is not seen. */
function visibleText(element: Element): { text: string; starts: Set<number>; parts: VisibleText[] } {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const parts: VisibleText[] = [];
  const starts = new Set<number>();
  let text = "";
  for (let node = walker.nextNode() as Text | null; node && parts.length < MAX_TEXTS; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!parent || !filled(node.data)) continue;
    if (parent.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false) continue;
    const box = parent.getBoundingClientRect();
    if (box.width <= 1 && box.height <= 1 && parent !== element) continue;
    const start = text.length;
    for (const word of node.data.toLowerCase().split(/\s+/)) {
      if (!word) continue;
      starts.add(text.length);
      text += word;
    }
    parts.push({ node, start, end: text.length });
  }
  starts.add(text.length);
  return { text, starts, parts };
}

/** Whether a box around the text hides some of it (an ellipsis, a line clamp). */
function isCut(node: Text, element: Element): boolean {
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  const words = range.getBoundingClientRect();
  let beyond = 0;
  for (let box = node.parentElement; box && beyond <= 3; box = box.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(box);
    if (/auto|scroll/.test(overflowX + overflowY)) return false;
    if (/hidden|clip/.test(overflowX + overflowY)) {
      const frame = box.getBoundingClientRect();
      if (box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight + 1) return true;
      if (words.left < frame.left - 0.5 || words.right > frame.right + 0.5 || words.bottom > frame.bottom + 2) return true;
    }
    if (beyond || box === element) beyond += 1;
  }
  return false;
}

/** The title says only what the control already shows, in full: each of its
 * lines is there to read. */
export function repeatsVisibleText(element: Element, title: string): boolean {
  const { text, starts, parts } = visibleText(element);
  if (!text) return false;
  const shown = (wanted: string) => {
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
      const end = at + wanted.length;
      const whole = (starts.has(at) || !WORD.test(text[at - 1]!)) && (starts.has(end) || !WORD.test(text[end]!));
      if (whole && !parts.some((part) => part.start < end && part.end > at && isCut(part.node, element))) return true;
    }
    return false;
  };
  return title.split("\n").map((line) => line.toLowerCase().replace(/\s+/g, "")).every((line) => !line || shown(line));
}
