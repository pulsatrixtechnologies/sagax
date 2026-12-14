import { createContext, useCallback, useMemo, type ReactNode } from "react";
import type { Action, Message } from "@/state/store";
import { followUpSuggestions } from "./follow-up-preference";

export function latestFollowUpReply(messages: readonly Message[], busy: boolean): Message | undefined {
  if (busy) return undefined;
  const last = messages.findLast((message) => message.role === "user" || message.kind === "text");
  if (last?.role === "bot" && last.turnTerminal && last.turnSucceeded && last.followUpSuggestions?.length) return last;
  return undefined;
}

/** Where a chosen suggestion goes: a bot's conversation or a room, and its thread. */
export type FollowUpOwner = { botId: string; threadId: string } | { groupId: string; threadId: string };

/** A chosen suggestion, as the message box sends plain text
 * (Composer.tsx-parts/ComposerShell.tsx and useComposerSend.ts): the same
 * fields, with its own send id, so the person's row shows at once wherever
 * the action is reduced and a retry is never doubled, and chat mode in a
 * room. Nothing of the draft travels with it: no reply target, no file. */
export function followUpSend(owner: FollowUpOwner, text: string): Extract<Action, { type: "send" | "sendGroup" }> {
  const sendId = crypto.randomUUID();
  return "groupId" in owner
    ? { type: "sendGroup", groupId: owner.groupId, text, sendId, threadId: owner.threadId, mode: "chat" }
    : { type: "send", botId: owner.botId, text, sendId, threadId: owner.threadId };
}

/** The first choice of the chips drawn in each conversation, by its message
 * box's draft id (Composer.tsx): what Tab in the empty box sends
 * (D-20261214-002). A conversation open in two panes draws its chips twice:
 * the newest drawn answers. */
const shown = new Map<string, Array<() => void>>();

/** The chips of `conversation` are drawn: `sendFirst` chooses the first one,
 * as a click on it does. Returns what takes them off again. */
export function showFollowUps(conversation: string, sendFirst: () => void): () => void {
  shown.set(conversation, [...shown.get(conversation) ?? [], sendFirst]);
  return () => {
    const rest = (shown.get(conversation) ?? []).filter((entry) => entry !== sendFirst);
    if (rest.length) shown.set(conversation, rest);
    else shown.delete(conversation);
  };
}

/** Tab in an empty message box: sends the first choice shown under the
 * latest reply of that conversation, exactly as a click on it does. False
 * when no choice is shown there: Tab then does what it always did. */
export function sendFirstFollowUp(conversation: string): boolean {
  const sendFirst = shown.get(conversation)?.at(-1);
  if (!sendFirst) return false;
  sendFirst();
  return true;
}

/** The newest finished reply's choices and how one is sent. A chosen
 * suggestion is the person's next message: it is sent at once, and whatever
 * they were typing in the message box stays there (owner's decision). */
export const FollowUpComposer = createContext<{ replyId: string; conversation: string; send: (text: string) => void } | null>(null);

export function FollowUpComposerProvider({ owner, dispatch, messages, unavailable, children }: {
  owner: FollowUpOwner;
  dispatch: (action: Action) => void;
  messages: readonly Message[];
  unavailable: boolean;
  children: ReactNode;
}) {
  const enabled = followUpSuggestions.use() === "on";
  const reply = useMemo(() => latestFollowUpReply(messages, unavailable || !enabled), [messages, unavailable, enabled]);
  const room = "groupId" in owner;
  const id = room ? owner.groupId : owner.botId;
  const { threadId } = owner;
  const send = useCallback(
    (text: string) => dispatch(followUpSend(room ? { groupId: id, threadId } : { botId: id, threadId }, text)),
    [dispatch, room, id, threadId],
  );
  const conversation = `${room ? "group" : "bot"}:${id}:${threadId}`;
  const context = useMemo(() => reply ? { replyId: reply.id, conversation, send } : null, [reply, conversation, send]);
  return <FollowUpComposer value={context}>{children}</FollowUpComposer>;
}
