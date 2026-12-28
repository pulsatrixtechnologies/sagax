import { plainTopicTitle } from "../shared/plain-text.ts";
import { openHeldSecretAt, openPrivateKeyAt, redactCutSecrets } from "../shared/redact.ts";
import { redactSecretsInText } from "./redact.ts";
import { toolResultPrefix } from "./tools/tool-results.ts";

/** What a task is called before its first message names it. */
export const UNTITLED_TASK = "New task";
export const UNTITLED_THREAD = "New thread";

/** How a thread title is stored: one trim, one cut. Every title arrives
 * through this — the name a bot passes to createTask and the name a person
 * types in the sidebar alike — which is what makes "is this title still
 * the one the machine made?" a question you can answer by comparing. */
const TASK_TITLE_MAX = 80;
export function threadTitleFrom(title?: string): string {
  return plainTopicTitle(title ?? "").slice(0, TASK_TITLE_MAX) || UNTITLED_THREAD;
}

const PASTE_WRAPPER_LINE = /^\s*<\/?pasted-text(?:\s+index="\d+")?\s*>\s*$/i;

/** How much of a first line its title is read from. */
const TITLE_SOURCE_MAX = 4_096;

/** The start of a long line, which is all a title needs. The cut leaves no
 * part of a secret behind: a key, a private key block or a held value that it
 * would split no longer looks like one to the redaction that follows. */
function titleSource(line: string): string {
  if (line.length <= TITLE_SOURCE_MAX) return line;
  let head = toolResultPrefix(line, TITLE_SOURCE_MAX);
  const space = head.lastIndexOf(" ");
  const atWord = space > TITLE_SOURCE_MAX / 2;
  if (atWord) head = head.slice(0, space);
  head = head.slice(0, openHeldSecretAt(head).start);
  const key = openPrivateKeyAt(head);
  if (key !== -1) head = head.slice(0, key);
  return atWord ? head : redactCutSecrets(`${head}…`);
}

/** A task's name, taken from the first thing you asked it to do. */
export function titleFromMessage(text: string): string {
  // Redact before cutting: a key cut short no longer looks like a key, and
  // its start would stay in the title (and in every copy of it).
  const lines = text.trim().split("\n");
  // A message that opens with a paste is named by the pasted text, not the wrapper the composer puts around it.
  const opensWithPaste = PASTE_WRAPPER_LINE.test(lines[0]!) && /<\/pasted-text>/i.test(text);
  const line = plainTopicTitle(redactSecretsInText(titleSource(opensWithPaste ? firstPastedLine(lines) : lines[0]!.trim())));
  return line.length > 48 ? `${toolResultPrefix(line, 47)}…` : line || UNTITLED_TASK;
}

/** The first non-empty line inside a pasted-text block; attachment tags between blocks are skipped. */
function firstPastedLine(lines: string[]): string {
  let inPaste = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (PASTE_WRAPPER_LINE.test(line)) inPaste = !line.startsWith("</");
    else if (inPaste && line) return line;
  }
  return "";
}

/** One usable line out of a model's title reply: the first line, no
 * surrounding quotes, code fences, or markdown decoration, no trailing
 * period, single spaces — or null when what came back is empty, too long
 * to be a title, or otherwise not a plain name. The caller keeps its
 * fallback then. */
export function titleFromLlm(raw: string): string | null {
  const line = plainTopicTitle(raw.trim().split("\n")[0]!)
    .replace(/^[#*\-\u2022]+/, "")
    .replace(/^["'\u201C\u201D\u2018\u2019\u0060]+/, "")
    // (each run is tried from its first character only)
    .replace(/(?<!["'\u201C\u201D\u2018\u2019\u0060])["'\u201C\u201D\u2018\u2019\u0060]+$/, "")
    // decoration the quotes were hiding: "## Deploy app" keeps its
    // markers through the strips above, which never reach past a quote
    .replace(/^[#*\-\u2022]+/, "")
    .replace(/(?<![#*])[#*]+$/, "")
    .replace(/(?<![.\u3002])[.\u3002]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length >= 1 && line.length <= 48 ? line : null;
}
