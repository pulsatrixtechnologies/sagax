// The card that an answer aims at, when a text asks for that answer, or a call known only by the number it shows. The
// person reads in the app which bot asks and what it asks, to the letter; "always" keeps that answer to that action of
// that bot, from that same source (unproven-rule.ts); and the answer goes to that card and to no other. When it is not
// clear which card is meant, nothing is answered and one row of the conversation says so (D-20261222-102).
import { approvalAction, approvalPlain, ENGLISH_WORDS, isTechnicalText, parseArgs, type ApprovalWords } from "../../shared/approval-describe.ts";
import { actMessageTarget, actMessageText, actRoutine, type ActTarget } from "../../shared/bot-act.ts";
import { isOpaqueId } from "../../shared/human-id.ts";
import { personAttentionText } from "../../shared/person-attention.ts";
import { redactSecrets, redactSecretsInText } from "../redact.ts";
import { hidesCharacters, mapStrings } from "../routines/routine-card-text.ts";
import { cardLocale, routineScheduleSummary } from "../routines/routine-schedule-copy.ts";
import type { PrimaryApprovalsAim, PrimaryCard } from "./primary-approvals.ts";
import { cardAsks, cardState } from "./unproven-rule.ts";

export interface AimedAnswer {
  /** The card's handle: the only one the answer may go to. */
  ref: string;
  /** What the card said when the person was asked: one that says something else by then is not answered. */
  state: string;
  /** What the person's card shows, and all it asks for, as "always" keeps it. */
  shown: Record<string, unknown>;
  line: string;
  rule: string;
  proposed: unknown;
  /** What the target asks for is not known whole: nothing exact can be kept, so "always" is not offered. */
  once: boolean;
}
type Refused = { refused: { status: number; body: { error: string; code: string } } };

export const ANSWER_UNCLEAR = "It is not clear which approval this answers, so nothing was answered. A card in the app tells the person: say in one short sentence that they answer it there themselves.";
const LINE = 480;
/** What her own bot's list of her cards says of a card's line (index-leaves/primaryApprovals.ts), the least of the places
 * outside the app where she answers one: a text says 400 (index-leaves/reachMeCard.ts). */
export const SHOWN_ELSEWHERE = 240;
const cut = (text: string, limit = LINE) => (text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text);

export function aimedAnswer(host: Record<string, any>, caller: { botId: string; threadId: string; generation: string }, args: Record<string, unknown>, words: ApprovalWords, line?: { id: string }): AimedAnswer | Refused {
  const found: PrimaryApprovalsAim = host.primaryApprovals().aim({ ...caller, args });
  if (!("ref" in found)) {
    if (!found.unclear) return { refused: { status: found.status, body: found.body as { error: string; code: string } } };
    if (line) sayUnclear(host, caller, found.unclear, words, line.id);
    return { refused: { status: 409, body: { error: ANSWER_UNCLEAR, code: "unproven_not_clear" } } };
  }
  const { card, ref } = found;
  const decision = args.action === "cancel" ? "cancel" : String(args.decision);
  const text = decision === "answer" && typeof args.text === "string" ? args.text.trim() : "";
  const target = host.store.messagesFor(card.threadId).find((row: any) => row.card?.requestId === card.requestId)?.card;
  const asks = card.confidential || !target ? null : cardAsks(card.threadId, target);
  const what = card.confidential ? words.t("approval.answer.confidential") : requestOf(card, target);
  const request = card.confidential ? what : `${card.title} ${what}`.trim();
  const detail = card.confidential ? undefined : parseArgs(target?.toolInput) ?? target?.toolInput;
  const shown = {
    action: args.action, decision, ...(text ? { text } : {}), quote: args.quote,
    target: { bot: card.botName, request, ...(detail === undefined ? {} : { arguments: detail }) },
  };
  const reply = text ? ` → ${cut(text, LINE / 2)}` : "";
  const does = approvalAction(ANSWER_TOOL, JSON.stringify(shown), undefined, words);
  return {
    ref, shown, line: `${cut(request, text ? LINE / 2 : LINE)}${reply}`, rule: `${does.charAt(0).toUpperCase()}${does.slice(1)} · ${what}${reply}`,
    state: target ? cardState(target) : request, once: asks === null, proposed: { decision, text, botId: card.botId, asks },
  };
}
/** The tool an answer's own card names. */
export const ANSWER_TOOL = "agents__sagax_approvals";

