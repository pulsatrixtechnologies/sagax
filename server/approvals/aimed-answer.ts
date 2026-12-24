// The card that an answer aims at, when a text asks for that answer, or a call known only by the number it shows. The
// person reads in the app which bot asks and what it asks, to the letter; "always" keeps that answer to that action of
// that bot, from that same source (unproven-rule.ts); and the answer goes to that card and to no other. When it is not
// clear which card is meant, nothing is answered and one row of the conversation says so (D-20261222-102).
import { approvalAction, approvalPlain, ENGLISH_WORDS, isTechnicalText, parseArgs, type ApprovalWords } from "../../shared/approval-describe.ts";
import { actMessageTarget, actMessageText, type ActTarget } from "../../shared/bot-act.ts";
import { personAttentionText } from "../../shared/person-attention.ts";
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

/** The card of a line that a bot would write in the person's name (`act`): which bot or room reads it, and the words to
 * the letter in its details. Null for an act that writes none. */
export function sentLine(host: Record<string, any>, threadId: string, botName: string | undefined, target: ActTarget) {
  const to = actMessageTarget(target);
  const text = actMessageText(target);
  const bot = to?.botId ? host.store.bot(to.botId)?.name : undefined;
  const room = to?.groupId ? host.store.group?.(to.groupId)?.name : undefined;
  if (!text || !(bot || room)) return null;
  const words: ApprovalWords = host.ruleWordsFor?.(threadId) ?? ENGLISH_WORDS;
  const asked = target.kind === "ui" ? target.input : target.body as Record<string, unknown>;
  const toolInput = JSON.stringify({ ...asked, target: bot ? { bot } : { room } });
  const { title, action } = approvalPlain({ botName, tool: SENT_TOOL, toolInput }, words);
  const line = cut(text.replace(/\s+/g, " ").trim());
  return { tool: SENT_TOOL, toolInput, line, plain: { title, line, action, locale: words.locale ?? "en" }, rule: `${action.charAt(0).toUpperCase()}${action.slice(1)} · ${cut(line, LINE / 2)}` };
}
const SENT_TOOL = "agents__sagax_act";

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
