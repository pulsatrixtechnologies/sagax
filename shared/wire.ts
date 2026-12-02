/** The client-visible wire model: the exact shapes the server serializes
 * for tasks, bots, messages, and rooms. One home so the server records, the
 * desktop client, and (later) the mobile trees cannot drift apart.
 *
 * Phase A rule: a field here is a promise that the server emits it, byte
 * for byte, in every response and SSE frame that carries the shape. Server
 * records extend these interfaces and keep their private extras in
 * server/store.ts; the wire projection is typed so a new server field
 * fails compilation until it is either declared here or explicitly listed
 * as server-private. */
import type { PersonAttentionCard, RunStatusNote } from "./person-attention.ts";
import type { PeerOutcome } from "./peer-outcome.ts";
import type { GithubConnectCard } from "./github-connect-card.ts";
import type { LimitFailoverLine } from "./limit-failover.ts";
import type { AccountPick } from "./account-switch.ts";
import type { OrderTracking } from "./order-tracking.ts";
import type { SoloGoalLine } from "./solo-goal-line.ts";
import type { DataContext } from "./data-context.ts";
import type { LearnedSkillLine } from "./learned-skill-line.ts";
import type { DirectTriggers } from "./direct-triggers.ts";
import type { FinishUntilLine } from "./finish-until-line.ts";
import type { SandboxWakeLine } from "./sandbox-wake.ts";
import type { MeetingRequestCardData } from "./meeting-request.ts";
import type { PhoneCallConsentCardData } from "./phone-call-consent.ts";
import type { PhoneCallLiveEvent, PhoneCallLiveLine, PhoneCallPhase } from "./phone-call-live.ts";
import type { ParallelTaskRef, TaskParallelOf } from "./parallel-tasks.ts";
import type { DataBroadcast } from "./data-surface.ts";
import type { AppliedApprovalLevel, ApprovalException, ApprovalMode } from "./approval-mode.ts";
import type { ProactiveMode } from "./proactive-mode.ts";
import type { ToolScope } from "./tool-scope.ts";
import type { WorkingStep } from "./working-step.ts";
import type { CommandAllowlistCandidate } from "./command-allowlist.ts";
import type { CustomRuleCandidate, CustomRuleNotice } from "./custom-rules.ts";
import type { OrgEngineMove } from "./offered-engines.ts";
import type { EmailSendRequestCard } from "./email-draft-send.ts";
import type { XPostRequest } from "./x-post.ts";
import type { TurnDigest } from "./digest.ts";
import type { BotAvatarCrop } from "./bot-avatar.ts";
import type { MascotBodyId } from "./mascot-bodies.ts";
import type { MascotColorName } from "./mascot-colors.ts";
import type { MascotSkinId } from "./mascot-skins.ts";
import type { MascotLook } from "./mascot-look.ts";
import type { CwWidget } from "./cw-widgets/types.ts";
import type { CwAction } from "./cw-widgets/actions.ts";
import type { MessageReaction } from "./reactions.ts";
import type { BotCatalogListing } from "./bot-catalog.ts";
import type { RemoteSessionView } from "./remote-session.ts";
import type { ResourceUsageView } from "./resource-usage.ts";
import type { ConnectorSetupView } from "./connector-setup.ts";
import type { BotPublicProfile } from "./bot-public-profile.ts";
import { CUSTOM_SECRET_TARGET, PRODUCT_KEY_TARGET, type CredentialTargetId, type SecretDelivery } from "./credential-request.ts";
import type { ProductCardReason } from "./person-products.ts";
import type { VaultLoginTarget, VaultRequestCardData } from "./credential-vault.ts";
import type { TeamSetupRequest } from "./team-setup.ts";
import type { RoutineRequestCardData } from "./routine-request.ts";
import type { SavedStepsMark } from "./saved-steps.ts";
import type { ProfileRequestCardData } from "./profile-request.ts";
import type { PlaceRow } from "./place-view.ts";
import type { ModelRequestCardData } from "./model-request.ts";
import type { RuleRequestCardData } from "./rule-request.ts";
import type { SkillRequestCardData } from "./skill-request.ts";
import type { QuestionRequestCardData } from "./ask-question.ts";
import type { RoutineRunCardData } from "./routine-run.ts";
import type { WidgetPayload } from "./widget.ts";
import type { AppPayload } from "./app.ts";
import type { GroupGoalRunCardData } from "./group-goal-run.ts";
import type { RuntimeEvent } from "./runtime-events.ts";
import type { Notification } from "./notification.ts";
import type { Routine, RoutineRun } from "./routines.ts";
import type { WebhookAttempt, WebhookTrigger } from "./webhooks.ts";
import type { AutoModelRecord } from "./auto-model.ts";
import type { CloudAgentWireItem } from "./cloud-agents.ts";
import type { TerminalEmbed } from "./terminal-resources.ts";
import type { TerminalRequestCardData } from "./terminal-request.ts";
import type { WireVideoWidget } from "./video-widget.ts";
import type { ArtifactsFrame } from "./artifacts.ts";
import type { BotTasksFrame } from "./bot-task-list.ts";
import type { TeamNote, TeamWorkFrame } from "./team-work.ts";
import type { WaitCardField, WaitLineField } from "./wait-request.ts";
import { EFFORT_LEVELS, isEffortLevel, type EffortLevel, type ModelSelection } from "./model-selection.ts";

import type { CwPermission, ToolRole } from "./perspicax-roles.ts";
import type { LiveCallState, LiveCallRecord } from "./wire-live.ts";
import type { SendReceipt } from "./send-receipt.ts";
export type { LiveClient, LiveCallStatus, LiveEndReason, LiveCallState, LiveCallRecord, LiveSettings } from "./wire-live.ts";

/** A role fact as a banner row (visible roles, 2026-11-05). */
/** #4451: "organization": an organization approval in an admin's chat. */
export type RelayVia = "mcp" | "routine" | "proactive" | "teammate" | "organization";
/** #2915: why a background turn left nothing to copy. */
export type RelayTrace = "failed" | "stopped" | "silent";
/** #2915: the request a mirrored background reply answers. */
export interface RelayAsk {
  /** At most RELAY_ASK_MAX characters. */
  text: string;
  /** Who asked: the AI client or the teammate. */
  by?: string;
  /** #3289: the teammate bot that asked, so the chat draws its face. */
  botId?: string;
  /** #4451: the person an organization approval is for. */
  for?: string;
}

export interface RoleNotice {
  kind: "lapsed" | "write_refused" | "read_refused";
  role: { slug: string; name: string };
  tool: string;
  permission?: CwPermission;
  /** the person the bot acts for (the "Moi" of this thread) */
  person?: string;
  /** cw_member:<identifier> behind the role */
  target?: string;
}

/** An "Agit comme" card (visible roles, 2026-11-05). */
export interface RoleTransitionCard {
  botId: string;
  botName: string;
  /** the person the bot acts for: "au nom de <person>" */
  person: string;
  from: { slug: string; name: string };
  to: { slug: string; name: string };
  reason: ToolRole["reason"];
  refusedTool?: string;
  /** CW path of the refused read ("" for a switch) */
  path?: string;
  /** whether the reader may save "Toujours ainsi" (the bot's owner) */
  canAlways?: boolean;
  /** continue | stay | always, once answered */
  choice?: "continue" | "stay" | "always";
}

export { EFFORT_LEVELS, isEffortLevel, type EffortLevel, type ModelSelection };

/** Which cloud computer backs computer: "cloud"; absent means Boat. */
export type CloudBackend = "box" | "vps";

/** A place a bot can act. cloud covers both cloud backends — from the
 * person's seat they are the same "cloud computer" panel. */
export type Surface = "cloud" | "vm" | "local" | "browser";

/** A bot color name: the palettes in shared/mascot-colors.ts. */
export type MausColor = MascotColorName;

/** The face a bot rests on, as one of the engine's state names. Kept as a
 * plain string rather than a union: bots saved under the app's earlier
 * ten-face vocabulary still carry those names. */
export type MausExpression = string;

/** What the bot is doing right now, as the harness sees it. `parked.computer`
 * is task-level only (ADR-2, #1651): a thread whose turn settled at the
 * computer wait ceiling and resumes when the seat frees. It never elevates
 * the bot-level activity and never counts as busy. */
export type BotActivity = "working" | "waiting-on-you" | "idle" | "no-signal" | "dead" | "parked.computer";

/** The bot that opened a thread on itself or a teammate. */
export interface TaskOpenedBy {
  botId: string;
  name: string;
  delegationId?: string;
  /** What kind of conversation the opener made this: "pair" is the one
   * durable conversation between two bots; "work" closes itself once its
   * result has been reported; "agent" is an outside agent's conversation
   * with this bot (a person's AI client over MCP, shared/agent-conversation.ts):
   * its botId is `agent:<slug>`, never a bot id. */
  kind?: "pair" | "work" | "agent";
  /** The opener's own conversation this "work" thread was opened from.
   * Everything that conversation later sends this bot continues here. */
  threadId?: string;
  /** send_to_bot reply "resume" (#3246): the recipient's settled turn
   * wakes the sender in `threadId` with a short return line. */
  reply?: "resume";
  at: number;
}

/** The bot that closed a thread it opened (or one of its own). */
export interface TaskClosedBy {
  botId: string;
  name: string;
  at: number;
}

/** What a task has spent, banked once per settled turn. */
export interface TaskUsage {
  input: number;
  output: number;
  /** cached share of input (context the model re-read); absent on records
   * from builds before it was tracked */
  cachedInput?: number;
  /** null until any turn reported a cost — most engines never do */
  costUsd: number | null;
  turns: number;
  /** the most recent settled turn on its own */
  lastTurn?: { input: number; output: number; cachedInput?: number; costUsd: number | null };
  /** what filled the model's window on the last model call, and the window's size when known.
   * promptBytes is the assembled system prompt, in bytes, when that turn measured it.
   * buckets are the sizes that turn could measure (a message count, and bytes:
   * messageBytes is the size of those messages). */
  context?: {
    tokens: number;
    window?: number;
    promptBytes?: number;
    buckets?: Partial<Record<"messages" | "messageBytes" | "tools" | "memory" | "skills" | "agents" | "prompt", number>>;
  };
}

/** Accounting for the currently displayed room thread, across all speakers. */
export interface GroupThreadUsage extends TaskUsage {
  lastSpeaker?: { botId: string; name: string };
}

/** One task = one conversation with its own context, thread and provider
 * session. Wire form: no resumeCursors or lastInstanceId — the harness's
 * own bookkeeping that no client has ever used. */
/** One thread's keep-warm window as a client shows it. Times are epoch ms. */
export interface CacheKeepWarmStatus {
  state: "warm" | "stopped";
  until?: number;
  nextPingAt?: number;
  last?: { at: number; read: number; write: number; costUsd: number | null };
  stopped?: string;
}

/** The last turn of a conversation, in whole ms from the server's own marks
 * (server/turns/turn-trace.ts). Each field is there once its moment
 * happened. #4215: send to first word, where it went, and the total. */
export interface WireTurnTiming {
  /** the send arrived (or, when it did not wait for a warm-up, the person's
   * message was stored) -> the turn was handed to the engine */
  queueMs?: number;
  /** handed to the engine -> the first answer text */
  firstResponseMs?: number;
  /** from the same start as queueMs -> the first answer text */
  firstWordMs?: number;
  /** handed to the engine -> the prompt reached it (an engine that says so) */
  engineStartMs?: number;
  /** whether that engine was already running (warm) or started (cold) */
  engineStart?: "warm" | "cold";
  /** from the same start as queueMs -> the turn ended */
  totalMs?: number;
}

