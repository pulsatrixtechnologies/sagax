// What a phone line is asked before an operation of a call's work runs.
//
// A phone call that speaks with its bot's own voice (phone-call-voice.ts)
// keeps the line's own checks. A line that says so in its `start` (`v` 2)
// is no longer asked about every sentence: the person's words reach the
// bot's turn at once, and the line is asked when that work is about to run
// an operation.
//
// The check belongs to the call and to the request that started the work,
// never to the conversation: the origin of a request (peer-provenance.ts
// WorkOrigin.call) names the call it was said on and the line that asked,
// and work handed on (another bot, a parallel task, a resumed turn) keeps
// it. An operation of anything else in the same conversation (a routine, a
// typed message, an earlier turn) is not the call's: nothing is asked for
// it and it is answered as it is with no call. Words of the call steered
// into a turn that was already running make that turn the call's from then
// on, with those words as its request.
//
// Three places let an operation of such work run, and each asks here first:
//   - the answer this server gives by itself to a permission request of a
//     turn (request-opened-present.ts: the bot's level, a saved rule, a
//     read the app trusts);
//   - the person's spoken yes to a card (realtime-call.ts);
//   - a route of this server's own tools, which no engine asks about
//     (request-pipeline/run-internal.ts: handing work to another bot, a
//     routine, a memory, a setting).
// The line is shown what is about to run, never the person's words: whether
// it only reads or does more, as the app's own rules read a call
// (shared/custom-rules.ts callFacts), its tool and its short summary, the
// request it belongs to, and for a read what this server knows of what is
// read (`sensitive`). What needs the line's check is the line's own rule,
// in one place there; this server holds no list of it.
//
// `sensitive` is said only where this server classes what a read touches:
// the public web is not the person's information (callFacts object `web`),
// and a file is classed by its path (safety/sensitive-path.ts, the one rule
// for credentials and hidden names). A read this server classes nothing of
// (a connector, a record, a vault, another machine, a path it cannot read)
// says nothing, and the line then checks it as it checks an action.
//
// Once the line is gone (the person hung up) nothing can be confirmed any
// more: the operations of a request the line had confirmed the person for
// (`covers`) still run, any other is refused, never run unchecked.
//
// An engine that runs operations without a word to this server cannot be
// asked before them (runtime/capabilities.ts engineOperationsShown): a
// request that goes to such an engine is checked whole by the line before
// it reaches the bot, as every request was before (phone-call-voice.ts).
import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { callFacts } from "../../shared/custom-rules.ts";
import { WEB_SEARCH_TOOL_NAME } from "../../shared/web-search.ts";
import { HELP_TOOL_NAMES } from "../drivers/agents-help-tools.ts";
import { credentialReadPath, sensitiveReadPath } from "../safety/sensitive-path.ts";
import { isReadOnlyAgentTool } from "../tools/agent-tool-policy.ts";
import { maskPhoneDigits } from "./realtime-call.ts";

/** What the line is shown of one operation. */
export interface LineOperation {
  /** `read`: the call only reads. `act`: anything else, and anything that cannot be read. */
  kind: "act" | "read";
  name: string;
  summary: string;
  /** A read only, and only where this server classes what is read: false,
   * nothing sensitive in it; true, a credential or a hidden name. */
  sensitive?: boolean;
  /** The request of the person this operation belongs to. */
  request?: string;
}

/** A call as a permission request, a card or a route names it. */
export interface OperationCall {
  tool?: unknown;
  mcpTool?: unknown;
  input?: unknown;
  command?: { command?: unknown } | null;
  summary?: unknown;
}

/** The line's answer: whether the operation may run, and whether the person
 * is confirmed for the whole request it belongs to. */
export interface LineVerdict { run: boolean; covers?: boolean }

/** Asks the line about one operation. */
export type LineAsk = (operation: LineOperation) => Promise<LineVerdict>;

/** The call and the request of the person an operation belongs to. */
export interface TurnCall { callId: string; request: string }

const NAME_MAX = 120;
const SUMMARY_MAX = 300;
const REQUEST_MAX = 80;
/** Ended calls kept, so the work they left behind is still known as theirs. */
const ENDED_KEPT = 200;
/** The rows read back from a conversation's end for words steered into its running turn. */
const STEERED_ROWS = 200;

/** What was told to the engine when the line did not let an operation run. */
export const CALL_LINE_REFUSAL = "Not run: the phone line did not confirm the caller for this. Say so in one short sentence and do not try it again unless they ask.";

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** Whether what the rules read of a call is reading and nothing else. A call they read no action for is an action, never a read. */
export function onlyReads(actions: readonly string[]): boolean {
  return actions.length > 0 && actions.every((action) => action === "read");
}

/** What this server classes of what a read touches, or undefined when it classes nothing of it. */
function readClass(facts: ReturnType<typeof callFacts>): boolean | undefined {
  const objects = new Set(facts.objects);
  // another server's tool: its records are that server's, and nothing here classes them
  if (facts.server || !objects.size) return undefined;
  if (objects.size === 1 && objects.has("web")) return false;
  objects.delete("command");
  if (objects.size !== 1 || !objects.has("file") || facts.opaque || facts.linked) return undefined;
  const paths = facts.realPaths ?? facts.paths;
  if (!paths?.length) return undefined;
  return paths.some((path) => sensitiveReadPath(path) || credentialReadPath(path));
}

