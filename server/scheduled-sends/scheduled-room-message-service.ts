// An ordinary room message the person writes now and has posted later (#9810).
//
// Nothing is kept twice: the waiting words are rows of the durable follow-up
// table (messages/message-db.ts, kind "scheduled"), sealed with their
// conversation and deleted with it. They stay there while the room works, so
// the author's membership is read at the moment the line is posted. The row's
// id is the line's sendId, so a restart between posting and retiring the row
// never posts twice.

import { randomUUID } from "node:crypto";

import { writtenOf, type WrittenBy } from "../messages/written-by.ts";
import { chatFollowups, saveChatFollowup, settleChatFollowups, type ChatFollowup } from "../messages/message-db.ts";
import type { GroupRecord, Message } from "../store.ts";
import type { UsageTrigger } from "../usage/usage-ledger.ts";
import type { ResolvedSender } from "../../shared/wire.ts";

const TICK_MS = 10_000;

/** What posting a room line needs of the server. */
export interface ScheduledRoomHost {
  /** The transcript and the queued words are recovered: posting may start. */
  followupsReady: boolean;
  workspaceMaintenance?: { active: boolean };
  IDENTITY: { kind: string };
  store: {
    group(id: string): GroupRecord | null | undefined;
    groupTaskByThread(groupId: string, threadId: string): unknown;
    messagesFor(threadId: string): readonly Message[];
  };
  groupPostAllowed(group: GroupRecord, viewerId: string | undefined): boolean;
  groupThreadIsWorking(groupId: string, threadId: string): boolean;
  startGroupTurn(
    groupId: string, text: string, replyTo: undefined, sendId: string, mode: "chat", queueId: undefined,
    options: { threadId: string; via?: "api"; sender?: ResolvedSender; trigger?: UsageTrigger } & WrittenBy,
  ): unknown;
  /** Tells the people the line mentions, as the author's own send would. */
  notifyRoomMentions(groupId: string, threadId: string, text: string, auth: unknown): void;
}

export interface ScheduledRoomDeps {
  /** "stop @Bot" and the like, applied when the line is posted. */
  applyRoomHolds(groupId: string, text: string, senderId?: string): void;
  now?: () => number;
}

export interface ScheduledRoomAuthor extends WrittenBy {
  /** The person who wrote it: their membership is read again when it is due. */
  id: string;
  /** A signed-in session, not the operator at this computer. */
  session: boolean;
  email?: string;
  sender?: ResolvedSender;
  trigger?: UsageTrigger;
  via?: "api";
}

export interface ScheduleRoomMessageInput {
  groupId: string;
  threadId: string;
  text: string;
  /** Epoch ms. */
  at: number;
  /** The client's retry id: the same one returns the same schedule. */
  sendId?: string;
  author: ScheduledRoomAuthor;
}

export interface ScheduledRoomMessage {
  /** Also the posted line's sendId. */
  id: string;
  at: number;
}

const refuse = (status: number, message: string) => Object.assign(new Error(message), { status });

/** Whether the person is listed on the room in their own name. */
function listed(group: GroupRecord, author: { id: string; email?: string }): boolean {
  const mine = [author.id, author.email].flatMap((value) => value ? [value.trim().toLowerCase()] : []);
  return (group.humanIds ?? []).some((entry) => mine.includes(entry.trim().toLowerCase()));
}

/** Account deletion: what this person wrote to post later is never posted, and
 * its words go. */
export function cancelScheduledRoomMessagesOf(person: string): void {
  const who = person.trim().toLowerCase();
  const theirs = chatFollowups("scheduled").filter((row) => row.payload.scheduled?.authorId.trim().toLowerCase() === who);
  if (theirs.length) settleChatFollowups(theirs.map((row) => row.id), "cancelled");
}