export interface WireTask {
  /** Outstanding handoffs, not an active provider turn. */
  waitingForTeammates?: boolean;
  threadId: string;
  title: string;
  createdAt: number;
  /** The first message already drove a title attempt for this thread, so a
   * later one does not rename a thread the person may have retitled. */
  titleFromFirstMessage?: true;
  /** Organizational grouping only; never a directory or provider context. */
  projectId?: string;
  /** Detached routine execution, reachable through its visible results card. */
  routineRunId?: string;
  /** An automatic "<routine> · Results" thread (2026-10-22): kept and listed
   * with threads shown, but never a segment of the single stream, never a row
   * under the bot with threads hidden, never unread. New reports go to the
   * person's own conversation instead. Only `true` is stored. */
  routineResults?: true;
  /** A hidden conversation: an AI client (the Perspicax MCP `sagax_send`,
   * the member API) works with the bot here on the person's behalf, the way
   * the reference design keeps its subagents' conversations out of the chat (#291). Never
   * in the sidebar, previews, typing dots, unread or notifications; reached
   * from the bot's Activity panel or a thread link. Only `true` is stored. */
  hidden?: true;
  /** A confidential thread (server/threads/confidential-threads.ts): nothing of it
   * is remembered, exported, logged or shared beyond its owner. Permanent
   * once set: only deleting the thread ends it. Only `true` is stored. */
  confidential?: true;
  /** Set when a bot, not a person, opened this thread. */
  openedBy?: TaskOpenedBy;
  /** A person wrote here from an app (TaskRecord.askedAt), so a thread a bot
   * opened is theirs too and stays in their list (shared/background-threads.ts).
   * Derived at projection, never stored; only `true` is sent. */
  personWrote?: true;
  /** The server archived this finished background thread on its own
   * (server/threads/background-sweep.ts); a person's write brings it back.
   * Only `true` is stored. */
  autoArchived?: true;
  /** A parallel task: the conversation and request it answers. */
  parallelOf?: TaskParallelOf;
  /** Organization server: the person this 1:1 thread belongs to (who
   * started it; a routine's runAs; else the bot owner when absent). Only
   * they read or write it (server/threads/thread-privacy.ts). */
  ownerPrincipalId?: string;
  /** Set by close_thread; absent while the thread is open. */
  closedBy?: TaskClosedBy;
  /** When the person archived this thread. Absent = unarchived. */
  archivedAt?: number;
  /** The person pinned this thread above the update-ordered list. Only true
   * is stored; absence means unpinned. */
  pinned?: boolean;
  link?: string;
  linkAuto?: boolean;
  /** Epoch ms of the newest message, or createdAt when the thread has none.
   * Server-derived. Clients must not write it. */
  updatedAt?: number;
  /** When the person snoozed this thread. 0 means "until new activity" and
   * the store clears it the moment the thread wakes; a future epoch ms means
   * "until then" and reads treat an expired value as absent, so no timer or
   * migration is ever needed. Absent = not snoozed. */
  snoozedUntil?: number;
  /** The model this thread's turns run on: its own when a person picked one
   * in this thread, else its bot's (followsBotModel). The server stores none
   * for a thread that follows its bot, and always sends the effective one. */
  modelSelection?: ModelSelection;
  /** Auto: the model the last turn here ran on, and why. Server-derived. */
  autoModel?: AutoModelRecord;
  /** #5014: the account of its provider the last turn here took by the
   * person's account strategy, and why (the model chip says it). Server-derived. */
  accountPick?: AccountPick;
  /** #5180: which credential form served the last turn here. No secret. */
  credentialServed?: {
    form: "personal-account" | "org-account" | "personal-key" | "org-key";
    via: string;
    aspect: "chat" | "engine" | "connector" | "voice";
    fallback?: { from: string; to: string; automatic: boolean };
  };
  /** true: the thread runs on its bot's model and moves with it; false: a
   * person picked this thread's model. Derived at projection, never stored;
   * absent from servers older than this field. */
  followsBotModel?: boolean;
  /** The thread's own approval level, present only with approvalOwn: a
   * thread follows its bot's current level live (#1169, #1170), and stores
   * none. */
  approvalMode?: ApprovalMode;
  autoApprove?: boolean;
  /** Standing approvals saved in this thread. A thread that follows its bot
   * also gets the bot's own; an exception keeps only these. */
  alwaysAllow?: string[];
  /** Why this thread runs at its own approval level instead of its bot's:
   * a person chose it in this thread ("thread"), a Primary Bot delegated its
   * level ("delegated"), an engine change asks again ("engine"), or a safety
   * revocation ("safety"). Absent: the thread follows the bot, live. Any
   * change of the bot's level ends every exception (approval-levels.md). */
  approvalOwn?: ApprovalException;
  unread?: boolean;
  /** The newest message on screen the last time the person read this
   * conversation. The New divider goes after it. */
  lastReadMessageId?: string;
  /** true after an edit/branch-switch rewound the visible conversation. */
  rewound?: boolean;
  pinnedMessageId?: string;
  /** Runtime-only state, reset on load and never persisted. */
  activity?: BotActivity;
  busy?: boolean;
  /** Epoch ms when this task's current busy stretch began — the chat anchors
   * its elapsed readout here, so the count survives thread switches. Stamped
   * by setTaskActivity on an idle→busy transition; runtime-only like busy. */
  turnStartedAt?: number;
  /** Last turn: where its time went (WireTurnTiming). Numbers only. Stored
   * on the conversation, never in a message. */
  turnTiming?: WireTurnTiming;
  /** What the last direct turn could reach, by source (shared/turn-connectors.ts):
   * names and states only. Absent before the first turn that recorded it. */
  connectors?: import("./turn-connectors.ts").TurnConnectors;
  /** Where this conversation works when pinned; absent = follow the bot. */
  surface?: Surface;
  /** The pin above is the machine's own record (where an Auto turn landed,
   * or the bot's select_computer choice), not a person's, so the next Works
   * on change moves it. Derived at projection from the server-private
   * provenance and never stored; absent on a person's pin and on a pin from
   * before the server recorded who set it. */
  surfaceAuto?: true;
  /** what this task has spent, banked once per turn */
  usage?: TaskUsage;
  /** Prompt-cache keep-warm status for this thread (server/cache-keepwarm.ts),
   * derived at projection and never stored; absent when no window is open. */
  cacheKeepWarm?: CacheKeepWarmStatus;
  /** the folder this task's turns run in, pinned on its first turn. */
  cwd?: string | null;
}

/** One thread's keep-warm window as a client shows it. Times are epoch ms. */
export interface CacheKeepWarmStatus {
  state: "warm" | "stopped";
  until?: number;
  nextPingAt?: number;
  last?: { at: number; read: number; write: number; costUsd: number | null };
  stopped?: string;
}

/** A lightweight organizational label within one bot. */
export interface BotProject {
  id: string;
  name: string;
  emoji?: string;
}

/** Public, package-authored playbooks installed for a bot. Process
 * guidance only — never executable code, credentials, or grants. */
export interface InstalledPlaybook {
  key: string;
  name: string;
  summary: string;
  triggers: string[];
  instructions: string;
}

/** Listing provenance and connector intent retained for package details
 * and future re-export. It never means the apps are authorized. Every field
 * after requiredApps is additive and optional: older records have none. */
export interface InstalledPackageMetadata {
  id: string;
  name: string;
  release: string;
  requiredApps: Array<{ slug: string; label: string; reason: string; optional?: boolean }>;
  /** Where it came from; absent on older records means "file". */
  source?: "file" | "org";
  /** file: a random id per import; org: derived from the organization and package. */
  installId?: string;
  /** This bot's key in the package, so a re-export keeps its identity. */
  agentKey?: string;
  /** Set when the bot was created from a package preset. */
  presetKey?: string;
  /** What the package suggested. Never applied: imported bots start on Ask. */
  suggestedApproval?: "ask" | "auto";
  /** org only */
  publisher?: { organizationId: string; slug: string; name: string };
  /** org only: "<publisher slug>/<package id>" */
  ref?: string;
  /** org only: the release bytes that were applied */
  sha256?: string;
}

/** One service's connector tool grant: `"*"` widens to every tool on the
 * service, an explicit list names exact tools. */
/** A bot as a client may see it. Wire form: no provider session
 * bookkeeping (resumeCursors), no elevation journal (approvalGrant), no
 * settlement receipts (lastProfileRequestId, lastTeamSetupReceipt); the
 * projected tasks are WireTask[] and avatarUrl is always present
 * (null when the bot has none). */
export interface WireBotGrant {
  target: string;
  level: "use" | "run" | "edit" | "manage";
  by: string;
  at: number;
}

/** A bot-to-bot conversation of this bot waiting on the person
 * (server/approvals/inter-bot-approvals.ts): never listed, its cards are answered from
 * the conversation the person has open. */
export interface WireWaitingApproval {
  threadId: string;
  /** The bot that opened it. */
  openedByName?: string;
  kind?: "pair" | "work";
  /** The conversation's last change (epoch ms): a new card refreshes it. */
  updatedAt?: number;
}

/** A conversation between this bot and another bot, named on both ends
 * (server/peers/inter-bot-conversations.ts). The messages are read through
 * GET /api/threads/:threadId/messages. */
export interface WireBotConversation {
  threadId: string;
  otherBotId: string;
  otherName: string;
  /** "in": the other bot opened it here; "out": this bot opened it there. */
  direction: "in" | "out";
  /** "agent": the other end is an outside agent (a person's AI client over
   * MCP, shared/agent-conversation.ts), not a bot: otherBotId is its
   * `agent:<slug>` id and the apps draw a neutral icon. */
  kind?: "pair" | "work" | "agent";
  updatedAt?: number;
  /** When the conversation was opened: where its line sits in the chat. */
  startedAt?: number;
  /** The conversation is working now (a discreet indicator and a Stop). */
  running?: boolean;
}

/** Fails closed: only an absent switch or a strict true allows the helper
 * model; a hand-edited "false" or 0 reads as never (server/side-jobs.ts). */
export const helperModelAllowed = (bot: { helperModel?: unknown }): boolean =>
  bot.helperModel === undefined || bot.helperModel === true;

/** An open card a bot waits on (WireBot.waitingOn). */
export interface WaitingOnCard {
  threadId: string;
  messageId: string;
  /** One line: the question, or the approval in plain words. */
  text: string;
}

