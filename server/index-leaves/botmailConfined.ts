// @ts-nocheck
/** botmailConfined: whether a conversation's turns run confined (no shell, no hand-off, no saved secret).
 *
 * THE RULE, the only place it is written (every site that asks reads it here). A conversation is confined:
 * - while a run a confined trigger started (an email, a phone message) is at work or waiting on it;
 * - while a card drawn or rewritten there meanwhile still waits for its answer;
 * - from the person's answer to anything a confined turn drew for them to act on (a card, a sign-in request, a widget's
 *   button, a suggested reply) until a turn OPENS there on a new request, after the bot has written something since
 *   that answer; a parallel task started from a confined conversation is confined from its start, the same way.
 *
 * Only a turn that opens can lift it: whatever else is written meanwhile (words that join the turn under way, a
 * button the device performed, the line of a parallel task, a teammate's aside) belongs to the confined turn. The
 * decision is taken once, as the turn is admitted, and saved on the line that opens it (`liftsConfinement`).
 *
 * It follows no turn and keeps nothing in memory: it reads what is saved (the runs listed on the conversation, its
 * lines and their marks), so it answers the same after the server starts again, however late the answer comes.
 * Whatever it cannot read answers confined. `turn`, `text`: the options and the words of a turn being prepared, whose
 * own line is not written yet (start-turn-prepare-validate.ts asks before start-turn-prepare-admit.ts writes it). */
import { liveCardKind } from "../../shared/live-approval.ts";
import { signInWaits } from "../../shared/sign-in-request.ts";
import { botmailRunConfined } from "../mail/bot-inbound-mail.ts";
export type Host = Record<string, any>;

/** What a person answers by a line that replies to it. */
const ASKS = new Set(["options", "signin", "widget"]);
const instant = (at: unknown): number => (typeof at === "number" && !Number.isNaN(at) ? at : Infinity);

/** The card still waits for the person. A widget holds nothing: only a press on it counts. */
const waits = (message: any): boolean =>
  message.kind === "options" ? liveCardKind(message.card) !== null : message.kind === "signin" && !message.signIn?.stopped && signInWaits(message.signIn ?? {});

/** The card is settled; a declined sign-in is an answer, since the work goes on from it. */
const settled = (message: any): boolean =>
  message.kind === "options" ? Boolean(message.card?.answered) : Boolean(message.signIn?.done || message.signIn?.cancelled || message.signIn?.answeredInChat);
/** It was put away (a cancel, an expiry, a Stop): settling it then answers nothing. */
const closed = (message: any): boolean =>
  message.kind === "options" ? Boolean(message.card?.dismissed || message.card?.expired) : Boolean(message.signIn?.stopped);

/** What the bot writes that the person may act on. */
const drawn = (message: any): boolean => message.role === "bot" && (message.kind === "options" ? !settled(message) && !closed(message)
  : message.kind === "signin" ? waits(message) : message.kind === "widget" || message.kind === "text" || Boolean(message.tool?.widget));

/** The line answers something a confined turn drew: it replies to it, or its words are one of the choices suggested
 * under the bot's last words. A press the device performed itself asks nothing of the bot. */
function answersConfined(messages: any[], line: any, index: number): boolean {
  if (line.role !== "user" || line.deviceAction) return false;
  const target = line.replyToId ? messages.find((message) => message.id === line.replyToId) : undefined;
  if (target?.confinedTurn && ASKS.has(target.kind)) return true;
  let said;
  for (let at = index - 1; at >= 0 && !said; at -= 1) if (messages[at].role === "bot" && messages[at].kind === "text") said = messages[at];
  return Boolean(said?.confinedTurn && said.followUpSuggestions?.some((choice: string) => choice.trim() === line.text?.trim()));
}

/** The newest answer among the lines before `end`: the moment a card took it, or the line that carries it. Null: none. */
function lastAnswer(messages: any[], inherited: boolean, end = messages.length): number | null {
  let from = inherited ? -Infinity : null;
  if (!messages.some((message) => message.confinedTurn || message.confinedFrom !== undefined)) return from;
  for (let index = 0; index < end; index += 1) {
    const message = messages[index];
    if (message.confinedFrom !== undefined) from = Math.max(from ?? -Infinity, instant(message.confinedFrom));
    if (answersConfined(messages, message, index)) from = Math.max(from ?? -Infinity, instant(message.at));
  }
  return from;
}

/** The line a turn being prepared opens with: one already written (a drained queue, an edit), else the one its
 * admission writes. Null: a warm-up and a continuation open nothing. */
function openingLine(messages: any[], turn: any, text?: string): { line: any; index: number } | null {
  if (!turn || turn.warmOnly || turn.cardContinuation) return null;
  const written = turn.userMessage?.id ?? turn.editedMessageId;
  if (!written && turn.userMessage) return null;
  if (!written) return { index: messages.length, line: { role: "user", text, replyToId: turn.replyTo?.id } };
  const index = messages.findIndex((message) => message.id === written);
  return index < 0 ? null : { index, line: turn.userMessage ? messages[index] : { ...messages[index], text } };
}

/** Whether that turn opens on a new request: not one more turn of a run, nor a bot's words; a line already written
 * opens a turn only from the queue (any other start on it goes on with the turn it already had). */
