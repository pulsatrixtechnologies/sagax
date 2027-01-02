import type { ModelSelection } from "./contracts.ts";
import type { SelectedComputer } from "../shared/execution-target.ts";
import type { TeamSetupResult } from "../shared/team-setup.ts";
import type { ToolScope } from "../shared/tool-scope.ts";
import type { WireBot, WireTask } from "../shared/wire.ts";
import type { StoredApproval } from "./approvals/store-approval-fields.ts";
import type { BotCreatedBy } from "./bots/bot-creation.ts";
import type { HandedState } from "./context/delta-context.ts";
import type { TurnSpeaker } from "./engines/engine-access.ts";
import type { AgentPart, PartPair } from "./packages/package-parts.ts";
import type { SegmentDigest } from "./streams/single-stream.ts";
import type { ProgressRecord } from "./progress-registry.ts";
import type { TemporaryAgent } from "./temporary-agents.ts";

/** WireTask fields computed by toWireTask and never stored on a TaskRecord. */
export type TaskWireDerivedKeys = "lastAutoPlace" | "autoStartPreference" | "surfaceAuto" | "followsBotModel" | "personWrote" | "lastAutoCompactedAt";

/** #10414: when this conversation was last compacted without a chat row:
 * Sagax's own fold (the newest contextSummaries entry) or the engine's own
 * auto-compaction (PreCompact hook), the later of the two. Empty when
 * neither happened yet, so an older client sees no field. */
export function lastAutoCompactMark(task: {
  contextSummaries?: Array<{ at: number }>;
  engineCompactAt?: number;
}): { lastAutoCompactedAt?: number } {
  const folded = task.contextSummaries?.length ? task.contextSummaries[task.contextSummaries.length - 1]!.at : 0;
  const latest = Math.max(folded, task.engineCompactAt ?? 0);
  return latest > 0 ? { lastAutoCompactedAt: latest } : {};
}

/** The typed wire projection for one task. Pairs with the exactness assertion in store.ts:
 * returning WireTask means an undeclared server field cannot ride silently.
 * A thread with no model of its own follows its bot: the wire carries the
 * model it runs on either way, so every client reads one effective model. */
export function toWireTask(task: TaskRecord, botModel: ModelSelection): WireTask {
  const { resumeCursors: _resumeCursors, lastInstanceId: _lastInstanceId, handedMessages: _handedMessages, withdrawnIds: _withdrawnIds,
    appliedCompactionId: _appliedCompactionId, contextSummaries: _contextSummaries, contextFloor: _contextFloor, lastContextModel: _lastContextModel,
    surfaceSource, askedAt: _askedAt, autoWorkspace: _autoWorkspace, streamSegment: _streamSegment, segmentDigest: _segmentDigest,
    engineSessions: _engineSessions, carriedThreads: _carriedThreads, carriedEarlier: _carriedEarlier, forgetSessionsAtNextTurn: _forgetSessionsAtNextTurn, speaker: _speaker,
    stagedFiles: _stagedFiles, toolScope: _toolScope, heavyExpert: _heavyExpert, progress: _progress, engineCompactAt: _engineCompactAt, remoteCwd, ...stored } = task;
  const wire: WireTask = { ...stored, ...lastAutoCompactMark(task), ...(remoteCwd ? { cwd: remoteCwd } : {}), modelSelection: structuredClone(task.modelSelection ?? botModel), followsBotModel: task.modelSelection === undefined,
    // only the fact, never when (shared/background-threads.ts)
    ...(task.askedAt !== undefined ? { personWrote: true as const } : {}) };
  // Who pinned stays private. A client learns only whether the pin is the
  // machine's own record, so it never presents one as the person's choice.
  return surfaceSource === "auto" && wire.surface !== undefined ? { ...wire, surfaceAuto: true } : wire;
}

/** One task = one conversation with its own context. Extends the shared
 * wire shape, less the fields the wire projection (toWireTask) derives; the
 * extras below are server-private bookkeeping that projection strips. */