/** The card of what a bot would do in the person's name (`act`), for every route and every screen command, so that a yes
 * is to what will happen and never to a route's name: which bot or room reads a line, and its words; a routine's name, its
 * time and its instructions; for any other, the method, the record it is about and everything sent, in words. All of it
 * is in the details, to the letter but for a secret. What her yes can make her word is on the line whole, however long;
 * any other line is cut. */
export function actCard(host: Record<string, any>, threadId: string, botName: string | undefined, target: ActTarget) {
  const words: ApprovalWords = host.ruleWordsFor?.(threadId) ?? ENGLISH_WORDS;
  const { about, line: whole, asked } = lineAct(host, target, words) ?? routineAct(host, target, words) ?? otherAct(host, target);
  const toolInput = JSON.stringify({ ...asked, target: about });
  const { title, action } = approvalPlain({ botName, tool: ACT_TOOL, toolInput }, words);
  const line = actsLater(target) ? flat(whole) : cut(flat(whole));
  return { tool: ACT_TOOL, toolInput, line, plain: { title, line, action, locale: words.locale ?? "en" }, rule: `${action.charAt(0).toUpperCase()}${action.slice(1)} · ${cut(line, LINE / 2)}` };
}
const ACT_TOOL = "agents__sagax_act";

/** What makes something that acts later on the words its card says: a routine made or rewritten, a room's goal, a message
 * posted in a room later. Any other card only lists what is sent. */
function actsLater(sent: ActTarget): boolean {
  const routine = actRoutine(sent);
  if (routine) return routine.does === "create" || routine.does === "update";
  return Boolean(actMessageTarget(sent)?.groupId && actMessageText(sent)) && (sentBy(sent).mode === "goal" || postedLater(sent));
}
const postedLater = (sent: ActTarget): boolean => sent.kind === "route" && (sent.path.split("?")[0] ?? "").endsWith("/scheduled-messages");

/** Whether the person's yes to the card of that act makes what it says their word: only what she had in front of her. Not
 * a line longer than the way she answered shows (`shown`, shownOfCard), nor one a screen takes for raw arguments; never
 * with a secret masked or a character nobody sees, in what is sent or anywhere on the line (a field's name, a record's),
 * as on a routine's own card (routines/routine-card-goal.ts). */
export function yesMakesItTheirs(sent: ActTarget, line: string, shown: number): boolean {
  if (!actsLater(sent) || line.length > shown || isTechnicalText(line)) return false;
  const fields = actRoutine(sent)?.fields ?? sentBy(sent);
  let hidden = hidesCharacters(line);
  mapStrings(fields, (text) => { hidden ||= hidesCharacters(text); return text; });
  return !hidden && JSON.stringify(redactSecrets(fields)) === JSON.stringify(fields);
}

/** How much of a card's line, in characters, was in front of the person as they answered it: all of it in the app or in
 * their AI client, which say so (cardNotRead); its start in a "Reach me" message, in their own bot's list and on a call (`spoken`); nothing of a
 * confidential conversation outside the app. */
export function shownOfCard(host: Record<string, any>, threadId: string, spoken = false): number {
  const from = host.actConfirmed?.();
  if (!spoken && !from?.primary && !from?.reachMe) return Infinity;
  return host.store.isConfidentialThread?.(threadId) ? 0 : SHOWN_ELSEWHERE;
}

/** What every place of an app that offers Allow is sure to show of a card's text: one line of the mascot's activity tray,
 * the smallest of them, in letters no wider than ours. */
const SURELY_SHOWN = /^[ -\u024f]{0,24}$/;
/** On a card whose words become the person's with her yes: how many characters of its text an answer has to say it showed
 * her (`shown` in its body). Nothing on a text that every place shows whole. */
