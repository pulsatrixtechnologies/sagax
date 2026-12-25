import { namedLine } from "../messages/written-by.ts";
import type { Message } from "../store.ts";

export interface LiveHistoryMessage {
  role: "user" | "assistant";
  text: string;
}

export type HistoryRow = Pick<Message, "role" | "kind" | "text" | "call" | "callId" | "outbound" | "sender" | "requestMessageId" | "application"> & { id?: string };
export interface HistoryScope {
  principalId: string;
  senderId?: string;
  /** A personal server is one account: a line typed from any of its paired
   * devices, or at the computer, is the caller's own. An organization server
   * matches the author's key. */
  oneAccount?: boolean;
  botId: string;
  threadId: string;
  ownsCall(id: string, scope: HistoryScope): boolean;
}

// The caller supplies only the active branch of the authorized thread.
// Never use the card's fallback text or the other party's transcript.
export function callContext(rows: readonly HistoryRow[], scope: HistoryScope): LiveHistoryMessage[] {
  const excluded = new Set<string>();
  const hidden = new Set<string>();
  const messages = new Set<string>();
  const foreign = (row: HistoryRow) => (row.callId && excluded.has(row.callId)) ||
    (!scope.oneAccount && row.sender?.id && row.sender.id !== scope.senderId);
  for (const { call } of rows) {
    if (call && ((call.principalId && call.principalId !== scope.principalId) || call.botId !== scope.botId ||
        call.endReason === "signed-out" || call.endReason === "deleted")) excluded.add(call.callId);
  }
  const normalize = (line: string) => line.replace(/\s+/g, " ").trim();
  for (const row of rows) {
    if (foreign(row) || (row.requestMessageId && hidden.has(row.requestMessageId))) {
      if (row.id) hidden.add(row.id);
    } else if (row.kind === "text" && !row.outbound && row.text && (row.role === "bot" || row.role === "user")) {
      messages.add(normalize(row.text));
    }
  }
  const result: LiveHistoryMessage[] = [];
  const seen = new Set<string>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (foreign(row) || (row.requestMessageId && hidden.has(row.requestMessageId))) continue;
    const card = row.outbound;
    let lines: string[];
    const summary = !!card || row.kind === "call";
    if (card) {
      if (!scope.principalId || card.kind !== "call" || !card.result || !scope.ownsCall(card.id, scope)) continue;
      lines = [...card.result.points, ...(card.result.commitments ?? [])];
    } else if (row.kind === "call") {
      if (!row.call?.title || !scope.principalId || row.call.principalId !== scope.principalId || excluded.has(row.call.callId)) continue;
      lines = [row.call.title];
    } else if (row.kind === "text" && row.text && (row.role === "bot" || row.role === "user")) {
      lines = [namedLine(row)];
    } else continue;
    for (const line of lines.reverse()) {
      const value = normalize(line);
      const role = !summary && row.role === "user" ? "user" : "assistant";
      // An echoed answer must not erase the user's latest request.
      const key = role + ":" + value;
      if (!value || seen.has(key) || (summary && messages.has(value))) continue;
      seen.add(key);
      result.push({ role, text: line });
    }
  }
  return result.reverse();
}