export interface TaskRecord extends Omit<WireTask, TaskWireDerivedKeys> {
  /** provider-native continuation per instance, for THIS task only */
  resumeCursors: Record<string, unknown>;
  /** The folder of the bot's connected computer this conversation works in
   * (server/bots/bot-cwd.ts remoteFolderOf). Never a path of this server:
   * `cwd` is what the server reads. Clients see it as `cwd` (toWireTask). */
  remoteCwd?: string;
  /** which instance dispatched the most recent turn. A cursor alone can't
   * say whether an engine's session is current, so this is what decides an
   * inline replay. Absent on tasks from before the field existed. */
  lastInstanceId?: string;
  /** Input stopped before dispatch, excluded until explicitly run again. */
  withdrawnIds?: string[];
  /** per instance: the stored messages that instance's current native
   * session has been handed on this task (server/context/delta-context.ts) */
  handedMessages?: Record<string, HandedState>;
  /** Last compaction represented by a dispatched session on this task. */
  appliedCompactionId?: string;
  /** #4632: the files the server itself staged in the bot's inbox or the private attachment store
   * for this conversation's sends (send_prompt, the member API's `files`),
   * prefixed with inbox/ or attachments/. Written only by addStagedFiles, never by a patch or
   * from a message's text: what goes when the conversation goes. */
  stagedFiles?: string[];
  /** A host product's helper conversation: its own tool selection on top of
   * its bot's, set by the member API's `toolScope` before its first turn.
   * It only ever narrows (narrowToolScope). Written only by narrowTaskTools,
   * never by a patch; clients never see it. */
  toolScope?: ToolScope;
  /** #5089: a Heavy expert's hidden conversation. It only reads: its tools
   * are narrowed (`toolScope`), its turns withhold every host tool and the
   * server refuses each permission request it opens. Written only by
   * confineHeavyExpert, never by a patch; clients never see it. */
  heavyExpert?: true;
  /** Summaries Sagax wrote when it folded this thread on its own, newest
   * last (server/context/context-rebuild.ts CompactionRecord with an anchorId). They
   * are the thread's memory of its older turns and stay off the chat: the
   * person never sees a fold, only the bot's next session reads it. */
  /** stale: written (or re-applied) for a stale engine session
   * (server/auth/stale-session.ts): the new session reads it as a pause. */
  contextSummaries?: Array<{ id: string; at: number; summary: string; firstKeptId: string; foldedThroughId: string; anchorId: string; tokensBefore: number; stale?: true }>;
  contextFloor?: number;
  /** #10414: when the engine last compacted its own session (PreCompact,
   * auto trigger). Server-private; clients read the derived
   * WireTask.lastAutoCompactedAt, never this. */
  engineCompactAt?: number;
  lastContextModel?: string;
  /** Who pinned this conversation's surface: "user" when a person chose it
   * (composer chip or thread setting), "auto" when a turn recorded where
   * it landed. Absent means legacy/unknown: it may be a person's choice,
   * so only positively identified auto pins yield to Works on changes.
   * Clients see only whether a pin is an auto pin (WireTask.surfaceAuto). */
  surfaceSource?: "user" | "auto";
  /** Where an Auto turn of this thread starts: the workspace the bot opened
   * it with (start_thread `workspace`, server/computer/auto-computer.ts). Checked
   * against what is allowed at every turn; never a pin. */
  autoWorkspace?: SelectedComputer;
  /** Epoch ms a person last wrote here: never a teammate, a routine, a
   * webhook, the bot itself or a line relayed from Slack. The newest open
   * one is the bot's main thread (server/threads/main-thread.ts), which clients get
   * worked out (WireBot.mainThreadId). Absent until someone writes. */
  askedAt?: number;
  /** Single stream (thread mode off, server/streams/single-stream.ts): a person
   * wrote here from a client showing one continuous conversation, so a
   * person's turn here carries the digest of their earlier topics and may
   * call recall_topic. Only `true` is stored; a send from a client showing
   * threads clears it. Never set on a confidential thread. */
  streamSegment?: true;
  /** The digest other stream turns read about this thread, anchored to the
   * newest message it saw. Server-private, dropped when the thread turns
   * confidential. */
  segmentDigest?: SegmentDigest;
  /** Every native session id an engine announced on this thread
   * (session.started), newest last, at most ENGINE_SESSIONS_KEPT: what
   * finds the engine's own files of the thread again when it turns
   * confidential or a confidential one is deleted, after a reset replaced
   * the cursor (server/engines/engine-transcripts.ts). Ids only. */
  engineSessions?: string[];
  /** #4407: the other threads whose words rode this thread's engine session
   * (the "Earlier topics" block, the "Recent work" lines, automatic recall,
   * session_search, session_read, recall_topic) since its engine
   * sessions were last forgotten. A thread made confidential later forgets
   * the sessions of every thread that carried it. Absent on a thread whose
   * turns predate it: unknown, so any session it holds counts as a carrier.
   * Ids only. */
  carriedThreads?: string[];
  /** The same of the sessions forgotten before `until`: what the work that
   * ended by then was told of (server/index-leaves/turnAudience.ts).
   * `leftOut`: the bot's own words up to then were left out of what the
   * session of now was given. */
  carriedEarlier?: { until: number; threads: string[]; leftOut?: true };
  /** #4407: this thread's turn was running when a thread its session carried
   * was made confidential. That turn keeps its process to the end, so its
   * engine sessions are forgotten again before its next turn starts: the
   * process closes, its files go and the turn starts a new session with its
   * own transcript replayed, never the one that still holds the topic. */
  forgetSessionsAtNextTurn?: true;
  /** #3609: whom this thread's last admitted turn speaks for
   * (server/turns/thread-speakers.ts), so a continuation after a restart
   * speaks for the same person. Ids and flags only. */
  speaker?: TurnSpeaker;
  /** The bot's durable progress registry for this thread (#5655,
   * server/progress-registry.ts): objective, steps, facts, next step. The
   * bot keeps it with progress_update; it rides the volatile "progress"
   * prompt section and one line of it is copied into a compaction summary,
   * so the work survives a fold and a session renewal. Server-private. */
  progress?: ProgressRecord;
}

