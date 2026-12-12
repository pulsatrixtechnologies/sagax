/** The notification wire shape — what the harness decides is worth
 * interrupting someone for, emitted as the `notify` live frame. Single home
 * in shared/ so the server emitter and the client banner stack agree;
 * server/notify.ts re-exports under the historical name. */
import type { SignalLevel } from "./attention-levels.ts";

export type NotifyKind =
  | "approval"
  | "question"
  | "done"
  | "routine-failed"
  | "routine-deferred"
  | "turn-failed"
  /** A run failed, stalled or could not start and no Primary Bot was
   * there to take it: the person is the one who has to look. */
  | "incident"
  /** A bot asked the person to sign in to a website themselves
   * (request_sign_in): it waits on their hands, at the place it works. */
  | "sign-in"
  /** A delegated room request settled and the coordinator auto-resumed with
   * the results. The delegated turn and the resume are both internal, so
   * without this frame the parent conversation can sit in silence for the
   * minutes a huge context takes to reach its first token. */
  | "delegation-settled"
  /** The workspace crossed its monthly spend warning or reached its cap.
   * Sent to admins only, at most once per month for each. */
  | "spend"
  /** A person wrote to another in a direct conversation between people
   * (server/people/people-dms.ts). Sent to the recipient only (`audience`); `botId` is empty. */
  | "message"
  /** An organization admin force-stopped or force-deleted a bot
   * (server/org/org-bot-force.ts). Sent to the bot's owner only (`audience`). */
  | "admin-action"
  /** Someone reported a message another person wrote (App Store 1.2,
   * server/safety/moderation.ts). Sent to the organization's admins, or a solo
   * server's owner, only (`audience`); `botId` and `threadId` are empty. */
  | "report"
  /** Someone commented on, or replied on, a published page (2026-10-28,
   * Annotate). Sent to the page's person only (`audience`), never for their
   * own comment; opens the conversation the page came from. */
  | "page-comment"
  /** A wait_until condition fired: the person asked to be told when
   * something happened, and it did (server/waits/waits.ts). */
  | "wait"
  /** 2026-11-05: a bot's turn elsewhere (a hand-off, a routine run, a
   * thread another bot opened) ended with items only the person can do; the
   * card is in their conversation with that bot (shared/person-attention.ts). */
  | "needs-you"
  /** #2697: a proactive proposal card (a daily suggestion) waits on the
   * person's Do it / Not now; `proposalId` names it. A card-level signal:
   * the person's daily budget and quiet hours decide whether it buzzes. */
  | "proposal"
  /** Something Sagax changed on its own that the person hears about once:
   * a tool turned off for the bots it does not start for. */
  | "notice"
  /** A bot asked the person to take over the computer (requestHelpLease):
   * it waits on their hands at the place it works. */
  | "takeover";

export interface Notification {
  kind: NotifyKind;
  botId: string;
  botName: string;
  threadId: string;
  title: string;
  body: string;
  /** The bot's stored profile image, when it has one; clients show it as
   * the OS notification's icon so every banner carries its bot's face. */
  avatarUrl?: string;
  /** The approval or question this is about: a tap opens its card, and the
   * banner is withdrawn once it is answered anywhere. */
  requestId?: string;
  /** The room this came out of, when the bot was speaking in one. Routing
   * already works off `threadId` alone; this is what lets a client say which
   * room, and stack a room's banners together instead of under the bot. */
  groupId?: string;
  /** Organization server: the only principals this notification reaches
   * (a refused turn's access card is private to its person). Absent: everyone
   * who sees the bot. */
  audience?: string[];
  /** Organization server: a routine run whose access card sits in another
   * person's private thread (the person it runs as) while this audience is
   * the bot's owner, who cannot read that thread. `threadId` is then empty
   * and the click opens this run in the bot's Coding activity, which shows
   * the same card to its audience only (server/routes/bot-activity.ts). */
  routineRunId?: string;
  /** A finished routine: the phone's banner can name it. */
  routineName?: string;
  /** Allow from the phone notification must open Sagax. This class needs
   * the person's security key. Absent means the lock-screen Allow may
   * answer in the background, after the phone itself has unlocked. */
  needsKey?: boolean;
  /** An approval's question in plain words, in the person's language
   * ("Publish version 2.4 to the team?"): the phone shows it first, under
   * the bot's name. Absent: `body` says it all. */
  ask?: string;
  /** A question's own choices, in order: the phone offers them as the
   * banner's buttons (up to its limit; past it, Open). */
  choices?: string[];
  /** #2909: one short label per choice (<= CHOICE_LABEL_MAX), what the
   * buttons show; the full choice is the answer sent. Absent while `choices`
   * is set: the choices cannot be shown whole, so the notification offers
   * Open only (shared/notification-context.ts). */
  choiceLabels?: string[];
  /** #2909: the whole context, multi-line and readable (markdown tables as
   * text): what happened, why the bot waits, what each choice does. The
   * expanded notification, the desktop toast and Updates show it. */
  context?: string;
  /** #2909: the chat message holding the card (approval, question, needs-you):
   * the tap opens the bot's chat on it. */
  cardId?: string;
  /** #2697: the proactive proposal a `proposal` notice is about. */
  proposalId?: string;
  /** Never on a phone or a watch (2026-10-29): a conversation an AI client
   * holds with a bot over MCP (shared/agent-conversation.ts) or a hidden
   * one (#291). The client that asked reads the answer and the approval;
   * the desktop still shows it. */
  quietOnPhones?: boolean;
  /** False when the bot wrote this message with `notify: false` (a progress
   * update, a routine log with nothing urgent): the message is in the chat
   * and unread as usual, but no native notification shows on any desktop,
   * no push reaches a phone or a watch. Absent or true: it notifies. */
  notify?: boolean;
  /** Deliver the actionable replacement without repeating the sound. */
  silent?: boolean;
  /** #2695: "fyi" when the bot marked it FYI (set_reply_notify fyi): no
   * notification anywhere now (notify is false too), and its words wait for
   * the person's next brief.
   * #4250 (S2): the level its writer set (an event's, a proactive item's):
   * "card" or "urgent" too. Absent: the kind's (levelOfNotification in
   * shared/attention-policy.ts). Urgent passes the person's quiet hours and
   * day budget; it never makes a quiet kind ring. */
  level?: SignalLevel;
  /** #3719, server side only (the rule in server/notify.ts reads it, then
   * strips it): the turn this is about began with the person's own line in
   * this conversation (the request's personLine). Only then does a `done`,
   * a `turn-failed` or a bot's `message` interrupt. */
  personTurn?: boolean;
}

/** Whether a notice may raise a native notification or a push: everything
 * but what a bot wrote with `notify: false`. */
export function notificationAlerts(note: { notify?: unknown } | null | undefined): boolean {
  return note?.notify !== false;
}

/** A bot tool's `notify` argument: only an explicit false stays quiet. */
export function botNotifyArg(value: unknown): boolean {
  return value !== false && value !== "false";
}

/** The notice as the bot chose it: `notify: false` rides along to every
 * client, the desktop shell and the push relay, each of which skips it. */
export function withBotNotify<T extends Notification | null>(note: T, notify: boolean | "fyi"): T {
  if (note && notify === "fyi") return { ...note, notify: false, level: "fyi" };
  return note && !notify ? { ...note, notify: false } : note;
}


/** The `notify` parameter shared by every tool through which a bot writes. */
export const BOT_NOTIFY_PARAM = {
  type: "boolean",
  description:
    "Default true. false: shown and unread, but no desktop notification or phone push (progress, logs, not urgent).",
} as const;