/** One call as the line is shown it. A said code never travels: digits are masked as on the call's transcript. */
export function lineOperation(call: OperationCall): LineOperation {
  const tool = text(call.tool) ?? "";
  const mcpTool = text(call.mcpTool);
  const input = text(call.input);
  const command = text(call.command?.command);
  const facts = callFacts({ tool, ...(mcpTool ? { mcpTool } : {}), ...(input ? { input } : {}), ...(command ? { command } : {}) });
  // a command line the rules read as nothing but a read of the files it names (their own `pureRead`) is a read too
  const read = onlyReads(facts.actions) || (facts.pureRead === true && facts.actions.every((action) => action === "read" || action === "command"));
  const sensitive = read ? readClass(facts) : undefined;
  const short = (value: string, most: number) => maskPhoneDigits(value).replace(/\s+/g, " ").trim().slice(0, most);
  return { kind: read ? "read" : "act", name: short(mcpTool ?? tool, NAME_MAX), summary: short(text(call.summary) ?? "", SUMMARY_MAX), ...(sensitive === undefined ? {} : { sensitive }) };
}

interface HeldCall {
  threadId: string;
  /** null once the line is gone. */
  ask: LineAsk | null;
  /** The requests the line confirmed the person for. */
  confirmed: Set<string>;
  /** The person's last words were checked whole by the line, before they reached the bot. */
  whole: boolean;
}

/** The phone calls whose line is asked, by the call's id (Message.callId). */
const calls = new Map<string, HeldCall>();

/** What the call itself tells this module while it lasts. */
export interface CallLine {
  /** The person spoke again. `whole`: the line checked these words as a whole request before the bot got them. */
  words(whole: boolean): void;
  /** The line is gone. */
  letGo(): void;
}

/** A call's line is asked before the operations of the work its requests
 * start, until `letGo` (the call ended). */
export function holdCallLine(callId: string, threadId: string, ask: LineAsk): CallLine {
  const held: HeldCall = { threadId, ask, confirmed: new Set(), whole: false };
  calls.set(callId, held);
  return {
    words: (whole) => { held.whole = whole; },
    letGo: () => {
      held.ask = null;
      held.whole = false;
      let ended = 0;
      for (const call of calls.values()) if (!call.ask) ended++;
      for (const [id, call] of calls) {
        if (ended <= ENDED_KEPT) break;
        if (!call.ask) { calls.delete(id); ended--; }
      }
    },
  };
}

/** What `turnCall` reads of the server: the request a conversation's
 * running turn answers, and the conversation's lines. */
export interface TurnCallHost {
  directRequestOwners: { get(threadId: string): { messageId?: string; origin?: { kind: string; call?: { id: string; request: string } } } | undefined };
  store: { messagesFor(threadId: string): ReadonlyArray<{ id: string; role?: string; steered?: boolean; callId?: string }> };
}

/** The held call and the request the conversation's running turn works for,
 * if it works for one: the origin of its request, or words of a call
 * steered into it since (the latest ones are then its request). */
export function turnCall(host: TurnCallHost, threadId: string): TurnCall | undefined {
  if (!calls.size) return undefined;
  const owner = host.directRequestOwners.get(threadId);
  if (!owner) return undefined;
  const rows = host.store.messagesFor(threadId);
  for (let at = rows.length - 1, read = 0; at >= 0 && read < STEERED_ROWS && rows[at]!.id !== owner.messageId; at--, read++) {
    const row = rows[at]!;
    if (row.role === "user" && row.steered === true && row.callId && calls.has(row.callId)) return { callId: row.callId, request: row.id.slice(0, REQUEST_MAX) };
  }
  const said = owner.origin?.kind === "user" ? owner.origin.call : undefined;
  return said && calls.has(said.id) ? { callId: said.id, request: said.request.slice(0, REQUEST_MAX) } : undefined;
}

/** Whether a turn that starts now on this conversation works for a call
 * whose line is asked before each operation: its engine then asks this
 * server before each one it runs (index-leaves/rulesHoldTurn.ts). */
export function callLineAsksTurn(host: TurnCallHost, threadId: string): boolean {
  const turn = turnCall(host, threadId);
  const held = turn ? calls.get(turn.callId) : undefined;
  return Boolean(held?.ask && !held.whole);
}

/** Whether a turn that starts now is marked for its engine as working for
 * such a call (start-turn-dispatch.ts): a turn that works for one, or the
 * warm of a call held on its conversation, which has no request yet. The
 * process a call's warm launches then carries the call's rules, and the
 * call's turns take it; a launch made without them is never taken
 * (drivers/claude/turn-prepare-mcp.ts, its contract). */
export function callLineMarksTurn(host: TurnCallHost, threadId: string, warmOnly: boolean): boolean {
  return warmOnly ? callLineOnThread(threadId) : callLineAsksTurn(host, threadId);
}

