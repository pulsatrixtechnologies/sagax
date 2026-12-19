import type { Bot, Group, Message } from "@/state/store";
import type { RoomMentionPerson } from "@/lib/person-mentions";
import type { RoomTeam } from "@/lib/room-teams";
import type { ComposerSendSnapshot } from "@/lib/drafts";

export type MentionChoice = { id: string; name: string; bot?: Bot; person?: RoomMentionPerson; all?: true; app?: { slug: string }; team?: RoomTeam };

export interface ComposerDraftSnapshot extends ComposerSendSnapshot {
  reply: Message | null;
}

export type ComposerProps = {
  bot?: Bot;
  group?: Group;
  members?: Bot[];
  onEditLast?: () => void;
  /** The person's latest message, which Up in an empty box brings back where the layout's chords say so (Dots, #8717). */
  lastPrompt?: string;
  /** The other person, only on a person-to-person conversation. */
  /** `threadId`: the person conversation's thread on screen (the nudge line goes there). */
  nudgePeer?: { id: string; name: string; threadId?: string } | null;
  /** The group chat, when it names someone other than the viewer. */
  nudgeGroup?: { id: string; name: string } | null;
  replyTo?: Message | null;
  onClearReply?: () => void;
  onConsumeReply?: () => void;
  onRestoreReply?: (message: Message, threadId: string) => void;
  /** Title of the page this composer is docked on (stage chat, lot 5): its
   * accessible name becomes "Message about <title>"; the visible
   * placeholder keeps naming the bot (measured Grok). */
  aboutPage?: string;
  /** A dock can host its waiting cards outside the composer flow. */
  waitingOverlay?: HTMLDivElement | null;
  /** False when the conversation gives focus back elsewhere as this composer
   * mounts (ChatView after a page closes: back to what opened the page). */
  focusOnOpen?: boolean;
  /** #2013: send the conversation's last message again (the composer
   * line's Try again and Fix after an engine refused the turn). */
  onRetryLast?: () => void;
  /** The thread's messages and whether follow-ups cannot apply where they
   * would show, for the message-box suggestion (M-20261216-012, lot L2b). */
  suggestions?: { messages: readonly Message[]; unavailable: boolean };
};
