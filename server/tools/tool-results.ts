// Overflow of a built-in agents tool result, not another history store.
// Authorize the live turn before using this cache; ownership is BOTH the bot
// and conversation, so room speakers and sibling threads cannot share IDs.
//
// A saved result lives as long as its conversation does (D-20261128-017):
// there is no clock on it. It goes when its thread goes (dropThread: the
// person deleted the conversation, or it was made confidential), when the
// cache needs room, or on restart. The transcript stays the durable record;
// this cache only saves the model from running the action again to see the
// part of its answer that was cut.
//
// A teammate's long report is held under an id its assignment gives it
// (saveAs): every resume that shows the report again reuses that one entry
// instead of pushing the conversation's other results out, and after a
// restart the read rebuilds it from the result the runtime keeps for the
// requester (restore), so the middle of the report stays readable (review of
// #5708).
//
// Paging by character offset is the last resort. When the saved text reads as
// JSON, the model queries it with JMESPath, the same query that answers a
// connector's result handle (server/mcp/mcp-shape.ts), and only the selected
// part comes back: a large roster costs one narrow query instead of pages.
import { randomUUID } from "node:crypto";
import jmespath from "jmespath";
import { describeShape, exampleQuery } from "../mcp/mcp-shape.ts";
import { redactSecretsInText } from "../redact.ts";

export const TOOL_RESULT_PREVIEW_CHARS = 16_000;
export const TOOL_RESULT_MAX_CHARS = 128 * 1024;
/** How long one JMESPath expression may be. The bound is an input limit like
 * the text bound above, not a claim that a longer query could be wrong. */
export const TOOL_RESULT_QUERY_MAX_CHARS = 2_000;
const MAX_RESULTS = 128;
const MAX_RESULTS_PER_OWNER = 16;
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_OWNER_BYTES = 2 * 1024 * 1024;
/** The id shape tool_result_read takes and the internal route checks. */
const RESULT_ID = /^r-[0-9a-f-]{36}$/;

