import type { InboxApproval, InboxRoomMessage } from "../../shared/approvals-inbox.ts";
import type { GroupRecord, Message, Store } from "../store.ts";
import { personParticipant } from "../messages/read-receipts.ts";
import { activePath } from "../threads/thread-files.ts";

interface RoomInbox {
  store: Pick<Store, "groups" | "threadReads" | "messagesTail" | "isConfidentialThread">;
  reader: string;
  senderId?: string;
  visible(room: GroupRecord): boolean;
  project(threadId: string, lines: Message[]): Message[];
}

// Start at the leaf so a caught-up room never loads its transcript. A
// rewound thread can have its active leaf outside the newest page.
function unreadPath(store: RoomInbox["store"], threadId: string, read?: string): Message[] {
  let size = read ? 1 : 32;
  for (;;) {
    const tail = store.messagesTail(threadId, size);
    if (read && read === tail.activeLeafId) return [];
    const path = activePath(tail.messages, tail.activeLeafId);
    const cursor = path.findIndex(line => line.id === read);
    if (!tail.hasMore || (cursor >= 0 && path.at(-1)?.id === tail.activeLeafId)) return path.slice(cursor + 1);
    size *= 2;
  }
}

// Room read positions belong to people. The shared unread flag can be
// cleared by a different reader. Keep chat lines out of approval actions.
export function roomInbox(deps: RoomInbox, pending: readonly InboxApproval[]): InboxRoomMessage[] {
  const rows: InboxRoomMessage[] = [];
  const listed = new Set(pending.map(row => `${row.threadId}:${row.messageId ?? (row.message as Message | undefined)?.id}`));
  const reader = personParticipant(deps.reader);
  for (const room of deps.store.groups) {
    if (room.dm || room.peopleDm || room.archivedAt || !deps.visible(room)) continue;
    const threads = new Set([room.threadId, ...(room.tasks ?? []).filter(task => !task.archivedAt).map(task => task.threadId)]);
    for (const threadId of threads) {
      if (deps.store.isConfidentialThread(threadId)) continue;
      const read = deps.store.threadReads(threadId)[reader]?.messageId;
      const unread = unreadPath(deps.store, threadId, read);
      if (!unread.length) continue;
      for (const line of deps.project(threadId, unread)) {
        if (line.kind !== "text" || line.card || line.attention || line.inputRequest || line.roomRequest) continue;
        const key = `${threadId}:${line.id}`;
        if (listed.has(key)) continue;
        const attachment = line.attachments?.find(item => item.kind === "file");
        const name = line.role === "user" ? line.sender?.name : line.role === "bot" && attachment ? line.from?.name : undefined;
        if (!name || (line.sender?.id && (line.sender.id === deps.senderId || personParticipant(line.sender.id) === reader))) continue;
        const text = line.text?.trim() ?? "";
        if (!text && !attachment) continue;
        listed.add(key);
        rows.push({ groupId: room.id, threadId, messageId: line.id, at: line.at, name, text,
          ...(attachment ? { file: { path: attachment.path, name: attachment.name } } : {}) });
      }
    }
  }
  return rows.sort((a, b) => b.at - a.at);
}
