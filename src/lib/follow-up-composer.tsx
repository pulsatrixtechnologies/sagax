import { createContext, useMemo, type ReactNode } from "react";
import type { Message } from "@/state/store";
import { followUpSuggestions } from "./follow-up-preference";

export function latestFollowUpReply(messages: readonly Message[], busy: boolean): Message | undefined {
  if (busy) return undefined;
  const last = messages.findLast((message) => message.role === "user" || message.kind === "text");
  if (last?.role === "bot" && last.turnTerminal && last.turnSucceeded && last.followUpSuggestions?.length) return last;
  return undefined;
}

/** The newest finished reply's choices and how one is sent. A chosen
 * suggestion is the person's next message: it is sent at once, and whatever
 * they were typing in the message box stays there (owner's decision). */
export const FollowUpComposer = createContext<{ replyId: string; send: (text: string) => void } | null>(null);

export function FollowUpComposerProvider({ messages, unavailable, send, children }: {
  messages: readonly Message[];
  unavailable: boolean;
  /** Sends `text` as the person's message in this conversation. */
  send: (text: string) => void;
  children: ReactNode;
}) {
  const enabled = followUpSuggestions.use() === "on";
  const reply = useMemo(() => latestFollowUpReply(messages, unavailable || !enabled), [messages, unavailable, enabled]);
  const context = useMemo(() => reply ? { replyId: reply.id, send } : null, [reply, send]);
  return <FollowUpComposer value={context}>{children}</FollowUpComposer>;
}
