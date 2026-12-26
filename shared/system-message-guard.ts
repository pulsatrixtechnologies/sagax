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
// opened in prose, closed by its own delimiter, inside one list item or quote.
// In doubt nothing is a quote any more, and the text is stripped as if there
// were no code block at all.

const TAG_NAME = "SYSTEM_(?:MESSAGE|NOTIFICATION)";
const INTERNAL_REGEX = new RegExp(`</?${TAG_NAME}>|\\[What .+ did in an earlier turn:`, "i");
/** An opening tag, with the preamble the runtimes write in front of it. */
const PREAMBLE = "(?:The following is a|Notice: This is a)\\s*";
const OPEN = `(?:${PREAMBLE})?<${TAG_NAME}>`;
const OPEN_REGEX = new RegExp(OPEN, "i");
/** From an opening tag to its closing one. A preamble may name the tag on a
 * line of its own; the block then starts right after that line. */
const BLOCK_REGEX = new RegExp(`^(?:${PREAMBLE}<${TAG_NAME}>[^\\n]*\\n*)?${OPEN}[\\s\\S]*?</${TAG_NAME}>`, "i");
const CLOSE_REGEX = new RegExp(`</${TAG_NAME}>`, "gi");
const DIGEST_START_REGEX = /^\s*\[What .+? did in an earlier turn:/;

/** The list markers and quote signs before a fence, then its delimiter. */
const FENCE_REGEX = /^((?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*)(`{3,}(?!.*`)|~{3,})/;
/** Raw HTML and display math hold fence lines that open no code block. */
const OPAQUE_REGEX = /^(?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*(?:<(?!\/?SYSTEM_)[a-z!?/]|\$\$)/i;
const LIST_ITEM_REGEX = /^[\s>]*(?:[-*+]|\d{1,9}[.)])[ \t]/;

interface Fence { inside: string; delimiter: string }

function lineEnd(text: string, from: number): number {
  const at = text.indexOf("\n", from);
  return at < 0 ? text.length : at;
}

/** The code fence a line opens; "doubt" when only a full Markdown parser
 * could tell whether it opens one. */
function openingFence(line: string, previous: string): Fence | "doubt" | null {
  const found = FENCE_REGEX.exec(line);
  if (!found) return null;
  const [, prefix = "", delimiter = ""] = found;
  const afterText = previous.trim() !== "";
  // in the middle of a paragraph neither a deep indent nor a list that does
  // not start at 1 opens anything
  if (afterText && /^(?: {4}| {0,3}\t)/.test(prefix)) return "doubt";
  if (afterText && /\d/.test(prefix) && !/^\D*1\D*$/.test(prefix) && !LIST_ITEM_REGEX.test(previous)) return "doubt";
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
  const run = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(rest)?.[1];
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

/** A whole line that is the context's record of an earlier turn, or the
 * beginning of one still being written. A sentence that mentions it stays. */
function isDigestLine(line: string, cut: boolean): boolean {
  if (!DIGEST_START_REGEX.test(line)) return false;
  return cut ? line.split("[").length > line.split("]").length : line.trimEnd().endsWith("]");
}

/** Strips leaked harness messages, prompt injection preambles and earlier-turn
 * records from text, keeping code blocks as written. */
export function stripLeakedSystemHarnessMessages(text: string | null | undefined): string {
  if (!text || typeof text !== "string") return "";
  if (!INTERNAL_REGEX.test(text)) return text.trim();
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
    // the rest of a line whose head was removed: no longer what was written
    if (fence && fence !== "doubt" && (pos === 0 || text[pos - 1] === "\n")) {
      const after = fenceEnd(text, next, fence);
      if (after >= 0) {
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
      const tail = left && /^\s*?\n?(.*)(?:\n|$)/.exec(text.slice(pos));
      if (left && tail && closesFence((tail[1] ?? "").trimStart(), left)) {
        pos += tail[0].length;
        if (out && !out.endsWith("\n")) out += "\n";
      }
      previous = before;
      continue;
    }

    if (isDigestLine(line, false) || (end === text.length && isDigestLine(line, true))) {
      pos = next;
      continue;
    }
    const kept = line.replace(CLOSE_REGEX, "");
    if (kept !== line && FENCE_REGEX.test(kept)) trusted = false;
    out += kept + text.slice(end, next);
    previous = kept;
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