export interface WireBot {
  waitingForTeammates?: boolean;
  /** 2026-11-09: the teammates this bot's conversation waits on, by name.
   * Absent: none, or a server before this field. */
  waitingOnTeammates?: string[];
  /** 2026-11-09: the open card a bot that waits on the person waits on:
   * where the chat draws it and one line of what it asks. Absent: no open
   * card (the bot does not wait on anyone), or an older server. */
  waitingOn?: WaitingOnCard;
  /** Bot-to-bot conversations this viewer may read, both ends. Absent: none. */
  botConversations?: WireBotConversation[];
  /** Bot-to-bot conversations waiting on this viewer's approval. Absent:
   * none. Server-derived. */
  waitingApprovals?: WireWaitingApproval[];
  id: string;
  /** The task selected in the UI; running turns keep their own thread id. */
  threadId: string;
  /** The bot's main thread (server/threads/main-thread.ts): where a routine without
   * a thread of its own reports, and what a bot opens to while threads are
   * hidden. Server-derived; absent only for a bot without threads. */
  mainThreadId?: string;
  /** every task this bot has, newest first, projected like wireTask */
  tasks?: WireTask[];
  /** Projects group this bot's threads; older bots have no projects. */
  projects?: BotProject[];
  name: string;
  title: string;
  description: string;
  /** Standing instructions — the persona body. */
  soul?: string;
  /** sha256 of soul, for spotting a SOUL.md edited outside the app. */
  soulHash?: string;
  /** The SOUL.md mirror differed from soul at the last turn dispatch. */
  soulDrift?: boolean;
  /** Server-computed: the first non-empty line of `soul` without heading
   * marks, at most 140 characters (shared/instructions-lead.ts). Absent when
   * the bot has no instructions. */
  instructionsLead?: string;
  notifications: boolean;
  color: MausColor;
  mascotExpression?: MausExpression | null;
  mascotBody?: MascotBodyId | null;
  /** Special-edition skin over the body and colour. Absent means none. */
  mascotSkin?: MascotSkinId | null;
  /** The bot's character (owl, original shape, Trombi) and its look; absent means the owl. */
  mascotLook?: MascotLook | null;
  /** App-owned attachment served as this bot's custom profile image;
   * always present on the wire, null when the bot has none. */
  avatarUrl: string | null;
  /** Mascot, or the crop applied to avatarUrl. */
  avatarCrop?: BotAvatarCrop;
  /** Zoom of a custom image. Absent means 1, the unzoomed cover crop. */
  avatarZoom?: number;
  /** Horizontal point of the image kept in the crop, 0–1. Absent means center. */
  avatarFocusX?: number;
  /** Vertical point of the image kept in the crop, 0–1. Absent means center. */
  avatarFocusY?: number;
  /** App-owned image for the bot page's top banner; null/absent means the wash. */
  bannerUrl?: string | null;
  /** Ready-made banner background when there is no image. Absent means default. */
  bannerPreset?: import("./bot-banner.ts").BotBannerPreset | null;
  /** Zoom of a custom banner image. Absent means 1. */
  bannerZoom?: number;
  /** Horizontal focal point of the banner image, 0–1. Absent means center. */
  bannerFocusX?: number;
  /** Vertical focal point of the banner image, 0–1. Absent means center. */
  bannerFocusY?: number;
  /** Optional banner effects (blur, darken, grain, animated wash, parallax). */
  bannerEffects?: import("./bot-banner.ts").BotBannerEffects | null;
  /** True when any task has unread output. */
  unread: boolean;
  /** The bot's model: every thread without a model of its own runs on it
   * and moves with it. Navigating tasks never changes this value. */
  modelSelection: ModelSelection;
  /** #4329 lot 5: what runs this bot ("Runs with"), a driver kind
   * (shared/harness-matrix.ts) the person chose for this bot. Absent: the
   * person's default for the model's provider, else the engine the model was
   * picked on. Resolved into modelSelection when written, never per turn. */
  harness?: string;
  /** #4417: the context size this bot's turns run at (shared/context-size.ts),
   * kept when its model offers more than one. Absent: the person's default
   * for the model's provider, else the model's own size. */
  contextWindow?: number;
  /** #5367: fold this bot's threads when context passes this share of the
   * window (0-1) or this many tokens. Absent: follow the server compactAt. */
  compactAt?: number;
  /** where the bot works ("Works on"). Unset = auto. */
  computer?: Surface | "off";
  /** Enrolled unattended hosts (`h_` + 32 hex) attached from the Computer
   * tab so this bot has access by default (2026-11-01). Absent = none. */
  remoteHosts?: string[];
  /** Which cloud computer backs computer: "cloud"; absent means Boat. */
  cloudBackend?: CloudBackend;
  /** Auto mode may prepare/start this bot's managed VPS container. */
  autoStartVps?: boolean;
  /** where NEW tasks run their shell tools; absent = home folder. */
  cwd?: string;
  /** Where the tools run when cwd is unset: the bot's own folder of the
   * person's server environment (/workspace/bots/<slug>). Server-derived;
   * absent without a server environment. */
  workFolder?: string;
  /** Auto mode: the bot approves its own tool permissions. */
  autoApprove?: boolean;
  /** Canonical approval level. Missing resolves through autoApprove. */
  /** Who confirmed the Full access warning for this bot, once
   * (server/org/org-full-access.ts). Later grants by that person skip it. */
  fullAccessConsent?: { principalId: string; at: number };
  approvalMode?: ApprovalMode;
  /** 2026-10-28 (one source of truth): the bot's own approval level as its
   * owner chose it in Permissions, never a conversation's. `approvalMode`
   * above may carry the open conversation's level. Server-derived. */
  approvalSetting?: ApprovalMode;
  /** The level the open conversation (`threadId`) really runs at, as the
   * server judges its turns, with why, only when it is not
   * `approvalSetting`. Absent: the conversation runs the bot's setting. */
  approvalApplied?: AppliedApprovalLevel;
  /** Proactive on/off (shared/proactive-mode.ts): "off" = no wakes;
   * "proactive" = wakes on email, calendar, failed run, bot mention or
   * webhook and acts at its approval level and rules. Absent reads as the
   * default "proactive" (proactiveModeFor). Never a Chief orchestrator. */
  proactiveMode?: ProactiveMode;
  /** #3423: who last set proactiveMode, and when. Absent: nobody did (the
   * server wrote the default), so the stored mode is never read as a
   * person's choice. */
  proactiveModeSet?: { principalId: string; at: number };
  /** #2691: per channel direct triggers (email, calendar invitation, text)
   * with declarative filters (shared/direct-triggers.ts). Absent channel:
   * follows proactiveMode. */
  directTriggers?: DirectTriggers;
  /** #2048: remembered publish target id (sagax_page, sagax_artifact,
   * claude_artifact, or a registered id). Absent: ask when several targets
   * are available. Null is not stored; clear by omitting the field. */
  pageTargetDefault?: string;
  /** Tools this bot may always use without asking. */
  alwaysAllow?: string[];
  /** Speak this bot's replies aloud as they settle, without being asked. */
  speakReplies?: boolean;
  /** The person's own "do not finish until" sentence. Absent means off. Not a task list. */
  finishUntil?: string;
  /** #1329: how many turns Sagax starts on its own while `finishUntil` is
   * not met, before it waits for the person. Absent = 5
   * (shared/finish-until-line.ts). */
  finishUntilMaxRounds?: number;
  /** This bot's own voice id, so a room of bots doesn't sound like one person. */
  voice?: string;
  /** #2125: this bot's voice chat speed (0.7 to 1.5). Absent = 1x. */
  voiceSpeed?: number;
  /** #2125: this bot's voice chat language code, or "auto". Absent = auto-detect. */
  voiceLanguage?: string;
  /** Whether this bot may send voice notes. Absent/true = allowed; false
   * hides the tool and refuses the route even with a voice configured. */
  voiceNotes?: boolean;
  /** Whether this bot may write email draft cards. Absent/true = allowed;
   * false refuses ```email fences in the prompt and the send route. */
  emailDrafts?: boolean;
  /** #2747: a bot on a Grok engine loads its xAI account's grok.com connectors (the
   * managed MCP gateway) on the person's own sign-in. Absent/false = off:
   * the bot sees only the tools Sagax mounts for it. */
  grokAccountConnectors?: boolean;
  /** #2121: whether this bot may reply with memes (send_meme). Absent or
   * "auto" = the bot decides from the person's style; "off" hides the tool. */
  memeReplies?: "auto" | "off";
  /** #2622: whether the people the bot is shared with may create routines
   * on it. Absent/true = they may; false = its owner and managers only. */
  collaboratorsCreateRoutines?: boolean;
  /** Whether this bot uses native memory. Absent/true = enabled. */
  memoryEnabled?: boolean;
  /** Whether this bot's turns use the loop guard. Absent/true = on (workspace setting still applies); false = off for this bot. */
  loopGuard?: boolean;
  /** How far this bot's team-memory cards travel (shared/team-memory-sharing.ts):
   * absent or "shared", every member of its section; "private", only the
   * members who see this bot and the card's conversation or channel. */
  teamMemorySharing?: "shared" | "private";
  /** Queue direct-chat messages behind outstanding delegated work. */
  parkDirectMessages?: boolean;
  /** true after an edit/branch-switch rewound the visible conversation. */
  rewound?: boolean;
  pinned?: boolean;
  hidden?: boolean;
  /** Published to the organisation bot catalogue (shared/bot-catalog.ts). */
  catalog?: BotCatalogListing;
  /** Optional labeled divider used to organize this bot in the sidebar. */
  section?: string;
  /** #2045: stable owner-scoped team id (`sec_<uuid>`). Display name stays in `section`. */
  sectionId?: string;
  /** the one message pinned to the top of this bot's active thread */
  pinnedMessageId?: string;
  /** This is its owner's Primary Bot: their main contact, who coordinates
   * the other bots. At most one per person (one on a solo server), enforced
   * by the server. Stored and sent under its former name, Chief of Staff. */
  chiefOfStaff?: boolean;
  /** Owner-selected additional teams this Primary Bot may coordinate. */
  managedSections?: string[];
  /** I2: settings this bot keeps as its own instead of following its team's
   * model or computer. Absent: the bot follows the team for both. */
  teamOverrides?: Array<"model" | "computer">;
  /** Pause for human approval before this bot talks to a peer. */
  approvePeerComms?: boolean;
  /** #1276: on a local model, "full" sends the whole prompt as before;
   * absent or "compact" sends the compact, stable prompt. */
  localPrompt?: "compact" | "full";
  /** Bot ids this bot is allowed to contact. */
  peers?: string[];
  /** 2026-10-21 (parité 1C): who this bot writes to without a card:
   * `bot:<id>`, `email:<address>`, `phone:+<digits>`
   * (shared/allowed-recipients.ts). Anyone else keeps the card. */
  allowedRecipients?: string[];
  outbound?: { policy: "ask" | "allow"; dailyCap: number };
  /** Ordered backups used only by opt-in, pre-prompt startup recovery. */
  fallback?: Array<{ instanceId: string; model: string }>;
  /** Per bot since 2026-10-15 (server/bots/bot-runtime-settings.ts): its
   * conversations that may work at once (1..10). Absent: the server default. */
  maxConcurrentThreads?: number;
  /** Parallel tasks one person may have running on this bot (1..10 on an
   * organization server, 1..16 on a solo server, #1098). */
  maxParallelPerPerson?: number;
  /** #1098: this bot's per-turn anti-loop limits, set by its owner
   * (shared/turn-limits.ts). Absent: the defaults. */
  turnLimits?: { roomPosts?: number; threadsOpened?: number; roomsCreated?: number };
  /** What a message sent while this bot works does by default. Absent: each
   * person's own default (shared/parallel-tasks.ts BusySendPreference). */
  busySend?: "ask" | "steer" | "parallel" | "after";
  /** Automatic recovery for this bot: on, and its backup model (its
   * `fallback` chain wins when it has one). Absent: the server default. */
  automaticRecovery?: { enabled: boolean; backup?: ModelSelection };
  /** #1137, organization server: who pays for this bot's replies to the
   * people it is shared with (shared/turn-payer.ts). Absent: the default. */
  turnPayer?: "owner" | "speaker";
  /** #1137: the default the server computes for this bot (the owner's local
   * model or own subscription: the owner; otherwise each person). Sent on
   * an organization server only, never stored. */
  turnPayerDefault?: "owner" | "speaker";
  /** Whether this bot gets the app's built-in browser. */
  browser?: boolean;
  /** Memory upkeep: the harness captures facts from finished chats into
   * MEMORY.md and topic files, adds facts about the person to About me and
   * tidies nightly. On unless explicitly false; every change is journaled
   * and can be undone. */
  memoryUpkeep?: boolean;
  /** Skill learning (Bot settings > Skills): after a failure or a
   * correction while a skill is in play, the bot revises that skill; after a
   * long task that went well, it proposes a new one (server/skills/skill-review.ts).
   * On unless explicitly false. */
  skillLearning?: boolean;
  /** false: the workspace's helper model never writes this bot's background
   * texts (server/side-jobs.ts). Absent or true: allowed. */
  helperModel?: boolean;
  /** Prompt-cache keep-warm for this bot's Claude threads: true or false
   * overrides the workspace setting (Settings → Engines); absent follows it. */
  cacheKeepWarm?: boolean;
  /** Which of the app-wide MCP servers this bot mounts, by name. */
  mcpServers?: string[];
  /** The built-in plugins this bot switched (shared/builtin-plugins.ts), by
   * id. Absent or true: on; false: off for this bot. */
  builtinPlugins?: Record<string, boolean>;
  /** #4359: the person's organization products this bot switched
   * (shared/bot-products.ts), by product id. Absent or true: on; false: off
   * for this bot, enforced by the server. */
  products?: Record<string, boolean>;
  /** The saved account each MCP server signs in with for this bot, by
   * server name; a server it does not name uses its default account. */
  mcpAccounts?: Record<string, string>;
  /** Owner-selected original tool identities. An empty allowlist permits none. */
  toolScope?: ToolScope;
  /** Id of a named browser profile; absent = the bot's own private session. */
  browserProfile?: string;
  /** Public, package-authored playbooks installed for this bot. */
  playbooks?: InstalledPlaybook[];
  /** Listing provenance for package details and future re-export. */
  installedPackage?: InstalledPackageMetadata;
  /** Aggregate of task and room activity; transient, reset on load. */
  busy?: boolean;
  /** What the bot is doing right now; transient like busy. */
  activity?: BotActivity;
  createdAt: number;
  /** Who may see this bot on a workspace several people share. Absent means
   * everyone. Sent to admins only; a member's copy of a bot never carries it. */
  visibility?: BotVisibility;
  /** User ids this bot's owner opened Direct to. Absent or empty: only the
   * owner sees the bot in Direct. */
  directGrants?: string[];
  /** Slice 4 (organization server): who may reach this bot and how far.
   * `target` is `user:<principal id>` or `team:<Perspicax team id>`;
   * `directGrants` mirrors the `user:` targets for older clients. */
  grants?: WireBotGrant[];
  /** Lowercased user id of the person who created the bot. Absent on older
   * records: the org owner is the owner. */
  ownerUserId?: string;
  /** Where this bot's turns run. Missing on older bots.json means fleet. */
  host?: { kind: "fleet" } | { kind: "machine"; userId: string; deviceId: string };
}

/** Who may see a bot: every signed-in person, admins only, or the listed
 * addresses (and `@domain` entries) plus admins. See server/bots/bot-visibility.ts. */
export type BotVisibility = "everyone" | "admins" | { people: string[] };

/** The person a user message is from, as the server resolved it from their
 * own session. No request body can supply it. `name` is attribution only:
 * nothing may be allowed or refused because of it. `id` is an opaque key the
 * server derives from the authenticated session (the account email when
 * there is one, else the paired session), and decides one thing only: on a
 * workspace shared by several people, whose session may answer the card
 * this request raised. */
export interface ResolvedSender {
  name: string;
  id?: string;
}

/** #4219: the one person of a room a keyed card is addressed to. */
export interface AskAddressee {
  /** Their stable person id. */
  id: string;
  /** Their display name. */
  name: string;
}

/** #4219: who answered a card, as the server knows them: their stable
 * person id and the identity fields it already holds for them on the
 * organization's products (absent where unknown). Written on a keyed card
 * of a room, where several people may answer; the answering turn tells the
 * bot (server/messages/replies.ts `answered by:`). */
export interface CardAnswererIdentity {
  /** Their stable person id. */
  id?: string;
  /** Their sign-in email address. */
  email?: string;
  /** Their login on the organization's identity provider. */
  login?: string;
  /** Their user id on the organization's control plane. */
  accountId?: string;
  /** Their subject (account id) on the organization's identity provider. */
  subject?: string;
  /** Their role there (admin, manager, employee). */
  role?: string;
  /** The ids of the teams they are in. */
  teams?: string[];
  /** Their custom label, as shown beside their name. */
  label?: string;
}

/** Who answered a card: a signed-in person (named as their messages are), the
 * owner on this machine, or a session-less local caller on a shared server
 * (`worker`: the Slack worker, or any other process on that machine). */
export type CardAnswerer = (
  /** `person`: the answering session's opaque person key, recorded on an OMB
   * Cloud home only, where it decides whether an answer came from the owner
   * (server/cloud-lending.ts). */
  | ({ kind: "session"; name: string; person?: string } & CardAnswererIdentity)
  /** #4219: the operator at this computer, named (`name`) on a keyed card
   * of a room they answered. */
  | ({ kind: "loopback"; name?: string } & CardAnswererIdentity)
  | { kind: "worker" }
) & {
  /** "call": decided by voice on a Live call, not tapped. "ai-client": answered
   * from an AI client attached to Perspicax (Claude Code, claude.ai), through
   * the member API, by the person named (lot C.3). "primary-bot": answered
   * by a bot the person owns (`bot`, its name) at the person's own request
   * (sagax_approvals). The field name stays "primary-bot" (2026-10-20);
   * since 2026-10-27 any owned bot, not only the Primary Bot.
   * "auto-review": the model reviewer applied the person's rule (2026-10-21,
   * server/rules/custom-rules-model.ts; the card's customRule says which and why). */
  via?: "call" | "ai-client" | "primary-bot" | "auto-review" | "reach-me";
  bot?: string;
  /** "reach-me" (2026-10-26): answered from the person's own "Me joindre"
   * channel (sms, teams, telegram) with the card's reply code. */
  channel?: string;
};

