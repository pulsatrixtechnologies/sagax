import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { awaitingTurn } from "@/lib/turn-tail";
import type { Message } from "@/state/store";

/** How long the server's copy of a send waits for the frame that says the bot is busy. The frame follows the copy by
 * a fraction of a second; a send the server keeps without starting a turn must not leave the working line up. */
export const AWAITED_BUSY_MS = 5000;

/**
 * Whether the person's send is waiting for the turn it starts: from Enter until the bot is first seen busy, so the
 * working line shows with the bubble and stays through the gap between the send's reply (which carries the server's
 * copy and lands first) and the live frame that says the bot is busy. A send the server takes back, or any row after
 * it, ends the wait; so does seeing the bot busy, after which `busy` alone says whether the turn runs.
 */
export function useAwaitingTurn(threadId: string, lastMessage: Message | undefined, busy: boolean): boolean {
  const sent = useRef<{ threadId: string; sendId: string } | null>(null);
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  const optimistic = awaitingTurn(lastMessage);
  const sendId = lastMessage?.role === "user" ? lastMessage.sendId : undefined;
  // the server's copy of the send made here, as the newest row
  const taken = !optimistic && sendId !== undefined && sent.current?.threadId === threadId && sent.current.sendId === sendId;
  useLayoutEffect(() => {
    if (optimistic && sendId) sent.current = { threadId, sendId };
    else if (busy || !taken) sent.current = null;
  }, [optimistic, sendId, busy, threadId, taken]);
  useEffect(() => {
    if (!taken || busy || !sendId) return;
    const timer = setTimeout(() => setGaveUp(sendId), AWAITED_BUSY_MS);
    return () => clearTimeout(timer);
  }, [taken, busy, sendId]);
  return !busy && (optimistic || (taken && gaveUp !== sendId));
}