/** A bot record. Extends the shared wire shape; the extras below are
 * server-private (stripped by wireBot). avatarUrl is optional in the record
 * but always present (string | null) on the wire, so the record widens it. */
export interface BotRecord extends Omit<WireBot, "avatarUrl" | "tasks">, StoredApproval {
  /** every task this bot has, newest first */
  tasks?: TaskRecord[];
  /** App-owned attachment served as this bot's custom profile image. */
  avatarUrl?: string;
  /** provider-native continuation per instance (e.g. claude session id) */
  resumeCursors: Record<string, unknown>;
  /** The working folder when it is on the bot's connected computer, which
   * alone answered for it. Never a path of this server, and never set with
   * `cwd`: a write of one clears the other (bot-cwd.ts oneFolder). Clients see
   * it as `cwd` (botWireViews.ts). */
  remoteCwd?: string;
  /** Receipt committed with a confirmed profile, for retrying card settlement. */
  lastProfileRequestId?: string;
  /** Receipt committed with a reviewed team batch; prevents replay after a lost response. */
  lastTeamSetupReceipt?: { undo?: import("./team/department-plan.ts").DepartmentUndo; requestId: string; result: TeamSetupResult };
  /** Organization library only: each part's release and written hashes
   * (server/packages/package-parts.ts), for the later automatic update. */
  packageBase?: Partial<Record<AgentPart, PartPair>>;
  /** Skills library (features.skillsLibrary): names of library skills
   * assigned to this bot. Server-private until the Skills UI ships. */
  assignedSkills?: string[];
  /** Legacy fields read only so old bot files can be migrated. Account roles
   * are never configured on a bot and these are deleted on load. */
  perspicax?: { profiles: string[] };
  perspicaxActAs?: { slug: string; name: string };
  /** Perspicax #321: made by create_agent (server/temporary-agents.ts).
   * Never on the wire: the Sagax app does not list such a bot. */
  temporary?: TemporaryAgent;
  /** 2026-10-17: made by a bot (create_bot, team setup), server/bots/bot-creation.ts.
   * Never on the wire, never set by a PATCH: it caps how deep bots make bots. */
  createdByBot?: BotCreatedBy;
}
