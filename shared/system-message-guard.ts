// Guards against internal runtime text leaking into user-facing assistant
// responses. When background tasks or subagents finish, ACP runtimes (like
// Google Antigravity or Anthropic harness) inject notifications into the model
// context using <SYSTEM_MESSAGE> wrappers, and a rebuilt context holds one
// bracketed line per earlier turn (digestPromptLine, server/digest.ts).
// Confused or echoing models can sometimes regurgitate either into the
// assistant message stream.
//
// What stays: the same text quoted inside a code block, which is content the
// person asked to see. Only a block that is certainly one in Markdown counts:
// opened in prose, closed by its own delimiter, inside one list item or quote,
// and holding the whole of any system message that starts in it.
// In doubt nothing is a quote any more, and the text is stripped as if there
// were no code block at all.

const TAG_NAME = "SYSTEM_(?:MESSAGE|NOTIFICATION)";
const SYSTEM_TAGS = ["<SYSTEM_MESSAGE>", "<SYSTEM_NOTIFICATION>", "</SYSTEM_MESSAGE>", "</SYSTEM_NOTIFICATION>"];
const INTERNAL_REGEX = new RegExp(`</?${TAG_NAME}>|\\[What .{1,200}? did in an earlier`, "i");
/** An opening tag, with the preamble the runtimes write in front of it. */
const PREAMBLE = "(?:The following is a|Notice: This is a)\\s*";
const OPEN = `(?:${PREAMBLE})?<${TAG_NAME}>`;
const OPEN_REGEX = new RegExp(OPEN, "i");
/** From an opening tag, or a preamble that names it, to the closing one. */
const BLOCK_REGEX = new RegExp(`^${OPEN}[\\s\\S]*?</${TAG_NAME}>`, "i");
const TAG_REGEX = new RegExp(`<(/?)${TAG_NAME}>`, "gi");
const CLOSE_REGEX = new RegExp(`</${TAG_NAME}>`, "gi");
const DIGEST_START_REGEX = /^\s*\[What .+? did in an earlier turn:/;
const DIGEST_HEAD = "[What ";
const DIGEST_TAIL = " did in an earlier turn:";
/** The longest name a bot can be given. */
const NAME_MAX = 100;

/** The list markers and quote signs before a fence, then its delimiter. */
const FENCE_REGEX = /^((?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*)(`{3,}(?!.*`)|~{3,})/;
/** Raw HTML and display math hold fence lines that open no code block. */
const OPAQUE_REGEX = /^(?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*(?:<(?!\/?SYSTEM_)[a-z!?/]|\$\$)/i;
const LIST_ITEM_REGEX = /^(?: {0,3}> ?)* {0,3}1[.)][ \t]/;

interface Fence { inside: string; delimiter: string }

function lineEnd(text: string, from: number): number {
  const at = text.indexOf("\n", from);
  return at < 0 ? text.length : at;
}

function continuesList(prefix: string, previous: string): boolean {
  const item = LIST_ITEM_REGEX.exec(previous)?.[0] ?? "";
  return /^[\s>]*/.exec(prefix)![0].length < item.length;
}

/** The code fence a line opens; "doubt" when only a full Markdown parser
 * could tell whether it opens one. */
function openingFence(line: string, previous: string): Fence | "doubt" | null {
  const found = FENCE_REGEX.exec(line);
  if (!found) return null;
  const [, prefix = "", delimiter = ""] = found;
  const afterText = previous.trim() !== "";
  // a quote sign with no space takes one of the next lines': their indent lies
  if (/>(?![ \t>])/.test(prefix)) return "doubt";
  // A deep indent may be indented code. Trimming the first line can turn
  // it into a fence without shifting its closing line along with it.
  if (/^(?: {4}| {0,3}\t)|>(?: {5}| {0,4}\t)/.test(prefix)) return "doubt";
  // Only a list starting at 1 can interrupt a paragraph. Repeated numbers
  // in prose do not establish a list on the preceding line.
  if (afterText && /\d/.test(prefix) && !/^\D*1\D*$/.test(prefix) && !continuesList(prefix, previous)) return "doubt";
  return { inside: prefix.replace(/[^>\s]/g, " "), delimiter };
}

/** Where the block opened by `fence` ends (its closing line included), or -1:
 * never closed, or a line leaves the list item or quote that holds it. */
function fenceEnd(text: string, from: number, fence: Fence): number {
  for (let pos = from; pos < text.length;) {
    const end = lineEnd(text, pos);
    const line = text.slice(pos, end);
    if (line.trimEnd() !== fence.inside.trimEnd()) {
      if (!line.startsWith(fence.inside)) return -1;
      const rest = line.slice(fence.inside.length);
      if (closesFence(rest, fence)) {
        // too deep to close a fence that no list holds, and lists are not tracked
        const deeper = rest.length - rest.trimStart().length;
        if (deeper && deeper + /\s*$/.exec(fence.inside)![0].length > 3) return -1;
        return Math.min(end + 1, text.length);
      }
    }
    pos = end + 1;
  }
  return -1;
}

function closesFence(rest: string, { delimiter }: Fence): boolean {
  const run = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.exec(rest)?.[1];
  return run !== undefined && run[0] === delimiter[0] && run.length >= delimiter.length;
}

/** The fence a removed block leaves open: its closing line follows the block. */
function fenceLeftOpen(body: string): Fence | null {
  let previous = "";
  for (let pos = lineEnd(body, 0) + 1; pos < body.length;) {
    const end = lineEnd(body, pos);
    const line = body.slice(pos, end);
    const fence = openingFence(line, previous);
    previous = line;
    pos = end + 1;
    if (!fence || fence === "doubt") continue;
    const after = fenceEnd(body, pos, fence);
    if (after < 0) return fence;
    pos = after;
  }
  return null;
}

/** Whether a system message starts in the code block text[from, to) and goes on
 * past its end: a closing tag comes later that no opening one after the block
 * explains. While the reply is being written that tag may still arrive. */
function messageLeavesBlock(text: string, from: number, to: number, writing: boolean): boolean {
  let open = false;
  for (const tag of text.slice(from, to).matchAll(TAG_REGEX)) open = !tag[1];
  if (!open) return false;
  // The info string is not quoted code. Its unclosed tag can still own the
  // text after the fence when a stream stops before the closing tag.
  if (OPEN_REGEX.test(text.slice(from, lineEnd(text, from)))) return true;
  open = false;
  for (const tag of text.slice(to).matchAll(TAG_REGEX)) {
    if (tag[1] && !open) return true;
    open = !tag[1];
  }
  return writing;
}

/** A whole line that is the context's record of an earlier turn, or the
 * beginning of one still being written. A sentence that mentions it stays. */
function isDigestLine(line: string, cut: boolean): boolean {
  const start = DIGEST_START_REGEX.exec(line)?.[0];
  if (!start) return false;
  if (!cut) return line.trimEnd().endsWith("]");
  // the name may hold brackets of its own
  const rest = line.slice(start.length);
  return rest.split("]").length <= rest.split("[").length;
}

/** The last line, cut before the colon of a record. A reply being written holds
 * back all that can still become one; a finished one was stopped there, and
 * only what can hardly be anything else goes. */
function beginsDigest(line: string, writing: boolean): boolean {
  const start = line.trimStart();
  if (!start.startsWith(DIGEST_HEAD)) return writing && start !== "" && DIGEST_HEAD.startsWith(start);
  if (start.includes("](")) return false;
  const rest = start.slice(DIGEST_HEAD.length);
  const least = writing ? 0 : " did in an earlier".length;
  for (let name = Math.min(NAME_MAX, rest.length - least); name >= 0 && rest.length - name < DIGEST_TAIL.length; name--) {
    if (DIGEST_TAIL.startsWith(rest.slice(name))) return true;
  }
  return false;
}

/** Strips leaked harness messages, prompt injection preambles and earlier-turn
 * records from text, keeping code blocks as written. `writing`: the text is
 * still arriving, so what may turn out to be internal is held back. */
export function stripLeakedSystemHarnessMessages(text: string | null | undefined, { writing = false } = {}): string {
  if (!text || typeof text !== "string") return "";
  // A streamed opening fence can expose the tag before its final ">" arrives.
  if (writing) {
    const tail = text.slice(-"</SYSTEM_NOTIFICATION>".length);
    const start = tail.lastIndexOf("<");
    if (start >= 0) {
      const partial = tail.slice(start).toUpperCase();
      if (SYSTEM_TAGS.some((tag) => tag.length > partial.length && tag.startsWith(partial))) {
        text = text.slice(0, start - tail.length);
      }
    }
  }
  if (!INTERNAL_REGEX.test(text) && !(writing && beginsDigest(text.slice(text.lastIndexOf("\n") + 1), true))) return text.trim();
  let out = "";
  let previous = "";
  let trusted = true;
  let pos = 0;
  while (pos < text.length) {
    const end = lineEnd(text, pos);
    const next = Math.min(end + 1, text.length);
    const line = text.slice(pos, end);
    if (OPAQUE_REGEX.test(line)) trusted = false;
    const fence = trusted ? openingFence(line, previous) : null;
    // else the rest of a line whose head was removed: no longer what was written
    const wholeLine = pos === 0 || text[pos - 1] === "\n";
    if (fence && fence !== "doubt" && wholeLine) {
      const after = fenceEnd(text, next, fence);
      if (after >= 0 && !messageLeavesBlock(text, pos, after, writing)) {
        out += text.slice(pos, after);
        previous = "";
        pos = after;
        continue;
      }
    }
    if (fence) trusted = false;

    const open = OPEN_REGEX.exec(line);
    if (open) {
      // the tag owns everything up to its closing tag, code blocks included
      const before = line.slice(0, open.index).replace(CLOSE_REGEX, "");
      if (!isDigestLine(before, true)) out += before;
      const start = pos + open.index;
      const block = BLOCK_REGEX.exec(text.slice(start))?.[0];
      if (!block) break;
      pos = start + block.length;
      const left = fenceLeftOpen(block);
      const tail = left && /^\r?\n?([^\n]*)(?:\n|$)/.exec(text.slice(pos));
      // A delimiter outside its list item or too deeply indented may
      // leave a real closing fence ahead. It cannot establish a quote.
      const closing = tail?.[1] ?? "";
      if (left && tail && closing.startsWith(left.inside) && closesFence(closing, left)) {
        pos += tail[0].length;
        if (out && !out.endsWith("\n")) out += "\n";
      } else if (left) trusted = false;
      previous = before;
      continue;
    }

    if (isDigestLine(line, false) || (end === text.length && (isDigestLine(line, true) || beginsDigest(line, writing)))) {
      pos = next;
      continue;
    }
    const kept = line.replace(CLOSE_REGEX, "");
    if (kept !== line && FENCE_REGEX.test(kept)) trusted = false;
    out += kept + text.slice(end, next);
    // Blank lines can belong to indented code. A numbered marker after
    // them may still be paragraph text, even with a fence on that line.
    if (kept.trim() || !/^(?: {4}| {0,3}\t)/.test(previous)) {
      previous = wholeLine ? kept : previous + kept;
    }
    pos = next;
  }
  return out.trim();
}

/** Returns true if the message text consists entirely of leaked system harness messages. */
export function isPureLeakedSystemHarnessMessage(text: string | null | undefined): boolean {
  if (!text || typeof text !== "string") return false;
  // If text has internal markers and stripping removes all non-whitespace content:
  return INTERNAL_REGEX.test(text) && stripLeakedSystemHarnessMessages(text).length === 0;
}
