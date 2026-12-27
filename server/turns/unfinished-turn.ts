// A turn that ends without doing what it said (2026-11-02, "I click a button,
// it says it is doing something and never comes back").
//
// Three shapes end a turn unfinished:
// - "announced": the last thing the bot wrote announces an action ("I'll
//   open it", "Je vais regarder", "Let me check") and no tool call came
//   after it.
// - "after_tools": the bot called tools after its last words (or had no
//   words at all) and the turn ended on those calls, with nothing said.
// - "tool_failure" (#5658): the turn ended not ok because its last tool call
//   failed.
// - "give_up" (#8629): the last thing the bot wrote is a textual give-up
//   ("I can't do this", "Je n'arrive pas"): judged from the rows in code, on
//   every settled turn, never from a prompt, and the turn is continued once
//   instead of ending on the refusal. Not after a call the person refused,
//   nor when the last call never ran: saying it cannot is then the answer.
//
// The reference design always closes a turn with an answer. So does Sagax:
// such a turn is continued once, automatically, with a short internal note
// to do it now or say plainly that it cannot. Bounded: one note per message
// (the person's, or the prompt of a routine run or another bot; the continued
// turn is never continued again), never after a question to the person, a
// card or widget the person must answer, a stop, a voice call, a relaunch
// (finish-until, a working goal) or a loop the loop guard is handling.
// Exactly when (decideUnfinishedTurn):
// - a person's turn that ended ok: "announced" or "after_tools";
// - an automated turn (a routine run, a bot-to-bot turn, a webhook) that ended
//   ok: "announced", or "after_tools" only when the last call row is a call
//   the engine ran, never a call refused before it ran (a rule, a grant, a
//   role, the person's no on its card or a card nobody answered), a usage
//   limit, a setup failure or a failed-turn row;
// - any turn that ended not ok: "tool_failure" only when its last call ran
//   and failed and nothing else stopped the turn. A call the person refused
//   (denied, dismissed, expired) never ran: it is a refusal, not a failure.
//   Read from the turn's rows first (the permission card that held the call,
//   settled without a yes), else from the note the call returns.
//   The failure cause (the caller's turnFailureCause, and the words of the
//   turn's own failed-turn rows) is sorted: a usage limit, a sign-in or
//   plan-access refusal, a setup failure, a provider overloaded or failing on
//   its side (HTTP 529, a 5xx) or a lost network is not a tool's failure. A
//   plain stop token (exit_before_result, failed, error, tool_error), the
//   tool's own error, or a cause none of these words name lets the rows
//   decide. Never "announced" or "after_tools".
// Recorded in the step journal (tool `sagax.unfinished_turn`, class `guard`).
import { providerReplyCutOf } from "../../shared/provider-reply-cut.ts";
import { nameIsCommand } from "../../shared/tool-name.ts";
import { isShellTool } from "../threads/thread-files.ts";
import { isEngineEmptyFailure } from "../peers/incidents.ts";
import { isEngineLimitWords } from "../../shared/engine-limit-words.ts";
import { failedTurnCause } from "../../shared/failed-turn.ts";
import {
  APPROVAL_DECLINED, APPROVAL_EXPIRED, ASK_BOT_UNREACHED_PREFIX, CALL_DECLINED_TAIL, CONNECTOR_CALL_EXPIRED, DENIED_BY_THE_USER_WORDS, DENIED_FROM_SAGAX, GATE_NOT_APPROVED_TAIL,
  CALL_NOT_PERFORMED, HELD_REQUEST_EXPIRED, MY_CHROME_NOT_APPROVED, NO_WORK_SENT, NOT_APPROVED_PREFIX, PEER_DENIED_NO_WORK, PEER_REFUSAL, PERMISSION_DENIED_NOT_EXECUTED, SANDBOX_REFUSED_PREFIX,
} from "../../shared/refused-call-notes.ts";
import { toolFailureText } from "../../shared/tool-failure-text.ts";
import type { WireMessage as Message } from "../../shared/wire.ts";
import { classifyError, needsReconnect } from "../drivers/retry.ts";
import { classifyRoutineFailure as readinessFailureClass } from "../routines/routine-recovery.ts";
import { CUT_TOOL_OUTPUT, ENDED_TOOL_OUTPUT, PERSON_STOP_TOOL_OUTPUT, RESTART_TOOL_OUTPUT, endedToolOutput } from "../threads/subagent-cleanup.ts";
import { limitKindOf } from "../usage/limit-reset-time.ts";
import { settledChipDeclined } from "../waits/waiting-chip.ts";
import { settledWithoutYes } from "../waits/waiting-on-person.ts";