function opensNewRequest(messages: any[], inherited: boolean, turn: any, text?: string): boolean {
  const opening = openingLine(messages, turn, text);
  if (!opening || turn.continuesRun || turn.peerAsk || turn.commsDepth || turn.coordination) return false;
  const { line, index } = opening;
  if (turn.userMessage && (!line.queueId || line.steered || line.peerAsk)) return false;
  if (answersConfined(messages, line, index)) return false;
  const from = lastAnswer(messages, inherited, index);
  return from === null || messages.some((message, at) => at < index && message.role !== "user" && message.at > from);
}

export function createBotmailConfined(getHost: () => Host): any {
/** A confined turn's asks are being written in another conversation (botmailConfined.shownFor): one write, no wait. */
let showing = false;

/** One run, by itself: its trigger confines it, unless the owner's own grant for THIS run lifts it at Full. */
function runConfined(host: Host, run: any, threadId: string): boolean {
  // 2026-10-30: a proactive wake an email started is confined the same way
  if (run.proactive?.confined) return true;
  const bot = host.botForThread(run.botId, threadId);
  const authorizedFull = Boolean(bot && host.approvalModeFor(bot) === "full" && !host.orgDeniesFull(bot)
    && host.supportsApprovalMode(bot.modelSelection, "full") && host.routineOwnerAuthorizationFor(bot, threadId, run)?.runId === run.id);
  return botmailRunConfined(run, (id) => host.webhooks.list().find((hook) => hook.id === id) ?? null, authorizedFull);
}

/** The conversation's lines, and whether it is a parallel task started from a confined one. */
function saved(host: Host, threadId: string): { messages: any[]; inherited: boolean } {
  const owner = host.store.botByThread(threadId);
  return { messages: host.store.messagesFor(threadId), inherited: Boolean(owner && host.store.taskByThread(owner.id, threadId)?.parallelOf?.confined) };
}

/** From an answer, no turn has opened on a new request since. */
function goesOn(messages: any[], inherited: boolean): boolean {
  const from = lastAnswer(messages, inherited);
  return from !== null && !messages.some((message) => message.liftsConfinement === true && message.at > from);
}

/** The rule. `besides`: leave this run out (what confines the conversation apart from it). */
function confined(threadId: string, besides?: { id: string } | null, turn?: any, text?: string): boolean {
  const host = getHost();
  try {
    if (host.routines.activeRunsForThread(threadId).some((run) => run.id !== besides?.id && runConfined(host, run, threadId))) return true;
    const { messages, inherited } = saved(host, threadId);
    if (messages.some((message) => message.confinedTurn === true && waits(message))) return true;
    const opening = openingLine(messages, turn, text);
    if (opening && answersConfined(messages, opening.line, opening.index)) return true;
    return goesOn(messages, inherited) && !opensNewRequest(messages, inherited, turn, text);
  } catch {
    return true;
  }
}

function botmailConfined(threadId: string, turn?: any, text?: string): boolean {
  return confined(threadId, null, turn, text);
}
botmailConfined.besides = confined;

/** What the line a turn opens with is saved with, asked as the turn is admitted: whether it lifts the rule. */
botmailConfined.opening = (threadId: string, turn: any, text?: string): { liftsConfinement?: true } => {
  try {
    const { messages, inherited } = saved(getHost(), threadId);
    return goesOn(messages, inherited) && opensNewRequest(messages, inherited, turn, text) ? { liftsConfinement: true } : {};
  } catch {
    return {};
  }
};

/** What a confined turn left at work outside the conversation has come back: the continuation it starts is confined. */
botmailConfined.resumes = (threadId: string): void => {
  const store = getHost().store;
  const last = store.messagesFor(threadId).findLast((message) => message.kind !== "options" && message.kind !== "signin");
  if (last) store.patchMessage(threadId, last.id, { confinedFrom: Date.now() });
};

/** What `write` puts in ANOTHER conversation for a run, or for the turn of a conversation (its id): an item only the
 * person can do, a widget, a keyed card found there. The answer to it is confined; that conversation is not held while
 * it waits. `write` never yields. */
botmailConfined.shownFor = <T>(source: any, write: () => T): T => {
  const before = showing;
  try { showing = typeof source === "string" ? confined(source) : runConfined(getHost(), source, source.threadId); } catch { showing = true; }
  try { return write(); } finally { showing = before; }
};

/** The marks of the rule, set by the store on every message it writes (Store.confinedMark): what the person may act
 * on, drawn or redrawn (`before`: the row it replaces) while its conversation is confined, is a confined turn's, and
 * the store keeps it one whatever rewrites it. The moment it takes an answer is written beside the mark, once, for the
 * turn that answers it; an answer taken back (its turn could not start) drops it. */
botmailConfined.mark = <T extends Record<string, any>>(threadId: string, message: T, before?: any): T => {
  const redrawn = !before || ["card", "signIn", "widget", "text", "followUpSuggestions", "tool"].some((field) => before[field] !== message[field]);
  const kept = before?.confinedTurn ?? message.confinedTurn;
  const mark = kept !== true && redrawn && drawn(message) ? (confined(threadId) || (showing ? "shown" : kept)) : kept;
  if (!mark) return message;
  const asks = message.kind === "options" || message.kind === "signin";
  const from = !asks ? message.confinedFrom : !settled(message) ? undefined : !before ? message.confinedFrom
    : settled(before) ? before.confinedFrom : closed(message) ? undefined : Date.now();
  if (message.confinedTurn === mark && message.confinedFrom === from) return message;
  const { confinedFrom: _from, ...rest } = message;
  return { ...rest, confinedTurn: mark, ...(from !== undefined ? { confinedFrom: from } : {}) } as unknown as T;
};
  return botmailConfined;
}