export interface WireAccessCard {
  /** `routine_delegation` (slice 6): an organization routine the server
   * paused, its person out or without `run` (`engine` is then ""). Since
   * 2026-10-08 never for lack of a delegation; an older card with a
   * delegation reason renders nothing. */
  reason: "engine_missing" | "no_access" | "key_refused" | "routine_delegation" | "sign_in";
  /** The engine's display name, e.g. Claude. */
  engine: string;
  botId: string;
  ownerPrincipalId: string;
  detail?: string;
  /** Slice 4: where a person sets their model keys (Perspicax console),
   * on a no_access card of an organization server. */
  keysUrl?: string;
  /** 2026-10-01, no_access: whose credentials the turn needed (the person
   * who spoke, or the bot's owner for its routines), and why none served. */
  payer?: "speaker" | "owner";
  payerPrincipalId?: string;
  /** `owner_model_offline` (#1137): the owner pays and the bot runs on the
   * local model of the owner's computer, which is not connected now.
   * `sign_in_expired` (#1533): the payer's own subscription sign-in was
   * refused and could not be refreshed: they reconnect it.
   * `out_of_credit` (#4233): the engine's account is out of credit and a
   * backup runs meanwhile (`meanwhile`): credit is added with the provider. */
  cause?: "payer_disabled" | "no_credentials" | "server_engine_not_allowed" | "owner_model_offline" | "sign_in_expired" | "out_of_credit";
  /** The bot's routine: it runs on its owner's credentials only. */
  routine?: true;
  /** #1137: the bot's name, when the card was written. */
  botName?: string;
  /** #1137: the owner pays for this bot's replies (shared/turn-payer.ts); the
   * card is then also for the person who wrote (`speakerPrincipalId`). */
  ownerPays?: true;
  speakerPrincipalId?: string;
  /** #1137: the owner's display name, on an `owner_model_offline` card. */
  ownerName?: string;
  /** #1137: replies are paid by the person who writes, and the bot is not
   * theirs: the card offers to choose a model they can pay for. */
  speakerPays?: true;
  /** #1545, `sign_in`: the engine or account a bot asks the person to sign
   * in to (sagax_settings models.engineSignIn); the person signs in from
   * Settings > Models, the bot never sees it. */
  instanceId?: string;
  /** The engine takes a personal subscription sign-in (Claude, Codex):
   * the card offers Settings > Organization > My engines. */
  subscriptionSignIn?: true;
  /** Slice 6, routine_delegation: who the routine runs as, which routine,
   * and why it is paused. */
  runAsPrincipalId?: string;
  /** The person's display name when the card was written. */
  runAsName?: string;
  routineId?: string;
  routineName?: string;
  suspendReason?: "delegation_missing" | "delegation_ended" | "delegation_revoked" | "person_out" | "no_right";
  /** #4233: a keyed fix card (`engine-sign-in:<instance id>`, the engine in
   * `instanceId`): one per person and engine, raised when a backup runs in
   * the engine's place, closed when the engine works again. */
  key?: string;
  /** #4233: the backup engine's display name that runs meanwhile. */
  meanwhile?: string;
  /** #4233: a server engine's card goes to the organization's
   * administrators, who reconnect it: they are its audience. */
  audiencePrincipalIds?: string[];
}

/** One transcript line. Serialized as stored — the durable delivery
 * identity (roomRequest) rides the wire unchanged. */
/** WireMessage.voiceCall: a person's words said on a voice call. */
export interface VoiceCallMark {
  callId: string;
  /** the person cut the bot's previous answer to say this */
  interrupted?: boolean;
  /** the call's language when one is set */
  language?: string;
  /** one spoken utterance (idempotency across retries and the steer queue) */
  utteranceId?: string;
  /** on a barge-in: what the person actually heard of the cut answer */
  heard?: string;
  /** on a barge-in: what they did not hear (kept for the transcript) */
  unheard?: string;
  /** these words complete the previous utterance, which was cut short */
  continues?: boolean;
  /** full-duplex: replace the in-flight turn, never steer or queue */
  duplex?: boolean;
  /** STT partial sent before end-of-speech. Must not become a parallel task. */
  speculative?: boolean;
  /** The page's stages of this turn in ms (end of speech, speech to text,
   * send), for the Events lens (server/voice/voice-timing.ts). Diagnostics only:
   * the server never stores it on the message. */
  timing?: { endpointMs?: number; sttMs?: number; dispatchMs?: number };
}

/** The header a client sends with a routine switched on or off while a
 * conversation is open: that conversation's thread id, where the server
 * writes its "Disabled · 1 routine" line (server/routines/routine-chat-events.ts). */
export const ROUTINE_CONVERSATION_HEADER = "x-sagax-conversation";

/** WireMessage.routineToggle: a routine change this turn made, as one quiet
 * line in the conversation. `enabled`/`disabled` group every routine a turn
 * turned on or off into one count line ("Disabled · 5 routines"). `created`/
 * `updated`/`deleted` (2026-10-21) are a bot touching a routine's
 * definition: one named line each ("Updated routine · <name>"), the name never
 * a UUID (shared/human-id.ts). */
export interface RoutineToggleEvent {
  action: "enabled" | "disabled" | "created" | "updated" | "deleted";
  /** The user message that started the turn (the line groups by it); the
   * thread's first message id, or "", when no person spoke first. */
  turnKey: string;
  /** In the order they changed; the name as it was then. The created/updated/
   * deleted lines carry exactly one routine. */
  routines: Array<{ id: string; name: string; botId?: string; groupId?: string; runAs?: string }>;
}

/** A bot⇄bot chip's link to the channel. 2026-10-21 (parité 1C): which way
 * the message went (`sent` on the sender's note, `received` on the
 * recipient's) and, on the sender's note, the words it sent, cut short, so a
 * preview reads "Messaged @X: text". Older notes carry neither: clients read
 * a missing direction as sent unless the note says "Message from". */
export interface Comm {
  groupId: string;
  threadId?: string;
  withBotId: string;
  withName: string;
  withColor: string;
  gone?: boolean;
  direction?: "sent" | "received";
  text?: string;
}

/** The longest preview a sender's note keeps of what it sent (Comm.text).
 * The channel holds the whole message. (main #912, ported from the removed
 * server/comms-visibility.ts onto the runtime's notes.) */
export const COMM_PREVIEW_MAX = 280;

/** One line of what a bot sent, cut short for a note's preview, by code
 * point so an emoji is never cut in half. */
export function commPreview(message: string): string {
  const line = message.replace(/\s+/g, " ").trim();
  const points = Array.from(line);
  return points.length > COMM_PREVIEW_MAX ? `${points.slice(0, COMM_PREVIEW_MAX - 1).join("").trimEnd()}…` : line;
}