export const wholeTextOf = (text: string): { wholeText?: number } => (SURELY_SHOWN.test(text) ? {} : { wholeText: text.length });
export const READ_WHOLE = "This request is longer than what was shown there, so nothing was allowed. Open it in the chat to read it whole; if it says this there too, update the app first.";
export const READ_WHOLE_CODE = "read_whole";

/** Why a yes given in an app is not taken yet, or null: the place she answered in does not say that it showed her all that
 * the yes covers (a small place, or an app from before the answer said it). The card stays open, for the chat to show it
 * whole. A yes by "Reach me", through her own bot or on a call is taken, and covers what was said there (shownOfCard).
 * `reviewed`: the print sent back by a screen that had a whole routine card in view. */
export function cardNotRead(host: Record<string, any>, threadId: string, requestId: string, answer: { behavior?: string; shown?: unknown; reviewed?: unknown }): { status: 409; body: { error: string; code: string } } | null {
  if (answer.behavior !== "allow") return null;
  const card = host.store.messagesFor(threadId).find((row: any) => row.card?.requestId === requestId)?.card;
  if (!card?.wholeText || card.answered || card.dismissed || card.expired) return null;
  const from = host.actConfirmed?.();
  if (from?.primary || from?.reachMe) return null;
  if (card.routineRequest?.shown && answer.reviewed === card.routineRequest.shown) return null;
  return typeof answer.shown === "number" && answer.shown >= card.wholeText ? null : { status: 409, body: { error: READ_WHOLE, code: READ_WHOLE_CODE } };
}
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
/** What the card says of an act: what it is about, in the fields its title is made from (shared/approval-describe.ts); its
 * line; and all that it sends. */
interface ActWords { about: Record<string, string | true>; line: string; asked: Record<string, unknown> }
const sentBy = (target: ActTarget): Record<string, unknown> => target.kind === "ui" ? target.input
  : target.body && typeof target.body === "object" && !Array.isArray(target.body) ? target.body as Record<string, unknown> : target.body === undefined ? {} : { body: target.body };

function lineAct(host: Record<string, any>, target: ActTarget, words: ApprovalWords): ActWords | null {
  const to = actMessageTarget(target);
  const text = actMessageText(target);
  const bot = to?.botId ? host.store.bot(to.botId)?.name : undefined;
  const room = to?.groupId ? host.store.group?.(to.groupId)?.name : undefined;
  if (!text || !(bot || room)) return null;
  const asked = sentBy(target);
  return { about: bot ? { bot } : { room, ...(asked.mode === "goal" ? { goal: true as const } : {}) }, line: postedLater(target) ? `${whenOf(host, { type: "once", at: asked.at }, words)} · ${text}` : text, asked };
}

function routineAct(host: Record<string, any>, target: ActTarget, words: ApprovalWords): ActWords | null {
  const act = actRoutine(target);
  if (!act) return null;
  const known = act.id ? host.routines?.routineById?.(act.id) : undefined;
  const { name, prompt, schedule, botId, enabled, ...others } = act.fields;
  const said = (value: unknown) => typeof value === "string" && value.trim() ? redactSecretsInText(value) : undefined;
  const parts = act.does === "delete" || act.does === "run" ? [said(known?.prompt)] : [
    known && said(name) !== known.name ? said(name) : undefined,
    typeof botId === "string" ? nameOf(host, botId) : undefined,
    schedule === undefined ? undefined : whenOf(host, schedule, words),
    enabled === undefined ? undefined : fieldsIn(host, { enabled }),
    // before the instructions, whose length is the bot's to choose: a check that runs a command is read first
    fieldsIn(host, others),
    said(prompt),
  ];
  const title = said(known?.name) ?? said(name) ?? nameOf(host, act.id ?? "");
  return { about: { routine: title, does: act.does }, line: parts.filter(Boolean).join(" · ") || title, asked: redactSecrets({ ...act.fields }) as Record<string, unknown> };
}
function whenOf(host: Record<string, any>, schedule: unknown, words: ApprovalWords): string {
  const zone = (schedule as { timeZone?: unknown } | null)?.timeZone;
  try { return routineScheduleSummary({ schedule: schedule as never }, typeof zone === "string" ? zone : host.routineTimeZone?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone, cardLocale(words.locale)); }
  catch { return fieldsIn(host, { schedule }); }
}

