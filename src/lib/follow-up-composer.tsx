import { createContext, useCallback, useMemo, type ReactNode } from "react";
import type { Action, Message } from "@/state/store";
import { composerDock } from "./composer-floor";
import { followUpSuggestions } from "./follow-up-preference";
import { pressedOn } from "./pressed-message";

export function latestFollowUpReply(messages: readonly Message[], busy: boolean): Message | undefined {
  if (busy) return undefined;
  const last = messages.findLast((message) => message.role === "user" || message.kind === "text");
  if (last?.role === "bot" && last.turnTerminal && last.turnSucceeded && last.followUpSuggestions?.length) return last;
  return undefined;
}

/** Why suggestions cannot apply where they would show. Any one blocks; the
 * conversation, the room and the message box all ask through
 * followUpUnavailable so the three lists never drift (M-20261216-012). */
export interface FollowUpBlocked {
  /** The bot, room or thread is working. */
  busy?: boolean;
  /** The message box cannot take a send: read-only, or a preview. */
  readOnly?: boolean;
  /** A send waits in the queue for this thread. */
  queued?: boolean;
}

export function followUpUnavailable(state: FollowUpBlocked): boolean {
  return Boolean(state.busy || state.readOnly || state.queued);
}

/** How many choices the message box steps through, the cap the chips in the
 * conversation draw. */
export const FOLLOW_UP_MAX_CHOICES = 3;

/** What the message box gets for the newest finished reply: that reply's
 * choices, three at most, and nothing once the person has sent a message of
 * their own, without a finished reply, or while suggestions cannot apply. */
export function followUpBoxChoices(messages: readonly Message[], unavailable: boolean): string[] {
  if (unavailable) return [];
  return latestFollowUpReply(messages, false)?.followUpSuggestions?.slice(0, FOLLOW_UP_MAX_CHOICES) ?? [];
}

/** The arrow step through those choices (‹ › in the empty message box): it
 * stops at the ends, and pulls an index outside a shrunken list back into it. */
export function stepFollowUp(index: number, count: number, step: -1 | 1): number {
  const last = Math.max(0, count - 1);
  const at = Math.min(last, Math.max(0, index));
  return Math.min(last, Math.max(0, at + step));
}

/** Where a chosen suggestion goes: a bot's conversation or a room, and its thread. */
export type FollowUpOwner = { botId: string; threadId: string } | { groupId: string; threadId: string };

/** A chosen suggestion, as the message box sends plain text
 * (Composer.tsx-parts/ComposerShell.tsx and useComposerSend.ts): the same
 * fields, with its own send id, so the person's row shows at once wherever
 * the action is reduced and a retry is never doubled, and chat mode in a
 * room. Nothing of the draft travels with it: no reply target, no file. */
export function followUpSend(owner: FollowUpOwner, text: string, replyId?: string): Extract<Action, { type: "send" | "sendGroup" }> {
  const sendId = crypto.randomUUID();
  return "groupId" in owner
    ? { type: "sendGroup", groupId: owner.groupId, text, sendId, threadId: owner.threadId, mode: "chat", ...pressedOn(owner.threadId, replyId) }
    : { type: "send", botId: owner.botId, text, sendId, threadId: owner.threadId, ...pressedOn(owner.threadId, replyId) };
}

// A conversation may be open twice. Only the chips in the pane of the
// message box receiving Tab can answer it.
type Choice = { sendFirst: () => void; visible: (field: HTMLElement | null) => boolean };
const shown = new Map<string, Choice[]>();

export function showFollowUps(conversation: string, sendFirst: Choice["sendFirst"], visible: Choice["visible"]): () => void {
  const choice = { sendFirst, visible };
  shown.set(conversation, [...shown.get(conversation) ?? [], choice]);
  return () => {
    const rest = (shown.get(conversation) ?? []).filter((entry) => entry !== choice);
    if (rest.length) shown.set(conversation, rest);
    else shown.delete(conversation);
  };
}

// Read layout at keydown. A mounted tail can be scrolled away or behind
// the dock. Hit-test the middle and edges inside the rounded button too,
// since a panel can cover the words without changing the scroll bounds.
export function visibleFollowUp(chip: HTMLButtonElement | null, field: HTMLElement | null): boolean {
  if (!chip || !field || !chip.isConnected || chip.checkVisibility?.({ opacityProperty: true }) === false) return false;
  const viewport = chip.closest("[data-transcript-viewport]");
  const dock = composerDock(chip);
  if (!viewport || !dock?.contains(field)) return false;
  const { left, top, right, bottom, width, height } = chip.getBoundingClientRect();
  const bounds = viewport.getBoundingClientRect();
  const box = dock.getBoundingClientRect();
  if (width <= 0 || height <= 0 || left < Math.max(0, bounds.left) || right > Math.min(window.innerWidth, bounds.right)
    || top < Math.max(0, bounds.top) || bottom > Math.min(window.innerHeight, bounds.bottom, box.height ? box.top : Infinity)) return false;
  const hit = (x: number, y: number) => chip.contains(chip.ownerDocument.elementFromPoint(x, y));
  const middle = top + height / 2;
  return hit(left + 2, middle) && hit(right - 2, middle)
    && [left + 12, left + width / 2, right - 12].every((x) =>
      hit(x, top + 3) && hit(x, middle) && hit(x, bottom - 3));
}

export function sendFirstFollowUp(conversation: string, field: HTMLElement | null): boolean {
  const choice = shown.get(conversation)?.findLast((entry) => entry.visible(field));
  if (!choice) return false;
  choice.sendFirst();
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
    (text: string) => dispatch(followUpSend(room ? { groupId: id, threadId } : { botId: id, threadId }, text, reply?.id)),
    [dispatch, room, id, threadId, reply?.id],
  );
  const conversation = `${room ? "group" : "bot"}:${id}:${threadId}`;
  const context = useMemo(() => reply ? { replyId: reply.id, conversation, send } : null, [reply, conversation, send]);
  return <FollowUpComposer value={context}>{children}</FollowUpComposer>;
}