export function toolResultPrefix(text: string, chars: number): string {
  const prefix = text.slice(0, chars);
  const last = prefix.charCodeAt(prefix.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? prefix.slice(0, -1) : prefix;
}

type Owner = { botId: string; threadId: string };
type SavedResult = Owner & { text: string; bytes: number; truncated: boolean };

/** Where a result the cache no longer holds (a restart emptied it) can still
 * come from: the whole text for this owner under this id, or nothing. The
 * owner check is the source's own. */
export type RestoreResult = (owner: Owner, id: string) => string | undefined;

/** One preview-sized window of a saved result, from an offset or a query.
 * `length` is what is left to walk: the saved text, or the query's answer. */
export type ResultPage = {
  id: string;
  text: string;
  offset: number;
  nextOffset: number;
  length: number;
  truncated: boolean;
  /** Present when the window walks a query's answer rather than the saved text. */
  query?: string;
};

/** Why a query did not run, in words the model can act on: what to pass, or
 * how to narrow, never a stack trace. */
export type ResultQueryRefusal = { refusal: string };

/** How many entries a thread's departure removed. */
export type DroppedResults = { dropped: number };

/** Held in memory for the life of the conversation that made it. Lost on
 * restart (unless its source can give it back, `restore`), dropped with its
 * thread, or evicted oldest-first under pressure. Reads never extend or renew
 * anything: there is nothing to renew. */
export class ToolResults {
  private readonly results = new Map<string, SavedResult>();
  private readonly restore: RestoreResult | undefined;

  constructor(options: { restore?: RestoreResult } = {}) {
    this.restore = options.restore;
  }

  save(owner: Owner, text: string, truncated = false) {
    return this.keep(owner, `r-${randomUUID()}`, text, truncated);
  }

  /** Hold `text` under an id the caller derived, in the shape tool_result_read
   * takes ("r-" and a UUID). Saved again, it takes the place of its own
   * entry, so holding one text on every turn costs one entry and never
   * pushes the conversation's other results out. Another owner's id is never
   * taken over. */
  saveAs(owner: Owner, id: string, text: string) {
    if (!RESULT_ID.test(id)) return null;
    const held = this.results.get(id);
    if (held && (held.botId !== owner.botId || held.threadId !== owner.threadId)) return null;
    this.results.delete(id);
    return this.keep(owner, id, text, false);
  }

  private keep(owner: Owner, id: string, text: string, truncated: boolean) {
    // Redact before taking the prefix, including a secret crossing its edge.
    const redacted = redactSecretsInText(text);
    const bounded = toolResultPrefix(redacted, TOOL_RESULT_MAX_CHARS);
    const result = { botId: owner.botId, threadId: owner.threadId, text: bounded,
      bytes: Buffer.byteLength(bounded), truncated: truncated || bounded.length < redacted.length };
    this.results.set(id, result);
    // At most 129 entries are inspected here. Enforce the owner's limit
    // before the global one so one noisy thread does not evict its neighbours.
    for (const ownOnly of [true, false]) {
      const entries = [...this.results].filter(([, entry]) => !ownOnly ||
        (entry.botId === owner.botId && entry.threadId === owner.threadId));
      let bytes = entries.reduce((sum, [, entry]) => sum + entry.bytes, 0);
      let count = entries.length;
      for (const [oldId, entry] of entries) {
        if (bytes <= (ownOnly ? MAX_OWNER_BYTES : MAX_BYTES) && count <= (ownOnly ? MAX_RESULTS_PER_OWNER : MAX_RESULTS)) break;
        this.results.delete(oldId);
        bytes -= entry.bytes;
        count--;
      }
    }
    return { id, length: bounded.length, truncated: result.truncated };
  }

  read(owner: Owner, id: string, offset: number): ResultPage | null {
    const result = this.held(owner, id);
    if (!result) return null;
    const page = window(result.text, offset);
    if (!page) return null;
    return { id, ...page, length: result.text.length, truncated: result.truncated };
  }

  /** Run `expression` (JMESPath) over a saved result that reads as JSON and
   * return a window of its answer. The answer is re-derived from the saved
   * text on every call: nothing of it is kept, and the saved text is not
   * parsed twice in memory. */
  query(owner: Owner, id: string, expression: string, offset = 0): ResultPage | ResultQueryRefusal | null {
    const result = this.held(owner, id);
    if (!result) return null;
    const expressionText = expression.trim();
    if (!expressionText) {
      return { refusal: 'query: a JMESPath expression over the saved result, e.g. "keys(@)", "length(@)" or "items[0:20].{id: id, title: title}".' };
    }
    if (expressionText.length > TOOL_RESULT_QUERY_MAX_CHARS) {
      return { refusal: `A query is at most ${TOOL_RESULT_QUERY_MAX_CHARS} characters; this one is ${expressionText.length}. Narrow it.` };
    }
    let value: unknown;
    try {
      value = JSON.parse(result.text);
    } catch {
      return { refusal: `Saved result "${id}" is not JSON, so it cannot be queried. Read it with offset instead, or re-run the tool with a narrower call.` };
    }
    const shape = describeShape(value);
    const example = exampleQuery(value);
    let selected: unknown;
    try {
      selected = jmespath.search(value, expressionText);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { refusal: `Invalid JMESPath query (${reason}). The saved result "${id}" is ${shape}. Examples: ${example}; length(@).` };
    }
    // A key that is not there projects to null as readily as to undefined.
    // Either way the model got nothing it can use, and what it needs is the
    // shape of what is here, not a bare "null" it has to interpret.
    if (selected === undefined || selected === null) {
      return { refusal: `The query ${expressionText} selected nothing from the saved result "${id}", which is ${shape}. Try: ${example}.` };
    }
    const body = JSON.stringify(selected) ?? "null";
    const page = window(body, offset);
    if (!page) {
      return { refusal: `The query ${expressionText} selected ${body.length} characters of "${id}"; offset ${offset} is past its end. Ask for fewer fields or fewer rows.` };
    }
    return { id, query: expressionText, ...page, length: body.length, truncated: result.truncated };
  }

  /** A conversation is over (deleted, or made confidential): forget everything
   * kept for it. Every thread delete reaches this through the store's
   * `thread.deleted` change (server/index.ts). */
  dropThread(threadId: string): DroppedResults {
    let dropped = 0;
    for (const [id, entry] of this.results) {
      if (entry.threadId !== threadId) continue;
      this.results.delete(id);
      dropped++;
    }
    return { dropped };
  }

  /** The saved result for this bot in this conversation, and no other. One
   * the cache lost is asked of its source once, and held again from it. */
  private held(owner: Owner, id: string): SavedResult | null {
    const result = this.results.get(id);
    if (result) return result.botId === owner.botId && result.threadId === owner.threadId ? result : null;
    let text: string | undefined;
    try {
      text = this.restore?.(owner, id);
    } catch {
      return null;
    }
    if (!text || !this.saveAs(owner, id, text)) return null;
    return this.results.get(id) ?? null;
  }
}

/** A preview-sized slice of `text` from `offset`, never splitting a surrogate
 * pair. Null when the offset cannot start a page. */
function window(text: string, offset: number): { text: string; offset: number; nextOffset: number } | null {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length) return null;
  // A supplied offset may point to the low half of a surrogate pair.
  const char = text.charCodeAt(offset);
  const start = char >= 0xdc00 && char <= 0xdfff ? Math.max(0, offset - 1) : offset;
  const part = toolResultPrefix(text.slice(start), TOOL_RESULT_PREVIEW_CHARS);
  return { text: part, offset: start, nextOffset: start + part.length };
}
