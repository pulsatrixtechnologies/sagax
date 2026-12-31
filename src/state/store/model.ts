// Types, pure helpers and navigation action builders for the client store.
// Extracted from store.tsx for the #1383 reducer split. Keep this module
// free of React so slice reducers can import it without cycles.

import { appendDraftAttachments } from "@/lib/drafts";
import { withoutLeakedTokens } from "@/lib/leaked-tokens";
import { citationAttachment, CITATION_MAX_QUOTE_LENGTH } from "@/lib/citations";
import type { AppSettingsSection, BotSettingsSection } from "../settings-section";
import type { BotUpdatePatch } from "../bot-patch-queue";
import type { DeciderStatus } from "./decider-status";
import type { BotQueuedMessages, BotVisibility, CloudBackend, EffortLevel, InstalledPackageMetadata, LiveCallState, LiveSettings, GroupThreadUsage, RoomLeadRecord, SteerQueueReason, VoiceCallMark, WaitingOnCard, WireBotConversation, WireTeammateWait, WireTurnTiming, WireWaitingApproval } from "../../../shared/wire";
import { type DataSheet, type DataTable } from "../../../shared/data-surface";
import { isFirstRunQuizCard } from "../../../shared/options-card";
import { threadConversation } from "../../../shared/picture-read";
import type { EngineDiagnostic } from "../../../shared/engine-cli-reason";
import type { ModelListIssue } from "../../../shared/azure-openai";
import type { TurnDigest } from "../../../shared/digest";
import type { MessageReaction } from "../../../shared/reactions";
import type { AutoModelRecord } from "../../../shared/auto-model";
import type { AccountPick } from "../../../shared/account-switch";
import type { PanelTab } from "@/components/bot-settings/panel-tabs";
import type { ParallelTaskRef, TaskParallelOf } from "../../../shared/parallel-tasks";
import type { ToolScope } from "../../../shared/tool-scope";
import type { AchievementCategory } from "../../../shared/achievements";
import type { ViewerCapabilities } from "../../../shared/viewer-capabilities";
import type { ModelVariantOption, RuntimeEvent } from "../../../shared/runtime-events";
import type { MausColor, MausMotion } from "@/lib/mascot";
import type { BotAvatarCrop, GroupPicture } from "../../../shared/bot-avatar";
import type { BotPublicProfile } from "../../../shared/bot-public-profile";
import { approvalModeFor, threadApprovalFields, type ApprovalMode } from "../../../shared/approval-mode";
import type { ProactiveMode } from "../../../shared/proactive-mode";
import type { MascotBodyId } from "../../../shared/mascot-bodies";
import type { MascotSkinId } from "../../../shared/mascot-skins";
import type { RoutineRunCardData } from "../../../shared/routine-run";
import type { GroupGoalRunCardData } from "../../../shared/group-goal-run";
import type { PlaceRow } from "../../../shared/place-view";
import type { Routine, RoutineInput, RoutineRun, RoutineRunStatusFilter } from "@/lib/routines";
import type { WebhookAttempt, WebhookIngressStatus, WebhookTrigger } from "@/lib/webhooks";
import type { GraphConnectorOption } from "../../../shared/trigger-sources";
import type { OrgImportDocument } from "../../../shared/org-import";
import { placeUnreadDivider, unreadDividerFor, type UnreadDivider } from "@/lib/unread-divider";
import type { ComputerStart } from "@/lib/computer-start";
import { focusNotificationCard, type FocusMessageAction } from "./card-navigation";
import { type NotificationTarget } from "@/lib/notify";
import { projectConversationsOpen, separateTranscripts } from "@/lib/thread-preferences";
import { isEarlierSegment, isStreamSegment, opensBesideConversation, streamHomeThread, streamUnreadReadWith } from "@/lib/single-stream";
import { freshTopicLanding, noteNewChatTopic, onScreenBot } from "@/lib/fresh-topic";
import { type BotRole } from "@/lib/bot-roles";
import type { OnboardingStatus } from "@/lib/onboarding";
import type { InboxTrayOpen } from "@/lib/inbox-tray";
import { DEFAULT_INBOX_FILTERS, type InboxFilters } from "../../../shared/approvals-inbox";
import { type ThreadPage } from "@/lib/thread-page-cache";
import type { PluginsPage, PluginsPageRequest } from "./plugins-page";
import { INITIAL_PROFILE_VIEW, type ProfileAction, type ProfileViewState } from "./profile-view";
import type { SendAction, SendGroupAction } from "./send-actions";

export const MAX_ROUTINE_RUNS = 2_000;
export const ACTIVE_ROUTINE_RUN_STATUSES = new Set<RoutineRun["status"]>(["queued", "running", "waiting"]);

export function trimRoutineRuns(runs: readonly RoutineRun[]): RoutineRun[] {
  const sorted = [...runs].sort((a, b) => b.scheduledFor - a.scheduledFor);
  if (sorted.length <= MAX_ROUTINE_RUNS) return sorted;
  const activeCount = sorted.reduce(
    (count, run) => count + (ACTIVE_ROUTINE_RUN_STATUSES.has(run.status) ? 1 : 0),
    0,
  );
  let terminalSlots = Math.max(0, MAX_ROUTINE_RUNS - activeCount);
  return sorted.filter((run) => {
    if (ACTIVE_ROUTINE_RUN_STATUSES.has(run.status)) return true;
    if (terminalSlots === 0) return false;
    terminalSlots -= 1;
    return true;
  });
}

export type { MausColor } from "@/lib/mascot";
export type { RoutineRunCardData } from "../../../shared/routine-run";
/** #3581: a routine result card's own report (its message's summary) and
 * when it posted, the run window's fallback when the run's record is gone. */
export type RoutineRunCardReport = { text: string; at: number };

export type { OptionCardData, SecretRequestCardData } from "./model-cards";
export type { PluginsPage, PluginsPageRequest } from "./plugins-page";
import type { OptionCardData, SecretRequestCardData } from "./model-cards";

export interface Message extends Pick<import("../../../shared/wire").WireMessage, "peerPost" | "widget" | "app" | "routineToggle" | "pagePublish" | "artifactCard" | "requested" | "finalCapture" | "outbound" | "dataContext" | "roster" | "signIn" | "relayVia" | "webhookPost" | "relayOf" | "relayTrace" | "relayAsk" | "relayGroup" | "recordText" | "attachmentDelivery" | "chatPost" | "followUpSuggestions" | "memoryLean" | "turnSucceeded"> {
  id: string;
  role: import("../../../shared/outside-line").MessageRole;
  kind: "text" | "options" | "activity" | "screen" | "video" | "secret" | "productKey" | "signin" | "routine.run" | "goal.run" | "digest" | "compaction" | "access" | "nudge" | "call" | "widget" | "app" | "routines" | "roster";
  text?: string;
  /** An accepted nudge. Drawn per viewer from these names, not as a bubble.
   * `groupId` is set when the line belongs to that group chat. */
  nudge?: { fromId: string; fromName: string; toId: string; toName: string; groupId?: string };
  /** access messages: a turn that could not run on this organization server. */
  access?: import("../../../shared/wire").WireAccessCard;
  /** digest messages: what the turn did, rendered in `text` and structured here. */
  digest?: TurnDigest;
  compaction?: import("../../../shared/wire").WireMessage["compaction"];
  /** Files attached to this assistant response: provider-generated images, and
   * voice notes, documents, audio and video a bot attached with attach_file. */
  attachments?: import("../../../shared/wire").WireMessage["attachments"];
  card?: OptionCardData;
  /** Inline xterm session after a terminal request was allowed. */
  terminalEmbed?: import("../../../shared/terminal-resources").TerminalEmbed;
  /** Tailcat remote-support card. The tunnel address is never on this object. */
  remoteSession?: import("../../../shared/remote-session").RemoteSessionView;
  /** Live usage card (shared/resource-usage.ts), shown only when asked. */
  resourceUsage?: import("../../../shared/resource-usage").ResourceUsageView;
  /** "Connect Microsoft Teams" card (shared/connector-setup.ts). */
  connectorSetup?: import("../../../shared/connector-setup").ConnectorSetupView;
  secret?: SecretRequestCardData;
  /** Lifecycle mirror for a routine whose real work lives in a fresh task. */
  routineRun?: RoutineRunCardData;
  /** #2694: a brief's points, each rated in place (shared/wire.ts). */
  briefItems?: Array<{ id: string; text: string; feedback?: "up" | "down" | "less" | "never" }>;
  /** Durable lifecycle receipt for a goal-driven channel run. */
  goalRun?: GroupGoalRunCardData;
  /** call rows: one finished Live call (its id, times and length, and a
   * title when the bot's engine named it). Never anything said on it. */
  call?: import("../../../shared/wire").LiveCallRecord;
  /** How a channel user message should be handled. Absent means ordinary chat. */
  channelMode?: "chat" | "goal";
  /** activity messages: tool name + outcome. `spoken` is the server's
   * narration of the same chip ("reading a file"), used by call mode. */
  /** `setup` marks an error fixed by installing something, not by retrying.
   * `summary` is the call's input on one redacted line (the shell command). */
  tool?: { name: string; ok?: boolean; spoken?: string; setup?: boolean; claudeUpdate?: boolean; place?: PlaceRow; summary?: string; input?: string; output?: string ; durationMs?: number; /** The product the server declared for the tool, and the id its tool names start with (shared/wire.ts). */ product?: string; productId?: string; itemId?: string; /** A hand-off receipt's request id, or a failed one-way send's notice (shared/wire.ts). */ handoffId?: string; /** How a hand-off's result row ended (shared/handoff-outcome.ts). */ outcome?: import("../../../shared/handoff-outcome").HandoffOutcome; outputPath?: string; fullResult?: boolean; /** Files the call wrote (shared/wire.ts). */ files?: string[]; widget?: import("../../../shared/cw-widgets/types").CwWidget; ruleNotice?: import("../../../shared/custom-rules").CustomRuleNotice; /** What answered the call's ask with no card (shared/wire.ts). */ autoApproval?: { source: string; rule?: string }; /** 2026-11-05: the Perspicax role this call ran under (shared/perspicax-roles.ts). */ role?: import("../../../shared/perspicax-roles").ToolRole; roleNotice?: import("../../../shared/wire").RoleNotice; engineMove?: import("../../../shared/offered-engines").OrgEngineMove; limitFailover?: import("../../../shared/limit-failover").LimitFailoverLine; connectorSwitch?: { engine: string; connector: string }; soloGoal?: import("../../../shared/solo-goal-line").SoloGoalLine; /** #3400 (shared/learned-skill-line.ts). */ learnedSkill?: import("../../../shared/learned-skill-line").LearnedSkillLine; finishUntil?: import("../../../shared/finish-until-line").FinishUntilLine; /** #3296: the live state of the environment wait row (shared/sandbox-wake.ts). */ sandboxWake?: import("../../../shared/sandbox-wake").SandboxWakeLine; /** #6019: a turn on a person's computer (shared/machine-turn-line.ts). */ machineTurn?: import("../../../shared/machine-turn-line").MachineTurnLine; /** #4901: a Heavy run (shared/heavy-team.ts). */ team?: import("../../../shared/heavy-team").HeavyTeamLine; wait?: import("../../../shared/wait-request").WaitNoticeWords; /** The step the working line names (shared/working-step.ts). */ step?: import("../../../shared/working-step").WorkingStep; /** Epoch ms when the usage limit that stopped this turn resets, when the engine said. */ limitResetsAt?: number; /** A failed MCP step's server and why (shared/mcp-failure.ts). */ mcpProblem?: import("../../../shared/mcp-failure").McpStepProblem };
  /** user messages sent into a running turn — the model saw it mid-turn */
  steered?: boolean;
  /** a user message that did not come from typing here: through the
   * server's API, spoken during a Live call, or texted from the person's
   * own number. */
  via?: "api" | "call" | "sms";
  /** Words said on a voice call. The thread draws every turn of one callId
   * as a single card; the send itself stays an ordinary message. */
  voiceCall?: VoiceCallMark;
  /** user messages: the signed-in person who sent it. Absent for the
   * operator's own sends (see shared/wire.ts). */
  sender?: import("../../../shared/wire").WireMessage["sender"];
  /** user lines spoken on a Live call: which call (only with via "call"). */
  callId?: string;
  /** The user line whose turn produced this message (activity, cards and
   * answers), when the server could prove it. */
  requestMessageId?: string;
  /** Provider turn that produced this message. */
  turnId?: string;
  /** What the turn that wrote this reply ran on; no effort = engine default. */
  turnRun?: { instanceId: string; model: string; effort?: EffortLevel; requested?: { instanceId: string; model: string } };
  /** Last assistant text item from a settled provider turn. */
  turnTerminal?: boolean;
  /** screen messages: the server holds a frame of the bot's computer,
   * served by `/api/threads/:threadId/messages/:id/image`. */
  hasImage?: boolean;
  /** screen messages in the full (unpaged) shape: the same frame, inline as
   * base64. Shown through the image route all the same. */
  png?: string;
  mime?: string;
  /** kind "video": inline player payload. */
  video?: import("../../../shared/video-widget.ts").WireVideoWidget;
  at: number;
  /** the message this one follows; null = thread root. Edited messages
   * share a parentId with the version they replace — that's a fork. */
  parentId?: string | null;
  /** Flat reply reference for an inline quote; unrelated to branch ancestry. */
  replyToId?: string;
  /** Stable client identity for at-most-once chat POST retries. */
  sendId?: string;
  /** rooms: which member said this (sender attribution). */
  from?: { botId: string; name: string; color: MausColor };
  /** a user-role line another bot delivered into this conversation
   * (ask_bot, delegate_bot, start_thread): the words are that bot's, not
   * the person's. Rendered as the peer speaking — see lib/peer-message. */
  peerAsk?: { botId: string; name: string; unattended?: boolean };
  /** #291: a line a person's AI client sent (send_prompt): not the person
   * typing. Folded with the bot's answer into one exchange chip. */
  aiClient?: true; /** #9826: the application that wrote the line, by name */ application?: string;
  /** #2808: a teammate's coordinate_bots reply relayed into the requester's
   * chat as it is: who wrote it, shown above the bubble. */
  relayedFrom?: { botId: string; name: string; color?: MausColor };
  /** Auto: the model this delivered work ran on (the delegation card and the
   * worker's activity row). */
  autoModel?: AutoModelRecord;
  /** coordinate_bots delivery identity, as stored: the request a teammate
   * sent into this thread, or the result it reported back. */
  roomRequest?: { id: string; phase: "request" | "result" };
  /** Emoji reactions, one entry per emoji with who put it there
   * (shared/reactions.ts; read through normalizeReactions). */
  reactions?: MessageReaction[];
  /** comm chips: "Messaged @X" linking to the bot⇄bot channel. */
  comm?: { groupId: string; threadId?: string; withBotId: string; withName: string; withColor: MausColor; gone?: boolean; direction?: "sent" | "received"; text?: string };
  /** thread chips: "Opened thread #Title on Bot" linking to that thread */
  threadRef?: { botId: string; threadId: string; title: string; gone?: boolean };
  /** send_to_bot receipt (#3246, WireMessage.sendReceipt). */
  sendReceipt?: import("../../../shared/wire").WireMessage["sendReceipt"];
  /** A teammate parked on a question for the person (WireMessage.inputRequest). */
  inputRequest?: import("../../../shared/wire").WireMessage["inputRequest"];
  /** 2026-11-05: what a bot's turn elsewhere left for the person (WireMessage.attention). */
  attention?: import("../../../shared/wire").WireMessage["attention"];
  /** #4238: what a teammate's request concluded for the person (WireMessage.peerOutcome). */
  peerOutcome?: import("../../../shared/wire").WireMessage["peerOutcome"];
  githubConnect?: import("../../../shared/wire").WireMessage["githubConnect"];
  /** #3461: the quiet note an orchestrator reads at its next turn (WireMessage.teamNote);
   * #3462: drawn as one quiet line in the conversation with the bot that opened the thread. */
  teamNote?: import("../../../shared/wire").WireMessage["teamNote"];
  /** #3480: the quiet line when the bot's quiet mode went off (WireMessage.quietSummary). */
  quietSummary?: import("../../../shared/wire").WireMessage["quietSummary"];
  /** #4100: a listening session's one row, patched in place (WireMessage.listening). */
  listening?: import("../../../shared/wire").WireMessage["listening"];
  /** A parallel task this line belongs to (shared/parallel-tasks.ts). */
  parallelTask?: ParallelTaskRef;
  dataResult?: import("../../../shared/wire").WireMessage["dataResult"];
  /** sent while the bot was mid-turn; auto-sends when the turn settles.
   * Rendered only while the bot is busy, so a flag stranded by a server
   * restart never shows a promise nothing will keep. */
  queued?: boolean;
  /** steer-queue entry this drained user line came from. Pending chips
   * match on this id, not on equal text. Absent on ordinary sends. */
  queueId?: string;
  /** Projected for someone who is not the approval audience. */
  state?: "waiting-on-owner" | "owner-settled";
  ownerName?: string;
  /** A dropped worker, or a person or bot removed during the turn. */
  status?: "failed";
  /** Auto rooms: the decision model picked this reply's speaker. */
  routedBy?: import("../../../shared/wire").WireMessage["routedBy"];
}

export type GroupDefaultResponder = import("../../../shared/wire").GroupDefaultResponder;