/** Whether a call whose line is asked before each operation is live on this
 * conversation (the words of its next request are about to start a turn). */
export function callLineOnThread(threadId: string): boolean {
  for (const held of calls.values()) if (held.ask && !held.whole && held.threadId === threadId) return true;
  return false;
}

/** Whether a driver's turn works for such a call: marked so when it started
 * (start-turn-dispatch.ts), or the call is live on its conversation (words
 * steered into a turn already running). */
export function callLineTurn(turn: { callLine?: true; threadId: string }): boolean {
  return turn.callLine === true || callLineOnThread(turn.threadId);
}

/** Asks the line of the call this work belongs to whether `call` may run.
 * A line that fails did not let it run. */
export async function callLineAllows(turn: TurnCall, call: OperationCall): Promise<boolean> {
  let shown: LineOperation;
  // a call that cannot be read is an action
  try { shown = lineOperation(call); } catch { shown = { kind: "act", name: "", summary: "" }; }
  return callLineShown(turn, shown);
}

/** The same, for an operation already read. */
async function callLineShown(turn: TurnCall, shown: LineOperation): Promise<boolean> {
  const held = calls.get(turn.callId);
  // not a call a line is asked for: nothing of this module's
  if (!held) return true;
  // the line checked the whole request before the bot got it
  if (held.whole) return true;
  // the line is gone: only what it had confirmed the person for
  if (!held.ask) return held.confirmed.has(turn.request);
  try {
    const answer = await held.ask({ ...shown, request: turn.request });
    if (answer.run === true && answer.covers === true) {
      held.confirmed.add(turn.request);
      if (held.confirmed.size > ENDED_KEPT) held.confirmed.delete(held.confirmed.values().next().value!);
    }
    return answer.run === true;
  } catch {
    return false;
  }
}

/** The check before an operation of this conversation's running turn, when
 * that turn works for a call a line is asked for; undefined otherwise. */
export function callLineCheck(host: TurnCallHost, threadId: string): ((call: OperationCall) => Promise<boolean>) | undefined {
  const turn = turnCall(host, threadId);
  return turn ? (call) => callLineAllows(turn, call) : undefined;
}

/** Whether an ask is a read the engine runs with no ask at its own Ask level,
 * asked only because a call's turn asks for every built-in
 * (own-file-reads.ts launchFolderRead), of a turn that works for a call a
 * line is asked for: it is answered as the engine would at Ask, with no
 * card, and the line is asked before it runs (request-opened-present.ts).
 * Any other turn: no. */
export function callLineLaunchRead(host: TurnCallHost, event: { threadId: string; launchFolderRead?: unknown }): boolean {
  return event.launchFolderRead === true && turnCall(host, event.threadId) !== undefined;
}

/** One of this server's own tools as the line is shown it. The product's
 * reviewed list of its reads (tools/agent-tool-policy.ts) says whether it
 * only reads; anything else does more. Of what its reads touch this server
 * classes two: its web search reads the public web, and its help reads the
 * app's own knowledge base. */
export function ownToolOperation(name: string): LineOperation {
  const open = name === WEB_SEARCH_TOOL_NAME || HELP_TOOL_NAMES.has(name);
  const read = open || isReadOnlyAgentTool(name);
  return { kind: read ? "read" : "act", name: name.slice(0, NAME_MAX), summary: "", ...(open ? { sensitive: false } : {}) };
}

/** The answers to the calls of this server's own tools already asked, by
 * the id the tool's proxy gives one call of a tool: a tool that reaches
 * several routes is asked once. */
const toolAnswers = new Map<string, Promise<boolean>>();

/** Before a route of this server's own tools runs for a turn that works for
 * a call a line is asked for: the refusal the route answers with, or null
 * when it may run. No engine asks about these tools (they stay inside what
 * the person and their bot own), so this is where the line is asked:
 * handing work to another bot, a routine, a memory, a setting, a lookup. A
 * request that names no tool is the proxy's own plumbing, not an operation. */
export async function callLineToolRefusal(host: TurnCallHost, capability: { kind: string; threadId: string }, headers: Record<string, string | string[] | undefined>): Promise<{ error: string } | null> {
  if (!calls.size || capability.kind !== "agents") return null;
  const name = headers[AGENT_TOOL_HEADER];
  if (typeof name !== "string" || !name) return null;
  const turn = turnCall(host, capability.threadId);
  if (!turn) return null;
  const id = headers[AGENT_TOOL_CALL_HEADER];
  const key = typeof id === "string" && id ? `${turn.callId}:${turn.request}:${id.slice(0, 80)}` : "";
  let answer = key ? toolAnswers.get(key) : undefined;
  if (!answer) {
    answer = callLineShown(turn, ownToolOperation(name));
    if (key) {
      toolAnswers.set(key, answer);
      if (toolAnswers.size > ENDED_KEPT) toolAnswers.delete(toolAnswers.keys().next().value!);
    }
  }
  return await answer ? null : { error: CALL_LINE_REFUSAL };
}
