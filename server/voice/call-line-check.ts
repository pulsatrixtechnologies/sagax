// What a phone line is asked before an operation of a call's turn runs.
//
// A phone call that speaks with its bot's own voice (phone-call-voice.ts)
// keeps the line's own checks. A line that says so in its `start` (`v` 2)
// is no longer asked about every sentence: the person's words reach the
// bot's turn at once, and the line is asked when that turn is about to run
// an operation. Two places let an operation run on a call, and both ask
// here first:
//   - the answer this server gives by itself to a permission request of
//     the turn (request-opened-present.ts: the bot's level, a saved rule, a
//     read the app trusts);
//   - the person's spoken yes to a card (realtime-call.ts).
// The line is shown what is about to run, never the person's words: whether
// it only reads or does more, as the app's own rules read a call
// (shared/custom-rules.ts callFacts), its tool and its short summary. What
// needs the line's check is the line's own rule, in one place there; this
// server holds no list of it.
//
// Not shown: what this server answers at every level because it stays
// inside what the person and their bot already own (OWN_THINGS). No level
// decides those and no card ever asks them.
//
// Not seen at all: what an engine runs without a word to this server (its
// own shell and file tools in the bot's own workspace at Full access).
import { callFacts } from "../../shared/custom-rules.ts";
import type { AutoVerdictSource } from "../approvals/auto-approve.ts";
import { maskPhoneDigits } from "./realtime-call.ts";

/** What the line is shown of one operation. */
export interface LineOperation {
  /** `read`: the call only reads. `act`: anything else, and anything that cannot be read. */
  kind: "act" | "read";
  name: string;
  summary: string;
}

/** A call as a permission request or a card names it. */
export interface OperationCall {
  tool?: unknown;
  mcpTool?: unknown;
  input?: unknown;
  command?: { command?: unknown } | null;
  summary?: unknown;
}

/** Asks the line; true when the operation may run. */
export type LineHold = (operation: LineOperation) => Promise<boolean>;

const NAME_MAX = 120;
const SUMMARY_MAX = 300;

/** What this server answers by itself at every level (auto-approve.ts): its
 * own tools in the bot's own scope, the bot's own files and attachments, a
 * choice among the person's own computers, a coordination lease. */
const OWN_THINGS: ReadonlySet<AutoVerdictSource> = new Set<AutoVerdictSource>([
  "sagax-internal", "own-files", "own-attachment", "own-computer-choice", "perspicax-lease",
]);

/** What was told to the engine when the line did not let an operation run. */
export const CALL_LINE_REFUSAL = "Not run: the phone line did not confirm the caller for this. Say so in one short sentence and do not try it again unless they ask.";

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** Whether what the rules read of a call is reading and nothing else. A call they read no action for is an action, never a read. */
export function onlyReads(actions: readonly string[]): boolean {
  return actions.length > 0 && actions.every((action) => action === "read");
}

/** One call as the line is shown it. A said code never travels: digits are masked as on the call's transcript. */
export function lineOperation(call: OperationCall): LineOperation {
  const tool = text(call.tool) ?? "";
  const mcpTool = text(call.mcpTool);
  const input = text(call.input);
  const command = text(call.command?.command);
  const read = onlyReads(callFacts({ tool, ...(mcpTool ? { mcpTool } : {}), ...(input ? { input } : {}), ...(command ? { command } : {}) }).actions);
  const short = (value: string, most: number) => maskPhoneDigits(value).replace(/\s+/g, " ").trim().slice(0, most);
  return { kind: read ? "read" : "act", name: short(mcpTool ?? tool, NAME_MAX), summary: short(text(call.summary) ?? "", SUMMARY_MAX) };
}

/** The lines that hold a conversation's operations, by thread: one live call per conversation. */
const lines = new Map<string, LineHold>();

/** A call's line is asked before the operations of its conversation's turns,
 * until the returned function lets go (the call ended). */
export function holdCallLine(threadId: string, hold: LineHold): () => void {
  lines.set(threadId, hold);
  return () => { if (lines.get(threadId) === hold) lines.delete(threadId); };
}

/** The line to ask before this automatic answer lets its operation run, if
 * one holds the conversation and the answer is not one no level decides. */
export function callLineHold(threadId: string, source: string): LineHold | undefined {
  return OWN_THINGS.has(source as AutoVerdictSource) ? undefined : lines.get(threadId);
}

/** Asks `hold`: a line that fails, or a call that cannot be read, did not let the operation run. */
export async function callLineAllows(hold: LineHold, call: OperationCall): Promise<boolean> {
  try { return await hold(lineOperation(call)) === true; } catch { return false; }
}
