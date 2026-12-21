import type { OfflineProposal } from "./offline-proposal.ts";
// Offline return (#6581 lot 4, #8605): what was said and noted while the
// organization server was down comes back as one proposal the person
// answers once. Accepting adds the conversation as its own marked segment
// (never merged line by line) and writes the notes through the memory write
// paths that exist; the bot's settings stay the server's copy. Declining
// drops the proposal.
//
// A proposal is created when the server answers again (#8604) and lives in
// the data folder's org-offline-returns.json (server/offline-return-store.ts).

/** One line of the offline conversation, from the person's side. */
export interface OfflineReturnLine {
  role: "user" | "bot";
  text: string;
  /** When the line was said, ms since the epoch. */
  at?: number;
}

export type OfflineReturnStatus = "pending" | "accepted" | "declined";

/** One returned offline conversation with its notes. */
export interface OfflineReturnProposal {
  id: string;
  botId: string;
  ownerUserId: string;
  /** When the conversation went offline, ms since the epoch. */
  takenAt: number;
  conversation: OfflineReturnLine[];
  notes: string[];
  merge?: OfflineProposal;
  status: OfflineReturnStatus;
  answeredAt?: number;
}

function isLine(value: unknown): value is OfflineReturnLine {
  if (!value || typeof value !== "object") return false;
  const line = value as Partial<OfflineReturnLine>;
  return (line.role === "user" || line.role === "bot") && typeof line.text === "string";
}

/** One proposal from its stored record; null when it is not a proposal. */
export function parseOfflineReturn(raw: unknown): OfflineReturnProposal | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.botId !== "string" || typeof record.ownerUserId !== "string") return null;
  if (typeof record.takenAt !== "number" || !Array.isArray(record.conversation) || !record.conversation.every(isLine)) return null;
  if (!Array.isArray(record.notes) || !record.notes.every((note) => typeof note === "string")) return null;
  const status: OfflineReturnStatus = record.status === "accepted" || record.status === "declined" ? record.status : "pending";
  return {
    id: record.id,
    botId: record.botId,
    ownerUserId: record.ownerUserId,
    takenAt: record.takenAt,
    conversation: record.conversation.map((line) => ({ ...line })),
    notes: [...record.notes],
    ...(record.merge && typeof record.merge === "object" && "botId" in record.merge && record.merge.botId === record.botId
      ? { merge: record.merge as OfflineProposal } : {}),
    status,
    ...(typeof record.answeredAt === "number" ? { answeredAt: record.answeredAt } : {}),
  };
}

/** The proposals of a stored file: { version: 1, proposals }. */
export function parseOfflineReturns(raw: unknown): OfflineReturnProposal[] {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as Record<string, unknown>).proposals)) return [];
  const list = (raw as Record<string, unknown>).proposals as unknown[];
  return list.map(parseOfflineReturn).filter((proposal): proposal is OfflineReturnProposal => proposal !== null);
}

/** The marked segment's text: the whole offline conversation in one row,
 * each line under its speaker. It is never folded into the live
 * conversation line by line (#6581). */
export function offlineSegmentText(proposal: OfflineReturnProposal): string {
  const day = new Date(proposal.takenAt).toISOString().slice(0, 10);
  const lines = proposal.conversation.map((line) => `${line.role === "user" ? "Person" : "Bot"}: ${line.text}`);
  return `Offline conversation returned (${day}):\n${lines.join("\n")}`;
}