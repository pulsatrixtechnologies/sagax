// #8605: the person's one-time answer to a returned offline proposal
// (#6581 lot 4).
//
// Accept adds the offline conversation to the bot as its own marked segment
// (one WireMessage row carrying offlineSegment, shared/wire.ts) and writes
// the notes through the memory write paths that exist (the memory/<topic>.md
// documents, server/memory/memory-store.ts). The bot's settings are never
// merged here: nothing writes a setting, the server stays their source.
// Decline drops the proposal. Answered once: a second answer is 409.

import { readMemoryDoc, writeMemoryDoc } from "../memory/memory-store.ts";
import { offlineSegmentText, type OfflineReturnProposal } from "../../shared/offline-return.ts";

/** The topic document the returned notes join, one line each. */
export const OFFLINE_NOTES_DOC = "memory/offline-notes.md";

export interface OfflineReturnHost {
  store: {
    bot(botId: string): { id: string; threadId: string } | null | undefined;
    appendMessage(threadId: string, message: { role: "bot"; kind: "text"; text: string; offlineSegment: { proposalId: string; from: number; lines: number } }): unknown;
  };
  offlineReturns: {
    get(id: string): OfflineReturnProposal | null;
    answer(id: string, status: "accepted" | "declined"): OfflineReturnProposal | null;
  };
  /** The caller may write in that conversation (#1388's rule, applied here). */
  canAnswerInConversation(botId: string, threadId: string): boolean;
}

export interface OfflineReturnAnswer {
  status: number;
  body: Record<string, unknown>;
}

function findPending(offlineReturnHost: OfflineReturnHost, botId: string, proposalId: string): { bot: { id: string; threadId: string }; proposal: OfflineReturnProposal } | OfflineReturnAnswer {
  const bot = offlineReturnHost.store.bot(botId);
  const proposal = bot ? offlineReturnHost.offlineReturns.get(proposalId) : null;
  if (!bot || !proposal || proposal.botId !== bot.id) return { status: 404, body: { error: "no such proposal" } };
  if (proposal.status !== "pending") return { status: 409, body: { error: "this proposal was already answered" } };
  if (!offlineReturnHost.canAnswerInConversation(bot.id, bot.threadId)) return { status: 404, body: { error: "no such proposal" } };
  return { bot, proposal };
}

function isAnswer(result: { bot: { id: string; threadId: string }; proposal: OfflineReturnProposal } | OfflineReturnAnswer): result is OfflineReturnAnswer {
  return "status" in result;
}

/** The notes join the topic document, one line each, marked as offline.
 * expectedHash keeps the bot's own concurrent edits from being erased. */
export function writeOfflineNotes(botId: string, notes: readonly string[]): void {
  if (!notes.length) return;
  const current = readMemoryDoc(botId, OFFLINE_NOTES_DOC);
  const stamp = new Date().toISOString().slice(0, 10);
  const lines = notes.map((note) => `- ${note} (offline, ${stamp})`);
  const text = current.text ? `${current.text.replace(/\n+$/, "")}\n${lines.join("\n")}\n` : `${lines.join("\n")}\n`;
  writeMemoryDoc(botId, OFFLINE_NOTES_DOC, text, { expectedHash: current.hash });
}

export function acceptOfflineReturn(offlineReturnHost: OfflineReturnHost, botId: string, proposalId: string): OfflineReturnAnswer {
  const found = findPending(offlineReturnHost, botId, proposalId);
  if (isAnswer(found)) return found;
  // The writes happen before the answer is kept (the 2026-11-01 lesson):
  // a write that fails leaves the proposal open to be answered again.
  offlineReturnHost.store.appendMessage(found.bot.threadId, {
    role: "bot",
    kind: "text",
    text: offlineSegmentText(found.proposal),
    offlineSegment: { proposalId: found.proposal.id, from: found.proposal.takenAt, lines: found.proposal.conversation.length },
  });
  writeOfflineNotes(found.bot.id, found.proposal.notes);
  const answered = offlineReturnHost.offlineReturns.answer(proposalId, "accepted");
  if (!answered) return { status: 409, body: { error: "this proposal was already answered" } };
  return { status: 200, body: { ok: true, accepted: true } };
}

export function declineOfflineReturn(offlineReturnHost: OfflineReturnHost, botId: string, proposalId: string): OfflineReturnAnswer {
  const found = findPending(offlineReturnHost, botId, proposalId);
  if (isAnswer(found)) return found;
  const answered = offlineReturnHost.offlineReturns.answer(proposalId, "declined");
  if (!answered) return { status: 409, body: { error: "this proposal was already answered" } };
  return { status: 200, body: { ok: true, declined: true } };
}