export interface WireMessage extends WaitLineField {
  roomRequest?: { id: string; phase: "request" | "result" };
  /** A bot's own progress line that summarises what its teammates answered
   * (server/runtime-coordinator.ts peerReport), shown to the person in chat.
   * It echoes the room results the requester is already handed, so it is never
   * fed back to the engine as conversation context: a second copy of a result
   * the durable return path offers once (#4842, #4861, #4862). */
  teamReport?: boolean;
  id: string;
  role: "bot" | "user";
  kind: "text" | "options" | "activity" | "screen" | "video" | "secret" | "productKey" | "signin" | "routine.run" | "goal.run" | "digest" | "compaction" | "access" | "nudge" | "call" | "widget" | "app" | "routines" | "roster";
  text?: string;
  /** #4507: a bot's `text` with its record links
   * (`[#481516](sagax://record/<product>/<kind>/<id>)`), for a client that
   * draws them (shared/record-cards.ts recordTextOf). `text` never holds a
   * record address: every other client and surface reads it as plain words. */
  recordText?: string;
  /** #4638: the state of each ```x-post draft this message holds, by draft key
   * (server/index-leaves/xPostCard.ts). */
  xPosts?: Record<string, XPostRequest>;
  /** kind "routines" (2026-10-15): one compact line in the conversation
   * saying this turn turned routines on or off (server/routines/routine-chat-events.ts).
   * Each viewer receives only the routines they can see; `text` is the
   * fallback line ("Disabled 5 routines") for clients that do not know the
   * kind, recounted for that viewer. */
  routineToggle?: RoutineToggleEvent;
  /** An accepted nudge. The app draws one line from these names: first
   * person for the sender, the sender's name for everyone else. `groupId`
   * marks a line in that group chat. A direct nudge has no groupId. A
   * refusal does not write this. */
  nudge?: { fromId: string; fromName: string; toId: string; toName: string; groupId?: string };
  /** kind "roster" (#1480): one neutral line in a group chat about its
   * people, drawn centred, never a bubble. `left`: that person left the
   * group (server/groups/group-leave.ts). `text` is the fallback line for clients
   * that do not know the kind. */
  roster?: { event: "left"; personId: string; name: string };
  /** kind "access" (organization server, slice 3): a turn that could not run
   * for lack of engine access. Never provider text, except `detail` on
   * key_refused (redacted, at most 200 characters), which only the bot's
   * owner and the organization's admins receive. */
  access?: WireAccessCard;
  digest?: TurnDigest;
  compaction?: {
    summary: string;
    firstKeptId: string;
    foldedThroughId: string;
    tokensBefore: number;
    by: "person" | "harness";
  };
  /** Durable provider output stored by the harness; renderers receive only
   * the allowlisted /api/attachments URL. `file` entries are documents, audio
   * and video a bot attached with attach_file; they are opened through the
   * message-scoped file route, never by path. */
  attachments?: Array<
    | {
        kind: "image";
        path: string;
        mime: string;
        name?: string;
        /** #2121: reaction meme / GIF metadata (attribution required by the provider). */
        meme?: {
          provider: "giphy" | "tenor" | "imgflip" | "upload";
          attribution: string;
          caption?: string;
          sourceId?: string;
        };
      }
    | { kind: "file"; path: string; mime: string; name: string }
    | { kind: "audio"; path: string; mime: string; durationMs?: number }
  >;
  card?: OptionCardData;
  /** A /feedback question, card or status (#2618, #3299): which step of
   * which report it belongs to, so the next answer knows what it answers. */
  feedback?: { step: import("./feedback.ts").FeedbackStep; reportId: string };
  /** widget rows (kind "widget"): a bot-authored UI tree (shared/widget.ts).
   * `text` is always its readable fallback, for clients that do not know
   * the kind. */
  widget?: WidgetPayload;
  /** app rows (kind "app"): a bot-authored live HTML surface (shared/app.ts),
   * drawn in the sandboxed app frame and replaced in place by update_html.
   * `text` is always its readable fallback, for clients that do not know
   * the kind. */
  app?: AppPayload;
  secret?: SecretRequestCardData;
  /** signin rows: the bot asked the person to sign in to a site themselves. */
  signIn?: SignInRequestCardData;
  /** One idempotently updated status card for a routine run. */
  routineRun?: RoutineRunCardData;
  /** #2694: the items of a background brief, each with the person's
   * feedback, so the chat rates each point where it was said. `text` stays
   * the readable fallback. */
  briefItems?: Array<{ id: string; text: string; feedback?: "up" | "down" | "less" | "never" }>;
  /** 2026-11-05: what a bot's finished turn elsewhere (a hand-off, a
   * routine run, a thread another bot opened) left for the person, carried
   * into their own conversation with that bot (shared/person-attention.ts).
   * On a routine.run row it rides beside the report. `text` is the fallback. */
  attention?: PersonAttentionCard;
  /** #4238: what a turn the person did not start (a teammate's request)
   * concluded for them: on the request's "Asked by" receipt, on the one
   * synthesized line in their conversation (`line`), and on the bot's last
   * row of the exchange (shared/peer-outcome.ts). */
  peerOutcome?: PeerOutcome;
  /** #3461: what the person wrote to a team bot in a thread this bot opened
   * (shared/team-work.ts), one quiet row in their conversation with this
   * bot; the bot reads it at its next turn. On a text row; `text` is the
   * fallback. */
  teamNote?: TeamNote;
  /** #3480: the line written when a bot's quiet mode went off: how many
   * runs it kept out of the chat and how many had problems
   * (shared/quiet-mode.ts). On a text row; `text` is the fallback. */
  quietSummary?: { runs: number; problems: number };
  /** #2109 (2026-11-05): GitHub sign-in by link and pairing code, posted by
   * connect_github in the bot's chat and patched to connected in place
   * (shared/github-connect-card.ts). On a text row; `text` is the fallback. */
  githubConnect?: GithubConnectCard;
  /** 2026-11-05: a bot's answer in a routine run's task after the run had
   * ended (a teammate's result resumed it), mirrored here: the source id. */
  lateRunReplyOf?: string;
  /** #3515: the run contract's failed or partial status line this bot row
   * ended on, kept as data when the line left its text (the store never
   * keeps a run marker): the relay builds its failure card from it, and the
   * thread API says it in the reader's language. The app draws nothing from
   * it: the card in the person's conversation tells it. */
  runStatus?: RunStatusNote;
  /** #4051: this bot row ended with the run contract's nothing-to-report
   * line, kept as data when the line left its text (as `runStatus`): a run's
   * late answer is read as the bot wrote it. The app draws nothing from it. */
  runQuiet?: true;
  /** #2901 (2026-11-08): a line copied into the bot's chat from a background
   * conversation (MCP send_prompt, routine run, proactive wake, teammate
   * work). The chat shows a discreet provenance label; nothing stays hidden. */
  relayVia?: RelayVia;
  /** #2901: the background message this row mirrors (dedupe key). */
  relayOf?: string;
  /** #2915: a background turn that ended with nothing to copy: one trace
   * line says so (failed, stopped, or finished without a reply). */
  relayTrace?: RelayTrace;
  /** #2915: what the MCP client or the teammate asked, shown in the label. */
  relayAsk?: RelayAsk;
  /** #2915: the further background messages folded into this row (a burst
   * of replies is one row, capped). */
  relayGroup?: string[];
  /** Terminal receipt for a bounded multi-bot channel goal. */
  goalRun?: GroupGoalRunCardData;
  /** #4100: listening to a conversation, the one row of a session in the
   * person's conversation with the bot, patched in place as lines arrive
   * and when it ends (shared/listening.ts). On a text row; `text` is the
   * fallback ("Listening to a conversation", "Listened 24 min, 3 speakers"). */
  listening?: import("./listening.ts").ListeningCard;
  /** call rows (kind "call"): the finished Live call this row records. The
   * row's text is only the fallback line for clients that do not know the
   * kind. */
  call?: LiveCallRecord;
  /** activity messages: tool name + outcome. */
  tool?: {
    name: string; ok?: boolean; spoken?: string; setup?: boolean; terminal?: boolean; summary?: string; input?: string; output?: string;
    /** how long the call ran, set when it settles (the step row's duration) */
    durationMs?: number;
    /** 2026-10-29: the step this call is, for the working line ("Reading
     * your email", "Running scrape.py"), the same whatever the engine
     * (shared/working-step.ts). Set when the call starts. */
    step?: WorkingStep;
    /** The product this tool serves, as the connector or the server
     * declared it at run time (a Perspicax API's display name or title);
     * the step row names it. Absent: the row reads a generic name from the
     * tool id. */
    product?: string;
    /** The id the tool's name starts with for that product (`acme_desk`
     * in `acme_desk_ticket_get`), declared with it. */
    productId?: string;
    /** error rows: the installed Claude Code is too old for the model, and
     * the UI can offer to update it in place. */
    claudeUpdate?: boolean;
    /** error rows: the place this turn could not use (shared/place-view.ts). */
    place?: PlaceRow;
    /** error rows: epoch ms when the usage limit that stopped this turn resets, when the engine said. */
    limitResetsAt?: number;
    /** A failed step on one of the person's MCP servers: which server and
     * why, said in the reader's language (shared/mcp-failure.ts). */
    mcpProblem?: import("./mcp-failure.ts").McpStepProblem;
    /** Provider item identity, scoped to the owning turn. */
    itemId?: string;
    /** A failed one-way send's row: the runtime id of the notice it reports.
     * A "Sent to <teammate>" receipt: the request it opened, which the
     * teammate's result names as its roomRequest id. */
    handoffId?: string;
    /** Whether the harness captured the full redacted result. Private
     * server-local spill paths are not exposed to clients. */
    fullResult?: boolean;
    /** Files the call wrote, as the tool named them (see thread-files.ts). */
    files?: string[];
    /** A call a sub-agent made: the item id of the call that started it. */
    parentItemId?: string;
    /** A ConnectWise call's result as an in-chat widget (shared/cw-widgets). */
    widget?: CwWidget;
    /** 2026-10-16: the person's custom rule that approved or refused this
     * call with no card (the rule notice, with a link to edit it). */
    ruleNotice?: CustomRuleNotice;
    /** 2026-10-28: the call's permission ask was answered with no card
     * (Full access, an Always allow, a saved rule, a read Sagax trusts):
     * what answered it, shown only in the row's details, never on the line.
     * `source` is the decision log's source (auto-approve.ts). */
    autoApproval?: { source: string; rule?: string };
    /** 2026-11-05 (visible roles): the Perspicax role this call ran under
     * (shared/perspicax-roles.ts); "" slug is "Moi". Absent: not a
     * Perspicax call, or one from before roles were shown. */
    role?: ToolRole;
    /** 2026-11-05: a role fact shown as a banner row: a lapsed role that
     * stopped a call, a refused write (stop) or a read refused with no
     * fallback, with the CW permission it needs. */
    roleNotice?: RoleNotice;
    /** 2026-10-18: the bot left an engine the organization no longer
     * offers and now runs on Auto (shared/offered-engines.ts). */
    engineMove?: OrgEngineMove;
    /** 2026-10-19: a usage limit sent the turn to another engine, or it
     * came back (shared/limit-failover.ts); drawn in the reader's language. */
    limitFailover?: LimitFailoverLine;
    /** 2026-10-21 (review of #943): a request ran on another engine that
     * had the connector it needed; drawn in the reader's language. The
     * switch is retired (#3356): only lines already stored carry it. */
    connectorSwitch?: { engine: string; connector: string };
    /** #1372: a 1:1 goal's status (server/solo-goal.ts); drawn in the
     * reader's language. */
    soloGoal?: SoloGoalLine;
    /** #3400: a learning decided in the bot's Knowledge tab, or the daily
     * reminder of the learnings that wait (shared/learned-skill-line.ts);
     * drawn in the reader's language. */
    learnedSkill?: LearnedSkillLine;
    /** #1329: a "do not finish until" check (server/finish-until.ts):
     * relaunch x/N, met, blocked, bound reached or stopped; drawn in the
     * reader's language. */
    finishUntil?: FinishUntilLine;
    /** #3296: the live state of the "server environment is starting" row
     * (shared/sandbox-wake.ts): what is waited for, since when, and its end. */
    sandboxWake?: SandboxWakeLine;
    /** #6019: a turn waiting on, or failing on, a person's computer
     * (shared/machine-turn-line.ts); drawn in the reader's language. */
    machineTurn?: import("./machine-turn-line.ts").MachineTurnLine;
    /** #4901: a Heavy run, the Team of Experts's agents and the Leader's
     * steps (shared/heavy-team.ts), patched in place while it runs. */
    team?: import("./heavy-team.ts").HeavyTeamLine;
  };
  /** A bot line a "post" webhook wrote: whoever called the webhook chose
   * its words. On a Cloud home a conversation holding one is someone else's
   * for lending and memory (server/cloud-lending.ts reportsFromOthers). */
  webhookPost?: boolean;
  /** #4236: a bot row of a phone call (a hand-over, a handed bot's call
   * summary) whose text, after its first line and a blank line, is the
   * caller's words. Every client shows `text` as is; the model reads those
   * words inside the untrusted markers (server/bots/bot-inbound-telephony.ts
   * callRowContext). */
  callerData?: boolean;
  /** user messages sent INTO a running turn (capabilities.queueing). */
  steered?: boolean;
  /** user messages a peer bot handed to this thread's RUNNING turn through
   * the non-interrupting aside lane: peer context folded in mid-turn, never
   * a new request. The text is stored enveloped exactly as injected, so any
   * later reader sees the sender and the not-steering framing. */
  aside?: boolean;
  /** A user-role message that arrived through the server's HTTP API
   * ("api"), a request a person spoke on a Live call ("call"), or a text
   * the person sent their bot from their own verified number ("sms",
   * server/sms-conversation.ts). */
  via?: "api" | "call" | "sms";
  /** The Live call a "call" line was spoken on (LiveCallState.callId). Set
   * only on user messages with `via: "call"`; a turn's own messages point
   * at their request through `requestMessageId` instead. */
  callId?: string;
  /** A user line an external interface relayed through the guarded send
   * route (the Slack worker, for someone else, as this computer): nobody
   * typed it in one of this workspace's clients. A Live call never reads it
   * back as what the caller typed. */
  relayed?: boolean;
  /** Which person sent this user message, when the workspace has more than
   * one. The server authenticates per person but used to attribute every
   * user turn to the single profile name, so on a shared or paired instance
   * every human collapsed into whoever Settings named — bots addressed the
   * wrong person and remembered work under their name. Absent for the
   * desktop owner's own sends and for every message written before this
   * existed; both still read as the profile name. */
  sender?: ResolvedSender;
  /** Provider turn that produced this message. */
  turnId?: string;
  /** What the turn that wrote this bot reply ran on. Absent on replies from
   * before it was recorded, and on room replies that ran on the bot's model;
   * no effort means the engine default. `requested` (#1154): the pick the
   * turn left because the person paying could not run it. */
  turnRun?: { instanceId: string; model: string; effort?: EffortLevel; requested?: { instanceId: string; model: string } };
  /** Server-proven originating user message, including supported harness
   * continuations. Absent means external clients must not infer ownership. */
  requestMessageId?: string;
  /** Provider completion outcome, independent of whether it emitted text. */
  turnSucceeded?: boolean;
  /** A dropped worker, or a person or bot removed during the turn.
   * This is not an approval. */
  status?: "failed";
  /** An exact request was stopped; a restart must not revive an old result. */
  requestCancelled?: boolean;
  /** Set before execution and cleared only after the request's verified
   * final turn and dependencies settle. A restart never clears it. */
  requestPending?: boolean;
  /** The last assistant text item from a settled provider turn. */
  turnTerminal?: boolean;
  /** Set on the reply of a request whose computer steps were saved (`learned`)
   * or that was answered from saved steps with no AI (`replayed`). Clients
   * that do not know it ignore it. */
  savedSteps?: SavedStepsMark;
  /** On a conversational bot's user line: the picker label of the quick model
   * its reply ran on. Cleared when a saved-steps replay answers instead. */
  quickModel?: string;
  /** screen and video messages: the person's message of that turn asked
   * for this view (shared/requested-views.ts). A client draws a screen or a
   * video row only with it; rows from before 2026-10-20 have none. */
  requested?: boolean;
  /** screen messages: a frame of the bot's computer (base64 image) */
  png?: string;
  mime?: string;
  /** Inline live or recorded video (shared/video-widget.ts). */
  video?: WireVideoWidget;
  at: number;
  /** the message this one follows; null = thread root. */
  parentId?: string | null;
  /** Optional flat reply reference for an inline quote. */
  replyToId?: string;
  /** A widget press the device performed itself (open_page, open_routine,
   * open_run): recorded so the bot knows it is done; it started no turn. */
  deviceAction?: { type: string };
  /** Stable client identity for at-most-once chat POST retries. */
  sendId?: string;
  /** Per-send channel behavior. Absent is legacy quick chat. */
  channelMode?: "chat" | "goal";
  /** A user message said on a voice call (src/components/voice-mode/LiveCall.tsx):
   * which call, whether the person cut the bot's previous answer to say it,
   * and the call's language when one is set. The turn it starts gets the
   * hidden phone-call instruction (server/voice/voice-call-prompt.ts). */
  voiceCall?: VoiceCallMark;
  /** group threads: which member said this (sender attribution). */
  from?: { botId: string; name: string; color: string };
  /** Set on a room message a bot pushed in with post_to_room. */
  peerPost?: { unattended?: boolean };
  /** A room reply whose speaker the decision model picked (an Auto room),
   * with how sure it was. Absent on every other message; clients that do
   * not know it ignore it. */
  routedBy?: { provider: "jev"; probability: number };
  /** Set on the user-role line another bot delivered into this bot's own
   * conversation (coordinate_bots, start_thread). `incident`: the line is
   * Sagax's Team incidents report about that bot's broken run in
   * `threadId` (server/peers/incidents.ts), not its words; `notified`: that
   * failure already buzzed the person (a run that could not start, a
   * failed routine). */
  peerAsk?: { botId: string; name: string; unattended?: boolean; incident?: { threadId: string; notified?: boolean } };
  /** #291: a user-role line a person's AI client sent through the agent API
   * (send_prompt, sagax_send) into this bot's chat: not the person typing.
   * The chat folds it with the bot's answer into one exchange chip. */
  aiClient?: true;
  /** #2808: a teammate's coordinate_bots reply relayed into the requester's
   * chat as it is: who wrote it, shown above the bubble. */
  relayedFrom?: { botId: string; name: string; color?: string };
  /** Auto: the model this delivered work ran on, and why (the delegation
   * card and the worker's activity row). Clients that do not know it ignore it. */
  autoModel?: AutoModelRecord;
  /** Emoji reactions, one entry per emoji with who put it there
   * (shared/reactions.ts). Older stores may still hold `{ emoji, by }`
   * entries; read them through normalizeReactions. */
  reactions?: MessageReaction[];
  /** comm chips: "Messaged @X", linking to the bot-bot channel. */
  /** `gone` is stamped at read time when the channel thread no longer exists. */
  comm?: Comm;
  /** thread chips: "Opened thread #Title on @X". */
  /** `gone` is stamped at read time when the target thread no longer exists. */
  threadRef?: { botId: string; threadId: string; title: string; gone?: boolean };
  /** A send_to_bot receipt in the sender's conversation (#3246): « Sent to
   * <Bot> » with the state of the recipient's thread. */
  sendReceipt?: SendReceipt;
  /** A teammate parked on a question for the person (server park/remind,
   * 2026-10-19): the whole question, answered from the card in place (the
   * answer is a person's message into `threadId`, the waiting work). */
  inputRequest?: { botId: string; threadId: string; botName: string; title?: string; question: string; reminder?: boolean;
    /** The person's own answer reached the waiting work. */
    answered?: boolean;
    /** Closed without the person's answer (0.8.46): it expired, or with
     * `defaulted` the requester's declared default answer was used. */
    expired?: boolean; defaulted?: boolean;
    /** #3471: the person skipped it (`expired` is set too, so it reads
     * closed everywhere): the waiting work was told there is no answer. */
    skipped?: boolean };
  /** A bot's page proposal (shared/published-pages.ts): the card the person
   * reviews and publishes it from. `text` is the fallback line. */
  pagePublish?: { pageId: string; version: number; title: string };
  /** A saved artifact in this conversation (save_artifact / update_artifact):
   * one card per artifact id; later updates patch title and rev in place. */
  artifactCard?: { artifactId: string; title: string; rev: number };
  /** An outward action that costs money or reaches a real person, on its
   * approval card (parité the reference design V4, 59, 83): a phone call
   * (server/outbound/outbound-calls.ts) or a purchase (server/vault/credential-vault.ts).
   * `text` is the fallback line. */
  outbound?: OutboundCard;
  /** A published Data result, linked to its bot's main viewer. */
  dataResult?: { botId: string; cardId: string; title: string; kind: "table" | "chart" | "text"; sql?: string };
  /** user messages: the Data result, or the page (`page`, 2026-10-28: the
   * app draws it as a chip over the words), the person was viewing when they sent
   * this (shared/data-context.ts). Its own field, so `text` stays exactly
   * what they typed; the server puts the hint in front of the text it
   * sends the model for this turn and for every retry of it. A selected
   * passage of the page (#4099) is drawn as a quote under the chip; a new
   * outcome (#4098) draws nothing more than the words. */
  dataContext?: DataContext;
  /** user messages waiting in the steer-queue while the bot is mid-turn. */
  queued?: boolean;
  /** A parallel task this line belongs to (shared/parallel-tasks.ts): the
   * person's request, its live card, or its result. */
  parallelTask?: ParallelTaskRef;
  /** steer-queue entry this drained user line came from. */
  queueId?: string;
  /** In-chat terminal opened on a shell-capable resource. */
  terminalEmbed?: TerminalEmbed;
  /** A Tailcat remote-support session. The tunnel address is never on this object. */
  remoteSession?: RemoteSessionView;
  /** A live usage card (shared/resource-usage.ts), shown only when asked. Labels only. */
  resourceUsage?: ResourceUsageView;
  /** "Connect Microsoft Teams" (shared/connector-setup.ts): a sign-in page on
   * grok.com or claude.ai, opened by the person. The row's text is its fallback. */
  connectorSetup?: ConnectorSetupView;
}