/** A room: several bots + you in one shared thread. */
export interface Group extends GroupPicture, RoomLeadRecord {
  usage?: GroupThreadUsage | null;
  id: string;
  threadId: string;
  name: string;
  memberIds: string[];
  /** People in this channel, beside the bots. Absent on a bot-to-bot dm. */
  humanIds?: string[];
  defaultResponder: GroupDefaultResponder;
  bulletin: string;
  unread: boolean;
  /** Kept in the home's pinned row, like a bot. Only true is a pin. */
  pinned?: boolean;
  /** The newest message on screen the last time the person read this
   * conversation. The New divider goes after it. */
  lastReadMessageId?: string;
  createdAt: number;
  /** auto-created bot⇄bot channel (ask_bot exchanges mirror here) */
  dm?: boolean;
  /** A direct conversation between two people (server/people/people-dms.ts). */
  peopleDm?: boolean;
  /** The group's shared memory; absent = on. */
  memoryEnabled?: boolean;
  /** A room: @all notifies every person in it (server/rooms/room-mentions.ts). */
  mentionAll?: boolean;
  /** Members the person stopped in this room, by bot id (shared/wire RoomHold). */
  holds?: Record<string, import("../../../shared/wire").RoomHold>;
  /** Per-member context window reading for the room warning chip. */
  memberContext?: Record<string, { tokens: number; window: number; compactRequested?: true }> | null;
  /** #1137: per bot of this room, who pays for its replies here. */
  botPayers?: Record<string, "owner" | "speaker">;
  busyBotId?: string | null;
  /** when the busy member's turn started — the group-side twin of a task's
   * turnStartedAt; stamped by the server when the speaker claims the turn */
  turnStartedAt?: number | null;
  /** A direct conversation keeps its turn numbers here. A channel keeps them on the task. */
  turnTiming?: WireTurnTiming;
  /** True for the whole orchestrated run, including hand-offs between members. */
  working?: boolean;
  /** Every bot in the room as each person in it sees it, whoever owns it
   * (shared/bot-public-profile.ts): read through groupMemberBots. */ memberProfiles?: BotPublicProfile[];
  /** #7048: whether each member reads a picture, computed server-side from the model it runs on (shared/room-member-engines.ts); only the boolean goes on the wire. */ memberImageSupport?: import("../../../shared/room-member-engines").RoomMemberImageSupport;
  /** the room's shared desk — where member turns run their shell tools,
   * overriding each member's own folder; absent = each member's own */
  cwd?: string;
  /** folder the room's turns actually run in, pinned on the first turn;
   * null = each member's own default; absent = not pinned yet */
  pinnedCwd?: string | null;
  /** the one message pinned to the top of this room's transcript */
  pinnedMessageId?: string;
  /** sidebar section heading this room is filed under (shared with bots) */
  section?: string;
  /** Organization server: who owns the settings (null: its admins). Absent
   * on a solo server (src/lib/group-owner.ts). */
  ownerId?: string | null;
  /** Set at creation: rooms have no pending setup step any more. */
  setupCompletedAt?: number | null;
  setupSkippedAt?: number | null;
  /** A direct-message conversation's turn ceiling. Null or absent uses the
   * global group limit. Channel conversations store theirs on each task. */
  turnTimeoutMinutes?: number | null;
  /** Separate conversations in this channel. DMs deliberately stay on one
   * thread and omit this collection. A conversation with a person has them
   * like a bot (server/people/people-dms.ts). */
  tasks?: GroupTask[];
  /** Folders of a person conversation's threads, in sidebar order. */
  projects?: BotProject[];
  messages: Message[];
  /** The server answered a bounded page and older messages remain in storage.
   * Absent on an unpaged response, which always carries the whole thread. */
  hasMore?: boolean;
}

/** One of a channel's independent conversations. The channel's threadId
 * points at the active one; folder and pin state belong to the task. */
export interface GroupTask {
  threadId: string;
  title: string;
  createdAt: number;
  pinnedCwd?: string | null;
  pinnedMessageId?: string;
  /** The person pinned this channel thread. Only true is a pin. */
  pinned?: boolean;
  /** Newest message time, or createdAt. Server-derived. */
  updatedAt?: number;
  /** This conversation's turn ceiling, in whole minutes. Absent uses the
   * global group limit. */
  turnTimeoutMinutes?: number;
  /** Archived, snoozed and filed, as a bot thread is (a person
   * conversation's threads use these). */
  archivedAt?: number;
  snoozedUntil?: number;
  projectId?: string;
  /** A person conversation: this thread is unread for the viewer. */
  unread?: boolean;
  /** A person conversation: the thread it was before threads ("General"). */
  general?: true;
  /** Whether a turn is actively running in this thread. */
  working?: boolean;
  /** The member bot currently speaking or generating in this thread, if any. */
  busyBotId?: string | null;
  turnTiming?: WireTurnTiming;
}

export interface ModelSelection {
  instanceId: string;
  model: string;
  effort?: EffortLevel;
  variant?: string;
  /** Auto (docs/plans/2026-10-08-auto-model.md): each turn picks its model;
   * instanceId and model stay the bot's engine and fallback. */
  auto?: true;
  /** #2106: when Auto is on, how Auto ranks models (Intelligence / Balance /
   * Cost). Absent means Balance. Cleared when a model is pinned. */
  autoOptimize?: "intelligence" | "balance" | "cost";
  fast?: { instanceId: string; model: string };
  /** #5014: forced on the Account line; the account strategy leaves it. */
  accountPinned?: true;
  /** #4900, #5088: the composer mode (shared/model-selection.ts), kept only with Auto. */
  mode?: "fast" | "expert" | "heavy";
}

/** One of a bot's separate contexts: its own thread, transcript and
 * provider session. The bot's threadId points at the active one. */
export interface Task extends Pick<import("../../../shared/wire").WireTask, "lastAutoPlace" | "autoStartPreference" | "lastAutoCompactedAt"> {
  waitingForTeammates?: boolean;
  threadId: string;
  /** Internal routine execution; reachable through its run receipt, not history menus. */
  routineRunId?: string;
  /** An automatic "<routine> · Results" thread: listed with threads shown,
   * never a stream segment, a row under the bot or a dot (2026-10-22). */
  routineResults?: true;
  /** An AI client's hidden conversation (#291): the server lists it only
   * while it is the open thread; never a dot, a preview or typing dots. */
  hidden?: true;
  inProject?: true; // a project's conversation (WireTask.inProject): never a stream segment, D-20261216-058
  /** A person wrote here from an app (WireTask.personWrote): a thread a bot
   * opened is theirs too (shared/background-threads.ts). */
  personWrote?: true;
  /** The server archived this finished background thread on its own. */
  autoArchived?: true;
  /** A confidential thread (src/lib/confidential-thread.ts): never
   * remembered, exported or shared beyond its owner. Permanent once set. */
  confidential?: true;
  projectId?: string;
  title: string;
  createdAt: number;
  /** The person pinned this thread above the update-ordered list. */
  pinned?: boolean;
  link?: string;
  /** Newest message time, or createdAt. Server-derived; local bumps use max. */
  updatedAt?: number;
  /** Wait before send, and wait until the first answer text. Not message text. */
  turnTiming?: WireTurnTiming;
  /** what this task has spent, banked once per settled turn */
  usage?: TaskUsage;
  /** Prompt-cache keep-warm status (server-derived, never stored). */
  cacheKeepWarm?: import("../../../shared/wire").CacheKeepWarmStatus;
  /** folder this task's turns run in, pinned on its first turn; null =
   * legacy home-folder session; absent = not pinned yet */
  cwd?: string | null;
  /** The model this thread runs on: its own when a person picked one here,
   * else its bot's (followsBotModel). */
  modelSelection?: ModelSelection; /** Server-derived, under Auto: a message with pictures finds a model that reads them (shared/picture-read.ts). */ autoPictures?: boolean;
  /** Auto: the model the last turn here ran on, and why. Server-derived. */
  autoModel?: AutoModelRecord;
  /** #5014: the account its provider's strategy took for the last turn, and why. */
  accountPick?: AccountPick;
  /** #5180: which credential form served the last turn. No secret. */
  credentialServed?: {
    form: "personal-account" | "org-account" | "personal-key" | "org-key";
    via: string;
    aspect: "chat" | "engine" | "connector" | "voice";
    fallback?: { from: string; to: string; automatic: boolean };
  };
  /** true: runs on its bot's model and moves with it; false: a model a person
   * picked in this thread. Absent from servers older than the field. */
  followsBotModel?: boolean;
  /** Present only with approvalOwn: the thread follows its bot's level, live (#1169). */
  approvalMode?: ApprovalMode;
  autoApprove?: boolean;
  alwaysAllow?: string[];
  /** Why this thread keeps its own approval level (WireTask.approvalOwn). */
  approvalOwn?: import("../../../shared/approval-mode").ApprovalException;
  activity?: Bot["activity"];
  busy?: boolean;
  /** Epoch ms when this task's current turn became busy; the chat's elapsed
   * readout anchors here so it survives thread switches. Absent while idle. */
  turnStartedAt?: number;
  unread?: boolean;
  /** The newest message on screen the last time the person read this
   * conversation. The New divider goes after it. */
  lastReadMessageId?: string;
  pinnedMessageId?: string;
  /** where this conversation works, when pinned: by the person from the
   * composer, or by its first Auto turn to the place it reached. Wins over
   * the bot's Works on (except Off); absent = follows the bot. */
  surface?: "cloud" | "vm" | "local" | "browser";
  /** true when that pin is the machine's own record (an Auto turn's landing
   * place or the bot's select_computer choice), which the next Works on
   * change moves; absent on a person's pin or one older than the server's
   * record of who set it. Server-derived. */
  surfaceAuto?: true;
  /** set when a bot (not the person) started this thread — its own or a
   * teammate's; the sidebar shows a quiet "opened by <name>" under the title */
  openedBy?: ThreadOpener;
  /** A parallel task: the conversation and request it answers. */
  parallelOf?: TaskParallelOf;
  /** What the last direct turn could reach, by source (shared/turn-connectors.ts). */
  connectors?: import("../../../shared/turn-connectors").TurnConnectors;
  /** set when a bot closed this thread with close_thread; the sidebar folds
   * it out of the default list (still under "show all", never deleted) and
   * the server clears it when a new turn starts there */
  closedBy?: ThreadCloser;
  /** when the person archived this thread: out of the default list, still
   * under show-all and search, and back the moment it needs them again;
   * absent = never archived. Syncs like every other task field. */
  archivedAt?: number;
  /** when the person snoozed this thread: 0 = until new activity (the
   * server clears it on the first wake), a future epoch ms = until then
   * (the server drops it from reads once past); absent = awake */
  snoozedUntil?: number;
  followUpMinutes?: number;
}

/** The bot that opened a thread on itself or a teammate. */
export interface ThreadOpener {
  botId: string;
  name: string;
  delegationId?: string;
  /** WireTask.openedBy.kind: a teammate's hand-off ("work", "pair") or an
   * AI client's conversation ("agent"); absent on a thread a bot opened. */
  kind?: "pair" | "work" | "agent";
  /** The opener's conversation a "work" thread was opened from. */
  threadId?: string;
  at: number;
}

/** The bot that closed a thread it opened (or one of its own). */
export interface ThreadCloser {
  botId: string;
  name: string;
  at: number;
}

export interface TaskUsage {
  input: number;
  output: number;
  /** cached share of `input` (context the model re-read); absent on records
   * from builds before it was tracked */
  cachedInput?: number;
  /** null until any turn reported a cost — most engines never do; records
   * from builds before cost existed lack the field entirely */
  costUsd: number | null;
  turns: number;
  /** the most recent settled turn on its own */
  lastTurn?: { input: number; output: number; cachedInput?: number; costUsd: number | null };
  /** what filled the model's window on the last model call, as the server says it (shared/wire.ts) */
  context?: import("../../../shared/wire").TaskUsage["context"];
}

export interface Bot extends Pick<import("../../../shared/wire").WireBot, "researchUnavailable"> {
  /** A bot the viewer knows only from a room it is in (groupMemberBots):
   * its name and look, nothing else; it cannot be opened. */
  publicProfile?: true;
  /** Owner selection, independent of engine approval mode. */
  toolScope?: ToolScope;
  waitingForTeammates?: boolean;
  /** WireBot.waitingOnTeammates: who "Waiting on a teammate" waits on, with what each owes. */
  waitingOnTeammates?: WireTeammateWait[];
  /** WireBot.waitingOn: the open card "Waiting for you" waits on. */
  waitingOn?: WaitingOnCard;
  /** Bot-to-bot conversations waiting on the viewer's approval
   * (WireBot.waitingApprovals): never listed, their cards join the open
   * conversation's approval box (parallel-approvals.ts). */
  waitingApprovals?: WireWaitingApproval[];
  /** Conversations with another bot, both ends (WireBot.botConversations). */
  botConversations?: WireBotConversation[];
  id: string;
  threadId: string;
  /** The bot's main thread, worked out by the server (WireBot.mainThreadId). */
  mainThreadId?: string;
  /** every context this bot has, newest first */
  tasks?: Task[];
  projects?: BotProject[];
  name: string;
  title: string;
  description: string;
  /** Standing instructions (SOUL.md). Canonical on the server; the file is a mirror. */
  soul?: string;
  /** The SOUL.md mirror on disk differs from the record; the Soul editor offers apply/discard. */
  soulDrift?: boolean;
  notifications: boolean;
  color: MausColor;
  mascotExpression?: string | null;
  /** Which body the bot wears. Unknown/absent values fall back to the cursor. */
  mascotBody?: MascotBodyId | null;
  /** Special-edition skin. Unknown/absent values wear none. */
  mascotSkin?: MascotSkinId | null;
  /** The bot's character and its look (shared/mascot-look.ts); absent means the owl. */
  mascotLook?: import("../../../shared/mascot-look").MascotLook | null;
  /** App-owned image attachment used for this bot's profile. */
  avatarUrl?: string | null;
  /** Mascot, or the crop applied to avatarUrl. */
  avatarCrop?: BotAvatarCrop;
  /** Zoom of a custom image. Absent means 1. */
  avatarZoom?: number;
  /** Horizontal point of the image kept in the crop, 0–1. Absent means center. */
  avatarFocusX?: number;
  /** Vertical point of the image kept in the crop, 0–1. Absent means center. */
  avatarFocusY?: number;
  /** App-owned image for the bot page banner. */
  bannerUrl?: string | null;
  /** Ready-made banner background when there is no image. */
  bannerPreset?: import("../../../shared/bot-banner").BotBannerPreset | null;
  /** Zoom of a custom banner image. Absent means 1. */
  bannerZoom?: number;
  /** Horizontal focal point of the banner image, 0–1. */
  bannerFocusX?: number;
  /** Vertical focal point of the banner image, 0–1. */
  bannerFocusY?: number;
  /** Optional banner effects. */
  bannerEffects?: import("../../../shared/bot-banner").BotBannerEffects | null;
  unread: boolean;
  busy?: boolean;
  /** what the bot is doing, as the harness sees it; busy is derived from it */
  activity?: "working" | "waiting-on-you" | "idle" | "no-signal" | "dead" | "parked.computer";
  /** The selected thread's turn-start anchor (epoch ms) while busy, else null;
   * fed to the Thinking timer so elapsed time survives thread switches. */
  turnStartedAt?: number | null;
  modelSelection: ModelSelection; /** Photos: the model that reads a message's pictures and writes that turn's answer; null while a clear is on its way. */ imageModelSelection?: { instanceId: string; model: string } | null; /** Server-derived, under Auto: a message with pictures finds a model that reads them (shared/picture-read.ts). */ autoPictures?: boolean;
  /** Driver kind this bot runs with. Absent: no choice of its own. */
  harness?: string;
  /** #4417: the context size this bot's turns run at (shared/context-size.ts);
   * null while a clear is on its way to the server. */
  contextWindow?: number | null;
  /** When Sagax compacts this bot's conversations: a share of the window (0
   * to 1) or tokens. Absent, or null while a clear is on its way: the server's. */
  compactAt?: number | null;
  /** Where this bot's turns run. Absent means the server (the fleet). */
  host?: { kind: "fleet" } | { kind: "machine"; userId: string; deviceId: string };
  /** Where this bot works. Absent means Auto. */
  computer?: "cloud" | "vm" | "local" | "browser" | "off";
  /** This bot's own computer order. Absent: follow the person's order. */
  computerOrder?: string[] | null;
  /** Enrolled unattended hosts attached from the Computer tab so this bot
   * has access by default (2026-11-01). Absent = none. */
  remoteHosts?: string[];
  /** Which cloud computer backs `computer: "cloud"`; absent means Boat. */
  cloudBackend?: CloudBackend;
  /** Allow Auto to prepare/start the managed VPS container. Off by default. */
  autoStartVps?: boolean;
  /** This bot's own desk stays on. Absent or false: stop after 10 minutes. */
  keepDesktopRunning?: boolean;
  /** where new tasks run their shell tools; absent = the private bot workspace */
  cwd?: string;
  /** Server-derived: the folder the tools use when cwd is unset, in the
   * person's server environment (/workspace/bots/<slug>). */
  workFolder?: string;
  /** auto mode: the bot approves its own tool permissions */
  autoApprove?: boolean;
  /** Explicit approval level; absent records use the legacy autoApprove bit. */
  approvalMode?: ApprovalMode;
  /** The bot's own level as its owner chose it, never a conversation's (WireBot.approvalSetting). */
  approvalSetting?: ApprovalMode;
  /** The level the open conversation really runs at, with why, when it is not approvalSetting (WireBot.approvalApplied). */
  approvalApplied?: import("../../../shared/approval-mode").AppliedApprovalLevel;
  /** how autonomously this bot may act on its own (shared/proactive-mode.ts); "off" = never, absent = the default (proactiveModeFor) */
  proactiveMode?: ProactiveMode;
  /** #2691: direct triggers per channel (shared/direct-triggers.ts). */
  directTriggers?: import("../../../shared/direct-triggers").DirectTriggers;
  /** #2048: remembered publish target id (sagax_page, …); the former sagax_artifact reads as sagax_page. */
  pageTargetDefault?: string;
  /** tools this bot may always use without asking */
  alwaysAllow?: string[];
  /** speak this bot's replies aloud as they settle */
  speakReplies?: boolean;
  /** #1329: the person's "do not finish until" sentence; absent = off */
  finishUntil?: string;
  /** #1329: relaunches Sagax starts on its own while it is not met; absent = 5 */
  finishUntilMaxRounds?: number;
  /** this bot's own voice id (falls back to the app-wide one) */
  voice?: string;
  /** #2125: voice chat speed; absent = 1x */
  voiceSpeed?: number;
  callHistoryMessages?: number;
  /** #2125: voice chat language code or "auto"; absent = auto-detect */
  voiceLanguage?: string;
  /** whether this bot may send voice notes (on unless switched off) */
  voiceNotes?: boolean;
  /** #2121: Auto (absent) or Off. */
  memeReplies?: "auto" | "off";
  /** #2622: absent/true = collaborators may create routines on this bot. */
  collaboratorsCreateRoutines?: boolean;
  /** whether this bot may write email draft cards (on unless switched off) */
  emailDrafts?: boolean;
  /** #2747: a bot on a Grok engine loads its account's grok.com connectors (off unless switched on) */
  grokAccountConnectors?: boolean;
  /** whether this bot uses native memory (on unless switched off) */
  memoryEnabled?: boolean;
  /** whether this bot's turns use the loop guard (on unless switched off; workspace setting still applies) */
  loopGuard?: boolean;
  /** who gets this bot's team-memory cards: its section (absent, "shared") or only those who see the bot and the conversation ("private") */
  teamMemorySharing?: "shared" | "private";
  pinned?: boolean;
  hidden?: boolean;
  /** Sidebar section this bot renders under; absent = unsectioned. */
  section?: string;
  /** the one message pinned to the top of this bot's active thread */
  pinnedMessageId?: string;
  /** This sidebar section's primary coordinator. */
  /** The owner's Primary Bot (one per person), under its former wire name. */
  chiefOfStaff?: boolean;
  /** Additional teams the owner explicitly lets this Primary Bot work with. */
  managedSections?: string[];
  /** I2: the team settings this bot set itself; the team leaves them alone. */
  teamOverrides?: Array<"model" | "computer">;
  /** When this bot wants to talk to another bot (ask_bot/delegate_bot),
   * pause and ask the user first. Off by default. */
  approvePeerComms?: boolean;
  /** Explicit peer allow-list (bot ids); absent = every bot in its section,
   * `[]` = none. Read-only on the web today; here so the settings dialog can
   * refetch the overview when the server changes it. */
  peers?: string[];
  /** 2026-10-21 (parité 1C): who it writes to without a card
   * (shared/allowed-recipients.ts). */
  allowedRecipients?: string[];
  outbound?: { policy: "ask" | "allow"; dailyCap: number };
  fallback?: Array<{ instanceId: string; model: string }>;
  /** Per bot since 2026-10-15 (server/bots/bot-runtime-settings.ts), edited in
   * the bot editor. Absent: the server default (or, for busySend, the
   * person's own earlier default). */
  maxConcurrentThreads?: number;
  maxParallelPerPerson?: number;
  busySend?: "ask" | "steer" | "parallel" | "after";
  automaticRecovery?: { enabled: boolean; backup?: ModelSelection };
  /** #1098: per-turn anti-loop limits its owner set (shared/turn-limits.ts). */
  turnLimits?: { roomPosts?: number; threadsOpened?: number; roomsCreated?: number };
  /** #1137, organization server: who pays for this bot's replies (its own
   * choice; absent: `turnPayerDefault`, which the server computes). */
  turnPayer?: "owner" | "speaker";
  turnPayerDefault?: "owner" | "speaker";
  /** Whether this bot gets the app's built-in browser (Browser tab). On unless switched off. */
  browser?: boolean;
  /** Memory upkeep (Bot settings → Memory): background capture and the
   * nightly tidy-up. On unless explicitly false. */
  memoryUpkeep?: boolean;
  /** Skill learning (Bot settings > Skills): revise skills after a failure
   * or correction, propose one after a long task. On unless false. */
  skillLearning?: boolean;
  skillEditors?: "self" | "primary" | "peers";
  maxReplyActions?: number | null;
  /** Built-in plugins this bot switched (shared/builtin-plugins.ts): absent
   * or true on, false off. */
  builtinPlugins?: Record<string, boolean>;
  /** #4359: the person's products switched for this bot (false: off). */
  products?: Record<string, boolean>;
  /** Prompt-cache keep-warm for this bot's Claude threads: true/false
   * overrides the workspace setting, absent follows it (null clears over PATCH). */
  cacheKeepWarm?: boolean | null;
  /** Which app-wide MCP servers (Plugins → MCP servers) this bot mounts, by
   * name. Absent = every enabled server; [] = none (null clears over PATCH). */
  mcpServers?: string[] | null;
  /** The account each MCP server signs in with for this bot (absent: the
   * server's default account; null clears over PATCH). */
  mcpAccounts?: Record<string, string> | null;
  /** Named browser profile id (config.browserProfiles); absent/null = the
   * bot's own session (null is how a clear travels over PATCH). */
  browserProfile?: string | null;
  /** Who may see this bot on a shared workspace; only admins receive it. */
  visibility?: BotVisibility;
  /** Lowercased user id of the person who created this bot. */
  ownerUserId?: string;
  /** Who confirmed the Full access warning for this bot, once
   * (server/org/org-full-access.ts). */
  fullAccessConsent?: { principalId: string; at: number };
  directGrants?: string[];
  /** Slice 4: grants with levels (user: or team: targets). */
  grants?: { target: string; level: "use" | "run" | "edit" | "manage"; by: string; at: number }[];
  /** Where a shared or organization package put this bot (its provenance line). */
  installedPackage?: InstalledPackageMetadata;
  messages: Message[];
  /** The server answered a bounded page and older messages remain in storage.
   * Absent on an unpaged response, which always carries the whole thread. */
  hasMore?: boolean;
  /** Renderer-only: a deleted selection moved to a thread whose full
   * transcript has not arrived yet. Never carry the deleted chat into it. */
  awaitingThreadSnapshot?: boolean;
  /** Renderer-only: the thread a switch in this window is opening, until its
   * snapshot lands (taskSwitched). The server announces the switch before it
   * answers it, so meanwhile this is the thread on screen, never threadId:
   * the one left behind is not read by being left (the "bot" frame). */
  switchingTo?: string;
  /** Renderer-only: the page of `switchingTo` this window last read
   * (src/lib/thread-page-cache.ts), drawn while the switch is under way and
   * replaced by the switch's own page (taskSwitched). Read-only on screen. */
  switchPreview?: { threadId: string; messages: Message[]; hasMore?: boolean; activeLeafId?: string | null };
  /** leaf of the visible conversation branch (see visibleMessages) */
  activeLeafId?: string | null;
}

