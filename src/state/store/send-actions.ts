import type { BusySendRequest } from "../../../shared/parallel-tasks";
import type { VoiceCallMark } from "../../../shared/wire";

export type SendGroupAction = {
  type: "sendGroup";
  groupId: string;
  text: string;
  sendId?: string;
  replyToId?: string;
  threadId?: string;
  mode?: "chat" | "goal";
  /** The person wrote these words (the message box, the voice, a notification's
   * reply). Every other send, a button or a suggestion, leaves it out and is
   * told to the server as a press (Message.typed). */
  typed?: true;
  /** The message a pressed button is on (Message.pressedOn). */
  pressedOn?: { threadId: string; messageId: string };
  /** the send was refused: the sentence to show where the words came back,
   * and the failure behind it. Return true to handle the notice locally. */
  onError?: (reason: string, failure?: unknown) => boolean | void;
  /** the server accepted the message or queued it durably */
  onSent?: () => void;
};

export type SendAction = {
  type: "send";
  botId: string;
  text: string;
  sendId?: string;
  replyToId?: string;
  threadId?: string;
  /** said on a voice call (Message.voiceCall): the turn is a phone turn */
  voiceCall?: VoiceCallMark;
  /** while the conversation works: join, run in parallel or wait
   * (shared/parallel-tasks.ts); absent = join (the server default) */
  busyMode?: BusySendRequest;
  /** A 1:1 /goal. The team path uses sendGroup. */
  mode?: "chat" | "goal";
  /** The Data result the person is viewing, for the model only; never part of the text. */
  dataContext?: import("../../../shared/data-context").DataContext;
  /** The open browser page the person chose to attach. The text stays their words. */
  browserPage?: import("../../../shared/attached-browser-page").AttachedBrowserPage;
  /** Visible roles (2026-11-05): the Perspicax role the person picked in
   * the composer for this thread's next turn ("" = Moi); absent: none. */
  perspicaxRole?: string;
  /** The words left this conversation's message box, which the send emptied:
   * cancelling it before it leaves puts them back there. Absent (a chosen
   * suggestion, a card, a shortcut): the box was never touched, so a cancel
   * only removes the message and the draft and its files stay as they are. */
  fromMessageBox?: true;
  /** The person wrote these words (the message box, the voice, a notification's
   * reply). Every other send, a button or a suggestion, leaves it out and is
   * told to the server as a press (Message.typed). */
  typed?: true;
  /** The message a pressed button is on (Message.pressedOn). */
  pressedOn?: { threadId: string; messageId: string };
  /** the send was refused: the sentence to show where the words came back,
   * and the failure behind it. Return true to handle the notice locally. */
  onError?: (reason: string, failure?: unknown) => boolean | void;
  /** the server took the message (its receipt came back, passed on) */
  onSent?: (receipt?: unknown) => void;
};