const threadStamp = (task: { updatedAt?: number; createdAt?: number }): number =>
  typeof task.updatedAt === "number" && Number.isFinite(task.updatedAt) ? task.updatedAt
    : typeof task.createdAt === "number" && Number.isFinite(task.createdAt) ? task.createdAt : 0;

/** Pin, then newest update. Equal stamps keep the caller's order. */
export function orderedThreadList<T extends { pinned?: boolean; updatedAt?: number; createdAt?: number }>(tasks: readonly T[]): T[] {
  return tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => {
      const pin = Number(b.task.pinned === true) - Number(a.task.pinned === true);
      if (pin) return pin;
      const recency = threadStamp(b.task) - threadStamp(a.task);
      if (recency) return recency;
      return a.index - b.index;
    })
    .map((entry) => entry.task);
}

/** 0 is the "until new activity" sentinel. The event stream never drops an expired snooze, so check the clock too. */
export const isSnoozed = (task: Pick<WireTask, "snoozedUntil">, now = Date.now()): boolean =>
  task.snoozedUntil !== undefined && (task.snoozedUntil === 0 || task.snoozedUntil > now);

type OpenThreadCandidate = Pick<WireTask, "routineRunId" | "archivedAt" | "closedBy" | "openedBy" | "snoozedUntil" | "pinned" | "updatedAt" | "createdAt">;

/** The top row of the bot's thread list, so deleting the open thread never pulls a hidden one into view. */
export function nextOpenThread<T extends OpenThreadCandidate>(tasks: readonly T[], now = Date.now()): T | undefined {
  const own = tasks.filter((task) => !task.routineRunId);
  const open = own.filter((task) => task.archivedAt === undefined);
  const listed = open.filter((task) => task.pinned === true || !(task.closedBy || task.openedBy || isSnoozed(task, now)));
  return [listed, open, own].map((candidates) => orderedThreadList(candidates)[0]).find((task) => task !== undefined);
}

export interface OptionCardData extends WaitCardField {
  /** Server-linked view of a teammate's card in the human initiating chat.
   * Answers resolve to this original message before any permission checks. */
  approvalOrigin?: { threadId: string; messageId: string; requestId: string; allowKey?: string;
    /** #4451: an organization admin's view (server/approvals/admin-approval-views.ts). */
    admin?: true };
  /** Original card's durable backlink. Its copy is never another decision. */
  approvalDestination?: { threadId: string; messageId: string };
  /** calls: one per outbound call the card covers, in subtitle order. Absent
   * on cards from older computers. */
  outboundRequest?: { tool: string; app: string | null; calls?: Array<{ app: string | null; label: string }> };
  teamMemoryRequest?: { section: string; entryId: string; kind: string };
  /** 2026-11-05 (visible roles): an "Agit comme" card at a role transition,
   * answered through POST /api/threads/:id/role-transition (never typed). */
  roleTransition?: RoleTransitionCard;
  /** 2026-10-30: a proactive proposal (server/proactive/proactive-wake.ts): the bot
   * offers to handle an event; the person's click answers it through
   * POST /api/bots/:id/proactive/:id (options[0] accepts, options[1]
   * declines), never as a typed message. */
  proactiveProposal?: { id: string };
  /** #3431: a choice card (propose_proactive): the watch domain it turns on
   * with its yes, and each watch for the folded details (its label,
   * cadence in words, whether the yes turns it on, the tools it reads
   * with). Labels on screen; ids answer the route. */
  proactiveChoice?: {
    domain: string;
    label: string;
    botName: string;
    watches: Array<{ id: string; label: string; cadence: string; on: boolean; tools: string[] }>;
  };
  /** #2694: the person's feedback on this proactive card. */
  feedback?: "up" | "down" | "less" | "never";
  title: string;
  subtitle: string;
  options: string[];
  /** Distinguishes a provider question from an approval after its live run ends. */
  requestType?: "permission" | "question";
  answered?: string;
  /** What was actually answered, when the answer is words rather than a
   * verdict. */
  answeredText?: string;
  /** #4438: what the server did at once with the answer (a fix card's
   * choice: the routine paused, a check started), the one line the
   * answered card shows. No model turn ran for it. */
  answerNote?: string;
  dismissed?: boolean;
  /** #3471: the person skipped it without an answer (`answered` reads
   * "skipped", so every reader of `answered` sees it settled). Not a
   * refusal: the waiting bot was told there is no answer and nothing ran. */
  skipped?: boolean;
  /** Who settled the card, when a person or service answered it. */
  answeredBy?: CardAnswerer;
  /** Present when this card is a live provider ask (approval/question). */
  requestId?: string;
  /** permission cards: the tool being requested. */
  tool?: string;
  /** why this card is waiting: guard, mode, sandbox or delivery error. */
  held?: string;
  /** Terminal: this proposal went stale while open (revision mismatch or
   * a superseding request). Nothing can answer it; a fresh proposal is
   * needed, and clients must not offer its options. */
  expired?: boolean;
  /** Catalog key for held when it is one of the fixed notes. */
  heldCode?: string;
  /** A permission card in plain words, made by shared/approval-describe.ts
   * (the same generator writes the push): "Allow Nova to run a
   * command?" and one line under it. Clients without a catalog show these. */
  plain?: {
    title: string;
    line: string;
    risk?: "read" | "write" | "destructive" | "execute";
    /** The verb phrase after "wants to", in `locale` (phones word their
     * own heading with it when it is in their reader's language). */
    action?: string;
    /** The language these words are in: the answering person's (#1089). */
    locale?: string;
  };
  /** The engine's own `<server>__<tool>` name when `tool` is a kind (ACP
   * "other") or a bare name. */
  mcpTool?: string;
  /** When nobody answers by then, the server declines it and marks it
   * expired (an AI client's hidden conversation, server/index.ts). */
  expiresAt?: number;
  /** the narrow grant "always allow" remembers for a harness-native card. */
  allowKey?: string;
  /** 2026-10-14 (bot owner permissions): the rule "Always allow" or
   * "Always deny" would save for the bot's owner: the tool, its target
   * read from the arguments, the destructive kind and plain words. */
  ownerRule?: {
    tool: string; scope: Record<string, string>; destructive?: "delete" | "bulk" | "external-message"; description: string;
    /** 2026-10-19 ("Toujours permettre" on every card): the card's
     * situation the rule also answers (server/approvals/owner-approval.ts `from`):
     * an admin's card, a held card, a turn that is not the person's own. */
    from?: "admin" | "hold" | "origin";
  };
  /** 2026-10-26 (#1065): the second choice of "Toujours permettre", every
   * file of the folder of the one this card reads (and its subfolders).
   * An ordinary card names the file's folder. An admin card names one
   * agent root for a read (`from: "admin"`). */
  ownerRuleFolder?: { tool: string; scope: Record<string, string>; destructive?: "delete" | "bulk" | "external-message"; description: string; /** the folder rule covers changing files (write, delete), not only reading */ writes?: boolean; /** set when this folder rule answers an admin card */ from?: "admin" | "hold" | "origin" };
  /** 2026-10-28: the person's own "Ask first" rule that kept this card
   * (whatever the approval level), in its own words, so the waiting line
   * names it. An organization's or a custom rule rides `customRule`. */
  heldRule?: { description: string };
  /** The owner's rule saved when answering this card. */
  ruleSaved?: { id: string; behavior: "allow" | "ask" | "deny"; description: string };
  /** the Allow rule (an allowKey) the person saved when answering this card:
   * the pill reads Always allowed and the card shows the rule + Edit rule. */
  alwaysAllowed?: string;
  /** the provider can remember an allow for the rest of its session. */
  allowSession?: boolean;
  /** A permission ask's full arguments as redacted JSON, shown only in
   * the card's collapsed technical details. */
  toolInput?: string;
  /** MCP tool annotations, when the provider passes them on, and the
   * product the server declared for the tool (its name, and the id its
   * tool names start with). */
  toolHints?: { readOnly?: boolean; destructive?: boolean; product?: string; productId?: string };
  /** Exact native command offered for an owner/admin to remember. */
  commandAllowlist?: CommandAllowlistCandidate;
  /** Local actions never share remembered grants with cloud/tool approvals. */
  approvalScope?: "local-computer";
  /** Organization server (slice 3): a command on the server asked by a bot
   * whose owner is not an organization admin. Only an admin answers it; the
   * owner sees it waiting for an admin. Never remembered. */
  adminApproval?: boolean;
  /** 2026-10-19: a server-level card of a bot whose owner holds
   * host.commands, answered by that owner by hand; the right is checked
   * again when the card is answered. */
  serverCommandHolder?: boolean;
  /** 2026-10-27 (#1098): the call runs in the bot owner's own isolated
   * environment (their sandbox: their cloud computer, their Local VM),
   * mounted for this turn. Its standing grants (session allow, saved
   * command, Always allow) are the person's own, whatever the
   * organization's "Toujours permettre" switch says. */
  ownSandbox?: boolean;
  /** 2026-10-19 (PR 3): the person whose own destination (cloud computer,
   * Local VM, own computer) this call acts on, when that is not the bot's
   * owner: the speaker in their own conversation with a shared bot. They
   * answer it, never an admin and never the bot's owner. */
  destinationAnswerer?: string;
  /** The organization admins who can answer an adminApproval card (at most
   * five names), so the member's waiting line can say who. */
  adminNames?: string[];
  /** #4449: why an adminApproval card waits for an admin
   * (server/engines/engine-access.ts MEMBER_ADMIN_REASONS), so the waiting
   * line says the true reason. Absent: the generic line. */
  adminReason?: string;
  /** The bot's change applied without a person (a change to the bot itself,
   * or Full access): clients show a one-line receipt with Undo instead of
   * the approval box. */
  autoApplied?: boolean;
  /** A person undid that change. */
  undone?: boolean;
  /** A durable chat-created routine proposal. */
  routineRequest?: RoutineRequestCardData;
  /** A durable profile-change proposal (propose_profile). */
  profileRequest?: ProfileRequestCardData;
  /** A durable default-model proposal (propose_model). */
  modelRequest?: ModelRequestCardData;
  /** A durable approval-rule proposal (propose_rule: add / change / remove). */
  ruleRequest?: RuleRequestCardData;
  teamSetupRequest?: TeamSetupRequest;
  /** A durable learned-skill proposal. */
  skillRequest?: SkillRequestCardData;
  /** A provider's structured question set. */
  questionRequest?: QuestionRequestCardData;
  /** #4205: the bot's own key for its ask_choice card: asking the same key
   * again replaces this card in place, retiring it closes it, and the answer
   * reaches the bot with the key verbatim. */
  askKey?: string;
  /** #4205: ask_choice with wait false: the card stays pending for the
   * person but holds no turn and no routine run; its answer arrives later
   * as its own turn. */
  noHold?: true;
  /** #4219: a room card addressed to one person of the room (ask_choice
   * `to`): the others see it, only this person's answer counts, and the
   * notification goes to them. */
  askTo?: AskAddressee;
  /** #4233: when the server rang this pending card's one reminder (a
   * routine's fix card still open a day later), so a restart never rings
   * it again. */
  remindedAt?: number;
  /** #4438: when the card's words were last read from what they describe:
   * raised, or replaced in place by its key. Absent: the message's `at`.
   * A card nothing re-checks says since when its facts were read. */
  factsAt?: number;
  /** Structured facts of a bot's question (ask_choice `facts`): label / value
   * rows drawn as a compact table above the card's sentence. */
  facts?: import("./ask-question.ts").AskFact[];
  /** #4579: a routine fix card answered with Run a check: the run its line
   * then reports on, until that run ends. */
  checkRunId?: string;
  /** #4438: the raw words behind a server card (a tool's own error, its
   * code), folded under Details; the card's text says it in plain words. */
  technicalDetails?: string;
  /** #4250 (S7): a keyed card a routine raised: the routine and the card's
   * kind (its key without the item id), whose answer the person's signal
   * ledger keeps, and the "Always do this for this routine" option the card
   * offers after three identical answers; a click on it keeps the answer as
   * the person's preference for the routine and kind, never in the routine's
   * instructions (#4558, server/proactive/answer-learning.ts). */
  answerLearning?: { routineId: string; kind: string; always?: { option: string; answer: string } };
  /** #4558: the card was answered by the server with the person's "always"
   * answer for this routine's question: the card says so and leads to the
   * routine's settings, where the person removes the choice. */
  standingAnswer?: { routineId: string };
  /** #2048: publish-target choice (Sagax page / artifact / Claude / …).
   * Same question card family; enables "Always use this choice". */
  pageTargetChoice?: import("./page-targets.ts").PageTargetChoiceCardData;
  /** A bot action waiting for this person's Allow. The id matches requestId.
   * The card stores no body and no query. */
  botActRequest?: { id: string };
  /** A confidential thread's write to its owner's own memory, waiting for
   * their Allow (server/threads/confidential-threads.ts). The id matches requestId. */
  confidentialMemoryRequest?: { id: string };
  /** Interactive shell on a terminal-capable resource (approval required). */
  terminalRequest?: TerminalRequestCardData;
  /** A meeting the bot asks to join as a notetaker (join_meeting): the
   * consent card, then the live meeting's state. Never auto-applied. */
  meetingRequest?: MeetingRequestCardData;
  /** One-time acceptable-use consent before a bot may place phone calls
   * for this person. Recorded per person; never auto-applied. */
  phoneCallConsent?: PhoneCallConsentCardData;
  /** A change asked from a ConnectWise widget, waiting for an Allow
   * (server/widgets/cw-widget-actions.ts). `by` is the principal who asked. */
  cwActionRequest?: { id: string; action: CwAction; by: string };
  /** 2026-10-16: the person's custom rule behind this card (an ask rule
   * held it, or an allow rule matched without covering its risk class),
   * shown as the rule notice with a link to edit it. */
  customRule?: CustomRuleNotice;
  /** "Toujours permettre ceci": the rule text this card offers to save. */
  customRuleCandidate?: CustomRuleCandidate;
  /** The custom rule the person saved from this card. */
  customRuleSaved?: { id: string; when: string };
  /** 2026-10-21 (lot A1b): the model reviewer is still judging this card.
   * The notification waits. Cleared when the verdict lands or the card stays. */
  reviewing?: boolean;
  /** An email draft waiting for its Send approval
   * (server/mail/email-draft-send.ts). Status follows the send. */
  emailSendRequest?: EmailSendRequestCard;
}

