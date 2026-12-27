// "Always allow" on the card of an action a text asked for, or a call known only by the number it shows: it keeps that
// very action and nothing wider (D-20261222-102). One more situation of the owners' rules (owner-approval.ts,
// `from: "unproven"`), kept in the same store and listed with the others. Its scope is two digests:
//   - `call`: the tool and everything it was asked with (every argument, the exact command and its folder; for a card
//     that is no engine's call, all that the card proposes);
//   - `source`: the number shown and the way it came, or the application (Message.unprovenBy, #9826).
// Such a rule answers a line of that same source only, never another turn; and no other rule answers for such a line.
import { createHash } from "node:crypto";

import { canonicalJson } from "../../shared/canonical-json.ts";
import type { RoutineRequestOperation } from "../../shared/routine-request.ts";
import { ENGLISH_WORDS, parseArgs, parseToolId, type ApprovalWords } from "../../shared/approval-describe.ts";
import { heardSource } from "../../shared/confined-by.ts";
import { previewIsPartial } from "../tools/tool-summary.ts";
import { coversWholeTool, fromEvent, MAIL_SOURCE } from "./mail-rule.ts";

/** The scope keys of such a rule. A rule that lacks one of them answers nothing. */
export const EXACT_CALL_KEY = "call";
export const EXACT_SOURCE_KEY = "source";

const digest = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 32);

/** The engine's own shell, which writes new words beside each command (`description`): they say nothing of what runs. A
 * connector's tool always carries its server's name (`mcp__server__tool`), so none is ever read as this one. */
const ENGINE_SHELL = "Bash";

/** Every argument of an engine's call, as one digest; only the words of the engine's own shell are left out. A driver that holds the arguments whole sends it with its ask
 * (`inputDigest`), since what a card shows of them can be masked or cut. */
export function argumentsDigest(tool: string | undefined, args: Record<string, unknown>): string {
  if (tool !== ENGINE_SHELL || typeof args.command !== "string") return digest(args);
  const { description: _words, ...rest } = args;
  return digest(rest);
}

/** One engine's call, whole: its tool, every argument, and the folder its command runs in. Null when something of it is
 * not known (a value masked, cut or left out): two such calls that read the same may not be the same, so no rule can be
 * kept for one, and none answers it. */
export function exactCall(call: { tool: string; input?: string; cwd?: string; inputDigest?: string }): string | null {
  const args = parseArgs(call.input);
  const known = call.inputDigest ?? (args && !previewIsPartial(call.input!) ? argumentsDigest(call.tool, args) : null);
  return known === null ? null : digest({ tool: call.tool, args: known, cwd: call.cwd?.trim() ?? "" });
}

export const exactScope = (call: string, source: string): Record<string, string> => ({ [EXACT_CALL_KEY]: call, [EXACT_SOURCE_KEY]: source });

/** Whether a kept scope is that very one, or every request of the tool from the email channel. A rule whose scope was
 * cleared or changed by hand is none. */
export const sameExactScope = (scope: Record<string, string>, asked: Record<string, string>): boolean =>
  coversWholeTool(scope, asked[EXACT_SOURCE_KEY]) || Object.keys(scope).length === 2 && Boolean(scope[EXACT_CALL_KEY]) && Boolean(scope[EXACT_SOURCE_KEY])
  && scope[EXACT_CALL_KEY] === asked[EXACT_CALL_KEY] && scope[EXACT_SOURCE_KEY] === asked[EXACT_SOURCE_KEY];

/** What a card that is no engine's call would keep, narrowed to all it proposes: `proposed` is everything the person
 * reads and allows on it. */
export function exactCandidate<T extends { tool: string; scope: Record<string, string>; description: string }>(candidate: T, proposed: unknown, source: string, words?: ApprovalWords): T & { from: "unproven" } {
  const exact = { ...candidate, scope: exactScope(digest({ tool: candidate.tool, scope: candidate.scope, proposed: proposed ?? null }), source), description: exactWords(candidate.description, words, source), from: "unproven" as const };
  narrowedFrom.set(exact, candidate);
  return exact;
}

/** What each was before it was narrowed: what a rule of the person's own turns is read against (OwnerRule.outside). */
const narrowedFrom = new WeakMap<object, { tool: string; scope: Record<string, string> }>();
export const beforeNarrowed = <T extends { tool: string; scope: Record<string, string> }>(candidate: T): { tool: string; scope: Record<string, string> } => narrowedFrom.get(candidate) ?? candidate;

/** A skill's candidate already says its whole content: nothing else of its card tells two of them apart. */
export const saysAll = (candidate: { tool: string; scope: Record<string, string> }): boolean => candidate.tool === "sagax:skill" && Boolean(candidate.scope.content || candidate.scope.batch);

/** What a card that is no engine's call proposes, without what changes from one drawing of it to the next. A routine's
 * card says its request whole in `operation`; beside it, its lines tell the runs to come as the clock has them, and its
 * print (`shown`, routines/routine-origin.ts routineCardPrint) holds the card's own id: neither is the request (#10519). */