export interface BotProject {
  id: string;
  name: string;
  emoji?: string;
}

export type ProjectUpdatePatch = { name?: string; emoji?: string | null; project?: { description?: string | null; place?: { where: string; device?: string; folder?: string } | null } };
/** Who owns a set of thread folders: a bot (the default) or a group. */
export type FolderOwnerKind = "bot" | "group";
/** The organization fields of a person conversation's thread; null clears. */
export type GroupTaskUpdatePatch = { pinnedMessageId?: string | null; archivedAt?: number | null; snoozedUntil?: number | null; projectId?: string | null; pinned?: boolean; closed?: boolean };
/** Sent on every API request: this client knows a conversation with a
 * person has threads, so the server answers with the thread this person has
 * open (server/people/people-dms.ts). */
export const PERSON_THREADS_HEADER = "x-sagax-person-threads";

/** A conversation uses its own execution settings; the sidebar keeps the
 * original bot's aggregate presence and profile defaults. */
/** The level each of a bot's threads runs at: its own, else the bot's (as
 * currentTaskBot resolves it). */
export function threadApprovalModes(bot: Pick<Bot, "approvalMode" | "autoApprove" | "tasks">): ApprovalMode[] {
  return (bot.tasks ?? []).map((task) => approvalModeFor({
    approvalMode: task.approvalMode ?? (task.autoApprove === undefined ? bot.approvalMode : undefined),
    autoApprove: task.autoApprove ?? bot.autoApprove,
  }));
}

export function currentTaskBot(bot: Bot, threadId = bot.threadId): Bot {
  const task = bot.tasks?.find((candidate) => candidate.threadId === threadId);
  if (!task) return bot;
  // the model this thread runs on and the server's Auto answer for it (shared/picture-read.ts)
  const conversation = threadConversation(bot, threadId);
  return {
    ...bot,
    threadId,
    modelSelection: conversation.modelSelection,
    autoPictures: conversation.autoPictures,
    // the bot's level, live, unless this thread holds an exception (#1169)
    ...threadApprovalFields(bot, task),
    activity: task.activity ?? bot.activity,
    busy: task.busy ?? (task.activity === "working" || task.activity === "waiting-on-you"),
    unread: task.unread ?? bot.unread,
    pinnedMessageId: task.pinnedMessageId,
    turnStartedAt: task.turnStartedAt ?? null,
    waitingForTeammates: task.waitingForTeammates ?? false,
  };
}

export type TaskUpdatePatch = Partial<Pick<Task, "modelSelection" | "approvalMode" | "autoApprove" | "pinnedMessageId" | "followUpMinutes">> & {
  confirmFullAccess?: boolean;
  /** Organization server: the owner grants Full over HTTP; the server
   * checks the policy, the owner and the one-time confirmation. */
  organizationFullAccess?: boolean;
  acknowledgeLocalAuto?: boolean;
  updateBotDefault?: boolean;
  projectId?: string | null;
  archivedAt?: number | null;
  snoozedUntil?: number | null;
  /** null = follow the bot's Works on again */
  surface?: Task["surface"] | null;
  /** false clears the pin */
  pinned?: boolean;
  link?: string | null;
};

export function taskPatchFields(patch: TaskUpdatePatch): Partial<Task> {
  const { confirmFullAccess: _fullConsent, organizationFullAccess: _orgFull, acknowledgeLocalAuto: _localAck, updateBotDefault: _modelDefault, projectId, archivedAt, snoozedUntil, surface, pinned, link, ...fields } = patch;
  return { ...fields,
    ...(projectId === undefined ? {} : { projectId: projectId ?? undefined }),
    ...(archivedAt === undefined ? {} : { archivedAt: archivedAt ?? undefined }),
    ...(snoozedUntil === undefined ? {} : { snoozedUntil: snoozedUntil ?? undefined }),
    // A person's pin or unpin is never the machine's record.
    ...(surface === undefined ? {} : { surface: surface ?? undefined, surfaceAuto: undefined }),
    ...(pinned === undefined ? {} : { pinned: pinned ? true : undefined }),
    ...(link === undefined ? {} : { link: link ?? undefined }) };
}

/** A snapshot must not move a thread backwards in the list. Local bumps can
 * race an older bot frame that was built before the message landed. */
export function mergeTaskStamps<T extends { threadId: string; updatedAt?: number }>(previous: T[] | undefined, incoming: T[] | undefined): T[] | undefined {
  if (!incoming) return previous;
  const prior = new Map((previous ?? []).map((task) => [task.threadId, task.updatedAt]));
  return incoming.map((task) => {
    const local = prior.get(task.threadId);
    if (typeof local !== "number") return task;
    const remote = task.updatedAt;
    const updatedAt = typeof remote === "number" ? Math.max(local, remote) : local;
    return updatedAt === task.updatedAt ? task : { ...task, updatedAt };
  });
}

export function bumpThreadUpdatedAt(state: AppState, threadId: string, at: number): AppState {
  if (!Number.isFinite(at)) return state;
  const advance = <T extends { threadId: string; updatedAt?: number }>(tasks: T[] | undefined) =>
    tasks?.some((task) => task.threadId === threadId)
      ? tasks.map((task) => task.threadId === threadId ? { ...task, updatedAt: Math.max(task.updatedAt ?? 0, at) } : task)
      : tasks;
  return {
    ...state,
    bots: state.bots.map((bot) => {
      const tasks = advance(bot.tasks);
      return tasks === bot.tasks ? bot : { ...bot, tasks };
    }),
    groups: state.groups.map((group) => {
      const tasks = advance(group.tasks);
      return tasks === group.tasks ? group : { ...group, tasks };
    }),
  };
}

export function rewindThreadUpdatedAt(state: AppState, threadId: string, messages: { at: number }[], createdAt: number): AppState {
  const at = messages.reduce((max, message) => Math.max(max, message.at || 0), createdAt);
  const apply = <T extends { threadId: string; updatedAt?: number }>(tasks: T[] | undefined) =>
    tasks?.map((task) => task.threadId === threadId ? { ...task, updatedAt: at } : task);
  return {
    ...state,
    bots: state.bots.map((bot) => bot.tasks?.some((task) => task.threadId === threadId) ? { ...bot, tasks: apply(bot.tasks) } : bot),
    groups: state.groups.map((group) => group.tasks?.some((task) => task.threadId === threadId) ? { ...group, tasks: apply(group.tasks) } : group),
  };
}

/** The New divider for a conversation being opened. One that opens unread
 * gets a fresh one; opening the same conversation again keeps its divider,
 * and any other conversation has none. */
export function openedUnreadDivider(state: AppState, threadId: string, unread: boolean, messages: readonly Message[], lastReadMessageId?: string, hasMore?: boolean): AppState["unreadDivider"] {
  return unread
    ? unreadDividerFor(threadId, messages, lastReadMessageId, hasMore)
    : placeUnreadDivider(state.unreadDivider?.threadId === threadId ? state.unreadDivider : null, threadId, messages, Boolean(hasMore));
}

/** The visible conversation: walk parentId links from the active leaf back
 * to the root. Falls back to the flat list for pre-branching payloads. */
export function visibleMessages(bot: Pick<Bot, "messages" | "activeLeafId">): Message[] {
  const cached = shownBranches.get(bot.messages);
  if (cached && cached.leafId === bot.activeLeafId) return cached.shown;
  const shown = withoutLeakedTokens(activeBranch(bot));
  shownBranches.set(bot.messages, { leafId: bot.activeLeafId, shown });
  return shown;
}

// One shown branch per transcript array and leaf: the sidebar rows, the
// composer and the chat ask for it on each store change, and an unchanged
// transcript hands back the same array and messages (so memos keyed on them
// hold, a cleaned line included).
const shownBranches = new WeakMap<readonly Message[], { leafId: string | null | undefined; shown: Message[] }>();