export interface SecretRequestCardData {
  /** Fixed allowlisted credential id, never a config path; CUSTOM_SECRET_TARGET: a secret the bot names, kept off Settings.
   * vaultLogin: a bot asks to use a login from the credential vault
   * (shared/credential-vault.ts); the card carries `vault` and no field. */
  target: CredentialTargetId | VaultLoginTarget | typeof CUSTOM_SECRET_TARGET | typeof PRODUCT_KEY_TARGET;
  label: string;
  description: string;
  placeholder: string;
  helpUrl: string;
  /** A custom secret's use the person agrees to: "ref", Sagax's own tools swap it once; "file", a private workspace file for a day. */
  delivery?: SecretDelivery;
  /** Why the bot needs a custom secret (shown on the card). */
  reason?: string;
  /** When a custom secret was saved behind this card (ms); never the value. */
  savedAt?: number;
  /** Local VM target key when a file secret should land in that VM's workspace. */
  vm?: string;
  requestKey: string;
  phoneOperationId?: string;
  provided?: boolean;
  dismissed?: boolean;
  /** A newer request for the same credential replaced this card; it no
   * longer offers entry and cannot be provided or dismissed. */
  superseded?: boolean;
  resumed?: boolean;
  error?: string;
  /** target vaultLogin only: what the bot asked for and what the person chose. */
  vault?: VaultRequestCardData;
  /** target perspicaxProduct only (#4185): the product the key is for and
   * why the card was raised. The card holds no form: it reads the product's
   * current one from Perspicax when it draws. `for`: the person the card
   * was raised for (the bot's owner); any other viewer sees a folded line. */
  product?: { id: string; name: string; icon?: { domain: string }; reason: ProductCardReason; for?: string };
  /** target perspicaxProduct: the last save's test, never a value. */
  result?: { ok: boolean; code?: string; status?: number; at: number };
  /** Stop ended the turn this card paused: it offers no entry, and a key
   * saved afterwards is kept but continues nothing. */
  stopped?: boolean;
}

/** A bot asked the person to sign in to a website themselves
 * (shared/sign-in-request.ts): they type the password into the page, in the
 * place the bot works. The bot never sees the password. A login kept in the
 * person's credential vault goes through request_login instead. */
export interface SignInRequestCardData {
  /** The page to open, an http(s) address. */
  url: string;
  /** Its host, the card's headline. */
  site: string;
  /** The bot's own words: why it needs the sign-in. */
  reason?: string;
  /** Where the login has to happen: the place the asking turn worked in. */
  place: Surface;
  done?: boolean;
  cancelled?: boolean;
  /** A newer request for the same site in this conversation replaced this
   * card; it no longer offers Done or Cancel. */
  superseded?: boolean;
  resumed?: boolean;
  error?: string;
  /** Stop ended the turn this card paused: it offers no Done or Cancel,
   * and an answer given afterwards is kept but continues nothing. */
  stopped?: boolean;
  /** The person answered in the conversation instead of pressing Done: it
   * offers no Done or Cancel, and the turn their line started goes on. */
  answeredInChat?: boolean;
}

/** The open sign-in request a bot's computer plea stands for, so whichever
 * panel shows the plea can settle that card. */
export interface ComputerHelpRef {
  /** The asking bot: a team computer's plea reaches every member's panel. */
  botId: string;
  threadId: string;
  messageId: string;
  site: string;
  place: Surface;
}

/** Who answers a room message nobody was @mentioned in. `auto` asks the
 * decision model (server/decider/room-routing.ts) and falls back to
 * `fallbackBotId` (else the first member) whenever it is off or unsure.
 * Readers must treat any kind they do not know as the default lead. */
export type GroupDefaultResponder =
  | { kind: "member"; botId: string }
  | { kind: "everyone" }
  | { kind: "mentions" }
  | { kind: "auto"; fallbackBotId?: string };

/** One independent conversation inside a user-created channel. */
export interface GroupTask {
  threadId: string;
  title: string;
  createdAt: number;
  pinnedCwd?: string | null;
  pinnedMessageId?: string;
  /** The person pinned this channel thread above the update-ordered list. */
  pinned?: boolean;
  /** This conversation's own turn ceiling, in whole minutes. Absent uses
   * the global group turn limit. Direct chats do not use this ceiling. */
  turnTimeoutMinutes?: number;
  /** Epoch ms of the newest message, or createdAt when the thread has none. */
  updatedAt?: number;
  /** The first message already drove a title attempt for this thread, so a
   * later one does not rename a room the person may have retitled. */
  titleFromFirstMessage?: true;
  /** When this thread was archived. Absent = unarchived. Same contract as
   * WireTask.archivedAt; a person conversation's threads use it. */
  archivedAt?: number;
  /** Same contract as WireTask.snoozedUntil: 0 = until new activity (the
   * store clears it on the next message), a future epoch ms = until then. */
  snoozedUntil?: number;
  /** The folder (`WireGroup.projects`) this thread is filed under. */
  projectId?: string;
  /** A person conversation: this thread is unread for the viewer. Drawn
   * per viewer from `unreadFor` (server/people/people-dms.ts peopleDmForViewer). */
  unread?: boolean;
  /** A person conversation: which of its two people have not read this
   * thread yet (principal ids). Server-side; a client never gets it. */
  unreadFor?: string[];
  /** A person conversation: the thread that was the whole conversation
   * before threads existed (titled "General" by the migration). Clients may
   * show the title localized while it is still "General". */
  general?: true;
  /** Whether a turn is actively running in this thread. */
  working?: boolean;
  /** The member bot currently speaking or generating in this thread, if any. */
  busyBotId?: string | null;
  /** Same numbers as WireTask.turnTiming, for this channel thread. */
  turnTiming?: WireTurnTiming;
}

/** A room as a client may see it: the record plus the computed working
 * flag (publicGroupState). */
export interface WireGroup {
  /** Computed from the usage ledger, not stored in groups.json. */
  usage?: GroupThreadUsage | null;
  /** transient: each member's context in the active thread, from its last
   * turn there (server/room-context.ts), and whether its next turn there
   * was asked to start compacted. Absent until a member reports one. */
  memberContext?: Record<string, { tokens: number; window: number; compactRequested?: true }> | null;
  id: string;
  /** The active task's thread. Direct-message channels stay single-threaded. */
  threadId: string;
  /** User-created channels have independent tasks, newest first. */
  tasks?: GroupTask[];
  /** Folders that organize this conversation's threads (a person
   * conversation's, shared by its two people), in sidebar order. Same shape
   * as a bot's `projects`. */
  projects?: BotProject[];
  name: string;
  memberIds: string[];
  /** People in this channel, beside the bots. Absent on a bot-to-bot dm. */
  humanIds?: string[];
  defaultResponder: GroupDefaultResponder;
  /** The room's shared instructions. */
  bulletin: string;
  unread: boolean;
  /** Kept in the home's pinned row (the phone's, like a bot's `pinned`). */
  pinned?: boolean;
  /** The newest message on screen the last time the person read this
   * conversation. The New divider goes after it. */
  lastReadMessageId?: string;
  createdAt: number;
  /** Organization server: the principal who created the room. A bot's
   * follow-up no person asked for runs in this person's server environment
   * (server/sandbox/user-sandbox-routing.ts). Absent on older rooms. */
  createdBy?: string;
  /** Organization server: who owns the room's settings (its creator, else
   * the first person listed; null when its organization admins do). Only
   * The owner changes them (server/groups/group-ownership.ts). Absent on a solo
   * server. */
  ownerId?: string | null;
  /** true for auto-created bot-bot channels. */
  dm?: boolean;
  /** Organization server: a direct conversation between two people
   * (`humanIds`), with no bot (server/people/people-dms.ts). Only those two read it. */
  peopleDm?: boolean;
  /** A conversation between two people: which of the two have not read it
   * yet (principal ids). Each person's own `unread` is drawn from it, so
   * the sender reading it never clears it for the recipient. A room: the
   * people tagged with @ who have not read it yet (server/rooms/room-mentions.ts).
   * Server-side; a client never gets it (server/people/people-dms.ts
   * peopleDmForViewer). */
  unreadFor?: string[];
  /** A room: @all tags every person in it (a notification each). Absent:
   * off, @all tags nobody. Its owner's setting. */
  mentionAll?: boolean;
  /** The group's shared memory (server/memory/group-memory.ts); absent = on. */
  memoryEnabled?: boolean;
  /** #1137, organization server: per bot of this group, who pays for its
   * replies here, overriding the bot's own choice (shared/turn-payer.ts).
   * Each bot's owner sets it for their bot. */
  botPayers?: Record<string, "owner" | "speaker">;
  /** transient: the member currently running a turn. */
  busyBotId?: string | null;
  /** transient: when the busy member's turn started, for the elapsed
   * readout — the group-side twin of a task's turnStartedAt, stamped on
   * every transition into a busy speaker (never persisted) */
  turnStartedAt?: number;
  /** A direct conversation has no task row. Its turn numbers live here. */
  turnTiming?: WireTurnTiming;
  /** the room's shared desk; absent = each member's own default. */
  cwd?: string;
  /** Compatibility mirror of the active task's pinned folder. */
  pinnedCwd?: string | null;
  /** Compatibility mirror of the active task's pinned message. */
  pinnedMessageId?: string;
  /** sidebar section heading this room is filed under. */
  section?: string;
  /** #2045: stable owner-scoped team id (`sec_<uuid>`). Display name stays in `section`. */
  sectionId?: string;
  /** Set at creation: rooms have no pending setup step any more. */
  setupCompletedAt?: number | null;
  setupSkippedAt?: number | null;
  /** The narrowest audience this room has ever had (see
   * server/bots/bot-visibility.ts): a bot leaving never widens who may see the
   * transcript. Sent to admins only. */
  audienceFloor?: BotVisibility;
  /** True while any member (or hand-off) is mid-turn. Computed at
   * projection time, never persisted. */
  working: boolean;
  /** Each bot in the room as every person in it sees it (name, label,
   * look), whoever owns it: never its settings or other threads. Computed
   * at projection time (shared/bot-public-profile.ts). */
  memberProfiles?: BotPublicProfile[];
  /** A direct-message channel's turn ceiling. Null on the wire means the
   * global group limit. Channel conversations store theirs on each task. */
  turnTimeoutMinutes?: number | null;
  /** Members the person stopped in this room ("stop @Bot"), by bot id.
   * A held member gets no turn until it is @mentioned again or resumed.
   * Room-wide, persisted (server/room-holds.ts). */
  holds?: Record<string, RoomHold>;
  /** Room messages addressed to a member while it was held, by bot id;
   * its next turn is shown them, then they are cleared. */
  heldMessages?: Record<string, RoomHeldMessage[]>;
}

/** One member's hold in a room: when the person stopped it, and whether the
 * room has already said so (the held line is written once per hold). */
export interface RoomHold {
  at: number;
  noted?: boolean;
}

/** A room message that reached a member while it was held. */
export interface RoomHeldMessage {
  threadId: string;
  messageId: string;
}