export function createScheduledRoomMessages(getHost: () => ScheduledRoomHost, deps: ScheduledRoomDeps) {
  const now = deps.now ?? Date.now;

  function schedule(input: ScheduleRoomMessageInput): ScheduledRoomMessage {
    const { groupId, threadId, text, at, author } = input;
    if (input.sendId) {
      const same = chatFollowups("scheduled").find((row) => row.ownerId === groupId && row.threadId === threadId && row.payload.scheduled?.key === input.sendId);
      if (same) {
        if (same.status !== "pending" || same.payload.scheduled!.authorId !== author.id || same.payload.text !== text || same.payload.scheduled!.at !== at) {
          throw refuse(409, "sendId already belongs to another message");
        }
        return { id: same.id, at };
      }
    }
    // Only a new schedule needs a future time: a retry of one still waiting may
    // arrive after it.
    if (!Number.isSafeInteger(at) || at <= now()) throw refuse(400, "at must be a time in the future (epoch milliseconds)");
    const host = getHost();
    const group = host.store.group(groupId);
    if (!group) throw refuse(404, "no such group");
    const id = `sched_${randomUUID()}`;
    saveChatFollowup({
      id, kind: "scheduled", ownerId: groupId, threadId,
      payload: {
        text, sendId: id, mode: "chat", via: author.via, sender: author.sender, trigger: author.trigger, ...writtenOf(author),
        scheduled: {
          at, authorId: author.id, session: author.session,
          ...(author.email ? { email: author.email } : {}),
          listed: listed(group, author),
          ...(input.sendId ? { key: input.sendId } : {}),
        },
      },
    });
    return { id, at };
  }

  /** The author may still write here. Someone listed by name must still be
   * listed or let in some other way; on an organization server every signed-in
   * author is read by the room's own posting rule, as a send is. */
  function stillMember(group: GroupRecord, row: ChatFollowup): boolean {
    const host = getHost();
    const { authorId, email, session, listed: wasListed } = row.payload.scheduled!;
    if (!wasListed && !(session && host.IDENTITY.kind === "perspicax")) return true;
    if (host.IDENTITY.kind !== "perspicax" && listed(group, { id: authorId, email })) return true;
    return host.groupPostAllowed(group, authorId);
  }

  function post(row: ChatFollowup): void {
    const host = getHost();
    const { ownerId: groupId, threadId, payload } = row;
    // Already posted: the server stopped before this row was retired.
    if (host.store.messagesFor(threadId).some((message) => message.sendId === row.id || message.previousSendIds?.includes(row.id))) {
      settleChatFollowups([row.id], null);
      return;
    }
    const group = host.store.group(groupId);
    if (!group || group.archivedAt || !host.store.groupTaskByThread(groupId, threadId) || !stillMember(group, row)) {
      settleChatFollowups([row.id], "cancelled");
      console.warn(`thread=${threadId} a scheduled room message was not posted: its author or its conversation left the room`);
      return;
    }
    // The room is busy: wait here, not in its queue, so that a person who
    // leaves in the meantime is read as gone when the line would be posted.
    if (host.groupThreadIsWorking(groupId, threadId)) return;
    const { text, via, sender, trigger } = payload;
    deps.applyRoomHolds(groupId, text, sender?.id);
    // The person's own line, posted late: no `setOff` here. botmailConfined
    // reads the verdict from the line as it is posted (`typed`, `pressedOn`,
    // and whatever holds the conversation then), as for a send.
    host.startGroupTurn(groupId, text, undefined, row.id, "chat", undefined, { threadId, via: via === "api" ? via : undefined, sender, trigger, ...writtenOf(payload) });
    settleChatFollowups([row.id], null);
    const { authorId, session } = payload.scheduled!;
    host.notifyRoomMentions(groupId, threadId, text, session
      ? { kind: "session", scopes: [], session: { id: "", principalId: authorId } }
      : { kind: "loopback", trust: "owner", scopes: [] });
  }

  /** Posts what is due. One row that fails stays for the next pass. */
  function tick(): void {
    const host = getHost();
    if (!host.followupsReady || host.workspaceMaintenance?.active) return;
    const due = chatFollowups("scheduled")
      .filter((row) => row.status === "pending" && row.payload.scheduled!.at <= now())
      .sort((a, b) => a.payload.scheduled!.at - b.payload.scheduled!.at);
    for (const row of due) {
      try {
        post(row);
      } catch (error) {
        console.error(`thread=${row.threadId} a scheduled room message could not be posted`, error);
      }
    }
  }

  function start(): void {
    setInterval(() => {
      try {
        tick();
      } catch (error) {
        console.error("scheduled room messages: a pass failed", error);
      }
    }, TICK_MS).unref();
  }

  return { schedule, tick, start };
}
