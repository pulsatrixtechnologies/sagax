import { createContext, useCallback, useMemo, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { Message } from "@/state/store";
import { focusComposer } from "./composer-focus";
import { replaceComposerDraft } from "./drafts";
import { followUpSuggestions } from "./follow-up-preference";

export function latestFollowUpReply(messages: readonly Message[], busy: boolean): Message | undefined {
  if (busy) return undefined;
  const last = messages.findLast((message) => message.role === "user" || message.kind === "text");
  if (last?.role === "bot" && last.turnTerminal && last.turnSucceeded && last.followUpSuggestions?.length) return last;
  return undefined;
}

export const FollowUpComposer = createContext<{ replyId: string; fill: (text: string) => void } | null>(null);

export function FollowUpComposerProvider({ draftId, dock, messages, unavailable, children }: {
  draftId: string;
  dock: RefObject<HTMLElement | null>;
  messages: readonly Message[];
  unavailable: boolean;
  children: ReactNode;
}) {
  const enabled = followUpSuggestions.use() === "on";
  const reply = useMemo(() => latestFollowUpReply(messages, unavailable || !enabled), [messages, unavailable, enabled]);
  const fill = useCallback((text: string) => {
    if (!dock.current) return;
    flushSync(() => replaceComposerDraft(draftId, text));
    focusComposer(dock.current);
  }, [dock, draftId]);
  const context = useMemo(() => reply ? { replyId: reply.id, fill } : null, [reply, fill]);
  return <FollowUpComposer value={context}>{children}</FollowUpComposer>;
}
