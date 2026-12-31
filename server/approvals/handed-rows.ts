// Work handed to a person (#9864): a sign-in card (request_sign_in) and a key
// or saved-login card are things only a person can do, and the bot waits on
// them. The inbox lists each one while it is open, for the one person it was
// handed to: the person whose line the bot was answering, the person a saved
// key belongs to, else the conversation's starter or the bot's owner. A
// confidential conversation is its owner's only.
//
// A card a teammate's question or a routine's report already lists is not
// listed twice. Pure: the host's checks come as deps.
import { inboxKey, type InboxApproval } from "../../shared/approvals-inbox.ts";
import { signInWaits } from "../../shared/sign-in-request.ts";
import { handedWaits } from "../../shared/waiting-items.ts";
import type { WireMessage } from "../../shared/wire.ts";
import { copiesRunRequest } from "../routines/routine-notices.ts";

export const HANDOFF_PREFIX = "handoff:";

export type HandedMessage = WireMessage;
export interface HandedBot { id: string; name: string; hidden?: boolean }

export interface HandedDeps {
  /** Every row that may hold an open sign-in or key card (a superset). */
  rows(): readonly { threadId: string; message: HandedMessage }[];
  /** The bot of that card, when its conversation is one the inbox lists. */
  bot(threadId: string, message: HandedMessage): HandedBot | undefined;
  /** The conversation's chosen branch: only a card there can be answered. */
  path(threadId: string): readonly HandedMessage[];
  confidential(threadId: string): boolean;
  ownerId(bot: HandedBot, threadId: string): string;
  conversationPerson(bot: HandedBot, threadId: string): string | undefined;
  /** More than one person uses this server. */
  shared(): boolean;
  isViewer(person: string): boolean;
  /** Check a candidate, or the current viewer when omitted. */
  mayAnswer(threadId: string, person?: string): boolean;
  /** A room's card: the person whose work it holds, null when nobody can be
   * named, undefined when the card does not say. */
  roomAsker?(threadId: string, message: HandedMessage): string | null | undefined;
  place(bot: HandedBot, threadId: string): { roomName?: string; threadTitle?: string; routineName?: string };
  project(threadId: string, message: HandedMessage): unknown;
}

function open({ signIn, secret }: HandedMessage): boolean {
  if (signIn) return signInWaits(signIn) && !signIn.stopped;
  return Boolean(secret && !secret.provided && !secret.dismissed && !secret.superseded && !secret.stopped);
}

/** The one person a card was handed to. */
function recipient(deps: HandedDeps, bot: HandedBot, threadId: string, before: readonly HandedMessage[], card: HandedMessage): string {
  if (deps.confidential(threadId)) return deps.ownerId(bot, threadId);
  // whose vault answers a saved-login card, or who a saved key is for
  const saved = card.secret?.vault?.principalId || card.secret?.product?.for || card.secret?.savedFor;
  if (saved && deps.mayAnswer(threadId, saved)) return saved;
  // a bot's line, a routine or a webhook names nobody
  const kept = deps.roomAsker?.(threadId, card);
  // whoever wrote last did not ask for it: the bot's owner, when they are in the room
  if (kept === null && deps.mayAnswer(threadId, deps.ownerId(bot, threadId))) return deps.ownerId(bot, threadId);
  const asker = kept !== undefined ? kept : before.findLast((line) => line.role === "user" && !line.peerAsk && line.sender?.id)?.sender?.id;
  if (asker && deps.mayAnswer(threadId, asker)) return asker;
  const person = deps.conversationPerson(bot, threadId);
  return person && deps.mayAnswer(threadId, person) ? person : deps.ownerId(bot, threadId);
}

/** A row already in the box that is this card told another way. */
function listedAlready(listed: readonly InboxApproval[], threadId: string, card: HandedMessage, path: readonly HandedMessage[]): boolean {
  return listed.some((row) => {
    if (row.kind !== "attention") return false;
    const message = row.message as HandedMessage | undefined;
    if (!message) return false;
    const request = message.inputRequest;
    if (request) return request.threadId === threadId && request.question.includes(handedWaits(card));
    return copiesRunRequest(message, card, threadId, path);
  });
}

/** The open sign-in and key cards handed to this viewer, past what `listed` shows. */
export function handedRows(deps: HandedDeps, listed: readonly InboxApproval[]): InboxApproval[] {
  const out: InboxApproval[] = [];
  const paths = new Map<string, readonly HandedMessage[]>();
  for (const { threadId, message } of deps.rows()) {
    if (!open(message)) continue;
    const bot = deps.bot(threadId, message);
    if (!bot || bot.hidden || !deps.mayAnswer(threadId)) continue;
    let path = paths.get(threadId);
    if (!path) paths.set(threadId, path = deps.path(threadId));
    const at = path.findIndex((line) => line.id === message.id);
    if (at < 0) continue;
    if (deps.shared() && !deps.isViewer(recipient(deps, bot, threadId, path.slice(0, at), message))) continue;
    if (listedAlready(listed, threadId, message, path)) continue;
    const confidential = deps.confidential(threadId);
    const { threadTitle, ...place } = deps.place(bot, threadId);
    const requestId = `${HANDOFF_PREFIX}${message.id}`;
    out.push({
      key: inboxKey(threadId, requestId),
      threadId,
      requestId,
      messageId: message.id,
      botId: bot.id,
      botName: bot.name,
      ...(confidential ? { confidential: true } : { ...place, ...(threadTitle ? { threadTitle } : {}) }),
      scope: "mine",
      kind: "handoff",
      at: message.at,
      decidable: true,
      bulk: "special",
      message: deps.project(threadId, message),
    });
  }
  return out;
}