export function cardProposal(card: Record<string, unknown>): unknown {
  const said = wholeCard(card) as Record<string, unknown>;
  if (!card.routineRequest || typeof said.routineRequest !== "object") return said;
  const { subtitle: _lines, wholeText: _length, routineRequest, ...rest } = said;
  const { shown: _print, ...request } = routineRequest as Record<string, unknown>;
  return { ...rest, routineRequest: request };
}
/** All that a card says, but its own ids, its state and how it is offered. */
function wholeCard(card: Record<string, unknown>): unknown {
  const kept = Object.fromEntries(Object.entries(card).filter(([key]) => !DRAWN_ANEW.has(key)));
  return withoutIds(kept);
}
/** Its own ids, its state, how it is offered and the words around it. */
const DRAWN_ANEW: ReadonlySet<string> = new Set(["requestId", "ownerRule", "ownerRuleFolder", "allowKey", "allowSession", "commandAllowlist", "customRuleCandidate", "customRule",
  "plain", "held", "heldCode", "heldRule", "heldItemId", "expiresAt", "reviewing", "answered", "answeredBy", "answeredText", "dismissed", "expired", "ruleSaved", "options", "recordTexts", "approvalDestination", "approvalOrigin"]);
const OWN_IDS: ReadonlySet<string> = new Set(["requestId", "createdAt", "requestedAt", "at", "expiresAt"]);
const withoutIds = (value: unknown): unknown => Array.isArray(value) ? value.map(withoutIds)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key]) => !OWN_IDS.has(key)).map(([key, inner]) => [key, withoutIds(inner)])) : value;

/** The calls that cards on screen wait for, each whole, by card: what a card shows of one can be masked or cut. */
const waitingCalls = new Map<string, string | null>();
const WAITING_KEPT = 2_000;
const cardKey = (threadId: string, requestId: string) => `${threadId}\0${requestId}`;
/** Said as an engine's card is drawn. The engine's own tools work in the folder of their conversation: with no folder named,
 * the same words elsewhere are another action. */
export function keepWaitingCall(threadId: string, requestId: string, call: { tool: string; input?: string; cwd?: string; inputDigest?: string }): void {
  const exact = exactCall(call);
  waitingCalls.set(cardKey(threadId, requestId), exact && !call.cwd?.trim() && !parseToolId(call.tool).server ? digest({ exact, threadId }) : exact);
  if (waitingCalls.size > WAITING_KEPT) waitingCalls.delete(waitingCalls.keys().next().value!);
}

const PROPOSED = ["routineRequest", "profileRequest", "modelRequest", "ruleRequest", "skillRequest", "teamSetupRequest", "questionRequest"];
/** What a waiting card asks for, to the letter, so that a rule kept for the answer to it answers that very action and
 * nothing else. Null when it is not known whole here. */
export function cardAsks(threadId: string, card: Record<string, any>): string | null {
  const call = waitingCalls.get(cardKey(threadId, card.requestId));
  if (call !== undefined) return call;
  if (card.ownerRule?.from === "unproven") return card.ownerRule.scope[EXACT_CALL_KEY] || null;
  const whole = PROPOSED.some((field) => card[field]) || (card.ownerRule?.from === "hold" && parseArgs(card.toolInput) && !previewIsPartial(card.toolInput));
  return whole ? digest({ card: cardProposal(card), scope: card.ownerRule?.scope ?? null }) : null;
}
/** What a card says now: another value, and it is no more the one that was read. */
export const cardState = (card: Record<string, unknown>): string => digest(wholeCard(card));

/** How such a rule reads, on the card and where rules are listed. */
export function exactWords(action: string, words?: ApprovalWords, source?: string): string {
  const named = action.slice(0, 380);
  const [key, english] = fromEvent(source) ? ["approval.rule.event", "asked while the bot handles an event of the same kind"] : source === MAIL_SOURCE ? ["approval.rule.confined", "asked while the bot handles an email"]
    : heardSource(source) ? ["approval.rule.heard", "asked about the same meeting or conversation"] : ["approval.rule.unproven", "from the same number by text or phone, or from the same application"];
  const said = words?.t(key, { action: named });
  return said && said !== key ? said : `${named}: this exact request only, ${english}`;
}

/** A card still to be answered that offers to keep more than what it shows. */
export const offersWider = (message: Record<string, any>): boolean => message.kind === "options" && Boolean(message.card?.ownerRule) && message.card.ownerRule.from !== "unproven" && !message.card.answered;

/** The same card offering only itself, asked from `source`; as it is when no source is named. */
export function exactCard<T extends Record<string, any>>(message: T, source: string | null | undefined, words: () => ApprovalWords | undefined): T {
  if (!source) return message;
  const { ownerRuleFolder: _folder, allowKey: _key, allowSession: _session, commandAllowlist: _command, customRuleCandidate: _words, ...card } = message.card;
  const language = words();
  const operation: RoutineRequestOperation | undefined = card.routineRequest?.operation;
  // Only the exact choice is for one routine. The ordinary creation rule covers any name.
  let candidate = card.ownerRule;
  if (candidate.tool === "sagax:routine" && operation?.action === "create" && operation.routine?.name) {
    const action = (language ?? ENGLISH_WORDS).t("approval.act.routine.create", { name: operation.routine.name });
    const target = operation.forBot ? ` (@${operation.forBot.name})` : "";
    candidate = { ...candidate, description: action.charAt(0).toUpperCase() + action.slice(1) + target };
  }
  return { ...message, card: { ...card, ownerRule: exactCandidate(candidate, saysAll(candidate) ? null : cardProposal(message.card), source, language) } };
}
