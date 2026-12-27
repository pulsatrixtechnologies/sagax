import { expect, it } from "vitest";
import type { InboxApproval } from "../../shared/approvals-inbox.ts";
import type { GroupRecord, Message } from "../store.ts";
import { roomInbox } from "./room-inbox.ts";

it("projects unread lines on the active branch and never repeats a card or opens a private room", () => {
  const room = { id: "team", threadId: "chat", name: "Design", tasks: [{ threadId: "chat" }] } as GroupRecord;
  const line = (id: string, parentId: string | null): Message => ({
    id, parentId, at: 42, kind: "text", role: "user", sender: { id: "author", name: "Ada" }, text: id,
  });
  const lines: Message[] = [
    line("seen", null), line("abandoned", "seen"), line("card", "seen"),
    line("hidden", "card"), line("reply", "hidden"),
    { ...line("file", "reply"), text: "", attachments: [{ kind: "file", name: "Plan.pdf", mime: "application/pdf", path: "plan.pdf" }] },
  ];
  const rows = roomInbox({
    reader: "reader",
    visible: group => group.id === "team",
    store: {
      groups: [room, { ...room, id: "other", threadId: "other" }, { ...room, peopleDm: true, threadId: "private" }],
      isConfidentialThread: () => false,
      threadReads: () => ({ reader: { messageId: "seen", at: 41 } }),
      messagesTail: (threadId, limit) => {
        expect(threadId).toBe("chat");
        return { activeLeafId: "file", messages: lines.slice(-limit), hasMore: lines.length > limit };
      },
    },
    project: (_, messages) => messages.filter(row => row.id !== "hidden"),
  }, [{ threadId: "chat", messageId: "card" } as InboxApproval]);
  expect(rows).toMatchObject([
    { text: "reply", threadId: "chat", groupId: "team", messageId: "reply" },
    { file: { name: "Plan.pdf" }, messageId: "file" },
  ]);
});