function otherAct(host: Record<string, any>, target: ActTarget): ActWords {
  const query = target.kind === "route" && target.query && Object.keys(target.query).length ? { query: target.query } : {};
  const sent = redactSecrets(sentBy(target)) as Record<string, unknown>;
  const what = target.kind === "ui" ? plainKey(target.command)
    : `${target.method.toUpperCase()} ${target.path.split("?")[0]!.split("/").filter((part, at) => part && !(at === 1 && part === "api")).map((part) => nameOf(host, safely(part))).join(" › ")}`;
  return { about: { what }, line: [target.kind === "ui" ? "" : what, fieldsIn(host, { ...query, ...sent })].filter(Boolean).join(" · ") || what,
    asked: target.kind === "ui" ? { screen: target.command, ...sent } : { method: target.method.toUpperCase(), path: target.path, ...query, ...sent } };
}
const safely = (part: string): string => { try { return decodeURIComponent(part); } catch { return part; } };
/** `botId` reads "bot", `maxPendingRuns` "max pending runs". */
const plainKey = (key: string): string => key.replace(/Ids?$/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase() || key;

/** The record an id names, as the person knows it; any other word is itself, and an id that names nothing is not shown. */
function nameOf(host: Record<string, any>, id: string): string {
  const { store } = host;
  const owner = store.botByThread?.(id);
  const name = store.bot?.(id)?.name ?? store.group?.(id)?.name ?? host.routines?.routineById?.(id)?.name
    ?? (owner ? store.taskByThread?.(owner.id, id)?.title ?? owner.name : undefined) ?? (host.principals?.byId?.(id) ? host.personDisplayName?.(host.principals.byId(id)) : undefined);
  return name || (isOpaqueId(id) ? "…" : id);
}
/** What is sent, in words: each field by its name, whole; a record's id by the name of the record. */
function fieldsIn(host: Record<string, any>, fields: Record<string, unknown>): string {
  const read = (value: unknown): string => Array.isArray(value) ? value.map(read).join(", ")
    : value && typeof value === "object" ? fieldsIn(host, value as Record<string, unknown>)
    : typeof value === "string" ? nameOf(host, value) : String(value);
  return Object.entries(fields).filter(([, value]) => value !== undefined).map(([key, value]) => `${plainKey(key)}: ${read(value) || "(empty)"}`).join("; ");
}

/** What the target asks, as its own card says it: a command whole, never raw arguments. */
const requestOf = (card: PrimaryCard, target: { subtitle?: unknown } | undefined): string =>
  typeof target?.subtitle === "string" && target.subtitle.trim() && !isTechnicalText(target.subtitle) ? target.subtitle.replace(/\s+/g, " ").trim() : card.line;

/** One row per line that asked, however often the bot tries again. */
function sayUnclear(host: Record<string, any>, { botId, threadId }: { botId: string; threadId: string }, waiting: readonly PrimaryCard[], words: ApprovalWords, lineId: string): void {
  if (host.store.messagesFor(threadId).some((row: any) => row.attention?.sourceMessageId === lineId)) return;
  const botName = host.store.bot(botId)?.name ?? "Bot";
  const items = [words.t("approval.answer.unclear"), ...waiting.slice(0, 5).map((card) => card.confidential ? `${card.botName}: ${words.t("approval.answer.confidential")}` : cut(`${card.title} ${card.line}`, 240))].map((text) => ({ text }));
  const attention = { kind: "human" as const, items, botId, botName, threadId, sourceMessageId: lineId };
  host.store.appendMessage(threadId, { role: "bot", kind: "text", text: personAttentionText(attention), attention });
}