// ── live wire frames ───────────────────────────────────────────────────
// Derived from the client's frame switch (src/state/store.tsx handleFrame)
// cross-checked against every server broadcast site: one member per kind
// the app consumes, payload typed by the shape that actually goes over the
// wire. Transport-owned frames (hello, ping) stay in src/lib/live-events.

/** Why a steer-queue entry waits: a shared thread slot, the bot's room
 * turn (which runs one at a time per bot), or a server restart (#3296: the
 * words start as soon as the server is back). */
export type SteerQueueReason = "capacity" | "group-turn" | "restart";

/** Pending steer-queue chips, as `queuedSteerSnapshot` emits them and the
 * `bot.queued` frame carries them: threadId → queued items. */
export type BotQueuedMessages = Record<string, Array<{ queueId: string; text: string; reason?: SteerQueueReason }>>;

/** Skills library (features.skillsLibrary) browse surface: one row per
 * library entry, with the bots currently assigned to it. Version comes
 * from the org package stamp when one exists; locally imported skills
 * carry null. */
export interface SkillsLibrarySkillWire {
  name: string;
  description: string;
  source: string;
  enabled: boolean;
  tags: string[];
  version: string | null;
  importedAt: string;
  license?: string;
  compatibility?: string;
  warnings: string[];
  assignedBots: Array<{ id: string; name: string }>;
}

/** PUT body for a bot's assignment list: the full list, applied
 * idempotently. */
export interface BotAssignedSkillsWire {
  skills: string[];
}

/** One participant's read position on a thread: the newest message they
 * have seen, and when (server/messages/read-receipts.ts). */
export interface ThreadReadPosition {
  messageId: string;
  at: number;
}

/** GET /api/threads/<id>/read: the positions this viewer may see, keyed by
 * participant id, and which participant is the viewer (null: nobody). */
export interface ThreadReadsResponse {
  reads: Record<string, ThreadReadPosition>;
  self: string | null;
}

export type ServerFrame =
  | { kind: "sections"; sections: string[] }
  | { kind: "bot.queued"; queues: BotQueuedMessages }
  | { kind: "message"; threadId: string; message: WireMessage }
  | { kind: "message.patch"; threadId: string; message: WireMessage }
  /** A message left the conversation for good: drop the row; a branch
   * that ended on it ends on its parent. */
  | { kind: "message.removed"; threadId: string; messageId: string }
  | { kind: "thread"; threadId: string; activeLeafId: string }
  /** A read position moved (server/messages/read-receipts.ts): `participantId` is a
   * person's principal id or `bot:<botId>`. `reset` alone (no participant)
   * means someone's read receipt choice changed: fetch the positions again. */
  | { kind: "thread.read"; threadId: string; participantId?: string; read?: ThreadReadPosition; reset?: true }
  | { kind: "bot"; bot: WireBot }
  | { kind: "group"; group: WireGroup }
  | { kind: "notify"; notification: Notification }
  /** An approval was answered or expired: take its notification down. */
  | { kind: "notify-withdraw"; threadId: string; requestId: string }
  | { kind: "group.deleted"; groupId: string }
  /** Sidebar room order for every client (PUT /api/groups/order). */
  | { kind: "groups.order"; groupIds: string[] }
  /** #1480: the viewer left this group; only their own streams get it
   * (server/groups/group-leave.ts). `roomId`, not `groupId`: the group's own frame
   * filters would drop it, since they no longer see the group. */
  | { kind: "group.left"; roomId: string; audience: string }
  | { kind: "routine"; routine: Routine }
  | { kind: "routine.deleted"; routineId: string }
  /** 2026-10-28: a bot's routine folders in their order (shared/routine-folders.ts). */
  | { kind: "routine.folders"; botId: string; folders: string[] }
  | { kind: "routine.run"; run: RoutineRun }
  /** A cloud coding agent record changed (server/cloud-agents/manager.ts). */
  | { kind: "cloud.agent"; botId: string; item: CloudAgentWireItem }
  /** A bot's artifacts changed (server/artifacts/artifacts.ts): ids only, fetch again. */
  | ArtifactsFrame
  /** A bot's task list changed (server/bots/bot-task-list.ts): ids only, fetch again. */
  | BotTasksFrame
  /** #3461: an orchestrator's hand-overs changed state (shared/team-work.ts): ids only, fetch again. */
  | TeamWorkFrame
  | { kind: "webhook"; webhook: WebhookTrigger }
  | { kind: "webhook.attempt"; attempt: WebhookAttempt }
  | { kind: "webhook.deleted"; webhookId: string }
  | { kind: "runtime"; event: RuntimeEvent }
  | { kind: "screen"; botId: string; threadId: string; png: string; mime?: string }
  /** A bot's computer is being set up or woken for a turn; the chat shows
   * one progress line until its first screen frame. `place` names a cloud
   * computer (absent: a Local VM). */
  | { kind: "computer"; botId: string; state: "provisioning" | "waking" | "ready"; place?: "cloud" }
  | { kind: "computer-control"; botId: string; held: boolean; helpReason: string | null; help?: ComputerHelpRef | null }
  /** A bot's data sheet changed (a card added, updated, failed, removed; a
   * table loaded). Whole sheet each time: see shared/data-surface.ts. */
  | DataBroadcast
  | { kind: "bot.deleted"; botId: string }
  /** A person's own unlocks (server/achievements/achievements.ts), to their streams only. */
  | { kind: "achievements"; audience: string; unlocked: Array<{ id: string; points: number; unlockedAt: number }> }
  /** A person's preferences after a save on any of their devices
   * (server/people/user-preferences.ts), to that person's streams only. */
  | { kind: "preferences"; audience: string; preferences: Record<string, string>; updatedAt: number | null }
  /** A screen or button for one person's open desktop app. iOS and Android ignore this kind. */
  | { kind: "bot-act"; audience: string; action: string; input?: Record<string, unknown> }
  /** #1545: a bot reads or changes a setting kept on this person's device;
   * their open apps fetch /api/me/device-settings/requests (no data here). */
  | { kind: "device-settings"; audience: string }
  /** Shake this person's desktop window. Their streams only (server/nudge.ts). */
  | { kind: "nudge"; audience: string; id?: string; fromId: string; fromName: string; at: number; open?: { groupId: string; threadId: string } }
  /** The nudge this person just sent, to their own streams only, so each of
   * their windows shakes and rings too. `id` matches the POST answer: the
   * window that clicked has already played it. */
  | { kind: "nudge.sent"; audience: string; id: string; toId: string; toName: string; at: number; open?: { groupId: string; threadId: string } }
  /** A person's custom label changed (server/routes/person-labels.ts); null
   * cleared it. Every stream. */
  | { kind: "person.label"; principalId: string; label: string | null }
  /** A person changed their own photo from Sagax (server/routes/me-avatar.ts):
   * the new versioned URL, null once removed. Every stream. */
  | { kind: "person.avatar"; principalId: string; avatarUrl: string | null }
  /** Organization server (2026-10-08), admins' streams only: how many
   * approvals wait for an organization admin, and the ones that just arrived. */
  | { kind: "org.approvals"; count: number; added: Array<{ requestId: string; botName: string; ownerName?: string; requestedBy?: string; tool?: string; summary?: string }>;
    /** #4451: the admin's own Primary Bot, where the cards wait (set per stream). */
    home?: { botId: string } }
  /** People whose presence changed (shared/presence.ts). The organization's
   * people only; with `audience`, that person's own real state (`hidden`
   * when others see them offline), to their streams only. */
  | { kind: "presence.changed"; audience?: string; people: Array<{ principalId: string; state: "online" | "away" | "offline"; lastSeenAt: number | null; hidden?: true }> }
  /** #2013: the server is about to restart on purpose (an update, a
   * restart): sent once, without an id, just before the live stream closes. */
  | { kind: "server.restarting"; at: number }
  /** #2013: this organization server's reach of its Perspicax connector changed. */
  | { kind: "connector.status"; perspicax: { state: "ok" | "unreachable"; since: number } }
  | { kind: "live.call"; botId: string; threadId: string; call: LiveCallState | null }
  /** #4100: a listening session changed (started, new final lines, ended).
   * The listening person's streams only. */
  | import("./listening.ts").ListeningFrame
  /** A short first sentence spoken ahead of the bot's own reply on a duplex
   * call (server/voice/voice-first-sentence.ts). The speaker's streams only. Not
   * stored. iOS ignores the kind. */
  | { kind: "voice.opener"; audience: string; threadId: string; callId: string; utteranceId: string; text: string }
  /** The live phone call ended. The speaker's streams only. `by` is who
   * hung up. Not stored. The page stops the microphone and, when the bot
   * hung up, lets the goodbye finish before it leaves the call. */
  | { kind: "voice.call.ended"; audience: string; threadId: string; callId: string; by: "person" | "bot" }
  /** The config status object spread flat into the frame; its full typing
   * is the deferred client-model extraction (see j1-phase-bc-progress). */
  | ({ kind: "config" } & Record<string, unknown>)
  // an update check changed something, or an update ran (to the person only)
  | { kind: "capability.updates"; count: number; checkedAt: number };

/** One line of what a purchase buys: an article, or a flight. */
export interface PurchaseLine {
  name: string;
  quantity?: number;
  /** "12.50", the line's own price when the page shows one. */
  price?: string;
}

export interface PurchaseFlight {
  from: string;
  to: string;
  /** YYYY-MM-DD */
  date: string;
  flight?: string;
  passenger?: string;
}

/** How a conversation call ended (OutboundCard.result). Lives on the
 * conversation's message, so it is sealed with the person's content key
 * like the rest of their conversation; the transcript is dropped 30 days
 * after the call (`transcriptExpired`), the summary stays. */
export interface OutboundCallResult {
  outcome: "completed" | "voicemail" | "no-answer" | "busy" | "failed";
  /** Why a call that was answered ended. */
  endedBy?: "goal" | "callee" | "stop-request" | "time-limit" | "hang-up" | "transfer";
  /** The callee asked not to be called again: the bot never calls this
   * number again for the person. */
  doNotCallAgain?: boolean;
  /** Whole seconds of conversation (0 when nobody answered). */
  durationSec: number;
  /** Three to five points (fewer for a short call). */
  points: string[];
  /** Commitments or next steps, possibly none. */
  commitments: string[];
  transcript?: OutboundTranscriptLine[];
  /** The transcript was cut to its first part. */
  truncated?: boolean;
  /** The transcript passed its 30 days and was dropped. */
  transcriptExpired?: boolean;
  /** epoch ms */
  endedAt: number;
}

export interface OutboundTranscriptLine {
  speaker: "bot" | "callee";
  text: string;
}

/** The card of an outward action (WireMessage.outbound). Never a card
 * number, never a security code, never an id in its words. */
export interface OutboundCard {
  kind: "call" | "purchase";
  /** The record the answer goes to: call_... or pay_... (never shown). */
  id: string;
  status: "pending" | "approved" | "denied" | "done" | "failed";
  botName: string;
  /** A call: the full number (the person's own card), the line it comes
   * from, why, the exact words, the language. */
  destination?: string;
  from?: string;
  /** Older records only: the callback number a one-way call used to say.
   * Calls are a live conversation now (#4193) and never set it. */
  callback?: string;
  purpose?: string;
  script?: string;
  language?: "fr" | "en";
  /** A call: `conversation` when the bot talks with the person it calls
   * (place_phone_call mode conversation); absent for the one-way message. */
  mode?: "conversation";
  /** A conversation call: what the bot must obtain or say, its guidance,
   * the most it may last, and the short message it leaves on voicemail. */
  objective?: string;
  instructions?: string;
  maxMinutes?: number;
  voicemail?: string;
  /** A conversation call once it ended. Placed without a result yet: the
   * call is under way. */
  result?: OutboundCallResult;
  /** Live conversation call: who is being called (when known). */
  calleeName?: string;
  /** Live phase chip on the card (dialing through ended). */
  phase?: PhoneCallPhase;
  /** epoch ms when dialing started; drives the live timer. */
  liveStartedAt?: number;
  /** epoch ms when the callee answered; the live timer counts from it. */
  liveAnsweredAt?: number;
  /** Streaming transcript while the call is live (also kept after end). */
  liveTranscript?: PhoneCallLiveLine[];
  /** Hold, DTMF and transfer events shown in the live stream. */
  liveEvents?: PhoneCallLiveEvent[];
  /** Sagax proxy path for the recording player after the call ends. */
  recordingUrl?: string;
  /** Live conversation call: the person can take it over (Perspicax
   * `take_over_number`), masked as "+1 514 ••• •• 42". Absent: no Take over. */
  takeOverTo?: string;
  /** Live conversation call being handed to the person: their phone rings
   * (`transferring`), then they are on the call (`answered`). Cleared when
   * nobody answered and the bot resumed. */
  takeOver?: { state: "transferring" | "answered"; at: number };
  /** A purchase: the shop, the amount, the card's brand and last four
   * digits, what it buys, and once done, the receipt. */
  merchant?: string;
  amount?: string;
  currency?: string;
  cardLabel?: string;
  items?: PurchaseLine[];
  flights?: PurchaseFlight[];
  orderRef?: string;
  /** The receipt is what the bot declared, not read by Sagax from the page. */
  declared?: boolean;
  /** The total the shop confirmed, when it is not the approved amount. */
  mismatchTotal?: string;
  /** Who answered for the person (their Primary Bot). */
  via?: string;
  /** A purchase once ordered: where the parcel is, as the bot declared it
   * (record_purchase, update_order_tracking; shared/order-tracking.ts). */
  tracking?: OrderTracking;
  error?: string;
}
