import type { SignalLevel } from "../../shared/signal-levels.ts";

/** 2026-11-08 (#2691): "sms" is a text on the bot's phone line from someone
 * else than its owner, when no Bot phone trigger took it. */
/** #2699: "screen" is a moment the person stayed on (front app and window),
 * when they turned screen context on (server/proactive/screen-context.ts). */
/** 2026-11-09: "watch" is a Pulsatrix Flow watch of a bot that holds a
 * Pulsatrix profile whose condition turned true (server/proactive/flow-watches.ts). */
export type ProactiveSource = "mail" | "calendar" | "run" | "bot" | "peer" | "webhook" | "sms" | "suggestion" | "screen" | "watch";

/** 2026-11-09: what a Flow watch asks of the wake it fired. It comes from
 * the organization's Flow plugin (the watch's own consigne), never from the
 * observed data, which stays in the event's fenced detail. */
export interface WatchWakeFacts {
  id: string;
  summary: string;
  skill?: string;
  /** The consigne of the turn, from the watch. */
  prompt: string;
  /** What the watch proposes: a skill, a routine or a Flow action. */
  propose: string;
  /** The server's gate: "auto" runs a read now; "defer" is a write, planned
   * as a dry run and then sent through the ordinary approval path. */
  disposition: "auto" | "defer";
  /** #3423: the watch's domain, the one the person turned on. */
  domain?: string;
  /** #3431 (decision 3): the read-only tools of the watch the person's yes
   * covers inside this wake (declared by the watch, marked read-only by the
   * connection). */
  reads?: string[];
  /** #3423: the person chose this watch's domain for this bot: like a
   * direct trigger, it passes the bot's proactive switch. */
  chosen?: true;
}

export interface ProactiveEvent {
  botId: string;
  source: ProactiveSource;
  /** #4250 (S2): how loud it is for the person (fyi, card, urgent), set by
   * the writer: what the wake tells them carries it to the one attention
   * policy (shared/attention-policy.ts). Absent: the kind's own level. */
  level?: SignalLevel;
  /** Stable per event: a second offer of the same key is a duplicate. */
  key: string;
  /** A short label for the Events tab and the card, never content: "Email
   * from example.com", "Routine failed: Daily report". */
  label: string;
  /** The event itself, untrusted data, read by the wake inside a fence. */
  detail: string;
  /** One line for the person's proposal card (their own chat), e.g. the
   * subject of an email. Never in the Events line. Falls back to label. */
  summary?: string;
  /** The bot whose action caused this event, when one did. */
  fromBotId?: string;
  /** How many proactive hops led to this event (0: a person or the outside
   * world). A wake started by it runs at this many hops. */
  hops?: number;
  /** The event is a result of this bot's own proactive wake. */
  ownWake?: boolean;
  /** A run end: it failed. Only a failure wakes a bot (a success already
   * reported itself). */
  failed?: boolean;
  /** A bot post: the post names this bot (@name or name). */
  mentionsBot?: boolean;
  /** Mail: the wake is confined like a mail-woken routine run (S2). */
  confined?: boolean;
  /** Person isolation: when set, the wake runs as this principal (e.g. the
   * failed run's runAs on a shared org bot). */
  runAs?: string;
  /** A teammate's one-way notice (source peer): what the person is told
   * when no wake can run for it (surfacePeerNotice in server/index.ts). */
  peer?: PeerNoticeFacts;
  /** A post in a direct conversation of two bots (source bot): addressed to
   * this bot (2026-11-02); its wake reports only what needs the person
   * (#3581, DM_WAKE_RULES). */
  dm?: boolean;
  /** How to rebuild this event after a restart (ProactivePendingFile):
   * ids only, never the words, which stay sealed where they live. */
  replay?: ProactiveReplayRef;
  /** A copy the waker reports for a wake that has started. Not part of the event. */
  inbox?: "running";
  /** #4528: the run of that started wake, so its end settles these rows only. */
  inboxRun?: string;
  /** 2026-11-08 (#2691): the sender (address or number), matched by the
   * bot's direct trigger filters. Never shown, never in the prompt. */
  from?: string;
  /** Set by offer: the channel's own direct trigger let it in, so it wakes
   * the bot even when the proactive switch is off. */
  direct?: boolean;
  /** 2026-11-09: a Flow watch's consigne (source watch). */
  watch?: WatchWakeFacts;
}

/** 2026-11-02: what a gathered event keeps on disk until its wake settles.
 * `sealed` is the id of the file that holds the words, for an event whose
 * source keeps no copy of its own (mail, text, calendar, a webhook post, a
 * failed run, a screen moment, a suggestion). */
export type ProactiveReplayRef =
  | { kind: "peer"; noticeId: string }
  | { kind: "room"; groupId: string; threadId: string; messageId: string; posterId: string; hops: number }
  /** #3140: a Flow watch; the replay observes it again (no observed data kept). */
  | { kind: "watch"; watchId: string }
  | { kind: "sealed"; id: string };

/** The facts of a teammate's notice a person can be shown without a model. */
export interface PeerNoticeFacts {
  threadId: string;
  title: string;
  status: string;
  senderId?: string;
  senderName?: string;
}