export type UnfinishedKind = "announced" | "after_tools" | "tool_failure" | "give_up";

/** Rows that hand the turn to the person: their answer is the next step. */
const ASKS_THE_PERSON = new Set(["options", "widget", "app", "access", "secret", "productKey", "call"]);

// An announcement opens the last sentence: the bot says what it is about to
// do. "Let me know", "I'll be here", "Je reste disponible" and offers ("If
// you want, I'll ...", "Si tu veux, je vais ...") are not announcements.
const ANNOUNCE_EN = /^(?:ok(?:ay)?[,.!]?\s+|sure[,.!]?\s+|got it[,.!]?\s+|alright[,.!]?\s+)?(?:i(?:'|’)ll|i will|i(?:'|’)m going to|i am going to|let me|i(?:'|’)m (?:now )?(?:opening|checking|looking|searching|finding|pulling|running|starting|fetching|creating|updating|loading))\b(?!\s+know\b)(?!\s+(?:be|stay|wait|keep)\b)/i;
const ANNOUNCE_FR = /^(?:ok[,.!]?\s+|d(?:'|’)accord[,.!]?\s+|parfait[,.!]?\s+|bien re[çc]u[,.!]?\s+)?(?:je vais|je m(?:'|’)en occupe|laisse[- ]moi|je (?:lance|regarde|cherche|v[ée]rifie|r[ée]cup[eè]re|pr[ée]pare|cr[ée]e|ouvre|m(?:'|’)occupe)|j(?:'|’)(?:ouvre|y vais|v[ée]rifie)|un instant)\b(?!\s+(?:rester|attendre|patienter)\b)/i;

const QUESTION_END = /\?\s*["»)]?$/;

/** The last sentence of a reply, without markdown decoration. */
function lastSentence(text: string): string {
  const lines = text.trim().split(/\n+/).map((line) => line.replace(/^[\s>*\-#\d.)]+/, "").replace(/[*_`]+/g, "").trim()).filter(Boolean);
  const last = lines.at(-1) ?? "";
  const parts = last.split(/(?<=[.!?…])\s+(?=\S)/);
  return (parts.at(-1) ?? last).trim();
}

/** Whether a reply ends by announcing an action it has not taken yet. A
 * question to the person is never one. */
export function endsWithAnnouncement(text: string, localModel = false): boolean {
  const sentence = lastSentence(text);
  if (!sentence || QUESTION_END.test(sentence)) return false;
  // "I'll find the draft and open it." and "Opening it now..." both read as
  // an action under way; anything longer than a short line is an answer.
  if (sentence.length > 240) return false;
  if (ANNOUNCE_EN.test(sentence) || ANNOUNCE_FR.test(sentence)) return true;
  if (!localModel || !/^(?:now )?(?:checking|opening|pulling|looking|searching|navigating|reading|fetching|loading)\b/i.test(sentence)) return false;
  // A gerund can be the subject of a result ("Checking the logs showed
  // no errors"). Keep explicit work in progress ("Checking why it failed").
  const subject = sentence.split(/\b(?:why|whether|if|how|what|where|when|which|that)\b/i, 1)[0]!;
  return !/\b(?:is|are|was|were|showed|shows|found|returned|succeeded|revealed|(?:failed|completed)(?=$|[.!,:]|\s+(?:to|with|because|after|in|on|at)\b))\b/i.test(subject);
}

// A give-up opens the last sentence too: the bot says it cannot or will not
// do the work ("I can't do that", "I'm unable to finish", "I give up",
// "Je ne peux pas", "Je n'y arrive pas"). An apology or "unfortunately" in
// front is part of the give-up, not a second sentence.
const GIVE_UP_EN = /^(?:(?:i(?:'|’)m|we(?:'|’)re) (?:so |very )?sorry[,.!]?\s+|sorry[,.!]?\s+|unfortunately[,.!]?\s+)?(?:i (?:cannot|can(?:no|'|’)t)|(?:i(?:'|’)m|i am) (?:unable|not able|not in a position to)|i(?:'|’)m afraid i (?:can|cannot|ca(?:nno|')t|wo(?:n|ll)t|'m unable)|i (?:shall|will) not|i won(?:'|’)t|i give (?:up|in)|i(?:'|’)m giving up)\b/i;
const GIVE_UP_FR = /^(?:(?:je suis |nous sommes )?d(?:e|é)sol(?:e|é)e?[,.!]?\s+|malheureusement[,.!]?\s+)?(?:je (?:ne )?peux pas|je n(?:'|’)y arrive pas|je n(?:'|’)arrive pas|je suis dans l(?:'|’)impossibilit(?:é|e)|je ne suis pas en mesure|j(?:'|’)abandonne|je laisse(?:|rai) tomber|je l(?:'|’)aisse(?:|rai) tomber)\b/i;

/** Whether a reply's last sentence gives up on the work (#8629). A question
 * to the person is never one. */
export function endsWithGiveUp(text: string): boolean {
  const sentence = lastSentence(text);
  if (!sentence || QUESTION_END.test(sentence)) return false;
  // a give-up runs on with the reason it gives; long answers that open with
  // these words report, not refuse
  if (sentence.length > 240) return false;
  return GIVE_UP_EN.test(sentence) || GIVE_UP_FR.test(sentence);
}

/** How a finished turn left the person, given the turn's own rows in order
 * (digest excluded). null: it answered, asked, or handed over a card. */
export function unfinishedTurnKind(rows: readonly Pick<Message, "role" | "kind" | "text" | "tool" | "card">[], localModel = false): UnfinishedKind | null {
  // a permission card is read only for the call it held (cardRefusedCalls)
  const own = rows.filter((row) => row.role === "bot" && row.kind !== "digest" && !permissionCard(row));
  if (own.some((row) => ASKS_THE_PERSON.has(row.kind))) return null;
  const lastText = own.findLastIndex((row) => row.kind === "text" && Boolean(row.text?.trim()));
  const toolAfter = own.slice(lastText + 1).some((row) => row.kind === "activity" && Boolean(row.tool?.name));
  if (lastText >= 0) {
    const text = own[lastText]!.text!;
    if (!toolAfter) return endsWithGiveUp(text) ? "give_up" : endsWithAnnouncement(text, localModel) ? "announced" : null;
    // words, then tools, then nothing: a question before the tools still
    // waits on the person's answer
    if (QUESTION_END.test(lastSentence(text))) return null;
    return "after_tools";
  }
  return toolAfter ? "after_tools" : null;
}

type Row = Parameters<typeof unfinishedTurnKind>[0][number];
type ToolRow = NonNullable<Row["tool"]>;

/** A card a call waited on for the person's yes (an approval, a connector
 * card, the MCP gate's card, My Chrome's): a permission card with its request. */
function permissionCard(row: Row): boolean {
  return row.kind === "options" && row.card?.requestType === "permission" && Boolean(row.card.requestId);
}

/** A tool name without its server, `mcp__` or `my_chrome:` qualification. */
const bareTool = (name: string): string => (name.trim().toLowerCase().split("__").at(-1) ?? "").replace(/^[a-z_]+:/, "");

/** The tools a call row names: its own, and for call_connector the
 * connector's tool in its arguments, which its held card names. */
function callNames(tool: ToolRow): string[] {
  const own = bareTool(tool.name);
  if (own !== "call_connector" || !tool.input) return [own];
  try {
    const args: unknown = JSON.parse(tool.input);
    const named = args && typeof args === "object" ? (args as { tool?: unknown }).tool : undefined;
    return typeof named === "string" && named.trim() ? [own, bareTool(named)] : [own];
  } catch {
    return [own];
  }
}

/** The tools a permission card names, bare: its MCP tool and its tool, none
 * when it names only a kind such as "other". */
function cardNames(card: NonNullable<Row["card"]>): string[] {
  return [...new Set([card.mcpTool, card.tool].map((name) => (name ? bareTool(name) : "")).filter((name) => name && name !== "other"))];
}

/** Cards paired with call rows in order: the k-th card holds a row after the
 * row of the card before it, so a batch of calls written before their cards
 * (row, row, card, card) pairs first with first. Most cards paired, then the
 * least total distance (each card beside its row, a row before its card on a
 * tie), so a row then its card, a card then its row, and a call of the same
 * tool that ran without a card all read as before. Positions in the turn's
 * rows; the result maps a card's position to its row's.
 *
 * Pairing by position is the documented fallback (D-20261215-013), kept only
 * for the producers that cannot carry heldItemId: the MCP gate
 * (drivers/acp/instance-mcp.ts), Claude's elicitation
 * (drivers/claude/elicitation.ts), held connector calls (harness/held-requests.ts)
 * and the sandbox bridge (perspicax/sandbox-bridge.ts). Their request.opened
 * event leaves the server, far from the engine's call row, so the row's itemId
 * is not in reach where the card is written; only cards older than the field
 * fall to it too. Their card stays paired in order on the rows that remain. */
function pairInOrder(cards: readonly number[], calls: readonly number[]): Map<number, number> {
  type Best = { paired: number; distance: number; step: "card" | "call" | "pair" | "" };
  const better = (a: Best, b: Best) => a.paired > b.paired || (a.paired === b.paired && a.distance < b.distance);
  const best: Best[][] = cards.map(() => []);
  const at = (i: number, j: number): Best => (i < 0 || j < 0 ? { paired: 0, distance: 0, step: "" } : best[i]![j]!);
  cards.forEach((card, i) => calls.forEach((call, j) => {
    const skipCall: Best = { ...at(i, j - 1), step: "call" };
    const skipCard: Best = { ...at(i - 1, j), step: "card" };
    const pair: Best = { paired: at(i - 1, j - 1).paired + 1, distance: at(i - 1, j - 1).distance + Math.abs(card - call), step: "pair" };
    best[i]![j] = [skipCard, pair].reduce((kept, next) => (better(next, kept) ? next : kept), skipCall);
  }));
  const pairs = new Map<number, number>();
  for (let i = cards.length - 1, j = calls.length - 1; i >= 0 && j >= 0;) {
    const { step } = at(i, j);
    if (step === "pair") pairs.set(cards[i--]!, calls[j--]!);
    else if (step === "card") i--;
    else j--;
  }
  return pairs;
}

/** The calls the person's card did not answer yes, read from the turn's rows,
 * not from any words. Every permission card holds one call row that names its
 * tool (callNames; any call row when the card names only a kind such as
 * "other"), paired in order (pairInOrder): two calls of one tool written
 * before their cards are held by their own cards, first with first. A card
 * that names the call row itself (heldItemId, D-20261215-013) is paired with
 * that row exactly, whatever the order, and a card whose id matches no row of
 * the turn pairs with nothing and never falls back to position; a row a card
 * claims by id, matched or not, never re-enters the fallback's pool. A card
 * settled without an allow (denied, the person's typed deny message included,
 * expired or dismissed) marks the row it holds. A call that ran later, after
 * a refusal, is another row: it stays the engine's. */
function cardRefusedCalls(rows: readonly Row[]): ReadonlySet<ToolRow> {
  const refused = new Set<ToolRow>();
  const held = new Set<number>();
  // a row a card claims by id (heldItemId) is that card's: it never enters
  // the fallback's pool, whether the card matched it or not
  const claimedBy = (index: number): string | undefined => {
    const id = rows[index]?.tool?.itemId;
    return id ? rows.find((other) => other.card && permissionCard(other) && other.card.heldItemId === id)?.card?.heldItemId : undefined;
  };
  // cards that name their call row are paired with it first, exactly
  rows.forEach((row, at) => {
    const id = row.card && permissionCard(row) ? row.card.heldItemId : undefined;
    if (!id) return;
    const index = rows.findIndex((other, otherAt) => otherAt !== at && other.role === "bot" && other.kind === "activity" && other.tool?.itemId === id);
    if (index < 0) return;
    held.add(index);
    const card = row.card!;
    if (card.answered !== "allow" && (card.answered || card.expired || card.dismissed)) refused.add(rows[index]!.tool!);
  });
  const groups = new Map<string, { names: string[]; cards: number[] }>();
  rows.forEach((row, at) => {
    // a card that carries an id never goes through the position pairing
    // (D-20261215-013): the id pass above paired it or left it unmatched
    if (!row.card || !permissionCard(row) || row.card.heldItemId) return;
    const names = cardNames(row.card);
    const key = names.sort().join(" ");
    const group = groups.get(key) ?? { names, cards: [] };
    group.cards.push(at);
    groups.set(key, group);
  });
  // cards that name their tool first, then cards that name only a kind
  for (const { names, cards } of [...groups.values()].sort((a, b) => b.names.length - a.names.length)) {
    const calls = rows.flatMap((other, index) => {
      const tool = other.role === "bot" && other.kind === "activity" ? other.tool : undefined;
      return tool?.name?.trim() && !held.has(index) && claimedBy(index) === undefined && (!names.length || callNames(tool).some((name) => names.includes(name))) ? [index] : [];
    });
    for (const [at, index] of pairInOrder(cards, calls)) {
      held.add(index);
      const card = rows[at]!.card!;
      if (card.answered !== "allow" && (card.answered || card.expired || card.dismissed)) refused.add(rows[index]!.tool!);
    }
  }
  return refused;
}

/** A row that carries a setup, update, place, limit or terminal mark: what
 * stopped the turn is the engine's setup, its account or a backup's refusal,
 * never a tool. */
function marksNoTool(tool: ToolRow): boolean {
  return Boolean(tool.setup || tool.claudeUpdate || tool.place || tool.terminal || tool.limitFailover || tool.limitResetsAt !== undefined);
}

/** The fallback for a call whose card is not among the turn's rows (a
 * teammate's review card, a card on another conversation, a producer that
 * links none): what a call the person refused returns, the note Sagax gives
 * the engine for a card denied, left to expire or cancelled, read from the constants its
 * producers write it with (shared/refused-call-notes.ts). The person's own
 * deny message ("Denied by the user." and its call variants, the default
 * "Denied from Sagax"), the chat engines' "Permission denied or expired; the
 * tool was not executed.", a held connector call's "The call to <app>
 * (<tool>) was declined, so it was not run.", an expired card's "Nobody
 * answered this approval …, so it was declined.", a teammate-contact card's
 * "Denied by user; no work sent." and its expired or cancelled lines, one
 * outcome or several joined (ask_bot, delegate_bot), or one bare outcome
 * (message_person, post_to_room), ask_bot's "Couldn't reach that bot: " or the
 * sandbox bridge's "Refused: " before any of them or its default "the approval
 * was declined" (also on its own line after the script's other output,
 * bridgeRefusedLine), a held connector call's card left to expire, the MCP gate's
 * and My Chrome's "Not approved: …". A typed deny message has no fixed words:
 * only its card says it (cardRefusedCalls). */
const escaped = (words: string): string => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PEER_OUTCOME = `(?:${Object.values(PEER_REFUSAL).map(escaped).join("|")})`;
const PERSON_REFUSED = new RegExp(`^(?:${escaped(SANDBOX_REFUSED_PREFIX)}|${escaped(ASK_BOT_UNREACHED_PREFIX)})?(?:${[
  `${escaped(DENIED_BY_THE_USER_WORDS)}\\b`, `${escaped(DENIED_FROM_SAGAX)}\\b`, `${escaped(APPROVAL_DECLINED)}\\b`,
  escaped(PERMISSION_DENIED_NOT_EXECUTED), escaped(HELD_REQUEST_EXPIRED), escaped(APPROVAL_EXPIRED), escaped(CONNECTOR_CALL_EXPIRED),
  escaped(PEER_DENIED_NO_WORK), `${PEER_OUTCOME}(?:; ${PEER_OUTCOME})*(?:${escaped(NO_WORK_SENT)}|\\s*$|\\n)`,
  `${escaped(NOT_APPROVED_PREFIX)}(?:\\S+ ${escaped(GATE_NOT_APPROVED_TAIL)}|${escaped(MY_CHROME_NOT_APPROVED)}\\b)`,
  `.*\\b${escaped(CALL_DECLINED_TAIL)}`,
].join("|")})`, "i");

/** The sandbox bridge's "Refused: " sentence on its own line anywhere in the
 * script runner's output, after whatever the script printed before it. */
const bridgeRefusedLine = (words: string): boolean =>
  words.split(/\r?\n/).some((line) => line.trimStart().startsWith(SANDBOX_REFUSED_PREFIX) && PERSON_REFUSED.test(line.trim()));

/** A row that is not a call the engine ran: a failed-turn row (error: …),
 * a notice, a setup, update, place or usage-limit line, a call refused before
 * it ran (a rule, a grant, a role, a confidential thread, the person's own no
 * on its card, or a card nobody answered), a teammate's card settled without
 * a yes (settledWithoutYes, settledChipDeclined), or one whose words are the
 * account's own limit or spend. `refused`: the calls a card of the turn held
 * and the person did not answer yes (cardRefusedCalls), read first. */
function notACallItRan(tool: ToolRow, refused: ReadonlySet<ToolRow>): boolean {
  if (refused.has(tool)) return true;
  const name = tool.name?.trim() ?? "";
  if (!name || failedTurnCause(name) !== null || name.startsWith("notice:") || marksNoTool(tool)) return true;
  if (/^(?:not run|refused)\b/i.test(name) || tool.ruleNotice?.outcome === "denied" || tool.roleNotice) return true;
  if (settledWithoutYes(name) || settledChipDeclined(name)) return true;
  const words = toolFailureText(tool.output)?.trim();
  return Boolean(words && (isEngineLimitWords(words) || PERSON_REFUSED.test(words) || bridgeRefusedLine(words)));
}

/** What a call the turn's end closed says (closeCutToolRows): the turn ended
 * around the call, the call itself did not fail. */
const CUT_OUTPUTS = new Set([CUT_TOOL_OUTPUT, PERSON_STOP_TOOL_OUTPUT, ENDED_TOOL_OUTPUT, RESTART_TOOL_OUTPUT,
  ...["interrupted", "cancelled", "superseded", "exit_before_result"].map((stopReason) => endedToolOutput({ stopped: false, clientStopped: false, stopReason }))]);

/** A failed call a retry can answer: one the engine ran and marked failed,
 * not one still running, one the turn ended around, or one refused before it
 * ran (notACallItRan: a rule, or the person's no on its card). */
function callFailed(tool: ToolRow, refused: ReadonlySet<ToolRow>): boolean {
  if (tool.ok !== false || notACallItRan(tool, refused)) return false;
  return !(typeof tool.output === "string" && CUT_OUTPUTS.has(tool.output.trim()));
}

/** The turn's rows that name a call or report it, oldest first. */
function callRows(rows: readonly Row[]): ToolRow[] {
  return rows.flatMap((row) => row.role === "bot" && row.kind === "activity" && typeof row.tool?.name === "string" && row.tool.name.trim() ? [row.tool] : []);
}

/** Words of a lost network or a signed-out account the shared classifier
 * (classifyError) leaves to "unknown" or reads as a plain timeout: the
 * provider SDKs' "Connection error." and "Request timed out." (Claude's "API
 * Error: …", claudeResultError), a host that does not resolve or cannot be
 * reached (getaddrinfo ENOTFOUND, EHOSTUNREACH, ENETUNREACH, EHOSTDOWN,
 * ECONNABORTED), and Codex's "stream disconnected before completion: error
 * sending request for url". */
const NETWORK_LOST = new RegExp([
  /\b(?:network|connection|internet)\b[^.\n]{0,24}\b(?:lost|dropped|down|unreachable)\b|\blost (?:the |its |your |a )?(?:network|connection|internet)\b|\boffline\b/.source,
  /\bconnection error\b|\brequest timed out\b/.source,
  /\b(?:ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EHOSTDOWN|ECONNABORTED)\b/.source,
  /\bstream disconnected before completion\b|\berror sending request for url\b/.source,
].join("|"), "i");
const SIGNED_OUT = /\bnot signed in\b|\bsigned out\b|\bsign-?in (?:has )?expired\b|\bsign in again\b/i;

/** classifyError's reasons for a provider that is down or overloaded
 * (HTTP 529, "overloaded", a 5xx, "Internal server error", "Service
 * unavailable") or a connection that broke: the provider's side, never the
 * tool's. */
const PROVIDER_SIDE = new Set(["overloaded", "server_error", "connection_reset"]);

/** Whether what stopped a not ok turn is something other than a tool: a
 * usage limit or a spent balance (limitKindOf), a sign-in or plan-access
 * refusal, a setup failure (readinessFailureClass's owner verdicts), a
 * provider overloaded or failing on its side (an HTTP 529 or 5xx), or a lost
 * network. A plain stop token (exit_before_result, failed, error,
 * interrupted, tool_error) is none of these, and neither is a cause none of
 * these words name. `stopReason` is the engine's stop token; a cause that is
 * itself a token is read as one. */
export function stoppedByOtherThanTool(cause: string, stopReason?: string | null): boolean {
  const words = cause.trim();
  const stop = stopReason?.trim() || (/^[a-z][a-z_]*$/.test(words) ? words : undefined);
  if (limitKindOf(words, stop)) return true;
  if (readinessFailureClass(words, { stopReason: stop }).kind === "owner") return true;
  const { reason } = classifyError({ text: words });
  return needsReconnect(reason) || PROVIDER_SIDE.has(reason) || NETWORK_LOST.test(words) || SIGNED_OUT.test(words);
}

/** Shortest of a failed call's own words a cause is matched on: a short
 * word ("failed", "error") could sit in any cause by chance. */
const OWN_WORDS_MIN = 24;

/** Whether a not ok turn ended because its last call failed: that call ran
 * and failed, and no cause says something else stopped the turn. The turn's
 * own failed-turn rows after the call (error: <cause>, written for the
 * runtime's error or a silent end) report the end, not a call: they are read
 * past, their words sorted like the caller's cause; one with a setup, limit or
 * terminal mark is no tool's failure. A cause in the failed call's own words
 * is the tool's error. */
function endedOnFailedTool(rows: Parameters<typeof unfinishedTurnKind>[0], failureCause: string | undefined, stopReason: string | null | undefined): boolean {
  const calls = callRows(rows);
  const reported: string[] = [];
  while (calls.length) {
    const words = failedTurnCause(calls.at(-1)!.name);
    if (words === null || marksNoTool(calls.at(-1)!)) break;
    reported.push(words);
    calls.pop();
  }
  const last = calls.at(-1);
  if (!last || !callFailed(last, cardRefusedCalls(rows))) return false;
  // a call the control client did not perform never ran (a hold, a handback,
  // a waited-out window): the turn that ended around it is not a tool's failure
  const own = toolFailureText(last.output)?.trim();
  if (own && CALL_NOT_PERFORMED.test(own)) return false;
  const causes = [failureCause?.trim(), ...reported].filter((cause): cause is string => Boolean(cause));
  const toolsOwn = (cause: string) => Boolean(own) && (cause === own || (own!.length >= OWN_WORDS_MIN && cause.includes(own!)));
  return !causes.some((cause) => !toolsOwn(cause) && stoppedByOtherThanTool(cause, stopReason));
}

/** Only an unresolved failure counts. A permission decision never asks
 * another model to try the same operation. */
export function localAnswerFailure(rows: readonly Row[], context: UnfinishedTurnContext & { emptyAnswer?: boolean; answerFailure?: "rejected" | "cut" }) {
  if (!context.localModel || context.automated || context.stopped || context.voiceCall || context.relaunches || context.wasContinuation) return null;
  if (rows.some(row => ASKS_THE_PERSON.has(row.kind) && !permissionCard(row))) return null;
  const reply = rows.findLast(row => row.role === "bot" && row.kind === "text" && row.text?.trim());
  if (reply?.text && QUESTION_END.test(lastSentence(reply.text))) return null;
  const refused = cardRefusedCalls(rows);
  const calls = callRows(rows).filter(tool => failedTurnCause(tool.name) === null && !tool.name.startsWith("notice:"));
  const last = calls.at(-1);
  if (last && notACallItRan(last, refused)) return null;
  const cause = context.failureCause ?? "";
  const stop = context.stopReason ?? "";
  const cut = providerReplyCutOf(cause);
  if (cut === "content_filter") return null;
  if (context.answerFailure) return context.answerFailure;
  if (cut || cause === "Stream ended before completion" || /^(?:length|max_tokens|max_output_tokens|truncated|stream_truncated)$/.test(stop)) return "cut";
  if (context.emptyAnswer || isEngineEmptyFailure(cause) || isEngineEmptyFailure(stop) || /\bempty response\b/i.test(cause)) return "empty";
  if (!last || !callFailed(last, refused) || (!context.ok && !endedOnFailedTool(rows, cause, stop))) return null;
  const name = callNames(last).at(-1)!;
  if (isShellTool(name) || nameIsCommand(name) || /^(?:run_command|run_tests?|test)$/.test(name)) return "command";
  const previous = calls.at(-2);
  return previous && callFailed(previous, refused) && callNames(previous).at(-1) === name ? "rejected" : null;
}

export function localAnswerPrompt(reason: NonNullable<ReturnType<typeof localAnswerFailure>>) {
  const detail = {
    command: "The last command or test failed.",
    rejected: "The same tool call failed twice.",
    empty: "The last attempt returned no answer.",
    cut: "The last answer was cut short.",
  }[reason];
  return `[Sagax note, not from the person] ${detail} Resume the original request. Check the latest results and verify any changes before retrying. Do not repeat completed actions. Finish the remaining work and give the verified answer.`;
}

/** The internal note the continued turn gets. Never shown as the person's
 * words; it names no tool and grants nothing. */
export function unfinishedTurnPrompt(kind: UnfinishedKind): string {
  const said = kind === "announced"
    ? "Your last message announced an action, but the turn ended before you did it."
    : kind === "after_tools"
      ? "You called tools, but the turn ended without a word to the person."
      : kind === "give_up"
        ? "Your last message gave up: it said the work cannot be done instead of doing it."
        : "A tool failed, and the turn ended around that failure before you could react to it.";
  return [
    `[Sagax note, not from the person] ${said}`,
    "Resume the unfinished work. Read the latest tool result before retrying; verify any change that might already have succeeded.",
    "Correct the inputs or look up the exact tool name and schema. Finish the authorized steps and report the verified result. Ask only for a decision or input you actually need.",
    kind === "give_up" ? "Do not give up again: try another way before saying the work cannot be done." : "Do not announce it again.",
  ].join(" ");
}

/** One continuation per person's message: the thread remembers the message
 * it continued for, so the continued turn (and any later turn answering the
 * same message) is never continued again. A new message from the person
 * starts over. */
export function createUnfinishedTurnGuard(limit = 5_000) {
  const continuedFor = new Map<string, string>();
  return {
    continued(threadId: string, personMessageId: string): boolean {
      return continuedFor.get(threadId) === personMessageId;
    },
    mark(threadId: string, personMessageId: string): void {
      continuedFor.delete(threadId);
      continuedFor.set(threadId, personMessageId);
      if (continuedFor.size > limit) continuedFor.delete(continuedFor.keys().next().value!);
    },
  };
}

export interface UnfinishedTurnContext {
  localModel?: boolean;
  actionNudged?: boolean;
  ok: boolean;
  stopped: boolean;
  /** What stopped a not ok turn, as the caller read it (turnFailureCause):
   * the runtime's own error, else the engine's stop token. Sorted
   * (stoppedByOtherThanTool): a usage limit, a sign-in or plan-access
   * refusal, a setup failure, a provider overloaded or failing on its side
   * or a lost network is never a tool's failure; a plain stop token, the
   * failed tool's own words or a cause none of these words name let the rows
   * decide. */
  failureCause?: string;
  /** The engine's stop token for a not ok turn, read with the cause. */
  stopReason?: string | null;
  /** routine run, bot-to-bot, webhook: not a person waiting in the chat */
  automated: boolean;
  voiceCall: boolean;
  /** finish-until or a working goal relaunches the turn on its own */
  relaunches: boolean;
  /** this turn was itself the continuation */
  wasContinuation: boolean;
}

/** Whether a give-up answers a refusal: the person refused a call of the
 * turn (their card, or the note the call returns), or the last call never ran
 * (notACallItRan). Trying another way would go around that no. */
function giveUpOnRefusal(rows: readonly Row[]): boolean {
  const refused = cardRefusedCalls(rows);
  const calls = callRows(rows).filter((tool) => !marksNoTool(tool));
  const last = calls.at(-1);
  if (last && notACallItRan(last, refused)) return true;
  return calls.some((tool) => {
    const words = toolFailureText(tool.output)?.trim();
    return refused.has(tool) || Boolean(words && (PERSON_REFUSED.test(words) || bridgeRefusedLine(words)));
  });
}

/** Whether to continue a settled turn, and as what (the file's header says
 * exactly when). A person's turn that ended ok reads its rows. An automated
 * one that ended ok reads them too, but its tools ending silent count only
 * when the last call row is a call the engine ran: a refused call, a usage
 * limit, a setup failure or a failed-turn row ends it. A turn that ended not
 * ok is continued as "tool_failure" only when its last call failed and
 * nothing else stopped it (endedOnFailedTool), whoever it was for. */
export function decideUnfinishedTurn(rows: Parameters<typeof unfinishedTurnKind>[0], context: UnfinishedTurnContext): UnfinishedKind | null {
  if (context.stopped || context.voiceCall || context.relaunches || context.wasContinuation) return null;
  if (!context.ok) return endedOnFailedTool(rows, context.failureCause, context.stopReason) ? "tool_failure" : null;
  const kind = unfinishedTurnKind(rows, context.localModel);
  if (kind === "announced" && (context.actionNudged || (context.localModel && giveUpOnRefusal(rows)))) return null;
  if (kind === "give_up" && giveUpOnRefusal(rows)) return null;
  if (!context.automated || kind !== "after_tools") return kind;
  const last = callRows(rows).at(-1);
  return last && !notACallItRan(last, cardRefusedCalls(rows)) ? kind : null;
}