function activeBranch(bot: Pick<Bot, "messages" | "activeLeafId">): Message[] {
  const leafId = bot.activeLeafId;
  if (!leafId) return bot.messages;
  const byId = new Map(bot.messages.map((m) => [m.id, m]));
  if (!byId.has(leafId)) return bot.messages;
  const path: Message[] = [];
  let cur = byId.get(leafId);
  while (cur) {
    path.push(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return path.reverse();
}

/** GET /api/config — configured flags only; secrets are never echoed. */
export interface ConfigStatus {
  xai?: { configured: boolean };
  mistral?: { configured: boolean };
  cerebras?: { configured: boolean };
  groq?: { configured: boolean };
  deepseek?: { configured: boolean };
  /** Legacy status field, retained for older servers. New servers return false. */
  anthropic?: { configured: boolean; everyClaudeBot?: boolean };
  openai?: { configured: boolean };
  openrouter?: { configured: boolean };
  openaiCompat?: { configured: boolean; url?: string; model?: string };
  /** 2026-10-30: the named OpenAI-compatible servers (never their keys). */
  openaiCompatServers?: Array<{ local?: boolean; instanceId: string; name: string; url: string; configured: boolean }>;
  /** Capabilities lot 4: changes when the organization's declarations do
   * (Plugins reads its capabilities again). */
  orgCapabilities?: { revision: string };
  /** the features this server runs with (every one in the
   * source-available edition); Settings shows only what works here. */
  edition?: {
    edition: "oss" | "enterprise";
    features: string[];
  };
  /** a fleet agent exists on this server (Settings → Installations) */
  fleet?: { available: boolean };
  budgets?: { monthlyUsd?: number; warnAtPercent?: number };
  billing?: { currency?: string; prices?: Record<string, { inputPerMillion: number; outputPerMillion: number; cachedInputPerMillion?: number }> };
  /** `included`: cloud computers come with Cloud Pro, no key is saved. */
  box: { configured: boolean; included?: boolean };
  /** Meta AI API key status (never the key). */
  meta?: { configured: boolean };
  vps: { configured: boolean; sshAlias: string };
  rooms: { turnTimeoutMinutes: number };
  /** Per-call ceiling (minutes) for a bot's MCP tools. Absent from servers
   * older than the setting; read it with mcpCallTimeoutMinutes(). */
  mcp?: { callTimeoutMinutes: number };
  /** Visible slice of the new-bot template. Absent effort means no level is sent. */
  newBotDefaults?: {
    profile?: {
      modelSelection?: ModelSelection;
      approvalMode?: "ask" | "auto" | "full" | "custom";
      computer?: "cloud" | "vm" | "local" | "browser" | "off" | null;
    };
  };
  threads?: { maxConcurrentPerBot: number; maxParallelPerPerson?: number; eventLogMaxBytes?: number; eventLogRetentionDays?: number };
  automaticRecovery?: { enabled: boolean; backup?: ModelSelection };
  /** Prompt-cache keep-warm for idle Claude threads. Absent from older servers; on unless disabled. */
  cacheKeepWarm?: { enabled: boolean; windowMinutes: number };
  localVm: { mode: "shared" | "per-bot" | "pool"; maxInstances: number; idleTimeoutMinutes?: number; memoryGb?: number; cpus?: number };
  /** `providerKeys`: names of the keys saved for OpenCode's other
   * providers, never the keys. */
  opencodeGo?: { configured: boolean; providerKeys?: string[] };
  /** Voice. `configured` = the engine has what it needs (an ElevenLabs or
   * Fish Audio key, or a Chatterbox server address); `ready` = that AND a voice, which is
   * what it takes to actually speak. The key itself is never echoed back;
   * `baseUrl`/`model` are Chatterbox settings, not credentials. */
  tts?: {
    configured: boolean;
    ready: boolean;
    voice: string;
    provider?: "elevenlabs" | "fish" | "system" | "chatterbox" | "xai";
    baseUrl?: string;
    model?: string;
    /** Fish Audio speech model; present only while Fish is the provider. */
    fishModel?: import("../../../shared/fish-models").FishTtsModel;
    /** ElevenLabs voice comes with Cloud Pro; no key is saved. */
    included?: boolean;
    /** Which voice keys are saved, whatever the engine (2026-10-14). Grok
     * voice uses the xAI key (`xai.configured`). Absent on older servers. */
    keys?: { elevenlabs: boolean; fish: boolean };
  };
  /** The decision model's status (`./decider-status`). */
  decider?: DeciderStatus;
  /** Live calls (OpenAI GPT-Live): configured-or-not, never the key. */
  live?: LiveSettings;
  /** Shared write-only credential for on-demand GPT Image avatars. */
  imageGen?: {
    configured: boolean;
    provider?: "openai" | "xai" | "custom";
    model?: string;
    customUrl?: string;
    customModel?: string;
    openaiConfigured?: boolean;
    xaiConfigured?: boolean;
    customKeyConfigured?: boolean;
  };
  /** who's using the app: collected in onboarding, shown in the sidebar.
   * For someone signed in to another person's server, the server fills it
   * with their own identity (see `viewer`). */
  profile?: { name: string; email: string; aboutMe?: string; avatarUrl?: string };
  /** Who is looking, as the server knows them. Absent from older servers. */
  viewer?: ConfigViewer;
  /** UI language override; "" (or absent) follows the system language. */
  language?: string;
  /** Opt-in flags. Absent means off. */
  features?: { skillAuthoring: boolean; skillReview?: boolean; skillReviewSteps?: number; showToolCalls?: boolean; browser?: boolean; sharedComputers?: boolean; claudeUserMcp?: boolean; claudeUserSkills?: boolean; llmThreadTitles?: boolean; routinesInConversation?: boolean; connectedApps?: boolean; vpsComputer?: boolean; boatComputer?: boolean; decisionModel?: boolean; dataWindow?: boolean; meetingNotetaker?: boolean; routineGroupSettings?: boolean; shareBotFiles?: boolean; skillsLibrary?: boolean; savedSteps?: boolean; autoRecall?: boolean };
  /** Loop guard: on by default; workspace can turn it off. */
  loopGuard?: { enabled: boolean; steerAt: number; stopAt?: number; correctiveRounds: number };
  /** First-run progress: whether the welcome tour was finished and which
   * one-time hints were dismissed. Server-owned so it follows the workspace. */
  onboarding?: OnboardingStatus;
  /** Which browser this server can give bots: the desktop app's surface, the
   * agent-browser engine, or nothing yet (with the reason). */
  browserEngine?: BrowserEngineSummary;
  /** Named browser sessions any bot can be pointed at. */
  browserProfiles?: BrowserProfile[];
  /** Organization server (#1098): the viewer sets their own Experimental
   * switches and browser profiles (/api/me/experimental). */
  personalSettings?: boolean;
  /** The enrolled organisation's read-only desktop policy; null when this
   * desktop is not enrolled or its Admin sends no policy. */
  managedPolicy?: ManagedPolicySummary | null;
  /** Organization server: the model providers (engine instance ids) its
   * admin allows in Perspicax; null or absent means every provider
   * (shared/org-allowed-engines.ts). Refreshed by the config frame. */
  allowedEngines?: string[] | null;
  /** D-20261126-018: the providers its admin hid in Perspicax, left out of
   * every menu for a new choice; the one a bot is on stays in its own menu
   * (shared/offered-engines.ts `engineHidden`). */
  hiddenEngines?: string[];
  /** 2026-10-30: a person's own subscription or key may run an engine
   * outside `allowedEngines` (Perspicax, off by default). */
  ownAccountsOutsideList?: boolean;
  /** 2026-10-30 (lot 2): the models the organization turned off in
   * Perspicax, `<engine>/<model>` (shared/offered-models.ts). */
  disabledModels?: string[];
  /** The models the signed-in person turned off (Settings > Models); on a
   * solo server, the installation's own. */
  myDisabledModels?: string[];
  /** Organization server: new threads start confidential unless the person
   * picks an ordinary one (Settings > Organisation). */
  confidentialThreadsByDefault?: boolean;
  /** An OMB Cloud home in the upstream project. Sagax runs no Cloud, so no
   * server of ours sets it; kept optional so the shared place logic
   * (src/lib/place-view.ts) reads it as absent. */
  cloudHome?: boolean;
}

/** Mirrors ViewerIdentity in server/people/viewer-identity.ts. */
export interface ConfigViewer {
  /** The operator at the server's computer, or a device they paired. */
  operator: boolean;
  principalId: string | null;
  email: string;
  name: string;
  role: "owner" | "admin" | "member" | null;
  /** The server lets this viewer create a bot. */
  canCreateBots: boolean;
  /** Organization server: a Perspicax admin lets this person use shared
   * bots only (no creating, editing or owning a bot). */
  botsReadOnly?: true;
  /** Why (2026-10-09): `permission` when their profile lacks bots.create;
   * absent when the person sheet says use only. */
  botsReadOnlyReason?: "permission";
  /** The operator's name, for their lines that carry no sender. */
  operatorName?: string;
  /** Organization server: Perspicax owns this person's name and email
   * (read-only here; src/lib/profile-management.ts). */
  profileManagedBy?: "perspicax";
  profileManageUrl?: string;
  /** Their Perspicax avatar as this server serves it. */
  avatarUrl?: string;
  /** Which installation screens this viewer may change. Absent on an older server. */
  capabilities?: ViewerCapabilities;
  /** Organization server (2026-10-09): the permissions this person holds
   * (shared/permissions.ts); every key for an admin. Absent elsewhere and
   * on an older server (src/lib/viewer.ts viewerCan falls back). */
  permissions?: string[];
  permissionsSource?: "admin" | "perspicax" | "defaults";
}

export interface ManagedPolicySummary {
  organizationName: string;
  version: number;
  companyModelsOnly: boolean;
  allowedEngines: "all" | string[];
  mcp: { allowCustom: boolean; allowlist: string[] };
  computers: { thisComputer: boolean; localVm: boolean; box: boolean; vps: boolean };
  remoteAccess: boolean;
}

export interface BrowserEngineSummary {
  kind: "engine" | "unavailable";
  reason?: string;
  installable?: boolean;
  version?: string;
  installing?: boolean;
  installError?: string;
}

export interface BrowserProfile {
  id: string;
  name: string;
  /** Read-only durable Electron routing inherited from legacy profiles.
   * Config PATCH payloads must omit it. */
  partitionId?: string;
  /** The viewer's own profile on an organization server (#1098,
   * shared/person-settings.ts): set through /api/me/experimental, never in a
   * config PATCH. */
  personal?: boolean;
}

// Every section the server's config frame carries. A section left out here
// is wiped from state.config whenever a live frame lands, so whichever of a
// save's own response and its broadcast frame arrives last decides what
// Settings shows (a saved key's Test button used to vanish that way).
export type ConfigStatusFrame = Pick<
  ConfigStatus,
  "xai" | "mistral" | "cerebras" | "groq" | "deepseek" | "anthropic" | "openai" | "openrouter" | "openaiCompat" | "fleet" | "box" | "meta" | "vps" | "rooms" | "mcp" | "threads" | "automaticRecovery" | "cacheKeepWarm" | "localVm" | "opencodeGo" | "tts" | "decider" | "imageGen" | "live" | "profile" | "language" | "features" | "loopGuard" | "onboarding" | "browserEngine" | "browserProfiles" | "personalSettings" | "edition" | "budgets" | "billing" | "managedPolicy" | "viewer" | "allowedEngines" | "hiddenEngines" | "ownAccountsOutsideList" | "disabledModels" | "myDisabledModels" /* The one section a frame may leave out: a solo or older server's frame never carries the confidential-by-default switch, and reduce-config.ts keeps the saved value, so the omission is never read as off */ | "confidentialThreadsByDefault" | "orgCapabilities"
>;

export function configStatusFromFrame(frame: ConfigStatusFrame): ConfigStatus {
  return {
    xai: frame.xai,
    mistral: frame.mistral,
    cerebras: frame.cerebras,
    groq: frame.groq,
    deepseek: frame.deepseek,
    anthropic: frame.anthropic,
    openai: frame.openai,
    openrouter: frame.openrouter,
    openaiCompat: frame.openaiCompat,
    fleet: frame.fleet,
    box: frame.box,
    meta: frame.meta,
    vps: frame.vps,
    rooms: frame.rooms,
    mcp: frame.mcp,
    threads: frame.threads,
    automaticRecovery: frame.automaticRecovery,
    cacheKeepWarm: frame.cacheKeepWarm,
    localVm: frame.localVm,
    opencodeGo: frame.opencodeGo,
    tts: frame.tts,
    decider: frame.decider,
    imageGen: frame.imageGen,
    live: frame.live,
    profile: frame.profile,
    language: frame.language,
    features: frame.features,
    loopGuard: frame.loopGuard,
    onboarding: frame.onboarding,
    browserEngine: frame.browserEngine,
    browserProfiles: frame.browserProfiles,
    personalSettings: frame.personalSettings,
    edition: frame.edition,
    budgets: frame.budgets,
    billing: frame.billing,
    managedPolicy: frame.managedPolicy,
    viewer: frame.viewer,
    allowedEngines: frame.allowedEngines,
    hiddenEngines: frame.hiddenEngines,
    ownAccountsOutsideList: frame.ownAccountsOutsideList,
    disabledModels: frame.disabledModels,
    myDisabledModels: frame.myDisabledModels,
    confidentialThreadsByDefault: frame.confidentialThreadsByDefault,
    orgCapabilities: frame.orgCapabilities,
  };
}

/** How an engine gets installed — declared by its driver, mirrors
 * EngineInstall in server/contracts.ts. Absent for engines that need no
 * local binary. `command` omits platforms that have no one-liner. */
export interface EngineInstall {
  /** The server's platform, not the browser device's operating system. */
  platform?: "darwin" | "win32" | "linux";
  command?: Partial<Record<"darwin" | "win32" | "linux", string>>;
  docsUrl?: string;
  signInCommand?: string;
  needsNode?: boolean;
  managed?: { label: string; downloadBytes: number };
  /** the server can install or update this engine itself, no terminal */
  server?: { package: string };
  /** configured with a key in Settings → API keys, not in a terminal */
  settings?: "connections";
  /** the setup card takes a masked access key */
  apiKey?: boolean;
}

/** One row of GET /api/instances — the model picker's data. */
export interface InstanceInfo {
  instanceId: string;
  /** Metadata of this viewer's own compatible server. Never a credential. */
  providerAccount?: { provider: string; serverId: string };
  driverKind: string;
  displayName: string;
  /** Optional presentation override belonging to this instance, independent
   * of the driver that runs it. */
  icon?: import("../../../shared/provider-icon").ProviderIcon;
  /** Company instances are owned by the desktop parent, never editable here. */
  readOnly?: boolean;
  /** This server's image pins the engine (engines.lock.json): do not update it in place. */
  pinned?: boolean;
  managed?: { organizationId: string; organizationName: string };
  /** The enrolled organisation's desktop policy does not allow bots to run on
   * this instance: shown, but disabled, with the server's reason. */
  policy?: { organizationName: string; reason: string };
  snapshot: EngineDiagnostic & {
    state: "available" | "unavailable";
    authenticated?: boolean;
    chatgptPlan?: boolean;
    authenticationUnavailableReason?: string;
    account?: { email?: string; organization?: string; method?: "login" | "api-key" };
    version?: string | null;
    /** A newer provider version unlocks capabilities, but this installed
     * version and its current models remain usable. */
    update?: {
      title: string;
      message: string;
      command: string; serverInstall?: false;
    };
    /** a reported cost on a subscription is notional; the UI says so */
    billing?: "metered" | "subscription";
    /** a standing condition worth a look, with nothing to run */
    warning?: {
      title: string;
      message: string;
    };
  };
  models: { default: string; issue?: ModelListIssue; /** #6256: the last good read, served while the next one cannot be made. */ kept?: "last"; options: Array<{ id: string; label: string; custom?: boolean; loaded?: boolean; local?: boolean; localNetwork?: boolean; anthropic?: boolean; server?: string; sharedBy?: string; provider?: string; contextWindow?: number; contextWindows?: number[]; variants?: ModelVariantOption[];
    /** #3085: a pi row the person's (or the organization's) key pays for. */
    keyPaid?: boolean;
    /** Per-model reasoning levels and default (shared/model-capabilities.ts). */
    effortLevels?: EffortLevel[]; defaultEffort?: EffortLevel; /** False when this model is known not to read pictures. Absent: the server did not say. */ images?: boolean }> };
  capabilities?: import("../../../shared/recovery-compatibility").RecoveryCapabilities & {
    effortLevels?: readonly EffortLevel[];
    modelVariants?: boolean;
    queueing?: boolean;
    steerImages?: boolean;
    /** This engine can answer a bounded review prompt without changing the
     * bot's active conversation. */
    approvalReview?: boolean;
    /** Its own shell, file and web tools stay off the Sagax server. An
     * organization server offers only these engines. */
    withholdsHostTools?: boolean;
  };
  /** `custom` agents sit below the rail divider — no subscription catalog. */
  access?: "subscription" | "custom" | "api";
  /** `signOut`: the browser may remove the stored sign-in to switch accounts. */
  authentication?: { method: "device-code" | "paste-code" | "browser" | "browser-pkce" | "open-link"; signOut?: boolean };
  install?: EngineInstall;
  /** Configured CLI path override — set ONLY when the user overrode it;
   * absent means the driver default is in effect. */
  cli?: string;
  /** Driver's default binary name (e.g. "claude"). */
  cliDefault?: string;
  /** A newer release of a command-line tool this person installed. A click updates it. */
  cliToolUpdate?: { state: "offered"; current: string; latest: string };
  /** Absolute paths of every default binary found on PATH, PATH order. */
  cliCandidates?: string[];
  /** Server-owned Claude profile; a saved directory does not prove sign-in. */
  claudeAccount?: { configDir: string; signInCommand: string; signInShell: "powershell" | "sh"; isDefault: boolean };
  /** This engine can leave large temporary files behind on this server
   * (Antigravity on Windows); Settings offers to clear them. */
  freeUpSpace?: boolean;
}

/** A category of the Achievements page: one of the catalog, All, or the shared settings. */
export type AchievementsCategory = AchievementCategory | "all" | "settings";

export type { AppSettingsSection, BotSettingsSection };

export interface ModelVariantSession {
  instanceId: string;
  model: string;
  turnId: string;
  startedAt: string;
  acceptingUpdates: boolean;
  variants?: { options: ModelVariantOption[]; currentValue?: string };
}

/** #2149: the bot panel tabs a person picks (Computer is the computer view). */
export type BotPanelPickedTab = PanelTab;

/** #2149: what the bot panel showed when the header pill closed it. */
export interface LastBotPanel {
  botId: string;
  computer: boolean;
  tab: BotPanelPickedTab;
  section: BotSettingsSection;
  expand: boolean;
}

export interface AppState {
  bots: Bot[];
  groups: Group[];
  /** Persisted named teams; older servers omit this, so clients also derive labels. */
  sections?: string[];
  instances: InstanceInfo[];
  /** Session discoveries stay with their conversation and never enter persisted settings. */
  modelVariantSessions: Record<string, ModelVariantSession>;
  /** Per thread: the model the engine really ran, when it is not the one picked (the person's own session does not offer the pick). Cleared when the next turn starts. */
  /** #1154: what the last turn of a thread ran on when it is not the pick;
   * `actualInstanceId` when it ran on another engine the person pays for. */
  modelFallbacks?: Record<string, { instanceId: string; requested: string; actual: string; actualInstanceId?: string }>;
  config: ConfigStatus | null;
  /** The Live call the harness is running, including a call that has just
   * ended; null when no call is known. Follows `live.call` SSE frames and
   * the initial `/api/live/call` snapshot. */
  liveCall: LiveCallState | null;
  /** Counts the `live.call` frames folded in, so a `/api/live/call` lookup
   * that was out while one landed is known to be older news. */
  liveCallVersion: number;
  /** The request order of the newest lookup answer applied: an earlier
   * lookup that comes back after it is older news too. */
  liveCallLookupSeq: number;
  /** selected chat — a bot id OR a group id */
  selectedId: string;
  /** The person's sidebar hidden keys (src/lib/sidebar-hidden.ts): a
   * restored or fallback selection never lands on one of them. */
  sidebarHiddenKeys: ReadonlySet<string>;
  activeView: "chat" | "team-map" | "routines" | "code" | "remote-sessions" | "achievements" | "pages" | "apps" | "memory" | "profile" | "browse-bots" | "projects" | "inbox";
  projectsFocus: { botId: string; projectId: string } | null; // the project page open in activeView "projects" (src/components/projects/ProjectsPage.tsx)
  /** What the Inbox page was last asked to show (activeView "inbox", src/lib/inbox-page.ts); `nonce` grows with every request. */
  inboxRequest: InboxTrayOpen;
  /** My profile's view (#6129, #6476, src/lib/profile-views.ts): kept by every Tools page action, drawn in the profile's frame. */
  profileView: ProfileViewState;
  /** Staged solo-Sagax copy for the org-import window. */
  orgImportStaged: OrgImportDocument | null;
  /** Org import centred window is open. */
  orgImportOpen: boolean;
  /** Archived bots centred window is open. */
  archivedBotsOpen: boolean;
  routines: Routine[];
  routineRuns: RoutineRun[];
  routinesLoadState: "loading" | "ready" | "error";
  /** Where the app's loaded routine runs begin (`GET /api/routines?since=`); null until hydrated or when every run is loaded. */
  routineRunsSince: number | null;
  /** Older runs only the Routines table's trend asked for (each routine's newest few): kept apart from `routineRuns`, so the run log and the figures never show a partial older set. */
  routineTrendRuns: RoutineRun[];
  /** 2026-10-28: each bot's routine folders in order (shared/routine-folders.ts). */
  routineFolders: Record<string, string[]>;
  routinesFocus: { triggerId?: string; section?: "schedule" | "logs" | "webhooks"; view?: "calendar" | "list"; botId?: string; routineId?: string; runStatus?: RoutineRunStatusFilter; /** The run log's period (the Overview's "View failed runs" keeps its cards'). */ period?: "day" | "week" | "month"; runId?: string; /** Opens this routine's editor in the side panel. */ editRoutineId?: string; nonce: number };
  /** The Code section (src/components/code/CodePage.tsx): the run it opens,
   * or the list when none. */
  codeFocus: { runId?: string; nonce: number };
  webhooks: WebhookTrigger[];
  webhookAttempts: WebhookAttempt[];
  webhookIngress: WebhookIngressStatus | null;
  /** Signed-in Microsoft connectors a typed trigger can subscribe through. */
  webhookGraphConnectors: GraphConnectorOption[];
  settingsOpen: boolean;
  dotsWorkBotId?: string | null;
  /** The panel opened from a split-view section's pill: that section's bot
   * (settings or computer) or group, always at the window's right edge.
   * null: the panel is the main chat's. One panel at a time; it clears when
   * the panel closes. */
  panelOwner: PanelOwner | null;
  /** The person whose details fill the right panel (principal id), or null. */
  personPanelId: string | null;
  /** A memory record open in the right panel, or null. One record at a time. */
  memoryRecordId: string | null;
  /** Artifact open in the shared right docked panel, or null. */
  artifactPanel: { botId: string; artifactId: string; title: string } | null;
  /** True while Capabilities (Connect apps) is open as its centred modal
   * (activeView "apps"). Kept in sync with activeView for callers that
   * still read pluginsOpen. */
  pluginsOpen: boolean;
  /** "mcp" when a bot's Add > MCP servers sent the person there to add a
   * server: Plugins opens on Manage in a scope whose "+ Add" adds one
   * (src/lib/plugin-scope.ts initialPluginScope). */
  pluginsSurface: "apps" | "mcp";
  /** The bot Connect apps opens on, in its "For this bot" scope (a bot
   * panel sent the person there); null: the workspace scope. */
  pluginsBotId: string | null;
  /** 2026-10-15: the apps a conversation needs (its Connect apps pill,
   * src/lib/connect-apps-signal.ts): Connect apps opens with them first. */
  pluginsFocusApps: string[] | null;
  /** 2026-10-15: a routine to show on its page in the bot panel (a routine
   * line in the conversation was clicked); RoutinesSection opens it once. */
  /** A routine to open on the bot page's Routines sub-page (#2624), or a new
   * one to start there (`create`). */
  routineFocus: { botId: string; routineId: string } | { botId: string; create: true } | null;
  /** #2272 (2026-11-06): a routine run open as its own window over the chat
   * column, shaped like a bot-to-bot exchange (ExchangeSheet, X to close).
   * ChatView renders it (src/components/routines/RoutineRunWindow.tsx). */
  routineRunWindow: { runId: string; routineId?: string; botId?: string; report?: RoutineRunCardReport } | null;
  /** 2026-11-03: a coding task of the bot panel's Coding list open as a chat
   * over the chat column (src/components/coding/CodingChat.tsx), where a
   * routine run opens. ChatView renders it. */
  codingChat: import("../../lib/coding-chat").CodingChatTarget | null;
  /** Connect apps tab or kind section a link opens (PluginsPage). */
  pluginsPage: PluginsPage | null;
  /** Legacy flag for the old Triggers pop-up. 2026-11-01 (lot 2): toggleTriggers
   * opens Automations > Webhooks instead; this stays false. Kept so older
   * bot-act callers and tests still type-check. */
  triggersOpen: boolean;
  /** Tools > Memory: main-column page (activeView "memory", 2026-11-02). */
  memoryManagerOpen: boolean;
  /** The "New bot" role picker. */
  newBotOpen: boolean;
  /** The bot creation wizard (src/components/bot-wizard/BotWizard.tsx):
   * `botId` null opens on the mode choice of a new bot; a bot's id resumes
   * its draft or redoes the wizard on it. */
  botWizard: { botId: string | null; redo?: boolean } | null;
  /** Creation continues even when the role picker is dismissed. */
  botCreationPending: boolean;
  /** The bot's computer: the bot panel opens on Activity, and the Computer
   * section opens its screen window (bot-settings/ComputerCard.tsx). A
   * remote client draws its own computer panel for it instead. */
  computerOpen: boolean;
  /** What that screen window shows (#4208): the computer the bot works on,
   * its browser, or its browser recording a task the person shows it
   * (Teach a task). Read only while computerOpen. */
  computerWindowView: ComputerWindowView;
  /** the per-thread event inspector (runtime stream + native protocol tee) */
  inspectorOpen: boolean;
  appSettingsOpen: boolean;
  appSettingsSection: AppSettingsSection;
  /** Where the Achievements page opens (activeView "achievements",
   * src/components/achievements/AchievementsScreen.tsx): the category a link
   * names, "all" otherwise. `nonce` changes on every open, so a second link
   * to another category re-selects it on a page already showing. */
  achievementsFocus: { category: AchievementsCategory; nonce: number; achievementId?: string };
  /** Legacy flag for Browse Bots' own window. 2026-10-29 / lot 5: every
   * openBotCatalog opens Connect apps' Bots tab (activeView "apps"); this
   * stays false. Kept so older callers and tests still type-check. */
  botCatalogOpen: boolean;
  /** Where the catalogue opens: its Templates section (New bot, Connect apps,
   * an install link carrying a team's address), or
   * null for the home view. A new object on every request, so an open
   * catalogue follows a later one. */
  botCatalogTarget: BotCatalogTarget | null;
  /** The persona editor (src/components/persona/PersonaEditorModal.tsx): one
   * bot's whole profile in a modal shaped like Achievements, opened from the
   * mascot's menu in the bot panel. Null when closed. */
  personaEditor: { botId: string; section: BotSettingsSection; panel?: ProfilePanelSnapshot; returnToTeamMap?: boolean } | null;
  /** A settings sub-page pushed inside the section (src/components/
   * SettingsSubPage.tsx), e.g. General > About me; null shows the section.
   * Any toggleAppSettings that names none (another section, closing) clears it. */
  appSettingsSubPage: string | null;
  /** Counts up each time Settings opens on the phone pairing ("Connect your
   * phone"): Remote access scrolls to the pairing that fits this window and
   * focuses the button that shows the code. Any other toggleAppSettings sets 0. */
  appSettingsPhonePairing: number;
  shortcutsOpen: boolean;
  /** the first-run welcome tour, also replayable from Settings → General */
  welcomeOpen: boolean;
  /** the launch screen (no server or server), opened from Settings or the
   * tour; on a first run it opens by itself (src/lib/launch.ts) */
  launchOpen: boolean;
  /** which mode the launch screen opens on */
  launchMode: "solo" | "server";
  /** the guided tour on the live interface that follows the welcome flow */
  tourOpen: boolean;
  botSettingsSection: BotSettingsSection;
  /** True only when the open action named a section — accordion expands that row. */
  botSettingsExpandAccordion: boolean;
  /** #2149: the tab the bot panel shows for that bot (Computer is
   * computerOpen). Any other bot, or none, shows Details. */
  botPanelTab: { botId: string; tab: BotPanelPickedTab } | null;
  /** #2149: the bot panel the chat header pill closed; its next click
   * reopens exactly that one (same tab, same section). */
  lastBotPanel: LastBotPanel | null;
  /** #2149: true on the opening restoreBotPanel made, so the panel puts its
   * scroll back where it was; any other opening clears it. */
  botPanelRestored: boolean;
  /** A Coding activity item the bot panel opens once (openBotActivity);
   * cleared once shown. `routine` is a wider-scope record absent from `routines`. */
  botActivityTarget: { botId: string; itemId: string; routine?: Routine; runs?: RoutineRun[] } | null;
  /** True when this device has a section choice to restore (lib/last-bot-section). */
  botSettingsSectionStored: boolean;
  /** True only on an opening that expanded the remembered section; a deep
   * link is never it, so it can never force the Simple panel's full view. */
  botSettingsExpandRemembered: boolean;
  /** bots whose computer is starting for a turn (src/lib/computer-start.ts) */
  computerStarts: Record<string, ComputerStart>;
  /** Bot removals waiting for the server to verify that no persistent
   * computer would be orphaned. The bot stays visible until that succeeds. */
  deletingBots: Record<string, true>;
  /** who is driving each bot's computer: held = the person has the wheel
   * (the bot's hands are refused server-side); helpReason = the bot's open
   * plea for the person to take over; help = the sign-in card it stands for */
  computerControl: Record<string, { held: boolean; helpReason: string | null; help?: import("../../../shared/wire").ComputerHelpRef | null }>;
  /** A sign-in card's Open: the Computer panel goes to the place the bot
   * works, the Browser tab already in the person's control. */
  signInFocus: { botId: string; messageId: string; url: string; site: string; place: import("../../../shared/wire").Surface; requestId: number; consumed: boolean } | null;
  /** Each bot's data sheet (cards and loaded tables, never rows), loaded
   * when its Data tab first opens and replaced whole by every `data` frame.
   * The grid pages rows itself, so a sheet stays small. */
  dataSheets: Record<string, DataSheet>;
  /** The bot's table catalog as GET /data last reported it: DuckDB's own
   * list, not a copy on the sheet, so a load and a CREATE agree. */
  dataTables: Record<string, DataTable[]>;
  /** The result in view in this bot's Data window (src/lib/data-window.ts),
   * sent with the next message to that bot and thread. */
  dataView: import("@/lib/composer-attachments").DataViewContext | null;
  /** a search hit to scroll to once its thread is on screen; nonce lets the
   * same message be focused twice in a row */
  /** A message to land on (a search hit, a link); with `segment`, the
   * start of that earlier topic of the one conversation (no message). */
  focusMessage: { threadId: string; messageId: string; matchText?: string; segment?: true; nonce: number; consumed: boolean } | null;
  /** Fresh topic drafts (single stream, src/lib/fresh-topic.ts): per bot,
   * the topic a new, empty one is drawn over until the first message
   * creates it on the server. `auto` when coming back put it there (it
   * gives way as soon as that topic comes alive); New topic sets it too. */
  freshTopic: Readonly<Record<string, { threadId: string; auto: boolean }>>;
  /** The New divider: the first message of the open conversation that came
   * in while the person was away. Taken from its unread flag when it opens,
   * so it holds still while that conversation stays open. */
  unreadDivider: UnreadDivider | null;
  connected: boolean;
  /** True after the live stream has opened at least once this session. */
  everConnected: boolean;
  /** When the live stream last dropped after being up; null while connected. */
  disconnectedAt: number | null;
  /** Bots and rooms have loaded once: a link opened at launch can resolve. */
  hydrated?: true;
  /** Bots and rooms are this computer's stored snapshot of the last launch
   * (src/lib/ui-snapshot.ts), drawn until the server's own replaces them:
   * read only, never merged into it, and the window takes no input. */
  provisional?: true;
  error: string | null;
  /** a quiet, non-error line above the transcript; clears itself */
  notice: { kind: "thread-gone" | "bot-gone" | "steer-images"; botName: string | null }
    | { kind: "note"; botName: string | null; text: string }
    | null;
  /** a line that stays until the person closes it; `text` follows the interface language */
  standingNotice: { text: () => string; dismiss: () => void } | null;
  /** a thread the person asked to open (chip or #Title link): the sidebar
   * expands its bot and scrolls the row into view once it is current */
  revealThread: { threadId: string; nonce: number } | null;
  /** The conversation on screen before a thread chip (or #Title) opened
   * another one. Threads are hidden by default, and the opened thread is
   * the newest, so the ordinary "back" link never appears. This is the way
   * out, until the person returns or picks a different conversation. */
  threadReturn: { ownerId: string; threadId: string } | null;
  mascotMotion: {
    botId: string;
    nonce: number;
    kind: Exclude<MausMotion, "none">;
  } | null;
  /** Queued follow-up lines waiting for drain; keyed by threadId.
   * Each entry is identified by the server queueId, not by text. */
  pendingQueued: BotQueuedMessages;
  /** queueIds whose drain frame beat the POST continuation. One-shot and
   * bounded to a short event window so other clients cannot grow it forever. */
  consumedQueueIds: Record<string, true>;
  /** Frames arriving outside the visible thread, including the small gap
   * between a switch snapshot and its HTTP response. */
  backgroundThreadEvents: Record<string, Array<Extract<Action, { type: "messageAdded" | "messagePatched" | "messageRemoved" | "threadActive" | "optimisticMessageRemoved" }>>>;
  /** Threads with a scrollback page in flight, so one click cannot ask the
   * server for the same page twice. */
  loadingOlder: Record<string, true>;
  /** Bumped whenever a thread's transcript is replaced or its visible branch
   * moves. A scrollback page carries the value it was asked under, so a page
   * that was in flight across an edit, a branch switch or a thread swap is
   * discarded instead of prepending rows from the branch it left behind.
   * Ordinary appends do not bump it: a page must still land over new
   * messages arriving while it was on the wire. */
  transcriptGeneration: Record<string, number>;
}

export const MAX_CONSUMED_QUEUE_IDS = 64;

export function rememberConsumedQueueId(
  consumed: AppState["consumedQueueIds"],
  queueId: string,
): AppState["consumedQueueIds"] {
  const next = { ...consumed, [queueId]: true as const };
  const overflow = Object.keys(next).length - MAX_CONSUMED_QUEUE_IDS;
  if (overflow > 0) {
    for (const id of Object.keys(next).slice(0, overflow)) delete next[id];
  }
  return next;
}

interface QueueReceiptSnapshot {
  messages?: Message[];
}

/** A replacement snapshot can contain the canonical user line after this
 * window missed its queue-drain frame. Remove any matching chip and retain a
 * short tombstone so a slower POST continuation cannot add the chip back. */
export function reconcileSnapshotQueues(
  state: AppState,
  conversations: QueueReceiptSnapshot[],
): AppState {
  const landed: Array<{ queueId: string; at: number }> = [];
  for (const conversation of conversations) {
    for (const message of conversation.messages ?? []) {
      if (message.queueId) landed.push({ queueId: message.queueId, at: message.at });
    }
  }
  if (landed.length === 0) return state;

  const landedIds = new Set(landed.map((entry) => entry.queueId));
  const pendingQueued: AppState["pendingQueued"] = {};
  for (const [threadId, entries] of Object.entries(state.pendingQueued)) {
    const waiting = entries.filter((entry) => !landedIds.has(entry.queueId));
    if (waiting.length > 0) pendingQueued[threadId] = waiting;
  }

  let consumedQueueIds: AppState["consumedQueueIds"] = {};
  // Preserve the newest receipts when a large historical snapshot contains
  // more than the bounded tombstone window.
  landed.sort((left, right) => left.at - right.at);
  for (const entry of landed) {
    consumedQueueIds = rememberConsumedQueueId(consumedQueueIds, entry.queueId);
  }
  // Live drain/cancel receipts are newer than loaded transcript history.
  // Re-reading an old transcript must not evict protection for a late POST.
  for (const queueId of Object.keys(state.consumedQueueIds)) {
    consumedQueueIds = rememberConsumedQueueId(consumedQueueIds, queueId);
  }
  return { ...state, pendingQueued, consumedQueueIds };
}

/** Direct-bot queues are server-owned. Restore them on reload, keeping the
 * separate group queue untouched. Remember removals so a late send response
 * cannot resurrect a message another window already cancelled or drained. */
export function replaceBotQueues(state: AppState, queues: AppState["pendingQueued"]): AppState {
  const groupThreads = new Set(state.groups.flatMap((group) => [group.threadId, ...(group.tasks ?? []).map((task) => task.threadId)]));
  const liveIds = new Set(Object.values(queues).flatMap((entries) => entries.map((entry) => entry.queueId)));
  const pendingQueued = { ...queues };
  let consumedQueueIds = state.consumedQueueIds;
  for (const [threadId, entries] of Object.entries(state.pendingQueued)) {
    if (groupThreads.has(threadId)) pendingQueued[threadId] = entries;
    else for (const entry of entries) {
      if (!liveIds.has(entry.queueId)) consumedQueueIds = rememberConsumedQueueId(consumedQueueIds, entry.queueId);
    }
  }
  return { ...state, pendingQueued, consumedQueueIds };
}

export type BotAnnouncement = Omit<Bot, "messages"> & { messages?: Message[] };

export type Action =
  /** A launch that waited too long for the server drops the stored drawing. */
  | { type: "provisionalExpired" }
  | {
      type: "hydrate";
      bots: Bot[];
      groups: Group[];
      sections?: string[];
      computerControl: Record<string, { held: boolean; helpReason: string | null; help?: import("../../../shared/wire").ComputerHelpRef | null }>;
      botQueuedMessages?: AppState["pendingQueued"];
      /** the conversation open on this device last launch, for the first hydrate */
      resumeId?: string;
    }
  | { type: "botQueues"; queues: AppState["pendingQueued"] }
  /** The person's sidebar hidden list changed (closed, hid, showed, or it
   * arrived from another device). */
  | { type: "sidebarHidden"; keys: ReadonlySet<string> }
  | { type: "sections"; sections: string[] }
  | { type: "sectionDeleted"; section: string; sections: string[] }
  | { type: "showRoutines"; triggerId?: string; section?: "schedule" | "logs" | "webhooks"; view?: "calendar" | "list"; botId?: string; routineId?: string; runStatus?: RoutineRunStatusFilter; period?: "day" | "week" | "month"; runId?: string; editRoutineId?: string }
  | { type: "showTeamMap" }
  | ProfileAction
  /** The Code section: the list, or one run when `runId` is set. */
  | { type: "showCode"; runId?: string }
  | { type: "showRemoteSessions" | "showPublishedPages" }
  | { type: "showProjects"; botId?: string; projectId?: string } // the Projects page, or one project's page
  | { type: "showInbox"; filters?: Partial<InboxFilters>; key?: string } // the Inbox as a full page (#11389)
  /** The Achievements page, on `category` when a link names one. */
  | { type: "showAchievements"; category?: AchievementsCategory; achievementId?: string }
  /** Archived bots centred window (restored after UX lot 5). */
  | { type: "showArchivedBots" }
  | { type: "closeArchivedBots" }
  | { type: "showOrgImport"; staged?: OrgImportDocument | null }
  | { type: "closeOrgImport" }
  | { type: "showChat" }
  | { type: "routinesHydrated"; routines: Routine[]; runs: RoutineRun[]; folders?: Record<string, string[]>; since?: number }
  | { type: "routineFoldersPatched"; botId: string; folders: string[] }
  | { type: "routinesLoadFailed" }
  | { type: "routineRunsLoaded"; runs: RoutineRun[]; from?: number; to?: number }
  | { type: "routineTrendRunsLoaded"; runs: RoutineRun[] }
  | { type: "routinePatched"; routine: Routine }
  | { type: "routineDeleted"; routineId: string }
  | { type: "routineRunPatched"; run: RoutineRun }
  | { type: "webhooksHydrated"; webhooks: WebhookTrigger[]; attempts: WebhookAttempt[]; ingress: WebhookIngressStatus; graphConnectors?: GraphConnectorOption[] }
  | { type: "webhookPatched"; webhook: WebhookTrigger }
  | { type: "webhookAttempted"; attempt: WebhookAttempt }
  | { type: "webhookDeleted"; webhookId: string }
  | { type: "createRoutine"; input: RoutineInput }
  | { type: "updateRoutine"; routineId: string; patch: Partial<RoutineInput> }
  | { type: "deleteRoutine"; routineId: string }
  | { type: "runRoutine"; routineId: string; onStarted?: (run: RoutineRun) => void; onError?: (error: unknown) => void; onSettled?: () => void }
  | { type: "cancelRoutineRun"; runId: string }
  | { type: "markRoutineRunSeen"; runId: string }
  | { type: "markAllRoutineRunsSeen" }
  | { type: "clearRoutineRuns" }
  | { type: "routineRunsRemoved"; ids: string[] }
  | { type: "groupPatched"; group: Partial<Group> & { id: string } }
  | { type: "groupDeleted"; groupId: string }
  /** Partial room reorder from the sidebar or a groups.order live frame (shared/bot-order.ts). */
  | { type: "groupsOrdered"; groupIds: string[] }
  | { type: "createGroup"; memberIds: string[]; humanIds?: string[]; name?: string; section?: string }
  /** Open (or create) the direct conversation with another person of the
   * organization (server/people/people-dms.ts). */
  | { type: "openPeopleDm"; principalId: string }
  /** Nudge that person (POST /api/nudges). The server enforces the cooldown. */
  /** `threadId`: the thread of the pair's conversation the line goes to. */
  | { type: "nudgePerson"; principalId: string; threadId?: string }
  /** Nudge the other people of a group chat (POST /api/nudges). */
  | { type: "nudgeGroup"; groupId: string }
  | SendGroupAction
  | {
      type: "patchGroup";
      groupId: string;
      patch: Partial<Pick<Group, "name" | "avatarUrl" | "bulletin" | "memberIds" | "humanIds" | "defaultResponder" | "leadBotId" | "pinnedMessageId" | "section" | "unread" | "pinned" | "mentionAll">>;
    }
  | { type: "deleteGroup"; groupId: string }
  /** #1480: the viewer leaves a group they were added to (POST /leave). */
  | { type: "leaveGroup"; groupId: string }
  | { type: "newGroupTask"; groupId: string; projectId?: string }
  | { type: "switchGroupTask"; groupId: string; threadId: string }
  | { type: "renameGroupTask"; groupId: string; threadId: string; title: string }
  | { type: "pinGroupTask"; groupId: string; threadId: string; pinned: boolean; title: string }
  | { type: "setConversationTurnLimit"; groupId: string; threadId: string; minutes: number | null; dm: boolean }
  | { type: "deleteGroupTask"; groupId: string; threadId: string; /** Called once the server answered (Archive all / Delete all wait on it, src/lib/bulk-threads.ts). */ onSettled?: (ok: boolean) => void }
  /** Archive, snooze, pin or file one thread of a person conversation (the
   * same fields as a bot thread's updateTask). */
  | { type: "updateGroupTask"; groupId: string; threadId: string; patch: GroupTaskUpdatePatch; /** Called once the server answered (Archive all / Delete all wait on it, src/lib/bulk-threads.ts). */ onSettled?: (ok: boolean) => void }
  | { type: "interruptGroup"; groupId: string; threadId?: string; goalRunId?: string; onError?: () => void }
  /** Hold or release a room member for the current turn (POST /api/groups/<id>/holds). */
  | { type: "setGroupHold"; groupId: string; botId: string; held: boolean }
  | { type: "instances"; instances: InstanceInfo[] }
  | { type: "configStatus"; config: ConfigStatus }
  | { type: "liveCall"; call: LiveCallState | null }
  /** A `GET /api/live/call` answer, requested at `since` (liveCallVersion)
   * as lookup number `seq`: applied only if no newer frame landed while it
   * was out, and no later lookup's answer came back first. */
  | { type: "liveCallLookup"; call: LiveCallState | null; since: number; seq: number }
  | { type: "profileSaved"; profile: Partial<NonNullable<ConfigStatus["profile"]>> }
  | { type: "select"; id: string }
  | SendAction
  | { type: "stopParallelTask"; botId: string; threadId: string }
  | { type: "pendingQueued"; threadId: string; queueId: string; text: string; reason?: SteerQueueReason }
  | { type: "consumePendingQueued"; threadId: string; queueId: string }
  | { type: "cancelQueued"; botId: string; queueId: string; threadId?: string; onCancelled?: () => void }
  | { type: "steerQueued"; botId: string; queueId: string; threadId?: string; onError?: () => void; onSettled?: () => void }
  | { type: "cancelGroupQueued"; groupId: string; threadId: string; queueId: string; onCancelled?: () => void }
  | { type: "steerGroupQueued"; groupId: string; queueId: string; threadId?: string; onError?: () => void; onSettled?: () => void }
  | { type: "editMessage"; botId: string; messageId: string; text: string; threadId?: string; sendId?: string; typed?: true }
  | { type: "switchBranch"; botId: string; messageId: string; threadId?: string }
  | { type: "threadActive"; threadId: string; activeLeafId: string }
  // scrollback: ask the server for the page before the oldest message held
  | { type: "loadOlderMessages"; threadId: string }
  | { type: "olderMessages"; threadId: string; generation: number; messages: Message[]; hasMore: boolean }
  // `threadId` is the thread the card was shown in; `groupId` when the card
  // is in a room: the message lives on the room's list, and the answer goes
  // to the room's thread
  | { type: "answerCard"; botId: string; messageId: string; answer: string; threadId?: string; groupId?: string; sendId?: string;
      /** A terminal card: the destination the person picked (absent: the bot's). */
      terminalDestination?: import("../../../shared/terminal-request").TerminalDestinationPick;
      /** #3457: a choice card's switches, the watches kept on with its yes. */
      proactiveWatches?: string[] }
  | { type: "dismissCard"; botId: string; messageId: string; threadId?: string; groupId?: string }
  /** #3471: skip a waiting card (an approval, a question, a proposal):
   * closed as skipped, never a deny; the waiting bot hears there is no
   * answer. `tool`: an approval (the turn declines with that line). */
  | { type: "skipCard"; threadId: string; requestId?: string; tool?: boolean; proposal?: { botId: string; id: string } }
  // permission cards answer by THREAD, so a request raised inside a room
  // can be answered the same way as one in a 1:1 chat
  | {
      type: "decideRequest";
      threadId: string;
      requestId: string;
      behavior: "allow" | "deny" | "answer";
      message?: string;
      /** Exact proposal hash displayed by a current learned-skill client. */
      reviewedSha256?: string;
      /** On a card with `wholeText`: how many characters of its text this place showed. */
      shown?: number;
      /** remember this exact grant (the server's allowKey) for the bot */
      alwaysAllow?: { botId: string; key: string };
      /** "Always allow this session": the provider keeps the allow */
      always?: boolean;
      /** Remember the server-validated exact command and answer atomically. */
      rememberCommand?: boolean;
      /** 2026-10-14: save the card's ownerRule as the owner's rule (Always
       * allow / Always deny), atomically with the answer. */
      rule?: "allow" | "deny";
      /** 2026-10-26 (#1065): "folder" keeps the card's folder rule (every
       * file of the folder and its subfolders) instead of the exact path.
       * "tool" keeps the separate tool choice (ownerRuleTool). */
      ruleScope?: "folder" | "tool";
      /** Local UI recovery hook for voice flows. Never sent to the server.
       * `settled` is true when the request was already settled elsewhere
       * (409): the card already shows the server's real outcome, so the
       * caller must not roll it back. `refused`: the server answered that
       * it does not take this, and `message` is its own sentence. */
      onError?: (message: string, settled?: boolean, refused?: boolean) => void;
      /** #4489: the card's receipt at the click (Allowed once, Declined),
       * rolled back if the answer does not reach the server. */
      settle?: Partial<OptionCardData>;
      /** #4489: a live turn waits on this answer, so the working line comes
       * on at the click. Never for a server's own card (a routine fix
       * card's Open the routine, Run a check, Pause), which starts no turn. */
      resumes?: boolean;
    }
  | { type: "newTask"; botId: string; projectId?: string; cwd?: string; confidential?: boolean; /** "New topic" in the single stream */ stream?: boolean; onCreated?: () => void; onThreadCreated?: (bot: Bot) => void; onError?: (message: string) => void }
  /** One way only (src/lib/confidential-thread.ts): the server refuses any
   * change back, so the client has no action for it. */
  | { type: "makeTaskConfidential"; botId: string; threadId: string; onDone?: () => void; onError?: (message: string) => void }
  /** `whole`: the whole thread, not its newest page (a search hit can be older). */
  | { type: "switchTask"; botId: string; threadId: string; whole?: true; cardId?: string }
  | { type: "switchTaskFailed"; botId: string; threadId: string }
  /** A cached page of the thread a switch is opening, drawn until its snapshot lands. */
  | { type: "previewThread"; botId: string; threadId: string; page: Pick<ThreadPage<Message>, "messages" | "hasMore" | "activeLeafId"> }
  | { type: "taskSwitched"; bot: Bot }
  | { type: "renameTask"; botId: string; threadId: string; title: string }
  /** Name the thread again from its conversation; the new title arrives with the bot event. */
  | { type: "regenerateTaskTitle"; botId: string; threadId: string; onSettled?: (ok: boolean) => void }
  | { type: "deleteTask"; botId: string; threadId: string; /** Called once the server answered (Archive all / Delete all wait on it, src/lib/bulk-threads.ts). */ onSettled?: (ok: boolean) => void }
  | { type: "newBot"; role?: BotRole; visibility?: BotVisibility; section?: string; settings?: Record<string, unknown>; preserveSelection?: boolean; onCreated?: (bot: Bot) => void; onError?: (message: string) => void }
  | { type: "botCreationPending"; on: boolean }
  | { type: "updateTask"; botId: string; threadId: string; patch: TaskUpdatePatch; /** Called once the server answered (Archive all / Delete all wait on it, src/lib/bulk-threads.ts). */ onSettled?: (ok: boolean) => void }
  /** The server confirmed a thread is now confidential. */
  | { type: "taskMadeConfidential"; botId: string; threadId: string }
  | { type: "refreshTaskPermissions"; botId: string; threadId: string; acknowledgeLocalAuto?: boolean }
  /** "Switch them too": every thread of this bot on a model of its own follows the bot's. */
  | { type: "followBotModel"; botId: string }
  // Folders: a bot's, or with `owner: "group"` a person conversation's
  // (botId is then that conversation's id). One set of actions for both.
  | { type: "createProject"; botId: string; owner?: FolderOwnerKind; name: string; emoji?: string | null; onCreated?: (project: BotProject) => void; onError?: (message: string) => void }
  | { type: "updateProject"; botId: string; owner?: FolderOwnerKind; projectId: string; patch: ProjectUpdatePatch; onSaved?: () => void; onError?: (message: string) => void }
  | { type: "deleteProject"; botId: string; owner?: FolderOwnerKind; projectId: string; onDeleted?: () => void; onError?: (message: string) => void }
  | { type: "reorderProjects"; botId: string; owner?: FolderOwnerKind; projectIds: string[]; onSaved?: () => void; onError?: (message: string) => void }
  | { type: "botAdded"; bot: Bot; preserveSelection?: boolean }
  | { type: "deleteBot"; botId: string }
  | { type: "botDeletionPending"; botId: string; on: boolean }
  | { type: "duplicateBot"; botId: string }
  | { type: "markUnread"; botId: string }
  /** Play a one-shot mascot motion on a bot, as the appearance card's moves do. */
  | { type: "playMascotMotion"; botId: string; kind: Exclude<MausMotion, "none"> }
  /** #4489: a button choice was taken. The working line comes on now. */
  | { type: "choiceContinuing"; botId: string; threadId?: string }
  /** #4489: a decideRequest with `settle` / `resumes` did not reach the
   * server: `settle` puts the card back, and the turn waits again. */
  | { type: "decideFailed"; threadId: string; requestId: string; settle?: Partial<OptionCardData>; resumes?: boolean }
  | { type: "botPatched"; bot: BotAnnouncement }
  | { type: "messageAdded"; threadId: string; message: Message }
  | { type: "messagePatched"; threadId: string; message: Message }
  /** A card the server already settled elsewhere (a late answer's 409):
   * show its real outcome, found by its request on that conversation. */
  | { type: "cardSettled"; threadId: string; requestId: string; patch: Partial<OptionCardData> }
  /** `restoreLeafId` puts back the branch an optimistic edit replaced; a
   * plain send falls back to the removed row's parent. */
  | { type: "optimisticMessageRemoved"; threadId: string; sendId: string; restoreLeafId?: string | null }
  /** The server took a message out for good (live frame message.removed). */
  | { type: "messageRemoved"; threadId: string; messageId: string }
  | { type: "computerStart"; botId: string; start: ComputerStart | null }
  | { type: "computerControl"; botId: string; held: boolean; helpReason: string | null; help?: import("../../../shared/wire").ComputerHelpRef | null }
  | { type: "openSignIn"; botId: string; messageId: string; url: string; site: string; place: import("../../../shared/wire").Surface }
  | { type: "signInFocusConsumed"; requestId: number }
  /** A whole sheet from the server: a `data` frame or the first GET. */
  /** threadId: a confidential thread's own sheet (dataSheetKey). */
  | { type: "dataSheet"; sheet: DataSheet; tables?: DataTable[]; threadId?: string }
  | { type: "dataView"; view: AppState["dataView"] }
  | { type: "loadDataSheet"; botId: string; threadId?: string; onError?: (message: string) => void }
  | { type: "modelVariantRuntime"; event: RuntimeEvent }
  | { type: "setModel"; botId: string; selection: ModelSelection; threadId?: string; updateBotDefault?: boolean }
  | { type: "interrupt"; botId: string; threadId?: string; expectedUtteranceId?: string; onError?: () => void }
  | { type: "connected"; value: boolean }
  | { type: "error"; message: string | null }
  | { type: "notice"; notice: AppState["notice"]; only?: AppState["notice"] }
  | { type: "standingNotice"; notice: AppState["standingNotice"] }
  | { type: "revealThread"; threadId: string }
  | { type: "setThreadReturn"; threadReturn: AppState["threadReturn"] }
  | { type: "toggleSettings"; dotsWork?: boolean; open?: boolean; section?: BotSettingsSection; botId?: string; groupId?: string; owner?: PanelOwner | null }
  | { type: "openRoutine"; botId: string; routineId?: string }
  | { type: "routineFocused" }
  /** 2026-11-05 (#2098): a run opens in the chat, at its message in the
   * bot's conversation. There is no run view beside the chat any more. */
  /** #3581: `report` is the chat card's own report (its message's summary
   * and time): the window shows it when the run's record is gone or holds less. */
  | { type: "openRoutineRunWindow"; runId: string; routineId?: string; botId?: string; report?: RoutineRunCardReport }
  | { type: "closeRoutineRunWindow" }
  | { type: "openCodingChat"; target: import("../../lib/coding-chat").CodingChatTarget }
  | { type: "closeCodingChat" }
  | { type: "openPersonPanel"; personId: string | null }
  | { type: "openMemoryRecord"; id: string | null; mark?: string }
  /** Open an artifact in the shared right docked panel, or null to close it. */
  | { type: "openArtifactPanel"; panel: AppState["artifactPanel"] }
  /** Open a bot's panel on Details with one activity item shown
   * (`run:<routineRunId>`, `thread:<threadId>` or `routine:<routineId>`), e.g. from the owner's
   * notification of a routine run refused in another person's thread. */
  | { type: "openBotActivity"; botId: string; itemId: string; routine?: Routine; runs?: RoutineRun[] }
  | { type: "botActivityOpened" }
  /** `inProfile`: opened over a profile page (a bot's, or My profile), which
   * stays open behind the window (#4420, #4470); ignored unless that page is
   * open. `page` may name a tab or a kind (Skills, Connectors, Plugins). */
  | { type: "togglePlugins"; open?: boolean; surface?: "apps" | "mcp"; botId?: string | null; page?: PluginsPageRequest | null; focusApps?: string[]; inProfile?: boolean }
  | { type: "toggleTriggers"; open?: boolean }
  | { type: "toggleMemoryManager"; open?: boolean }
  | { type: "toggleNewBot"; open?: boolean }
  | { type: "openBotWizard"; botId?: string | null; redo?: boolean }
  | { type: "closeBotWizard" }
  | { type: "toggleComputer"; open?: boolean; view?: ComputerWindowView }
  /** #2149: the bot panel's Details or Library tab, picked by the person. */
  | { type: "pickBotPanelTab"; botId: string; tab: BotPanelPickedTab }
  /** #2149: the header pill closes the panel: note what it showed. */
  | { type: "rememberBotPanel" }
  /** #2149: the header pill reopens the panel it closed, as it was. */
  | { type: "restoreBotPanel"; botId?: string }
  | { type: "toggleInspector"; open?: boolean }
  | FocusMessageAction
  /** Draw a fresh topic over `threadId` (null: show that topic again). */
  /** `keepAsked` on a clear: a New chat the person asked for stays (only a
   * draft coming back put there goes). */
  | { type: "freshTopic"; botId: string; threadId: string | null; auto?: boolean; keepAsked?: boolean }
  /** An asked-for New topic made on the server at once (#2312): the
   * server's newest segment is where a routine's report, a peer's message
   * or a bot's notice lands, so the topic on screen must exist there. */
  | { type: "createFreshTopic"; botId: string }
  | { type: "focusMessageConsumed"; nonce: number }
  | { type: "unreadDividerDone"; threadId: string }
  /** `inProfile`: opened from the bot's profile page, the window opens over
   * that page, which stays open behind it (#4470). */
  | { type: "toggleAppSettings"; open?: boolean; section?: AppSettingsSection; subPage?: string; phonePairing?: boolean; inProfile?: boolean }
  | { type: "openBotCatalog"; section?: "templates"; installUrl?: string }
  | { type: "closeBotCatalog" }
  | { type: "openPersonaEditor"; botId: string; section?: BotSettingsSection; fromTeamMap?: boolean }
  | { type: "personaEditorSection"; section: BotSettingsSection }
  | { type: "closePersonaEditor" }
  | { type: "toggleShortcuts"; open?: boolean }
  | { type: "toggleWelcome"; open?: boolean }
  | { type: "toggleLaunch"; open?: boolean; mode?: "solo" | "server" }
  | { type: "toggleTour"; open?: boolean }
  | {
      type: "updateBot";
      botId: string;
      patch: BotUpdatePatch;
    };

/** Discard discoveries when their model/account is replaced or their thread disappears. */
export function reconcileModelVariantSessions(state: AppState): AppState {
  const sessions = Object.entries(state.modelVariantSessions);
  const kept = sessions.filter(([threadId, session]) => {
    const owner = state.bots.find((bot) => bot.threadId === threadId || bot.tasks?.some((task) => task.threadId === threadId));
    if (!owner) return false;
    const selection = currentTaskBot(owner, threadId).modelSelection;
    return selection.instanceId === session.instanceId && selection.model === session.model;
  });
  return kept.length === sessions.length ? state : { ...state, modelVariantSessions: Object.fromEntries(kept) };
}

export function pinBotThreadAction(action: Action, bots: Bot[]): Action {
  if (!("botId" in action) || ("threadId" in action && action.threadId) ||
      !["send", "interrupt", "editMessage", "switchBranch", "answerCard", "dismissCard", "cancelQueued", "steerQueued"].includes(action.type)) return action;
  const botId = action.botId;
  const threadId = bots.find((bot) => bot.id === botId)?.threadId;
  return { ...action, threadId } as Action;
}

interface NotificationThreadOwner {
  id: string;
  threadId: string;
  /** A bot's main thread (WireBot.mainThreadId); a room has none. */
  mainThreadId?: string;
  /** The fields the single stream reads (src/lib/single-stream.ts) ride along
   * when the caller has them; a room's tasks need only their ids. */
  tasks?: Array<{ threadId: string; createdAt?: number; routineRunId?: unknown; routineResults?: unknown; hidden?: unknown; confidential?: unknown; openedBy?: unknown; parallelOf?: unknown; inProject?: unknown;
    /** What a return reads (src/lib/fresh-topic.ts). */
    updatedAt?: number; busy?: boolean; activity?: string; unread?: boolean; waitingForTeammates?: boolean }>;
}

interface NotificationRoutingState {
  bots: NotificationThreadOwner[];
  groups: NotificationThreadOwner[];
  /** The runs this client knows; when given, a run it does not know opens
   * its thread as before instead of an empty Routines page. */
  routineRuns?: ReadonlyArray<{ id: string }>;
}

/** 2026-11-05 (#2098, the operator: "a run ALWAYS opens in the main chat area, at
 * the run's message in the bot's unified chat"), then #2272 (2026-11-06,
 * maintainer: "open the details of a routine ... like a bot to bot chat"):
 * every entry point (the bot panel's routines, the chat's run card, the
 * routine list, the report, a notification, the Automations page) opens
 * the run's window over the bot's chat column, never a thread or a panel. */
export function openRoutineRun(
  dispatch: (action: Action) => void,
  run: { runId: string; routineId?: string; botId?: string; report?: RoutineRunCardReport },
) {
  dispatch({
    type: "openRoutineRunWindow",
    runId: run.runId,
    ...(run.routineId ? { routineId: run.routineId } : {}),
    ...(run.botId ? { botId: run.botId } : {}),
    ...(run.report?.text?.trim() ? { report: run.report } : {}),
  });
}

/** 2026-10-29 (maintainer: "we are in a unified chat"): Continue in the
 * conversation opens the bot's one conversation in the main pane, never a
 * column beside it (the run's own task stays in the run's detail and Run
 * logs). The run's report is scrolled to and quoted in the composer, ready
 * for a reply. A report that went to a thread outside the conversation (an
 * older version's results thread) opens the conversation all the same.
 * Returns the conversation it opened. */
export function continueRoutineRunInConversation(
  dispatch: (action: Action) => void,
  bot: Pick<NotificationThreadOwner, "id" | "threadId" | "mainThreadId" | "tasks"> & { messages?: readonly Message[] },
  run: Pick<RoutineRun, "id" | "output" | "resultsThreadId" | "sourceThreadId">,
  threadsShown: boolean,
): string {
  const home = botOpensTo(bot, false);
  const reported = run.resultsThreadId ?? run.sourceThreadId;
  const task = reported ? bot.tasks?.find((candidate) => candidate.threadId === reported) : undefined;
  const inConversation = Boolean(task && typeof task.createdAt === "number" && isStreamSegment({ ...task, createdAt: task.createdAt }));
  const target = reported && (reported === home || inConversation) ? reported : home;
  openBotThread(dispatch, bot, target, threadsShown);
  // The report itself, when this window holds it (the topic on screen).
  const report = target === bot.threadId
    ? bot.messages?.find((message) => message.kind === "routine.run" && message.routineRun?.runId === run.id)
    : undefined;
  if (report) dispatch({ type: "focusMessage", threadId: target, messageId: report.id });
  const quote = (report?.routineRun?.summary ?? run.output ?? "").trim().slice(0, CITATION_MAX_QUOTE_LENGTH);
  if (quote) {
    try {
      // the composer of the conversation now on screen
      const composerThread = threadsShown ? target : home;
      appendDraftAttachments(`bot:${bot.id}:${composerThread}`, [citationAttachment(
        { ownerType: "bot", ownerId: bot.id, threadId: target, messageId: report?.id ?? `routine-run:${run.id}` },
        { text: quote, start: 0, end: quote.length, prefix: "", suffix: "" },
      )]);
    } catch {
      // no quote: the conversation is open all the same
    }
  }
  return target;
}

/** The routine run a thread is the execution of, if any. */
export function routineRunOfThread(state: NotificationRoutingState, threadId: string | undefined): string | undefined {
  if (!threadId) return undefined;
  for (const owner of [...state.bots, ...state.groups]) {
    const task = owner.tasks?.find((candidate) => candidate.threadId === threadId);
    if (task && typeof task.routineRunId === "string" && task.routineRunId) return task.routineRunId;
  }
  return undefined;
}

/** The exact conversation currently on screen. A focused window is not
 * enough to suppress an alert when its actionable card is in another task. */
export function visibleNotificationThread(
  state: NotificationRoutingState & Pick<AppState, "activeView" | "selectedId">,
): string | null {
  if (state.activeView !== "chat") return null;
  return (
    state.bots.find((candidate) => candidate.id === state.selectedId)?.threadId ??
    state.groups.find((candidate) => candidate.id === state.selectedId)?.threadId ??
    null
  );
}

export function openNotificationTarget(
  dispatch: (action: Action) => void,
  target: NotificationTarget,
  state: NotificationRoutingState,
  threadsShown: boolean,
  options: { runDetail?: boolean } = {},
) {
  // A routine run refused in another person's private thread: the owner's
  // notification names no thread, only the run, which the bot's Coding
  // activity shows with its access card (shared/notification.ts).
  if (!target.threadId && target.routineRunId) {
    dispatch({ type: "openBotActivity", botId: target.botId, itemId: `run:${target.routineRunId}` });
    return;
  }
  // 2026-10-29, then #2098 (2026-11-05): a run's notification, or a link to
  // a run's own execution thread (an Inbox entry, an activity line), opens
  // the run's message in the bot's chat, never a view beside the chat.
  // openThread asks for the thread itself. #2120 keeps native banners in the
  // conversation; the former run sheet is gone.
  // #2909: a decision's card sits in the bot's chat: it opens there, on the card.
  if (options.runDetail !== false && !target.cardId) {
    const runId = target.routineRunId ?? routineRunOfThread(state, target.threadId);
    if (runId && (!state.routineRuns || state.routineRuns.some((run) => run.id === runId))) {
      openRoutineRun(dispatch, { runId });
      return;
    }
  }
  // A room's approval/question notification carries the asker bot with the
  // GROUP's thread id; asking the bot to switch to that thread would 404.
  // Open the room itself. Cross-bot routine receipts carry the executing
  // bot but report into the requesting bot's thread: resolve its actual
  // owner before selecting. An unknown/deleted thread falls back to the bot.
  const group = state.groups.find(
    (candidate) =>
      candidate.threadId === target.threadId ||
      (candidate.tasks ?? []).some((task) => task.threadId === target.threadId),
  ) ?? (target.groupId ? state.groups.find((candidate) => candidate.id === target.groupId) : undefined);
  if (group) {
    dispatch({ type: "select", id: group.id });
    if (target.threadId && group.threadId !== target.threadId && (group.tasks ?? []).some((task) => task.threadId === target.threadId)) {
      dispatch({ type: "switchGroupTask", groupId: group.id, threadId: target.threadId });
    }
    focusNotificationCard(dispatch, target, group.threadId);
    return;
  }
  const bot = state.bots.find((candidate) =>
    candidate.threadId === target.threadId || candidate.tasks?.some((task) => task.threadId === target.threadId)
  ) ?? state.bots.find((candidate) => candidate.id === target.botId);
  if (!bot) {
    dispatch({ type: "select", id: target.botId });
    return;
  }
  const known =
    bot.threadId === target.threadId ||
    (bot.tasks ?? []).some((task) => task.threadId === target.threadId);
  // One conversation: openBotThread is the gate (an earlier segment scrolls
  // the conversation back, a thread outside the stream opens beside it). A
  // notification always opens the topic it is about, never a fresh one.
  if (known && target.threadId) openBotThread(dispatch, bot, target.threadId, threadsShown, target.cardId);
  else openBot(dispatch, bot, threadsShown, { landing: false });
  focusNotificationCard(dispatch, target, known ? undefined : bot.threadId);
}

/** Threads hidden: whether `threadId` opens beside the one conversation
 * instead of in its place. A thread of the bot that is not part of its
 * stream (shared/single-stream.ts) while the bot has a stream to stay on,
 * and not the thread the bot already shows. */
export function opensBesideStream(bot: Pick<NotificationThreadOwner, "threadId" | "tasks">, threadId: string): boolean {
  if (threadId === bot.threadId || !streamHomeThread(bot.tasks, bot.threadId)) return false;
  const tasks = (bot.tasks ?? []).filter((task): task is typeof task & { createdAt: number } => typeof task.createdAt === "number");
  return opensBesideConversation(tasks, threadId);
}

/** The fresh topic drafts without the one of the bot that owns `threadId`. */
export function withoutFreshTopicFor(state: Pick<AppState, "freshTopic" | "bots">, threadId: string): AppState["freshTopic"] {
  const drafts = state.freshTopic;
  const owner = Object.keys(drafts).find((botId) => drafts[botId]?.threadId === threadId
    || state.bots.some((bot) => bot.id === botId && (bot.threadId === threadId || bot.tasks?.some((task) => task.threadId === threadId))));
  if (!owner) return drafts;
  const { [owner]: _gone, ...rest } = drafts;
  return rest;
}

/** Whether a send is the first message of a fresh topic: typed in the
 * bot's conversation while a fresh topic is drawn over its live topic. A
 * voice call's words stay with the call's own thread. */
export function sendsToFreshTopic(state: Pick<AppState, "freshTopic" | "bots">, action: { botId: string; threadId?: string; voiceCall?: unknown }): boolean {
  const draft = state.freshTopic[action.botId];
  if (!draft || action.voiceCall) return false;
  const bot = state.bots.find((candidate) => candidate.id === action.botId);
  const threadId = action.threadId ?? bot?.threadId;
  return Boolean(bot && threadId === draft.threadId && freshTopicCovers(bot, draft.threadId));
}

/** Whether a fresh topic can cover `threadId` on this bot: threads hidden,
 * the bot on that thread, and a stream segment (never a confidential,
 * hidden, routine, bot-opened or parallel thread). ChatView, the send and
 * New topic all ask this one question. */
export function freshTopicCovers(bot: Pick<NotificationThreadOwner, "threadId" | "tasks">, threadId: string): boolean {
  if (separateTranscripts() || bot.threadId !== threadId) return false;
  const task = bot.tasks?.find((candidate) => candidate.threadId === threadId);
  return Boolean(task && typeof task.createdAt === "number" && isStreamSegment({ ...task, createdAt: task.createdAt }));
}

/** The thread opening a bot itself shows. With threads shown, the one it
 * was on. With threads hidden the bot is one conversation, its main thread
 * (WireBot.mainThreadId), so a thread a notification or an activity row
 * opened is left on the next open; one this window has no row for yet
 * keeps the selection. */
export function botOpensTo(bot: Pick<NotificationThreadOwner, "threadId" | "mainThreadId" | "tasks">, threadsShown: boolean): string {
  if (threadsShown) return bot.threadId;
  // The one conversation (shared/single-stream.ts): the server's answer
  // first (WireBot.mainThreadId, the same rule, worked out over every
  // thread it knows), else this window's over the threads it has.
  const main = bot.mainThreadId;
  const mainTask = main ? bot.tasks?.find((task) => task.threadId === main) : undefined;
  if (mainTask && typeof mainTask.createdAt === "number" && isStreamSegment({ ...mainTask, createdAt: mainTask.createdAt })) return main!;
  return streamHomeThread(bot.tasks, bot.threadId) ?? (main && mainTask ? main : bot.threadId);
}

/** With threads hidden the bot is one conversation, its main thread; a side
 * thread a notification, a chip or an activity row opened is a visit, so the
 * chat header offers the way back (ChatView). Never with threads shown. */
export function awayFromMainThread(bot: Pick<NotificationThreadOwner, "threadId" | "mainThreadId" | "tasks">, threadsShown: boolean): boolean {
  return !threadsShown && botOpensTo(bot, false) !== bot.threadId;
}

/** Open a bot itself: its row, its pinned circle, the palette, the + menu,
 * ⌘1–9, the team map, a link to the bot, the bot a dead thread link falls
 * back to, the bot the app reopens at launch, Edit profile on another bot,
 * a restored bot, the next one after archiving, its voice settings from a
 * room, or the chat a Cloud's setup job went to. It opens where botOpensTo
 * says. The bot on screen is selected again where it is (its computer from
 * the workspace view, its own Edit profile): the person sees that thread. */
export function openBot(
  dispatch: (action: Action) => void,
  bot: Pick<NotificationThreadOwner, "id" | "threadId" | "mainThreadId" | "tasks">,
  threadsShown: boolean,
  options: { landing?: boolean } = {},
) {
  const opened = botOpensTo(bot, threadsShown);
  if (opened === bot.threadId) dispatch({ type: "select", id: bot.id });
  else openBotThread(dispatch, bot, opened, threadsShown);
  // Coming back to the single stream after a while lands on a fresh topic
  // (src/lib/fresh-topic.ts). A notification or a link passes landing false.
  if (!threadsShown && options.landing !== false) landOnBot(dispatch, bot, opened);
  // A notification, a link or a message naming a thread clears the draft
  // where it opens that thread (openBotThread, focusMessage). Opening the
  // bot itself keeps a New chat the person asked for (2026-11-02): it is
  // their current conversation until they send, Back or open the old one.
  else dispatch({ type: "freshTopic", botId: bot.id, threadId: null, keepAsked: true });
}

/** Coming back to `bot` at `threadId`: a fresh topic drawn over it when the
 * rule says so (shared/fresh-topic.ts), else that topic as it is. */
export function landOnBot(
  dispatch: (action: Action) => void,
  bot: Pick<NotificationThreadOwner, "id" | "tasks">,
  threadId: string,
  options: { force?: boolean; now?: number } = {},
) {
  // Opening the bot already on screen is not a return: its draft stays.
  if (!options.force && onScreenBot() === bot.id) return;
  const decision = freshTopicLanding(bot, threadId, { now: options.now ?? Date.now(), ...(options.force ? { force: true } : {}) });
  if (decision.fresh) dispatch({ type: "freshTopic", botId: bot.id, threadId, auto: true });
  // Opening the bot by hand shows the topic it opens to, except a New chat
  // the person started: that one stays (2026-11-02); the window coming back
  // (force) keeps it too.
  else if (!options.force) dispatch({ type: "freshTopic", botId: bot.id, threadId: null, keepAsked: true });
}

/** "New topic" (the chat header, the bot row menu): true when a fresh, empty
 * topic is drawn over the bot's newest one and made on the server
 * (src/lib/fresh-topic.ts). A topic nobody wrote in yet is reused as it is. */
export function startNewTopic(
  dispatch: (action: Action) => void,
  bot: Pick<NotificationThreadOwner, "id" | "threadId" | "mainThreadId" | "tasks">,
): boolean {
  const opened = botOpensTo(bot, false);
  openBot(dispatch, bot, false, { landing: false });
  const task = bot.tasks?.find((candidate) => candidate.threadId === opened);
  const empty = !task || typeof task.updatedAt !== "number" || typeof task.createdAt !== "number" || task.updatedAt <= task.createdAt;
  const segment = Boolean(task && typeof task.createdAt === "number" && isStreamSegment({ ...task, createdAt: task.createdAt }));
  // only over a topic of the stream: a confidential or routine thread never
  if (!empty && segment) {
    dispatch({ type: "freshTopic", botId: bot.id, threadId: opened });
    // Made on the server now, not with the first message: until then the
    // server's conversation is the covered topic, and a routine's report or
    // a bot's message landed there, under the empty view (#2312).
    dispatch({ type: "createFreshTopic", botId: bot.id });
  } else if (empty && segment) {
    // An empty newest topic is reused, never a second one: it opens on its
    // own, without the earlier topics drawn above it (src/lib/fresh-topic.ts).
    noteNewChatTopic(opened);
  }
  return !empty && segment;
}

/** Open one of a bot's threads, as a notification, a chip, a link or a
 * button names it: a switch, once the bot is selected. With threads hidden
 * another thread than the one the bot is on opens by the switch alone,
 * which selects the bot too, so the thread left behind keeps its unread
 * mark: only an activity row reaches it, and a reply there must not pass
 * as read unseen, nor while the switch is under way (Bot.switchingTo). */
export function openBotThread(
  dispatch: (action: Action) => void,
  bot: Pick<NotificationThreadOwner, "id" | "threadId" | "mainThreadId" | "tasks">,
  threadId: string,
  threadsShown: boolean,
  cardId?: string,
) {
  // THE gate with one conversation (shared/single-stream.ts): every way
  // into one of a bot's threads (a notification, a chip, a link, a search
  // hit, an activity row, a routine's run, a bot's remote command) passes
  // here, so the conversation never gives way to another thread.
  // - An earlier segment is part of the one conversation: the bot opens at
  //   its newest segment and the timeline scrolls back to that topic.
  // - A thread outside the stream (a parallel task's detail, a bot's job, a
  //   run, a confidential thread) is no destination: the conversation is
  //   shown, and what the thread holds for the person is already in it.
  // - The conversation itself, or a bot with no conversation: shown.
  if (!threadsShown) {
    // an earlier topic, even the one this window was left on: the
    // conversation opens at its end and scrolls back to it
    if (isEarlierSegment(bot.tasks, threadId, bot.threadId)) {
      dispatch({ type: "focusMessage", threadId, messageId: "", segment: true });
      openBot(dispatch, bot, false, { landing: false });
      return;
    }
    // 2026-10-29: a routine's report never opens a column beside the
    // conversation. A run's own task opens its detail (logs, approvals,
    // reply); an older version's results thread, read there and in Run
    // logs, opens the conversation its reports now go to.
    const task = threadId !== bot.threadId ? bot.tasks?.find((candidate) => candidate.threadId === threadId) : undefined;
    if (task && typeof task.routineRunId === "string" && task.routineRunId) {
      openRoutineRun(dispatch, { runId: task.routineRunId });
      return;
    }
    const home = task?.routineResults === true ? botOpensTo(bot, false) : undefined;
    if (home && home !== threadId) {
      openBotThread(dispatch, bot, home, false);
      return;
    }
    // 2026-11-05 (#2081, owner: "there is a unified chat mode and you keep
    // putting threads everywhere"): with one conversation, a thread outside
    // the stream (a parallel task's detail, a bot's job, a hand-off, a
    // confidential thread) is no destination and opens no column beside the
    // conversation either. What it holds for the person reaches the
    // conversation on its own (a parallel task's question under its card, a
    // run's report, an attention card), so the conversation is shown.
    // D-20261216-058 B: a project's conversation opens on its own; the one conversation stays as it is
    if (task?.inProject && projectConversationsOpen()) { dispatch({ type: "select", id: bot.id }); dispatch({ type: "switchTask", botId: bot.id, threadId }); return; }
    if (threadId !== bot.threadId && opensBesideStream(bot, threadId)) {
      openBot(dispatch, bot, false, { landing: false });
      return;
    }
  }
  if (threadsShown || threadId === bot.threadId) dispatch({ type: "select", id: bot.id });
  dispatch({ type: "switchTask", botId: bot.id, threadId, ...(cardId ? { cardId } : {}) });
  // A thread opened by name is shown, never a fresh topic over it.
  dispatch({ type: "freshTopic", botId: bot.id, threadId: null });
}

/** A thread the person can open from a chip or a #Title link. */
export interface ThreadTarget {
  botId: string;
  threadId: string;
}

interface ThreadOpeningState extends NotificationRoutingState {
  bots: Array<NotificationThreadOwner & { name: string }>;
  /** The conversation on screen. Absent only in callers that have no view. */
  selectedId?: string;
}

/** Where a thread chip should return. Null when nothing is on screen, or
 * the chip opens the conversation already showing. */
export function threadReturnFor(state: ThreadOpeningState, targetThreadId: string): AppState["threadReturn"] {
  const owner = state.bots.find((candidate) => candidate.id === state.selectedId)
    ?? state.groups.find((candidate) => candidate.id === state.selectedId);
  if (!owner || owner.threadId === targetThreadId) return null;
  return { ownerId: owner.id, threadId: owner.threadId };
}

/** Open a thread the person clicked: select its bot (or room) and switch
 * the VIEW to that thread — never the work; a turn running elsewhere keeps
 * running (the #981 rule). The sidebar then reveals the row. A thread this
 * client no longer knows (deleted, or not yet announced) falls back to the
 * bot with a quiet notice rather than a 404 or a crash. Returns whether the
 * thread was found. */
export function openThread(
  dispatch: (action: Action) => void,
  target: ThreadTarget,
  state: ThreadOpeningState,
  threadsShown: boolean,
): boolean {
  const owns = (owner: NotificationThreadOwner) =>
    owner.threadId === target.threadId || (owner.tasks ?? []).some((task) => task.threadId === target.threadId);
  if (state.groups.some(owns) || state.bots.some(owns)) {
    const threadReturn = threadReturnFor(state, target.threadId);
    openNotificationTarget(dispatch, target, state, threadsShown, { runDetail: false });
    dispatch({ type: "revealThread", threadId: target.threadId });
    // The way back is a thread chip: with threads hidden the switch alone opens it.
    if (threadReturn && threadsShown) dispatch({ type: "setThreadReturn", threadReturn });
    return true;
  }
  const bot = state.bots.find((candidate) => candidate.id === target.botId);
  if (bot) openBot(dispatch, bot, threadsShown);
  dispatch({ type: "notice", notice: { kind: "thread-gone", botName: bot?.name ?? null } });
  return false;
}

/** Retire the scrollback pages a thread has in flight: whatever they return
 * describes a transcript this client no longer holds. */
export function bumpTranscriptGeneration(state: AppState, threadId: string | undefined | null): AppState {
  if (!threadId) return state;
  return {
    ...state,
    transcriptGeneration: {
      ...state.transcriptGeneration,
      [threadId]: (state.transcriptGeneration[threadId] ?? 0) + 1,
    },
  };
}

/** The threads read when `shownThreadId` is on screen: that one, and with
 * threads hidden every unread thread the one conversation holds besides it
 * (streamUnreadReadWith). The person reads the bot's conversation, not one
 * segment of it: none of them has a sidebar row to clear it later. */
export function threadsReadOnScreen(bot: Pick<Bot, "tasks">, shownThreadId: string): string[] {
  return [shownThreadId, ...(!separateTranscripts() ? streamUnreadReadWith(bot.tasks, shownThreadId) : [])];
}

/** `bot` once what is on screen at `shownThreadId` is read. */
export function readOnScreen(bot: Bot, shownThreadId: string): Bot {
  const read = new Set(threadsReadOnScreen(bot, shownThreadId));
  return { ...bot,
    unread: Boolean(bot.tasks?.some((task) => !read.has(task.threadId) && task.unread)),
    tasks: bot.tasks?.map((task) => read.has(task.threadId) ? { ...task, unread: false } : task) };
}

export function updateBot(state: AppState, botId: string, fn: (b: Bot) => Bot): AppState {
  return { ...state, bots: state.bots.map((b) => (b.id === botId ? fn(b) : b)) };
}

export function withMascotMotion(
  state: AppState,
  botId: string,
  kind: Exclude<MausMotion, "none">,
): AppState {
  return {
    ...state,
    mascotMotion: {
      botId,
      nonce: (state.mascotMotion?.nonce ?? 0) + 1,
      kind,
    },
  };
}

export function withPatchedCard(messages: Message[], messageId: string, patch: Partial<OptionCardData>): Message[] {
  return messages.map((m) => (m.id === messageId && m.card ? { ...m, card: { ...m.card, ...patch } } : m));
}

export function patchCard(state: AppState, botId: string, messageId: string, patch: Partial<OptionCardData>): AppState {
  return updateBot(state, botId, (b) => ({ ...b, messages: withPatchedCard(b.messages, messageId, patch) }));
}

export function patchGroupCard(state: AppState, groupId: string, messageId: string, patch: Partial<OptionCardData>): AppState {
  return {
    ...state,
    groups: state.groups.map((g) =>
      g.id === groupId ? { ...g, messages: withPatchedCard(g.messages, messageId, patch) } : g,
    ),
  };
}

/** First-run quiz still sitting on this bot's thread. */
export function openOnboardingCard(bot: Bot): Message | undefined {
  // #4475: never a bot's question drawn in the chat, a proposal or a role
  // transition: the person's message (an answer to another card included)
  // puts the first-run quiz away, nothing else
  return bot.messages.find(
    (message) => message.kind === "options" && isFirstRunQuizCard(message.card) && !message.card!.dismissed,
  );
}

export function dismissOnboardingCard(state: AppState, botId: string): AppState {
  const bot = state.bots.find((candidate) => candidate.id === botId);
  const quiz = bot ? openOnboardingCard(bot) : undefined;
  return quiz ? patchCard(state, botId, quiz.id, { dismissed: true }) : state;
}

export const optimisticMessageId = (sendId: string): string => `optimistic-${sendId}`;

export function optimisticUserMessage(
  text: string,
  sendId: string,
  replyToId?: string,
  parentId?: string | null,
  channelMode?: "chat" | "goal",
  voiceCall?: VoiceCallMark,
): Message {
  return {
    id: optimisticMessageId(sendId),
    role: "user",
    kind: "text",
    text,
    at: Date.now(),
    parentId: parentId ?? null,
    replyToId,
    sendId,
    channelMode,
    ...(voiceCall ? { voiceCall } : {}),
  };
}

/** Where a folder action goes: a bot's folders, or a group's. */
export function folderOwnerPath(action: { botId: string; owner?: FolderOwnerKind }): string {
  return action.owner === "group" ? `/api/groups/${action.botId}` : `/api/bots/${action.botId}`;
}

/** A folder answer carries its owner as it is now: the bot, or the group. */
export function applyFolderOwner(
  dispatch: (action: Action) => void,
  action: { owner?: FolderOwnerKind },
  answer: { bot?: BotAnnouncement; group?: Partial<Group> & { id: string } },
): void {
  if (action.owner === "group") {
    if (answer.group) dispatch({ type: "groupPatched", group: answer.group });
  } else if (answer.bot) {
    dispatch({ type: "botPatched", bot: answer.bot });
  }
}

/** A person conversation: an update that names another thread than the one
 * this client has open keeps it open, unless the update carries a
 * transcript (the answer to a switch, a create or a fresh load) or that
 * thread is gone. A live frame always names the conversation's default
 * thread (server/people/people-dms.ts). */
export function personThreadKept(
  held: Pick<Group, "threadId" | "tasks"> & { peopleDm?: boolean },
  patch: Partial<Group>,
): boolean {
  if (!(held.peopleDm || patch.peopleDm) || patch.messages) return false;
  if (typeof patch.threadId !== "string" || patch.threadId === held.threadId) return false;
  return (patch.tasks ?? held.tasks ?? []).some((task) => task.threadId === held.threadId);
}

/** What reading a person conversation means now: the open thread when it
 * is unread, the whole conversation when only the conversation itself is
 * marked unread (Mark unread, or a record from before threads), else
 * nothing. Never a sibling thread: its dot stays until it is opened. */
export function peopleDmReadTarget(group: Partial<Pick<Group, "threadId" | "tasks" | "unread">>): { threadId?: string } | null {
  const tasks = group.tasks ?? [];
  const open = tasks.find((task) => task.threadId === group.threadId);
  if (open?.unread) return { threadId: open.threadId };
  if (group.unread && !tasks.some((task) => task.unread)) return {};
  return null;
}

/** The right panel follows the selection, the way the bot panel does: with
 * a person's or a bot's panel open, selecting a direct conversation with a
 * person shows that person, and selecting a bot or a group shows its own
 * panel. With no panel open, nothing opens. */
export function panelFollowsSelection(state: Pick<AppState, "personPanelId" | "settingsOpen" | "groups" | "config">, id: string): Partial<Pick<AppState, "personPanelId" | "settingsOpen" | "memoryRecordId">> {
  if (!state.personPanelId && !state.settingsOpen) return {};
  const group = state.groups.find((candidate) => candidate.id === id);
  if (group?.peopleDm) {
    const me = state.config?.viewer?.principalId?.trim().toLowerCase();
    const other = (group.humanIds ?? []).find((human) => human.trim().toLowerCase() !== me);
    return other ? { personPanelId: other, settingsOpen: false, memoryRecordId: null } : {};
  }
  return state.personPanelId ? { personPanelId: null, settingsOpen: !group?.dm, memoryRecordId: null } : {};
}

/** Drop the way-back once the remembered conversation is the one on screen. */
export function clearThreadReturnIfHome(state: AppState): AppState {
  const back = state.threadReturn;
  if (!back || state.selectedId !== back.ownerId) return state;
  const owner = state.bots.find((candidate) => candidate.id === back.ownerId)
    ?? state.groups.find((candidate) => candidate.id === back.ownerId);
  return owner?.threadId === back.threadId ? { ...state, threadReturn: null } : state;
}

/** Where Browse Bots opens when it is not its home view. */
export interface BotCatalogTarget {
  section: "templates";
  /** An install link (openmaus://, a team's address): previewed in Import. */
  installUrl?: string;
}

/** Open the organisation bot catalogue ("Browse Bots"), on its home view or
 * on its Templates section. */
export function openBotCatalog(target?: BotCatalogTarget): Action {
  if (!target) return { type: "openBotCatalog" };
  return { type: "openBotCatalog", section: target.section, ...(target.installUrl ? { installUrl: target.installUrl } : {}) };
}

/** Close the organisation bot catalogue. */
export function closeBotCatalog(): Action {
  return { type: "closeBotCatalog" };
}

/** The split-view section whose bot or group owns the panel
 * (AppState.panelOwner). */
/** The right panel as it was when the bot's profile page opened (#2271):
 * closing the page puts it back, open or closed, on the same bot. */
/** What the Computer section's screen window shows (#4208). */
export type ComputerWindowView = "screen" | "browser" | "teach";

export type ProfilePanelSnapshot = Pick<AppState, "settingsOpen" | "panelOwner" | "computerOpen" | "inspectorOpen" | "personPanelId" | "memoryRecordId" | "artifactPanel">;

export type PanelOwner =
  | { leafId: string; botId: string; groupId?: undefined }
  | { leafId: string; groupId: string; botId?: undefined };


export function dataTablesFromResponse(body: unknown): DataTable[] {
  const tables = body && typeof body === "object" && "tables" in body ? (body as { tables: unknown }).tables : undefined;
  return Array.isArray(tables) ? (tables as DataTable[]).filter((table) => table && typeof table.name === "string") : [];
}

export function dataSheetFromResponse(body: unknown, botId: string): DataSheet {
  const candidate = body && typeof body === "object" && "sheet" in body ? (body as { sheet: unknown }).sheet : body;
  if (candidate && typeof candidate === "object" && Array.isArray((candidate as DataSheet).cards)) {
    const sheet = candidate as DataSheet;
    return { ...sheet, botId: sheet.botId || botId, sources: Array.isArray(sheet.sources) ? sheet.sources : [] };
  }
  return { version: 1, botId, cards: [], sources: [], updatedAt: new Date(0).toISOString() };
}

export const initialState: AppState = {
  modelVariantSessions: {},
  backgroundThreadEvents: {},
  loadingOlder: {},
  transcriptGeneration: {},
  bots: [],
  groups: [],
  sections: [],
  instances: [],
  config: null,
  liveCall: null,
  liveCallVersion: 0,
  liveCallLookupSeq: 0,
  selectedId: "",
  sidebarHiddenKeys: new Set<string>(),
  activeView: "chat",
  projectsFocus: null,
  inboxRequest: { nonce: 0, filters: DEFAULT_INBOX_FILTERS, key: null },
  profileView: INITIAL_PROFILE_VIEW,
  orgImportStaged: null,
  orgImportOpen: false,
  archivedBotsOpen: false,
  routines: [],
  routineRuns: [],
  routinesLoadState: "loading",
  routineRunsSince: null,
  routineTrendRuns: [],
  routineFolders: {},
  routinesFocus: { nonce: 0 },
  codeFocus: { nonce: 0 },
  achievementsFocus: { category: "all", nonce: 0 },
  webhooks: [],
  webhookAttempts: [],
  webhookIngress: null,
  webhookGraphConnectors: [],
  settingsOpen: false,
  panelOwner: null,
  personPanelId: null,
  memoryRecordId: null,
  memoryRecordMark: null,
  artifactPanel: null,
  pluginsOpen: false,
  pluginsSurface: "apps",
  pluginsBotId: null,
  pluginsFocusApps: null,
  routineFocus: null,
  routineRunWindow: null,
  codingChat: null,
  pluginsPage: null,
  triggersOpen: false,
  memoryManagerOpen: false,
  newBotOpen: false,
  botWizard: null,
  botCreationPending: false,
  computerOpen: false,
  computerWindowView: "screen",
  inspectorOpen: false,
  appSettingsOpen: false,
  appSettingsSection: "general", // D-20261211-004: Account is a page now; Settings opens on General
  botCatalogOpen: false,
  botCatalogTarget: null,
  personaEditor: null,
  appSettingsSubPage: null,
  appSettingsPhonePairing: 0,
  shortcutsOpen: false,
  welcomeOpen: false,
  launchOpen: false,
  launchMode: "solo",
  tourOpen: false,
  botSettingsSection: "overview",
  botSettingsExpandAccordion: false,
  botPanelTab: null,
  lastBotPanel: null,
  botPanelRestored: false,
  botActivityTarget: null,
  botSettingsSectionStored: false,
  botSettingsExpandRemembered: false,
  computerStarts: {},
  deletingBots: {},
  computerControl: {},
  signInFocus: null,
  dataSheets: {},
  dataTables: {},
  dataView: null,
  focusMessage: null,
  freshTopic: {},
  unreadDivider: null,
  connected: false,
  everConnected: false,
  disconnectedAt: null,
  error: null,
  notice: null, standingNotice: null,
  revealThread: null,
  threadReturn: null,
  mascotMotion: null,
  pendingQueued: {},
  consumedQueueIds: {},
};

// ── API client ─────────────────────────────────────────────────────────
export { liveCallFromFrame, nextLiveCallLookup } from "./live-call";

export class ApiError extends Error {
  readonly status: number;
  /** The refusal's JSON body, for callers that read more than `error`. */
  readonly body?: Record<string, unknown>;
  constructor(message: string, status: number, body?: Record<string, unknown>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/** Keep the created bot reachable even when applying its optional preset fails.
 * A restricted `visibility` rides the create itself, so the bot is never
 * announced to people who should not see it. */
