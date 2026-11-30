import { ENGINE_EXITED_SENTENCE, isEngineExitedBeforeReply } from "../shared/engine-exit-words.ts";
import type { ModelHealth } from "./agent-model-health.ts";
import { FILES_NOTE, PRIVATE_FILES_NOTE } from "./messages/staged-file-refs.ts";
import { failedTurnCause, failedTurnRepeatsReply, failedTurnTool } from "../shared/failed-turn.ts";
import { isStoppedTurnName } from "../shared/client-cancel.ts";
import { TURN_NOT_RESUMED } from "../shared/restart-words.ts";
import { restartCauseNotResumed, restartPendingRow } from "./turns/restart-line-words.ts";
import { botTextIn, readerLanguage, serverLineIn } from "./people/person-words.ts";
import type { RunStatusNote } from "../shared/person-attention.ts";
import { clipReadable, withoutRoutineMarkers, withoutRunMarkers } from "../shared/routine-result.ts";
import { routineRunFallbackText } from "./routines/routine-run-card.ts";
import type { RoutineRunCardData } from "../shared/routine-run.ts";
import { AFTER_RESET_MS, limitLinePlainWords, limitLineUnanswered, type LimitFailoverLine } from "../shared/limit-failover.ts";
import { limitLineText } from "./usage/limit-line.ts";
import { redactSecretsInText } from "../shared/redact.ts";
import { parseRoutineEffort } from "../shared/routine-effort.ts";
import { parseRoutineGoal } from "../shared/routine-goal.ts";
import { parseRoutineModel } from "../shared/routine-model.ts";
import type { EffortLevel } from "../shared/model-selection.ts";
import { modelKey } from "../shared/offered-models.ts";
// The agent-to-agent API: tools that let one agent (a Sagax bot, or a
// person's AI client attached to Perspicax) find, create, prompt, read and
// configure other Sagax bots, with the semantics, parameters and limits of the
// reference design's own agent tools (docs/agent-api.md):
//
//   list_agents, find_agents, get_agent, create_agent, delete_agent,
//   send_prompt, await_turn, read_transcript, read_transcript_page,
//   read_latest_page, read_latest_page_with_threads, read_transcript_cold,
//   list_agent_models, update_agent_model, update_agent_settings, update_routine,
//   create_routine, delete_routine
//
// create_agent makes a temporary agent and delete_agent archives one
// (server/temporary-agents.ts, Perspicax #321); with kind lasting it makes
// the person's own bot through the app's own creation. Fleet writes (#1944) reuse the
// same PATCH routes the Edit bot window and Automations editor call.
//
// This file is the core only: validation, the turn handle, waiting for a
// turn, transcript paging, rate limits, scopes and the audit hook. It reads
// no store and starts no turn itself. Two transports feed it a caller and a
// set of dependencies (server/index.ts):
//   - a bot, through its "agents" MCP server (/api/internal/agent-api/*):
//     it reaches the peers its team and allow-list let it reach;
//   - a person's AI client, through the member API
//     (/api/org/member/agents/*, Perspicax's tools of the same names): it
//     reaches the bots that person can use in Sagax.
// A bot's send lands in the agent's single chat with the person the caller
// works for (#1170, like the reference design): the sender rides on the line
// and the chat folds the exchange (#291). A person's AI client is another
// agent (2026-10-29): its send lands in its own conversation with the bot,
// drawn like a bot-to-bot one and silent for the person
// (shared/agent-conversation.ts); the turn still runs as the person.
import type { GuardDecision, GuardPolicy, GuardTarget, ToolGuardMode } from "./tools/tool-guard.ts";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { parseWakePriority, planPriorityWake, releasePriorityNow, wakeSenderId, type PriorityDelivery } from "./proactive/priority-wake.ts";
import { TEMP_AGENT_IDLE_HOURS_MAX } from "./temporary-agents.ts";
import { AGENT_SETTINGS_FIELDS } from "./fleet-agent-settings.ts";
import { checkWriteVersion, expectedVersionArg, mustReadFirst, readerKey, versionConflictWords, writeQueue, type VersionReads, type WriteTarget } from "./write-versions.ts";
import { readRouteRefusal } from "./route-refusal.ts";
import { BOT_PROFILE_LIMITS } from "../shared/bot-profile.ts";
import type { BotSpeech } from "../shared/voice-mode.ts";
import { soulSortNote, type SoulSortReport } from "../shared/soul-sort.ts";

export {
  AGENT_PRIMARY_FIELD,
  AGENT_SETTINGS_FIELDS,
  applySkillAndPluginSwitches,
  RUNTIME_SETTINGS_FIELDS,
  formatEngineCandidates,
  isAgentSettingsField,
  isRuntimeSettingsField,
  partitionAgentSettings,
  plainFieldRefusalReason,
  resolveEngineInstance,
  type EngineCandidate,
  type ResolveEngineResult,
  type RuntimeSettingsField,
} from "./fleet-agent-settings.ts";

export const AGENT_TOOL_NAMES = [
  "list_agents",
  "find_agents",
  "get_agent",
  "create_agent",
  "delete_agent",
  "send_prompt",
  "await_turn",
  "read_transcript",
  "read_transcript_page",
  "read_latest_page",
  "read_latest_page_with_threads",
  "read_transcript_cold",
  "read_transcript_attachment",
  "list_agent_models",
  "update_agent_model",
  "update_agent_settings",
  "update_routine",
  // #4172: the Automations editor's New routine and Delete, as the person.
  "create_routine",
  "delete_routine",
] as const;
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export const isAgentToolName = (name: string): name is AgentToolName => (AGENT_TOOL_NAMES as readonly string[]).includes(name);

/** The three scopes a caller may hold. */
export type AgentScope = "agents.read" | "agents.send" | "agents.create";

export interface AgentToolPolicy {
  scope: AgentScope;
  /** read: changes nothing; write: sends work; admin: creates something lasting. */
  access: "read" | "write" | "admin";
  readOnly: boolean;
  /** Calls per caller per window (RATE_WINDOW_MS[access]). */
  rate: number;
}

/** The tool-policy row of an agent tool (docs/tool-policy.md). */
export function agentToolGuardPolicy(policy: AgentToolPolicy, tool?: AgentToolName): GuardPolicy {
  // 2026-10-26: archiving one's own agent is theirs, no grant needed
  // (tool-guard.ts ownerScoped); anyone else's stays admin
  const ownerScoped = tool === "delete_agent" && policy.access === "admin";
  // #3283: create_agent makes a bot of the caller's own (clients.agentsCreate,
  // held by every member): own space, a write on by default, no grant
  if (tool === "create_agent") return { tier: "write", scope: "agents:write", readOnly: policy.readOnly, defaultEnabled: true };
  return { tier: policy.access, scope: `agents:${policy.access}`, readOnly: policy.readOnly, defaultEnabled: policy.access !== "admin", ...(ownerScoped ? { ownerScoped: true } : {}) };
}

export const RATE_WINDOW_MS = { read: 60_000, write: 60_000, admin: 3_600_000 } as const;

export const AGENT_TOOL_POLICY: Record<AgentToolName, AgentToolPolicy> = {
  list_agents: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  find_agents: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  get_agent: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  create_agent: { scope: "agents.create", access: "admin", readOnly: false, rate: 5 },
  // #4172: archives, restores or deletes for good an agent of the caller:
  // the same scope as creating one.
  delete_agent: { scope: "agents.create", access: "admin", readOnly: false, rate: 30 },
  send_prompt: { scope: "agents.send", access: "write", readOnly: false, rate: 30 },
  // await_turn waits on a turn the caller already started: a read.
  await_turn: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  read_transcript: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  read_transcript_page: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  read_latest_page: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  read_latest_page_with_threads: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  read_transcript_cold: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  // #3203: an image attached in a conversation the caller may read.
  read_transcript_attachment: { scope: "agents.read", access: "read", readOnly: true, rate: 120 },
  // Fleet (#1944): person AI clients configure bots they may already edit in the app.
  list_agent_models: { scope: "agents.read", access: "read", readOnly: true, rate: 240 },
  update_agent_model: { scope: "agents.send", access: "write", readOnly: false, rate: 30 },
  update_agent_settings: { scope: "agents.send", access: "write", readOnly: false, rate: 30 },
  update_routine: { scope: "agents.send", access: "write", readOnly: false, rate: 30 },
  create_routine: { scope: "agents.send", access: "write", readOnly: false, rate: 30 },
  delete_routine: { scope: "agents.send", access: "write", readOnly: false, rate: 30 },
};

// Limits, the reference's where it names one.
export const FIND_LIMIT_MAX = 64;
export const FIND_LIMIT_DEFAULT = 8;
export const PROMPT_MAX_CHARS = 32_000;
export const SEND_FILES_MAX = 8;
export const SEND_FILE_MAX_BYTES = 25 * 1024 * 1024;

/** The prompt a send_prompt turn sees after its files are staged under
 * workspaces/<bot>/inbox/<sender>/ (`staged` is relative to that workspace).
 * #1169: it names both ways in. workspace_read takes the relative path and
 * is the bot's own reviewed read, whatever the computer. The full path is
 * for the bot's file tools (a read of its own workspace is the owner's card,
 * answered at the bot's level). Never "host file tools": an organization
 * server withholds them. */
export function agentPromptWithFiles(prompt: string, staged: readonly string[], workspaceRoot: string): string {
  if (!staged.length) return prompt;
  const full = staged.map((rel) => join(workspaceRoot, rel));
  return `${prompt}${FILES_NOTE}${staged.join(", ")}. Read them with workspace_read using those paths (relative to your workspace; it reads text), or with your file tools at the full paths: ${full.join(", ")}. If you work on a VM or cloud computer, they are not there until you copy them over (read here, then write them there).]`;
}
/** sha256 of a prompt as it lands in the conversation, without the staged
 * files note (#2858): what a pending send_prompt receipt is matched on. */
export function promptHash(text: string): string {
  const cut = Math.max(text.lastIndexOf(FILES_NOTE), text.lastIndexOf(PRIVATE_FILES_NOTE));
  return createHash("sha256").update((cut >= 0 ? text.slice(0, cut) : text).trim()).digest("hex");
}
export const TIMEOUT_MS_MIN = 1_000;
export const TIMEOUT_MS_MAX = 600_000;
export const TIMEOUT_MS_DEFAULT = 120_000;
/**
 * await_turn waits: engines and relays often cut a tool call at ~60 s.
 * Return a structured still_working result under that ceiling so the caller
 * can resume with the same handle (and wait_cursor) instead of an error.
 * Default is short (15 s): scorecard V8, 2026-11-02. Holding a call open for
 * 45 s blocked MCP slots (p95 45 s). Prefer a short poll, then resume with
 * wait_cursor, or use async send_prompt and the completion notification.
 * Max stays under typical engine tool ceilings (~55 s).
 */
export const AWAIT_TIMEOUT_MS_MIN = 0;
export const AWAIT_TIMEOUT_MS_DEFAULT = 15_000;
export const AWAIT_TIMEOUT_MS_MAX = 55_000;
/** Suggested timeout_ms on the next await_turn when the turn is still going. */
export const AWAIT_RECOMMENDED_WAIT_MS = 15_000;
/** How many recent steps a still_working answer carries. */
export const AWAIT_STEPS_MAX = 32;
export const PAGE_LIMIT_MAX = 200;
export const PAGE_LIMIT_DEFAULT = 20;
export const COLD_PAGE_SIZE = 50;
/** read_transcript answers at most this many entries, newest kept, with a cursor for the rest. */
export const FULL_TRANSCRIPT_MAX = 2_000;
/** One answer's entries stay under this many bytes (JSON), so an MCP
 * gateway reading at most 1 MiB always gets it whole. A page that would be
 * larger keeps its newest entries and continues with next_cursor. */
export const PAGE_MAX_BYTES = 800_000;
export const AGENT_NAME_MAX = 80;
export const AGENT_DESCRIPTION_MAX = 1_000;
export const ENTRY_TEXT_MAX = 16_000;
export const REPLY_MAX_CHARS = 32_000;
/** The most of a tool row's line (its name, outcome and error) an entry carries. */
const TOOL_ENTRY_MAX = 300;
/** What marks a shortened entry or reply: the rest is left out. */
const CUT_MARK = "\n[...]";
/** #3515: `text` within `max` characters and its mark, cut at a sentence. */
const clipEntry = (text: string, max: number): string => clipReadable(text, max + CUT_MARK.length, CUT_MARK);
/** create_agent's workspace: where its Auto turns start (server/computer/auto-computer.ts). */
export type AgentWorkspace = "this_computer" | "browser" | "cloud" | "local_vm";
const AGENT_WORKSPACES: readonly AgentWorkspace[] = ["this_computer", "browser", "cloud", "local_vm"];
/** create_agent's idle_hours (server/temporary-agents.ts). */
export const IDLE_HOURS_MAX = TEMP_AGENT_IDLE_HOURS_MAX;
/** create_agent's kind: a lasting bot of the person's own (the app's own
 * creation), or a temporary agent for a one-off task (the default). */
export type AgentKind = "lasting" | "temporary";
/** The fields only a lasting bot takes at creation. */
const LASTING_ONLY_FIELDS = ["title", "soul", "instance_id", "model", "effort", "auto", "section"] as const;
/** What create_agent hands the server: a temporary agent, or a lasting bot
 * with the fields the app's own creation offers. */
export type CreateAgentInput =
  | { kind?: "temporary"; name: string; description: string; idleHours?: number; workspace?: AgentWorkspace }
  | {
    kind: "lasting";
    name: string;
    description: string;
    title?: string;
    soul?: string;
    workspace?: AgentWorkspace;
    section?: string;
    /** The engine and model; absent, the person's own default, as in the app. */
    selection?: { instanceId?: string; model?: string; effort?: string; auto?: boolean };
  };
/** How long a turn handle stays valid. */
export const HANDLE_TTL_MS = 7 * 24 * 3_600_000;
const POLL_MS = 400;
/** Idle looks in a row that end a wait with no words (a turn that said nothing or failed). */
const IDLE_LOOKS_DONE = 3;
/** #3007: idle looks (about 20 s) an answered ask_choice may wait for the
 * person's answer line (queued behind the asking turn) before the handle
 * reports finished anyway. Once the answer is in the conversation and the
 * turn is idle, the turn is over: no wait. */
const FOLLOW_UP_LOOKS = 50;
/** #3056: how long after an ask_choice answer line its own turn may take to
 * start. Until that turn is seen running (or leaves a row), an idle
 * conversation is the gap before it, not its end. Counted from the answer
 * line's time, so a later await_turn call does not restart it. */
const ANSWER_TURN_START_MS = 5_000;
/** Refusal codes a caller can usefully retry (same args or after a short wait). */
const RETRYABLE_REFUSAL_CODES = new Set([
  "busy",
  "rate_limited",
  "server_error",
]);

export type SendMode = "fire_and_forget" | "blocking" | "async";
export type OnBusy = "supersede" | "reject" | "queue";
export type AgentStatus = "running" | "idle";
/** A conversation's live state; queued counts as running (its turn is coming). */
export type TurnState = "running" | "waiting" | "queued" | "idle";

export interface AgentCaller {
  kind: "bot" | "person";
  /** The bot id, or the person's principal id. */
  id: string;
  name: string;
  scopes: ReadonlySet<AgentScope>;
  /** For the audit row: perspicax-mcp, console, agents-mcp. */
  via: string;
  /** A bot caller's own conversation (the turn that called). */
  sourceThreadId?: string;
  /** A bot caller's comms depth: a turn another agent started is 1. */
  depth?: number;
  /** A person caller: their Perspicax user id, and whether this call was
   * signed as an organization admin. */
  sub?: string;
  admin?: boolean;
  /** A person caller: the AI client or connection that made the call, as
   * Perspicax signed it (`client_name`); names the outside agent's
   * conversation (shared/agent-conversation.ts). */
  client?: string;
  /** Bot callers: the person the source turn spoke for, when known (the
   * transport fills it; the core only carries it to notify). */
  speakerPrincipalId?: string;
}

/** The agent's default model as list_agents / get_agent show it (#1944). */
export interface AgentModelSummary {
  instance_id: string;
  model: string;
  effort?: string;
  auto?: boolean;
  /** #4329 lot 5: the engine kind that runs the model ("Runs with"). */
  harness?: string;
  /** True when the bot has an engine of its own, not the provider's default. */
  harness_own?: boolean;
  /** The engine kinds that may run this model here (list_agent_models). */
  harnesses?: string[];
}

export interface AgentSummary {
  id: string;
  name: string;
  description: string;
  status: AgentStatus;
  /** A temporary agent (create_agent): it expires when idle and can be deleted. */
  temporary?: boolean;
  /** #4172: archived (listed only when list_agents asks for archived ones);
   * delete_agent restore brings it back. */
  archived?: boolean;
  /** The person who owns this agent, as get_agent answers it. Null when none
   * is known to the caller. `principal_id` is the value to pass to sagax_nudge. */
  owner: { principal_id: string; name: string } | null;
  /** Default engine/model when the transport knows it (#1944). */
  model?: AgentModelSummary | null;
}

/** What get_agent answers beyond the summary (the dependencies fill it). */
export interface AgentProfile {
  title: string;
  owner: { principal_id: string; name: string } | null;
  /** Null when the caller may use the agent but not read its instructions. */
  profile: {
    instructions: string;
    instructions_truncated: boolean;
    persona: string | null;
    rules: string | null;
    voice: string | null;
    anti_jobs: string | null;
    headings: string[];
    voice_settings: { voice: string | null; speak_replies: boolean; voice_notes: boolean };
    /** #5019: the bot's rule sets (RULES.md first) with their text, the
     * per-rule limit, and its docs/ files: where rules and references go,
     * changed with update_agent_settings `rules` and `docs`. */
    files?: {
      rules: Array<{ set: string; path: string; enabled: boolean; text: string }>;
      rule_max_chars: number;
      docs: string[];
    };
  } | null;
  temporary: {
    created_at: number;
    idle_hours: number;
    expires_at: number | null;
    pinned: boolean;
  } | null;
  /** The agent's sheet, when the server can name one. */
  profile_url: string | null;
  /** #4879, a person caller: the paths they reach this agent by where a
   * turn works or waits now ("Sagax chat", then each AI client by name).
   * Every client reads the same run state; empty when the agent is idle. */
  live_via?: string[];
  /** Default model/engine (#1944); always when the agent is reachable. */
  model?: AgentModelSummary | null;
  /** #4236: the agent's name, role and short description, as the console's
   * bot page answers them (`persona`), for anyone who reaches it. */
  persona?: { displayName: string; title: string | null; description: string | null; descriptionTruncated?: true };
  /** #4236: how the agent sounds and talks to THIS caller, the console's
   * bot page `speech` (shared/voice-mode.ts botSpeech) with the caller's
   * own voice preference, for anyone who reaches it. */
  speech?: BotSpeech;
}

/** One engine and its models for list_agent_models. */
export interface AgentModelChoice {
  instance_id: string;
  label: string;
  /** `enabled`: false when the person turned the model off by hand in
   * their settings (Settings > Models); it stays listed, greyed. */
  models: Array<{ id: string; label: string; enabled?: boolean;
    /** M-20261123-045: the model's own provider when it is not the engine's
     * ("local" for a model of this computer or of a local server), that
     * server's name, and the reasoning levels this model takes. */
    provider?: { id: string; label: string }; server?: string; effort_levels?: string[]; default_effort?: string;
  } & Partial<ModelHealth>>;
  effort_levels?: string[];
  /** M-20261123-045: the engine's provider and the words of its account
   * (server/agent-model-cascade.ts), for a client's provider, account, model cascade. */
  provider?: { id: string; label: string };
  account?: string;
  /** True when Auto may be chosen on this engine. */
  auto?: boolean;
}

/** Fields update_agent_settings may send: derived in fleet-agent-settings.ts
 * from MEMBER_BOT_FIELDS + BOT_FIELD_PERMISSIONS + runtime-settings + primary.
 * modelSelection stays on update_agent_model. */
export type AgentSettingsField = string;

export interface AgentSettingsResult {
  changed: string[];
  refused: Array<{ field: string; reason: string }>;
  agent?: AgentSummary;
  /** #5019: what the soul write added that is not identity, persona or
   * voice, and where Sagax filed it (RULES.md, docs/, MEMORY.md). */
  soulSorted?: SoulSortReport;
}

export interface AgentRoutinePatch {
  model?: string | null;
  /** #2049: the model the run's sub-agents use (Claude). */
  subagentModel?: string | null;
  effort?: EffortLevel | null;
  /** #2696: the goal its runs pursue; null removes it. */
  goal?: { text: string; deadline?: number } | null;
  enabled?: boolean;
  name?: string;
  instructions?: string;
  schedule?: Record<string, unknown>;
  /** true: the pre-run check waits for the bot's computer; false clears that need. Skills and MCP needs stay. */
  requiresComputer?: boolean;
}

/** #4172: what delete_agent does to an agent of the caller: archive it (the
 * default), delete it for good, or bring an archived one back. */
export type AgentDeleteMode = "archive" | "permanent" | "restore";

/** What deleteAgent answers for each mode. purge_at is null for a lasting
 * bot: it stays archived until it is restored or deleted for good. */
export type AgentDeleteResult =
  | { archived_at: number; purge_at: number | null }
  | { deleted: true }
  | { restored: true };

export interface TranscriptThread {
  threadId: string;
  title: string;
  hidden: boolean;
}

/** One stored message, as the dependencies hand it over. */
export interface StoredMessage {
  id: string;
  role: string;
  kind?: string;
  text?: string;
  at: number;
  sender?: string | null;
  /** `limitFailover`: the usage-limit line this row is (#3530). */
  tool?: { name?: string; ok?: boolean; output?: string; limitFailover?: LimitFailoverLine } | null;
  /** false: the row ended a failed turn (a limit's words an engine said too). */
  turnSucceeded?: boolean;
  /** image: an attached image the agent API can hand over
   * (read_transcript_attachment, #3203); inline: carried by a tag in the
   * text, so it is not listed again in files. */
  attachments?: Array<{ name?: string; path?: string; image?: boolean; inline?: boolean }> | null;
  /** A send that waited in the server queue: the id its 202 answered
   * (the handle's anchor), stored on the line when its own turn starts. */
  queueId?: string;
  /** #2922: a person's line that answers a card (the card message's id):
   * part of the turn it unblocked, not a new prompt. */
  replyToId?: string;
  /** #3007: a question card. `answered` once the person answered it;
   * `late` when no engine holds the question (a harness ask_choice): the
   * answer then comes back as the person's next line, a turn of its own. */
  question?: { answered: boolean; late: boolean };
  /** #3515: a routine run's card: its line is said again from it in the
   * reader's language (routineRunFallbackText). */
  routineRun?: RoutineRunCardData;
  /** #3515: the failed or partial status line the row ended on, as data. */
  runStatus?: RunStatusNote;
}

/** #2922: the cards a conversation (and the threads it handed work to)
 * waits on, as the caller may see them. approvals: open cards for a person,
 * newest first, each with its own threadId (answer it there). reviewing:
 * a card a model reviewer is still deciding (not for the person yet). */
export interface PendingApproval {
  approvals: Array<Record<string, unknown> & { id: string; threadId: string }>;
  reviewing: boolean;
  /** An open card of this turn another person (or no bot caller) answers. */
  blockedElsewhere?: boolean;
  /** The conversation still runs (engine, queue, teammates). */
  engineBusy?: boolean;
}

export interface TranscriptEntry {
  cursor: string;
  id: string;
  thread_id: string;
  role: "user" | "agent";
  kind: "text" | "tool" | "note";
  text: string;
  at: number;
  from: string | null;
  files?: string[];
  /** #3203: the entry's attached images; read one with
   * read_transcript_attachment (ref). */
  images?: Array<{ ref: string; name: string }>;
}

export interface FileInput {
  /** Workspace-relative path (bot caller) or the name the file is given (person caller). */
  path: string;
  /** Person callers send the bytes (base64); a bot's files are read from its workspace. */
  content_base64?: string;
}

export interface Refusal {
  status: number;
  code: string;
  message: string;
  extra?: Record<string, unknown>;
}

export const isRefusal = (value: unknown): value is Refusal =>
  Boolean(value) && typeof value === "object" && typeof (value as Refusal).code === "string" && typeof (value as Refusal).status === "number" && typeof (value as Refusal).message === "string";

/** The files of a send (send_prompt's `files`, and the member API's
 * `POST bots/{id}/messages` `files`, one parser for both): at most
 * SEND_FILES_MAX, each a workspace-relative path (a bot's own file) or a
 * name with its bytes in base64 (a person's), at most SEND_FILE_MAX_BYTES.
 * Any type: the bot reads it with its file tools. */
export function parseSendFiles(raw: unknown): FileInput[] | Refusal {
  const files = raw ?? [];
  if (!Array.isArray(files) || files.length > SEND_FILES_MAX) {
    return refuse(400, "bad_request", `files is a list of at most ${SEND_FILES_MAX} workspace-relative paths.`, {
      retryable: false,
      details: { reason: "invalid_files", max_files: SEND_FILES_MAX },
    });
  }
  const fileInputs: FileInput[] = [];
  for (const entry of files as unknown[]) {
    const file: FileInput | null = typeof entry === "string" ? { path: entry } : entry && typeof entry === "object" && typeof (entry as FileInput).path === "string" ? entry as FileInput : null;
    if (!file) {
      return refuse(400, "bad_request", "each file is a workspace-relative path.", {
        retryable: false,
        details: { reason: "invalid_file_entry" },
      });
    }
    const path = file.path.trim().replace(/\\/g, "/");
    if (!path || path.length > 512 || path.startsWith("/") || /^[a-zA-Z]:/.test(path) || path.split("/").some((part) => part === ".." || part === "")) {
      return refuse(400, "bad_request", `${file.path} is not a workspace-relative path (no leading /, no ..).`, {
        retryable: false,
        details: { reason: "invalid_file_path" },
      });
    }
    if (file.content_base64 !== undefined) {
      if (typeof file.content_base64 !== "string" || Math.floor(file.content_base64.length * 3 / 4) > SEND_FILE_MAX_BYTES + 3) {
        return refuse(413, "file_too_large", `${path} is larger than 25 MiB.`, {
          retryable: false,
          details: { reason: "file_too_large", max_bytes: SEND_FILE_MAX_BYTES },
        });
      }
    }
    fileInputs.push({ path, ...(file.content_base64 !== undefined ? { content_base64: file.content_base64 } : {}) });
  }
  return fileInputs;
}

/** Whether a refusal's code is worth retrying (busy, rate limit, transient). */
export const isRetryableRefusal = (code: string): boolean => RETRYABLE_REFUSAL_CODES.has(code);

/** The words a refusal says when whatever refused gave none: every answer
 * leaves through asAnswer, which never sends an empty message (an assistant
 * cannot act on one). */
const emptyRefusalWords = (status: number, code: string): string => status >= 500
  ? `The server could not do this (${code}); its log has the details. Try again in a minute.`
  : `The server refused this call (${code}) without saying why. Check the arguments, then try again.`;

export const refuse = (status: number, code: string, message: string, extra?: Record<string, unknown>): Refusal => {
  const retryable = typeof extra?.retryable === "boolean" ? extra.retryable : isRetryableRefusal(code);
  return {
    status,
    code,
    message,
    extra: { ...extra, retryable },
  };
};

/** A refusal from one of the app's own routes, run as the person
 * (performAsMember), read by the one reader the member API shares. */
export function routeRefusal(reply: { status: number; body: unknown }, fallback: string): Refusal {
  const { status, code, message, ...extra } = readRouteRefusal(reply, fallback);
  return refuse(status, code, message, extra);
}

export interface AuditEntry {
  tool: AgentToolName | string;
  agentId: string | null;
  outcome: "ok" | "refused" | "error";
  code?: string;
  /** Shape only: never a prompt, a reply or a file's content. */
  detail?: Record<string, unknown>;
}

export interface AgentApiDeps {
  /** Every agent the caller may reach (tenant/org isolation is applied here);
   * archived true adds the archived ones, each marked archived (list_agents
   * keeps only those); a bot reaches the archived temporary agents it created. */
  agents(caller: AgentCaller, options?: { archived?: boolean }): AgentSummary[] | Promise<AgentSummary[]>;
  /** Create one agent for the caller; it greets the user itself. A
   * temporary one (kind absent): idleHours is the caller's expiry, else the
   * server's default. A lasting one: the person's own bot, made by the app's
   * own creation route as that person. */
  createAgent(caller: AgentCaller, input: CreateAgentInput): Promise<AgentSummary | Refusal>;
  /** The full profile of a reachable agent, as this caller may read it. */
  profile(caller: AgentCaller, agentId: string): AgentProfile | Refusal | Promise<AgentProfile | Refusal>;
  /** #4172: archive, delete for good or restore any agent of the caller,
   * lasting ones through the app's own routes as the person. */
  deleteAgent(caller: AgentCaller, agentId: string, mode: AgentDeleteMode): Promise<AgentDeleteResult | Refusal>;
  /** Engines and models the caller may pick for this agent (#1944), or for
   * a new bot when agentId is null (current is then null). */
  listModels?(caller: AgentCaller, agentId: string | null): Promise<{ models: AgentModelChoice[]; current: AgentModelSummary | null } | Refusal>;
  /** The models (`<engine>/<model>`, shared/offered-models.ts) the person
   * turned off by hand in their settings: list_agent_models marks them
   * enabled false. */
  personTurnedOffModels?(caller: AgentCaller): readonly string[];
  /** Change the agent's default model/engine (same checks as PATCH /api/bots/:id). */
  updateModel?(caller: AgentCaller, agentId: string, selection: {
    instanceId?: string;
    model?: string;
    effort?: string;
    auto?: boolean;
    /** #4329 lot 5: what runs it, a driver kind, or null for the provider's default. */
    harness?: string | null;
  }): Promise<{ model: AgentModelSummary; agent: AgentSummary } | Refusal>;
  /** Partial Edit-bot fields (same checks as PATCH /api/bots/:id). */
  updateSettings?(caller: AgentCaller, agentId: string, fields: Record<string, unknown>): Promise<AgentSettingsResult | Refusal>;
  /** Enable/disable or edit a routine the caller may edit (same as member PATCH routines/{id}). */
  updateRoutine?(caller: AgentCaller, routineId: string, patch: AgentRoutinePatch): Promise<{ routine: Record<string, unknown> } | Refusal>;
  /** #4172: a new routine on one of the caller's agents (the Automations
   * editor's own creation route, as the person). */
  createRoutine?(caller: AgentCaller, agentId: string, input: AgentRoutinePatch & { name: string; instructions: string; schedule: Record<string, unknown> }): Promise<{ routine: Record<string, unknown> } | Refusal>;
  /** #4172: delete a routine the caller may change (the editor's own route). */
  deleteRoutine?(caller: AgentCaller, routineId: string): Promise<{ deleted: true } | Refusal>;
  /** #4939: conditional writes (server/write-versions.ts). The current
   * version of an agent's profile and settings or of a routine, null when it
   * does not exist; and the reads each caller made. Absent: no version is
   * answered or checked. */
  writeVersions?: {
    agent(agentId: string): string | null;
    routine(routineId: string): string | null;
    reads: VersionReads;
  };
  /** The conversations with this agent the caller may read. */
  threads(caller: AgentCaller, agentId: string): TranscriptThread[];
  /** A conversation's stored messages, oldest first. Never wakes anything. */
  messages(threadId: string): StoredMessage[];
  /** #3217: the language to word server lines in for this caller (a
   * person's own, else the server's). Absent: they stay in English. */
  language?(caller: AgentCaller): string | undefined;
  /** #3515: the person's time zone, for the times a routine run's line says
   * (a lasting problem's start). Absent: those times read in UTC. */
  timeZone?(caller: AgentCaller): string | undefined;
  /** #3203: a stored attached image by its bare name, fitted for a model
   * (or null when it is gone or unreadable). Absent: read_transcript_attachment
   * is refused. The handler checks the caller may read it first. */
  attachmentImage?(name: string): Promise<{ bytes: Buffer; mime: string } | null>;
  /** #3203: copy a stored attached image into a bot caller's own workspace;
   * answers the workspace-relative path. */
  saveAttachment?(caller: AgentCaller, name: string): string | Refusal;
  /** The live state of one conversation. */
  turnState(agentId: string, threadId: string): TurnState;
  /** #2922: the cards the turn waits on (child threads included), filtered
   * for this caller. Absent: await_turn reads turnState only. */
  pendingApproval?(caller: AgentCaller, agentId: string, threadId: string, since?: number, anchorId?: string): PendingApproval | null;
  /** Where a send that names no thread goes. A bot caller: the agent's
   * single chat with the person it works for (#1170). A person's AI client:
   * a fresh conversation of its own with the agent on every send (#2575,
   * shared/agent-conversation.ts); thread_id continues one. */
  conversation(caller: AgentCaller, agentId: string): Promise<{ threadId: string } | Refusal>;
  /**
   * Grok bridge (#2193): when send_prompt carries bridge_thread_id, resolve
   * the person's unified chat with the agent (never a separate agent thread),
   * fence the prompt as untrusted bridge data, and bind the opaque bridge id.
   * Absent: bridge_thread_id is refused.
   */
  bridgeConversation?(caller: AgentCaller, agentId: string, bridgeThreadId: string, prompt: string): Promise<{ threadId: string; prompt: string } | Refusal>;
  /** #2858: the prompts still waiting in this conversation's queue
   * (chat_followups rows not yet settled), with the id a queued send's handle
   * is anchored on. They survive a restart; a pending send_prompt receipt
   * checks them as well as the transcript. queuedAt is when the item was
   * queued (payload.queuedAt): only an item queued at or after the receipt's
   * issued_at can be that send. */
  queuedPrompts?(threadId: string): Array<{ id: string; text: string; queuedAt: number }>;
  /** Put the prompt (and the staged files) into the conversation and start or
   * queue its turn. messageId is the stored prompt's id, when known. */
  post(caller: AgentCaller, agentId: string, threadId: string, prompt: string, files: FileInput[], wake?: PriorityDelivery): Promise<{ messageId: string | null } | Refusal>;
  /** Stop the conversation's running turn (on_busy supersede). */
  interrupt(agentId: string, threadId: string): Promise<void>;
  /** #2608: after a supersede, retire the stopped turn's open question cards
   * (interrupt keeps persistent ones for a late answer), so the thread does
   * not stay waiting on a question nobody will answer. */
  retireQuestions?(agentId: string, threadId: string): void;
  /** Async mode: tell the caller the turn ended (a bot is woken with the reply). */
  notify?(caller: AgentCaller, agent: AgentSummary, result: TurnResult): void;
  /** A finished turn's reply was handed to the caller: its conversation, when
   * it is an AI client's own, is archived (never deleted; continuing it by
   * thread_id still works). */
  collected?(agentId: string, threadId: string): void;
  audit(caller: AgentCaller, entry: AuditEntry): void;
  /** The securable tool layer (server/tools/tool-guard.ts): grants and the speaker.
   * Absent, or mode "off", skips it; "shadow" records the decision only. */
  guard?(caller: AgentCaller, policy: GuardPolicy, target?: GuardTarget): GuardDecision;
  /** The person who owns this agent, lowercased, or null (tool-guard.ts ownerScoped). */
  agentOwner?(agentId: string): string | null;
  guardMode?: ToolGuardMode;
  /** #1265 (Perspicax): durable send_prompt receipts by idempotency key, so
   * a resend after a lost answer (or a Sagax restart) returns the first send
   * instead of a second turn. Absent: an in-memory map (tests). */
  sendReceipts?: {
    get(key: string): SendReceipt | null;
    /** Writes or overwrites (a pending receipt, then the final one). */
    put(key: string, receipt: SendReceipt): void;
    delete(key: string): void;
  };
  /** The HMAC key turn handles are signed with (at least 32 bytes). */
  secret: Buffer;
  now?(): number;
  sleep?(ms: number): Promise<void>;
}

/** What a send_prompt with an idempotency_key leaves behind (#1265). */
export interface SendReceipt {
  /** sha256 of the send's arguments: the same key with other ones is refused. */
  fp: string;
  agent_id: string;
  thread_id: string;
  message_id: string | null;
  issued_at: number;
  /** Written just before the post: a crash between the post and the final
   * receipt leaves it, and the resend checks the transcript (#2849). */
  pending?: boolean;
  /** promptHash of the prompt as posted (after a bridge fence): a pending
   * receipt is completed only by a line or a queued item with this text
   * (#2858), never by another sender's line in the same conversation. */
  ph?: string;
}

/** How long a send_prompt receipt (idempotency_key) holds: as long as the
 * handle it replays. After that the key is free and a resend is a new send
 * (#2849), never a handle that is already expired. */
export const SEND_RECEIPT_TTL_MS = HANDLE_TTL_MS;

/** One visible step of a turn (tool name or note), for still_working progress. */
export interface TurnStep {
  cursor: string;
  kind: "tool" | "note" | "text";
  text: string;
  at: number;
}

export interface TurnProgress {
  /** #2922: approval_under_review: a reviewer still decides a card of this turn. */
  phase?: "approval_under_review";
  summary: string;
  turn_state: TurnState;
  steps: TurnStep[];
  steps_total: number;
}

export interface TurnResult {
  handle: string;
  agent_id: string;
  thread_id: string;
  finished: boolean;
  status: "finished" | "failed" | "running" | "waiting_for_approval" | "queued" | "still_working" | "interrupted";
  /** The agent's words in this turn; empty with finished=true means it said nothing. */
  reply: string;
  /** #3217: a server restart cut this turn. With finished=false (status
   * interrupted) it is being resumed; finished=true says whether it was
   * (resumed true, the reply is the resumed answer) or not (status
   * interrupted, resumed false: the person sends the request again). */
  interrupted?: boolean;
  resumed?: boolean;
  /** #3530: what interrupted it: a server restart (#3217), a usage limit no
   * engine could answer under, an engine out of credit, or a Stop that ended
   * it before its answer (M-20261129-059). */
  reason?: "restart" | "usage_limit" | "credits" | "stopped";
  /** #3530: reason usage_limit: when the limit resets (ISO 8601, UTC). Held
   * (finished false), the server sends the message again then by itself. */
  resets_at?: string;
  /** #3008: status failed: why the turn ended without its answer, in plain words. */
  error?: string;
  /** When finished is false after a wait: progress so far and where to resume. */
  progress?: TurnProgress;
  /** Pass as cursor on the next await_turn so steps are not repeated. */
  wait_cursor?: string | null;
  recommended_wait_ms?: number;
  /** #2922: waiting_for_approval: the newest card to answer, with its
   * threadId (a teammate's thread when the card is down the handoff). */
  approval?: Record<string, unknown> & { id: string; threadId: string };
  approvals?: Array<Record<string, unknown> & { id: string; threadId: string }>;
}

/** M-20261129-059: why a turn a Stop ended before its answer ended (reason stopped). */
export const TURN_STOPPED_ERROR = "This turn was stopped (Stop) before it answered.";
/** M-20261129-059: a finished turn with no words and nothing in its
 * conversation saying why (the server writes a failed-turn row for a turn
 * that ends silent, server/turns/silent-turn.ts, so this is a turn whose
 * engine chose to answer nothing). */
export const TURN_SAID_NOTHING_NOTE = "The agent answered nothing in this turn and no error was recorded. Read the conversation (sagax_thread) before sending the prompt again.";

/** #2922: a card a little older than the handle (the prompt line's own
 * clock) is still this turn's, like turnAnchorIndex's tolerance. */
const ANCHOR_SLACK_MS = 1_000;

/** #2922: a card under model review: wait this long before looking again. */
export const AWAIT_REVIEW_WAIT_MS = 3_000;
/** #3530: how long after a held message's reset (and the minute after it)
 * its resend may take to start before await_turn reads it as not answered. */
export const LIMIT_RESEND_START_MS = 5 * 60_000;
/** #3217: how long after a restart's note a cut turn may stay unanswered
 * before await_turn reads it as not resumed: the start's resume watch
 * (server/index-leaves/resumeTurnsCutByRestart.ts) ends well before. */
export const CUT_TURN_ANSWER_MS = 45 * 60_000;

// ── validation ────────────────────────────────────────────────────────

type Args = Record<string, unknown>;
const ID = /^[\w-]{1,128}$/;
const IDEMPOTENCY_KEY = /^[\w.\-:]{1,128}$/;

const objectArgs = (value: unknown): Args | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Args : value === undefined || value === null ? {} : null;

function onlyKeys(args: Args, allowed: readonly string[]): Refusal | null {
  const extra = Object.keys(args).filter((key) => !allowed.includes(key) && args[key] !== undefined && args[key] !== null);
  return extra.length ? refuse(400, "bad_request", `Unknown parameter: ${extra[0]}. Allowed: ${allowed.join(", ") || "none"}.`) : null;
}

/** create_agent's workspace argument: where its Auto turns start. */
function workspaceArg(args: Args): AgentWorkspace | undefined | Refusal {
  if (args.workspace === undefined || args.workspace === null) return undefined;
  const workspace = AGENT_WORKSPACES.find((value) => value === args.workspace);
  return workspace ?? refuse(400, "bad_request", `workspace is one of ${AGENT_WORKSPACES.join(", ")}.`);
}

function agentIdArg(args: Args): string | Refusal {
  const id = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  return ID.test(id) ? id : refuse(400, "bad_request", "agent_id is required: an id exactly as list_agents returned it.");
}

function intArg(args: Args, key: string, min: number, max: number, fallback: number | undefined): number | undefined | Refusal {
  const value = args[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    return refuse(400, "bad_request", `${key} is a whole number from ${min} to ${max}.`);
  }
  return value;
}

function cursorArg(args: Args): CursorKey | null | Refusal {
  if (args.cursor === undefined || args.cursor === null || args.cursor === "") return null;
  if (typeof args.cursor !== "string") return refuse(400, "bad_request", "cursor is the next_cursor of a previous page.");
  const key = decodeCursor(args.cursor);
  return key ?? refuse(400, "bad_request", "cursor is not a cursor this API gave out.");
}

// ── cursors and handles ───────────────────────────────────────────────

interface CursorKey {
  at: number;
  threadId: string;
  id: string;
}

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const unb64 = (text: string) => Buffer.from(text, "base64url").toString("utf8");

export function encodeCursor(key: CursorKey): string {
  return `c1.${b64(`${key.at}\n${key.threadId}\n${key.id}`)}`;
}

export function decodeCursor(cursor: string): CursorKey | null {
  if (!cursor.startsWith("c1.") || cursor.length > 600) return null;
  const parts = unb64(cursor.slice(3)).split("\n");
  if (parts.length !== 3) return null;
  const at = Number(parts[0]);
  if (!Number.isSafeInteger(at) || !ID.test(parts[1]!) || !parts[2] || parts[2].length > 160) return null;
  return { at, threadId: parts[1]!, id: parts[2]! };
}

/** Entry order: time, then conversation, then message id. */
function compareKeys(a: CursorKey, b: CursorKey): number {
  return a.at - b.at || (a.threadId < b.threadId ? -1 : a.threadId > b.threadId ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The claims inside a turn handle. Decision (audit 2026-10-29, B8): the
 * handle is opaque by contract. It is HMAC signed (never forged) and stays
 * base64url readable, because nothing in it is secret (the agent, the
 * conversation, the caller's own key) and a readable body costs nothing; but
 * its layout is not an interface and may change. Every value a caller needs
 * comes back as a result field: agent_id, thread_id and expires_at. */
interface HandleBody {
  /** agent id */
  a: string;
  /** conversation */
  t: string;
  /** the prompt's message id, when it was stored at once */
  m: string | null;
  /** issued at (ms): a queued prompt's turn is what follows it */
  i: number;
  /** caller key: a handle answers only the caller it was given to */
  c: string;
}

const callerKey = (caller: AgentCaller) => `${caller.kind}:${caller.id}`;

export function signHandle(secret: Buffer, body: HandleBody): string {
  const payload = b64(JSON.stringify(body));
  const mac = createHmac("sha256", secret).update(payload).digest("base64url").slice(0, 32);
  return `turn_${payload}.${mac}`;
}

/** The same handle send_prompt returns, for a one-way send whose prompt is
 * stored when its turn starts (messageId null until then). */
export function signTurnHandle(secret: Buffer, input: {
  agentId: string;
  threadId: string;
  messageId: string | null;
  issuedAt: number;
  callerId: string;
  callerKind: "bot" | "person";
}): string {
  return signHandle(secret, {
    a: input.agentId,
    t: input.threadId,
    m: input.messageId,
    i: input.issuedAt,
    c: `${input.callerKind}:${input.callerId}`,
  });
}

/** Why await_turn refused a handle. verifyHandle yields format, signature or
 * age; await_turn adds other_agent and other_caller after a valid body. */
export type BadHandleReason = "signature" | "format" | "age" | "other_agent" | "other_caller";

/** The machine code of each refusal (audit 2026-10-29, Part A): a client
 * tells "expired" from "not yours" from "broken" by the code alone.
 * `details.family` stays `bad_handle` for a client that matched that code. */
export const BAD_HANDLE_CODE: Record<BadHandleReason, string> = {
  signature: "bad_handle",
  format: "bad_handle",
  age: "handle_expired",
  other_agent: "handle_agent_mismatch",
  other_caller: "handle_session_mismatch",
};

export type VerifyHandleResult =
  | { ok: true; body: HandleBody }
  /** age: the signature held, so the body is authentic and comes back. */
  | { ok: false; reason: "age"; body: HandleBody }
  | { ok: false; reason: "signature" | "format" };

const BAD_HANDLE_HINT =
  "Call read_latest_page with the agent_id and the thread_id send_prompt returned (it needs no handle), or await_turn without a handle.";

const BAD_HANDLE_MESSAGE: Record<BadHandleReason, string> = {
  signature: `That handle's signature does not match (it was altered or truncated). ${BAD_HANDLE_HINT}`,
  format: `That handle is not a turn handle. ${BAD_HANDLE_HINT}`,
  age: `That handle expired (a handle lasts ${HANDLE_TTL_MS / 3_600_000} hours, see expires_at in send_prompt's answer). ${BAD_HANDLE_HINT}`,
  other_agent: `That handle was issued for a different agent. ${BAD_HANDLE_HINT}`,
  other_caller: `That handle was issued to another caller or session. ${BAD_HANDLE_HINT}`,
};

/** The refusal of a handle. `threadId` is passed only when the handle was
 * authentic (its signature held) and names a conversation this caller may
 * read: the one-call recovery is then read_latest_page with it. */
export function badHandleRefusal(reason: BadHandleReason, threadId?: string | null, agentId?: string | null): Refusal {
  const named = { ...(threadId ? { thread_id: threadId } : {}), ...(threadId && agentId ? { agent_id: agentId } : {}) };
  return refuse(400, BAD_HANDLE_CODE[reason], BAD_HANDLE_MESSAGE[reason], {
    details: { reason, family: "bad_handle", ...named },
    ...named,
    hint: BAD_HANDLE_HINT,
  });
}

/** When a handle stops being valid (ms since the epoch). */
export const handleExpiresAt = (issuedAt: number): number => issuedAt + HANDLE_TTL_MS;

/** The lifetime fields every answer that carries a handle publishes (#1896):
 * `expires_at` (unix ms, the contract since 0.8.24), the same instant as an
 * ISO 8601 string, and the handle's whole lifetime in ms. */
export function handleLifetime(issuedAt: number): { expires_at: number; expires_at_iso: string; ttl_ms: number } {
  const expiresAt = handleExpiresAt(issuedAt);
  return { expires_at: expiresAt, expires_at_iso: new Date(expiresAt).toISOString(), ttl_ms: HANDLE_TTL_MS };
}

export function verifyHandle(secret: Buffer, handle: string, now: number): VerifyHandleResult {
  if (typeof handle !== "string" || !handle.startsWith("turn_") || handle.length > 1_200) {
    return { ok: false, reason: "format" };
  }
  const [payload, mac] = handle.slice(5).split(".");
  if (!payload || !mac) return { ok: false, reason: "format" };
  const expected = createHmac("sha256", secret).update(payload).digest("base64url").slice(0, 32);
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, Buffer.from(expected))) {
    return { ok: false, reason: "signature" };
  }
  try {
    const body = JSON.parse(unb64(payload)) as HandleBody;
    if (typeof body.a !== "string" || typeof body.t !== "string" || typeof body.i !== "number" || typeof body.c !== "string") {
      return { ok: false, reason: "format" };
    }
    if (now - body.i > HANDLE_TTL_MS) return { ok: false, reason: "age", body };
    return { ok: true, body };
  } catch {
    return { ok: false, reason: "format" };
  }
}

// ── rate limits ───────────────────────────────────────────────────────

/** A sliding window per caller and tool. Memory only: a restart forgives. */
export class AgentRateLimiter {
  private readonly hits = new Map<string, number[]>();

  /** Null when admitted, else how long until the next call is. */
  admit(caller: AgentCaller, tool: AgentToolName, now: number): number | null {
    const policy = AGENT_TOOL_POLICY[tool];
    const windowMs = RATE_WINDOW_MS[policy.access];
    const key = `${callerKey(caller)}|${tool}`;
    const kept = (this.hits.get(key) ?? []).filter((at) => now - at < windowMs);
    if (kept.length >= policy.rate) {
      this.hits.set(key, kept);
      return Math.max(1, windowMs - (now - kept[0]!));
    }
    kept.push(now);
    this.hits.set(key, kept);
    if (this.hits.size > 10_000) this.prune(now);
    return null;
  }

  private prune(now: number): void {
    for (const [key, list] of this.hits) if (!list.some((at) => now - at < RATE_WINDOW_MS.admin)) this.hits.delete(key);
  }
}

// ── transcript ────────────────────────────────────────────────────────

/** A stored message as a transcript entry; null for what a caller never
 * reads (reasoning, cards' internals, empty rows). Tool rows keep the tool's
 * name and outcome, and a failed call's own error as the chat shows it (#3126);
 * never its input or a successful output. */
export function toEntry(threadId: string, message: StoredMessage, language?: string, timeZone?: string): TranscriptEntry | null {
  if (!message || typeof message.id !== "string" || typeof message.at !== "number") return null;
  const role = message.role === "user" ? "user" : message.role === "bot" ? "agent" : null;
  if (!role) return null;
  const kind = message.kind ?? "text";
  const files = (message.attachments ?? []).filter((file) => !file?.inline).map((file) => file?.name ?? file?.path?.split(/[\\/]/).at(-1) ?? "").filter(Boolean);
  const images = imageRefs(message);
  const base = { cursor: encodeCursor({ at: message.at, threadId, id: message.id }), id: message.id, thread_id: threadId, role, at: message.at, from: message.sender ?? null } as const;
  if (kind === "activity") {
    const stored = message.tool?.name?.trim();
    if (!stored) return null;
    const failed = message.tool?.ok === false;
    // #3217, #3515: a server line in the person's language, as the app shows it
    const cause = failed ? failedTurnCause(stored) : null;
    // #3530: a usage-limit line in the reader's language and clock
    const limit = message.tool?.limitFailover ? limitLineText(message.tool.limitFailover, { language: readerLanguage(language), timeZone }) : null;
    const name = limit !== null ? (failed ? failedTurnTool(limit).name : limit)
      : cause !== null ? failedTurnTool(serverLineIn(language, cause)).name : serverLineIn(language, stored);
    const error = failed && typeof message.tool?.output === "string" ? serverLineIn(language, redactSecretsInText(message.tool.output.trim().replace(/\s+/g, " "))) : "";
    // #3515: shortened at a sentence, never in the middle of a word
    return { ...base, kind: "tool", text: clipReadable(`${name}${failed ? (error ? ` (failed): ${error}` : " (failed)") : ""}`, TOOL_ENTRY_MAX) };
  }
  // A routine run's result card is part of the chat (#3152): it reads as a note.
  if (kind === "text" || kind === "nudge" || kind === "access" || kind === "routine.run") {
    // #3515: a run's line in the reader's language, from its card; never a run marker
    const card = kind === "routine.run" && language && message.routineRun ? message.routineRun : null;
    // #3515: a failed or partial status the row ended on is said in the
    // reader's language; a run's card already says how it ended (its line,
    // or its stored text when the language is unknown): never twice
    const text = role === "agent"
      ? botTextIn(language, card ? withoutRoutineMarkers(routineRunFallbackText(card, language, timeZone)) : withoutRunMarkers(typeof message.text === "string" ? message.text : ""), kind === "routine.run" ? undefined : message.runStatus)
      : typeof message.text === "string" ? message.text : "";
    if (!text.trim() && !files.length) return null;
    return { ...base, kind: kind === "text" ? "text" : "note", text: clipEntry(text, ENTRY_TEXT_MAX), ...(files.length ? { files } : {}), ...(images.length ? { images } : {}) };
  }
  return null;
}

/** #3203: a stored attachment's bare name (the last path segment). */
const attachmentRef = (path: string | undefined): string => (path ?? "").split(/[\\/]/).at(-1) ?? "";

/** The attached images of a message, as read_transcript_attachment takes them. */
function imageRefs(message: StoredMessage): Array<{ ref: string; name: string }> {
  const out: Array<{ ref: string; name: string }> = [];
  for (const file of message.attachments ?? []) {
    if (!file?.image) continue;
    const ref = attachmentRef(file.path);
    if (ref && !out.some((item) => item.ref === ref)) out.push({ ref, name: file.name || ref });
  }
  return out;
}

/** The bare name an attachment argument names: a stored name, the tag's
 * path or an /api/attachments/<name> link. */
export function attachmentRefArg(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ref = attachmentRef(value.trim().replace(/[?#].*$/, ""));
  return /^[A-Za-z0-9-]+\.(png|jpg|jpeg|gif|webp)$/i.test(ref) ? ref : null;
}

function collectEntries(deps: AgentApiDeps, threads: readonly TranscriptThread[], language?: string, timeZone?: string): TranscriptEntry[] {
  const out: TranscriptEntry[] = [];
  for (const thread of threads) {
    for (const message of deps.messages(thread.threadId)) {
      const entry = toEntry(thread.threadId, message, language, timeZone);
      if (entry) out.push(entry);
    }
  }
  out.sort((a, b) => compareKeys({ at: a.at, threadId: a.thread_id, id: a.id }, { at: b.at, threadId: b.thread_id, id: b.id }));
  return out;
}

/** #4939: a create is its caller's own write: the new agent's or routine's
 * version is that caller's copy now ("answered by its own last write",
 * server/write-versions.ts), so an AI client changes what it just made
 * without reading it first. Null: no version kept on this server. */
function createdVersion(deps: Pick<AgentApiDeps, "writeVersions">, caller: AgentCaller, target: WriteTarget): string | null {
  const versions = deps.writeVersions;
  if (!versions) return null;
  const version = target.kind === "agent" ? versions.agent(target.id) : versions.routine(target.id);
  versions.reads.wrote(readerKey(caller), target, version);
  return version;
}

/** An agent as list_agents, find_agents and create_agent answer it. */
const wireSummary = (agent: AgentSummary) => ({
  id: agent.id,
  name: agent.name,
  description: agent.description,
  status: agent.status,
  temporary: agent.temporary === true,
  ...(agent.archived ? { archived: true } : {}),
  owner: agent.owner ?? null,
  ...(agent.model ? { model: agent.model } : {}),
});

const keyOf = (entry: TranscriptEntry): CursorKey => ({ at: entry.at, threadId: entry.thread_id, id: entry.id });

/** The newest `limit` entries strictly before `before` (all when null), and
 * the cursor of the next older page (null when none is left). */
function pageBefore(entries: readonly TranscriptEntry[], before: CursorKey | null, limit: number) {
  const eligible = before ? entries.filter((entry) => compareKeys(keyOf(entry), before) < 0) : entries;
  const picked = eligible.slice(Math.max(0, eligible.length - limit));
  // Newest first until the byte budget is spent; always at least one entry.
  const page: TranscriptEntry[] = [];
  let bytes = 0;
  for (let index = picked.length - 1; index >= 0; index--) {
    const entry = picked[index]!;
    const size = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (page.length && bytes + size > PAGE_MAX_BYTES) break;
    page.unshift(entry);
    bytes += size;
  }
  const more = eligible.length > page.length;
  return { entries: page, next_cursor: more && page[0] ? page[0].cursor : null };
}

// ── turns ─────────────────────────────────────────────────────────────

/** Index of the prompt that anchors a handle, or -1 when it is not in the transcript yet. */
function turnAnchorIndex(messages: readonly StoredMessage[], anchor: { id: string | null; at: number }): number {
  if (anchor.id) {
    // #2575: a queued send is stored when its own turn starts, under a new
    // id that carries the queueId the handle names. Until then the anchor
    // is not in the transcript: never borrow another prompt's line.
    return messages.findIndex((message) => message.id === anchor.id || message.queueId === anchor.id);
  }
  // A send that answered no id (a front send): the newest user line at or
  // after the handle's time is the prompt.
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.at < anchor.at - 1_000) break;
    if (message.role === "user") return index;
  }
  return -1;
}

/** #3008: a failed turn's cause as an AI client reads it: an engine that
 * died before replying is one plain sentence, never its stderr tail. */
function turnFailureWords(cause: string): string {
  if (isEngineExitedBeforeReply(cause)) return ENGINE_EXITED_SENTENCE;
  return cause || "The turn failed.";
}

/** The agent's final answer after the anchor, and whether its turn has
 * ended. #2579: the lines the agent says before a tool call ("Je cherche
 * d'abord…") are progress, kept in the steps: the reply is the last run of
 * text, the words after the turn's last tool call. */
type TurnRestart = "pending" | "resumed" | "not_resumed" | null;

function turnReply(messages: readonly StoredMessage[], anchor: { id: string | null; at: number }, language?: string): { reply: string; sawAnchor: boolean; failed: string | null; stopped: boolean; followUp: "answer" | "text" | null; answerNotStartedAt: number | null; restart: TurnRestart; restartAt: number | null; limit: LimitFailoverLine | null } {
  const start = turnAnchorIndex(messages, anchor);
  if (start < 0) return { reply: "", sawAnchor: false, failed: null, stopped: false, followUp: null, answerNotStartedAt: null, restart: null, restartAt: null, limit: null };
  // #3217: a server restart cut this turn: "pending" from the stop's note
  // (or the resuming step) until the resumed turn's words ("resumed") or a
  // row saying it did not resume ("not_resumed"). The words written before
  // the cut are progress, never the reply.
  let restart: TurnRestart = null;
  let restartAt: number | null = null;
  let run: string[] = [];
  let lastRun: string[] = [];
  // #3008: the turn's last word is a failed-turn row (the engine died, a
  // provider refused): the turn failed, even with words before it.
  let failed: string | null = null;
  // M-20261129-059: the turn's last word is a Stopped row (a Stop): it ended
  // without its answer for that reason, never "finished without text".
  let stopped = false;
  // #3007: an answered question card this turn has not answered yet: the
  // person's line still to come ("answer", a late question) or the bot's
  // words after it ("text"). Until then the turn is not finished.
  let followUp: "answer" | "text" | null = null;
  // #3056: the time of an ask_choice answer line with no bot row after it
  // yet: the answer's own turn may not have started.
  let answerNotStartedAt: number | null = null;
  // #3530: the conversation's usage-limit line that left this turn
  // unanswered (no engine could answer, or out of credit), until words of an
  // answer come after it (the held message, sent again at the reset). Its
  // plain words, when an engine's own failed text repeats them, are no reply.
  let limit: { line: LimitFailoverLine; words: string } | null = null;
  for (const message of messages.slice(start + 1)) {
    if (message.role === "user" && (message.kind ?? "text") === "text") {
      // #2922: the person's answer to a card is part of this turn: the reply
      // is the words after it, never the ones before the card.
      if (!message.replyToId) break;
      if (run.length) lastRun = run;
      run = [];
      if (followUp === "answer") {
        followUp = "text";
        answerNotStartedAt = message.at;
      }
      continue;
    }
    if (message.role !== "bot") continue;
    answerNotStartedAt = null;
    const kind = message.kind ?? "text";
    if (message.question?.answered) {
      // the words before an answered question (the lead-in, a marker) are
      // never its reply
      run = [];
      lastRun = [];
      followUp = message.question.late ? "answer" : "text";
      continue;
    }
    if (kind === "activity") {
      if (typeof message.tool?.name === "string" && restartPendingRow(message.tool.name, message.tool.ok !== false)) {
        restart = "pending";
        restartAt = message.at;
        run = [];
        lastRun = [];
        continue;
      }
      const limitLine = message.tool?.limitFailover;
      if (limitLine && limitLineUnanswered(limitLine) && typeof message.tool?.name === "string") {
        // the words before it are progress, never the reply
        limit = { line: limitLine, words: limitLinePlainWords(message.tool.name) };
        run = [];
        lastRun = [];
        failed = null;
        restart = null;
        continue;
      }
      if (run.length) lastRun = run;
      run = [];
      if (typeof message.tool?.name === "string" && isStoppedTurnName(message.tool.name)) stopped = true;
      const cause = message.tool?.ok === false && typeof message.tool.name === "string" ? failedTurnCause(message.tool.name) : null;
      if (cause !== null) {
        failed = cause;
        // Any failed-turn row after the restart's mark ends the wait for
        // its resume: the turn stopped there (the engine died, a rate
        // limit, the runtime's own rerun failed) and nothing resumes it.
        if (restart === "pending" || restartCauseNotResumed(cause)) restart = "not_resumed";
      }
      continue;
    }
    // #3515: a failed or partial status the row ended on is said, never lost
    const said = kind === "text" && typeof message.text === "string" ? botTextIn(language, withoutRunMarkers(message.text), message.runStatus).trim() : "";
    if (said && limit && message.turnSucceeded === false && said === limit.words.trim()) continue;
    if (said) limit = null;
    if (said) {
      run.push(said);
      failed = null;
      stopped = false;
      if (restart !== null) restart = "resumed";
      if (followUp === "text") followUp = null;
    }
  }
  const joined = followUp ? "" : (run.length ? run : lastRun).join("\n\n");
  // a row that only repeats the reply (flagged after it answered) is no failure
  if (failed !== null && joined && failedTurnRepeatsReply(failed, [joined])) failed = null;
  return {
    reply: clipEntry(joined, REPLY_MAX_CHARS),
    sawAnchor: true,
    failed: failed === null ? null : turnFailureWords(serverLineIn(language, failed)),
    stopped: stopped && !joined,
    followUp,
    answerNotStartedAt: followUp === "text" ? answerNotStartedAt : null,
    restart,
    restartAt,
    limit: limit?.line ?? null,
  };
}

/** Visible steps of the turn after the anchor, optionally after a wait_cursor. */
function turnSteps(
  threadId: string,
  messages: readonly StoredMessage[],
  anchor: { id: string | null; at: number },
  after: CursorKey | null,
  language?: string,
): TurnStep[] {
  const start = turnAnchorIndex(messages, anchor);
  if (start < 0) return [];
  const steps: TurnStep[] = [];
  for (const message of messages.slice(start + 1)) {
    if (message.role === "user" && (message.kind ?? "text") === "text") {
      if (!message.replyToId) break;
      continue;
    }
    const entry = toEntry(threadId, message, language);
    if (!entry || (entry.kind !== "tool" && entry.kind !== "note" && !(entry.kind === "text" && entry.role === "agent"))) continue;
    const key = keyOf(entry);
    if (after && compareKeys(key, after) <= 0) continue;
    steps.push({ cursor: entry.cursor, kind: entry.kind, text: entry.text.slice(0, 300), at: entry.at });
  }
  return steps;
}

function progressSummary(state: TurnState, stepsTotal: number, reply: string): string {
  const live = state === "waiting" ? "waiting for approval" : state === "queued" ? "queued" : state === "running" ? "running" : "idle";
  const parts = [live];
  if (stepsTotal > 0) parts.push(`${stepsTotal} step${stepsTotal === 1 ? "" : "s"} so far`);
  if (reply.trim()) parts.push("partial reply ready");
  return parts.join("; ");
}

function buildProgress(
  threadId: string,
  messages: readonly StoredMessage[],
  anchor: { id: string | null; at: number },
  state: TurnState,
  reply: string,
  after: CursorKey | null,
  language?: string,
): { progress: TurnProgress; wait_cursor: string | null } {
  const all = turnSteps(threadId, messages, anchor, null, language);
  const fresh = after ? turnSteps(threadId, messages, anchor, after, language) : all;
  const shown = fresh.slice(-AWAIT_STEPS_MAX);
  const last = all.at(-1);
  return {
    progress: {
      summary: progressSummary(state, all.length, reply),
      turn_state: state,
      steps: shown,
      steps_total: all.length,
    },
    wait_cursor: last?.cursor ?? (after ? encodeCursor(after) : null),
  };
}

// ── the API ───────────────────────────────────────────────────────────

export interface AgentApiAnswer {
  status: number;
  body: Record<string, unknown>;
}

export interface AgentApi {
  call(caller: AgentCaller, tool: string, rawArgs: unknown, signal?: AbortSignal): Promise<AgentApiAnswer>;
}

/** Ranks agents for a query: the name first, then the description. Zero
 * means no match. */
export function matchScore(agent: AgentSummary, query: string): number {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return 0;
  const name = agent.name.toLocaleLowerCase();
  const description = agent.description.toLocaleLowerCase();
  const words = q.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1);
  let score = 0;
  if (name === q) score += 100;
  else if (name.startsWith(q)) score += 60;
  else if (name.includes(q)) score += 40;
  if (description.includes(q)) score += 25;
  for (const word of words) {
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(name)) score += 15;
    else if (name.includes(word)) score += 8;
    if (description.includes(word)) score += 5;
  }
  return score;
}

/** A short label for a turn, for a person to read beside its handle:
 * the agent's name and the prompt's first words. */
export function turnLabel(agentName: string, prompt: string): string {
  const words = prompt.replace(/\s+/g, " ").trim();
  const short = words.length > 60 ? `${words.slice(0, 59).replace(/\s+\S*$/, "")}...` : words;
  return `${agentName}: ${short}`;
}

function createAgentApiHandlers(env: {
  deps: AgentApiDeps;
  now: () => number;
  startedBy: Map<string, { messageId: string; caller: string }>;
  sendReceipts: { get(key: string): SendReceipt | null; put(key: string, receipt: SendReceipt): void; delete(key: string): void };
  sendsInFlight: Map<string, Promise<unknown>>;
  ownsRunningTurn: (caller: AgentCaller, threadId: string) => boolean;
  ok: (body: Record<string, unknown>) => AgentApiAnswer;
  reachable: (caller: AgentCaller, agentId: string, options?: { archived?: boolean }) => Promise<AgentSummary | Refusal>;
  waitTurn: (body: HandleBody, handle: string, timeoutMs: number, signal?: AbortSignal, after?: CursorKey | null, caller?: AgentCaller) => Promise<TurnResult>;
  resultBody: (result: TurnResult) => Record<string, unknown>;
  latest: (caller: AgentCaller, args: Args, withThreads: boolean) => Promise<AgentApiAnswer | Refusal>;
}): Pick<Record<AgentToolName, (caller: AgentCaller, args: Args, signal?: AbortSignal) => Promise<AgentApiAnswer | Refusal>>,
  "list_agents" | "find_agents" | "get_agent" | "delete_agent" | "create_agent" | "send_prompt" | "await_turn" |
  "read_transcript" | "read_transcript_page" | "read_latest_page" | "read_latest_page_with_threads" | "read_transcript_cold" | "read_transcript_attachment"
> {
  const { deps, now, startedBy, sendReceipts, sendsInFlight, ownsRunningTurn, ok, reachable, waitTurn, resultBody, latest } = env;
  /** create_agent kind lasting: the person's own bot through the app's own
   * creation, judged by that route's checks (permissions, caps, models).
   * Nothing is checked twice here: only the shape of each argument. A name
   * other agents already carry is no refusal; the answer names them. */
  const createLasting = async (caller: AgentCaller, args: Args): Promise<AgentApiAnswer | Refusal> => {
    if (args.idle_hours !== undefined && args.idle_hours !== null) {
      return refuse(400, "bad_request", "idle_hours is for kind temporary: a lasting bot has no idle expiry. Leave it out, or pass kind temporary for a one-off agent.");
    }
    const bad = onlyKeys(args, ["kind", "name", "description", "workspace", ...LASTING_ONLY_FIELDS]);
    if (bad) return bad;
    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (!name || name.length > BOT_PROFILE_LIMITS.name || /[\r\n]/.test(name)) return refuse(400, "bad_request", `name is the display name: one line, 1 to ${BOT_PROFILE_LIMITS.name} characters.`);
    const text: Record<"description" | "title" | "soul" | "section" | "model" | "effort", string | undefined> = { description: undefined, title: undefined, soul: undefined, section: undefined, model: undefined, effort: undefined };
    for (const key of Object.keys(text) as Array<keyof typeof text>) {
      const value = args[key];
      if (value === undefined || value === null) continue;
      if (typeof value !== "string") return refuse(400, "bad_request", `${key} is text.`);
      text[key] = key === "soul" ? value : value.trim();
    }
    if (args.instance_id !== undefined && args.instance_id !== null && typeof args.instance_id !== "string") return refuse(400, "bad_request", "instance_id is an engine id from list_agent_models.");
    const rawInstance = typeof args.instance_id === "string" && args.instance_id.trim() ? args.instance_id : undefined;
    if (args.auto !== undefined && args.auto !== null && typeof args.auto !== "boolean") return refuse(400, "bad_request", "auto is true (pick Auto) or false.");
    const workspace = workspaceArg(args);
    if (isRefusal(workspace)) return workspace;
    const selection = {
      ...(typeof rawInstance === "string" ? { instanceId: rawInstance.trim() } : {}),
      ...(text.model ? { model: text.model } : {}),
      ...(text.effort ? { effort: text.effort } : {}),
      ...(typeof args.auto === "boolean" ? { auto: args.auto } : {}),
    };
    const sameName = (await deps.agents(caller))
      .filter((agent) => agent.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())
      .map((agent) => ({ id: agent.id, name: agent.name }));
    const created = await deps.createAgent(caller, {
      kind: "lasting",
      name,
      description: text.description ?? "",
      ...(text.title ? { title: text.title } : {}),
      ...(text.soul !== undefined && text.soul.trim() ? { soul: text.soul } : {}),
      ...(workspace ? { workspace } : {}),
      ...(text.section ? { section: text.section } : {}),
      ...(Object.keys(selection).length ? { selection } : {}),
    });
    if (isRefusal(created)) return created;
    const version = createdVersion(deps, caller, { kind: "agent", id: created.id });
    return ok({
      ...(version ? { version } : {}),
      agent: wireSummary(created),
      kind: "lasting",
      greeted: true,
      ...(sameName.length ? { same_name: sameName } : {}),
      note: "The new agent is the person's own bot, shown in their Sagax app. Change it with update_agent_settings and update_agent_model; archive it with delete_agent (permanent true deletes it for good, restore true brings it back). It greets the person itself: send it no first prompt unless asked, and never quote its id.",
    });
  };
  return {
    async list_agents(caller, args) {
      const bad = onlyKeys(args, ["archived"]);
      if (bad) return bad;
      if (args.archived !== undefined && args.archived !== null && typeof args.archived !== "boolean") {
        return refuse(400, "bad_request", "archived is true (list only the archived agents) or false.");
      }
      // #4172: archived true lists the archived agents instead of the active
      // ones, each marked archived.
      if (args.archived === true) {
        const all = await deps.agents(caller, { archived: true });
        return ok({ agents: all.filter((agent) => agent.archived === true).map(wireSummary) });
      }
      const agents = await deps.agents(caller);
      return ok({ agents: agents.map(wireSummary) });
    },

    async find_agents(caller, args) {
      const bad = onlyKeys(args, ["query", "status", "limit"]);
      if (bad) return bad;
      const query = typeof args.query === "string" ? args.query.trim() : "";
      if (!query || query.length > 200) return refuse(400, "bad_request", "query is 1 to 200 characters: words of the agent's name or description.");
      if (args.status !== undefined && args.status !== null && args.status !== "running" && args.status !== "idle") {
        return refuse(400, "bad_request", "status is running or idle.");
      }
      const limit = intArg(args, "limit", 1, FIND_LIMIT_MAX, FIND_LIMIT_DEFAULT);
      if (isRefusal(limit)) return limit;
      const scored = (await deps.agents(caller))
        .filter((agent) => !args.status || agent.status === args.status)
        .map((agent) => ({ agent, score: matchScore(agent, query) }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score || a.agent.name.localeCompare(b.agent.name));
      // Best matches only: within reach of the top score.
      const top = scored[0]?.score ?? 0;
      const best = scored.filter((hit) => hit.score >= top * 0.4).slice(0, limit);
      return ok({ agents: best.map(({ agent }) => wireSummary(agent)) });
    },

    async get_agent(caller, args) {
      const bad = onlyKeys(args, ["agent_id"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      const profile = await deps.profile(caller, agentId);
      if (isRefusal(profile)) return profile;
      const model = profile.model ?? agent.model ?? null;
      // #4939: the version a write passes back as expected_version; this
      // read lets this caller write without it until its next write.
      const version = deps.writeVersions?.agent(agentId) ?? null;
      if (version) deps.writeVersions!.reads.note(readerKey(caller), { kind: "agent", id: agentId }, version);
      return ok({
        ...(version ? { version } : {}),
        agent: {
          ...wireSummary(agent),
          // #5326: a path named in live_via has a turn that works or waits
          // (a card waiting for the person): never idle beside it. A waiting
          // turn counts as running, as a thread's status does in read_latest_page_with_threads.
          ...(profile.live_via?.length ? { status: "running" as const } : {}),
          title: profile.title, ...(model ? { model } : {}),
          ...(profile.persona ? { persona: profile.persona } : {}), ...(profile.speech ? { speech: profile.speech } : {}),
          ...(profile.live_via ? { live_via: profile.live_via } : {}),
        },
        owner: profile.owner,
        profile: profile.profile,
        model,
        temporary: profile.temporary,
        profile_url: profile.profile_url,
        ...(profile.profile ? {} : { note: "You may use this agent, but only its owner, a person who can edit it or an organization admin reads its instructions." }),
      });
    },

    async delete_agent(caller, args) {
      const bad = onlyKeys(args, ["agent_id", "permanent", "restore"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      for (const key of ["permanent", "restore"] as const) {
        if (args[key] !== undefined && args[key] !== null && typeof args[key] !== "boolean") return refuse(400, "bad_request", `${key} is true or false.`);
      }
      if (args.permanent === true && args.restore === true) {
        return refuse(400, "bad_request", "Pass permanent true (delete it for good) or restore true (bring an archived agent back), not both.");
      }
      // #4172: any agent of the caller, lasting ones included. Archive is the
      // default; an archived one is reached to restore or delete it for good.
      const mode: AgentDeleteMode = args.restore === true ? "restore" : args.permanent === true ? "permanent" : "archive";
      const agent = await reachable(caller, agentId, mode === "archive" ? undefined : { archived: true });
      if (isRefusal(agent)) return agent;
      const done = await deps.deleteAgent(caller, agentId, mode);
      if (isRefusal(done)) return done;
      if ("deleted" in done) {
        return ok({ agent_id: agentId, deleted: true, note: `${agent.name} is deleted for good, with its conversations. It cannot be restored.` });
      }
      if ("restored" in done) {
        return ok({ agent_id: agentId, archived: false, restored: true, agent: wireSummary({ ...agent, archived: false }), note: `${agent.name} is back: it answers and appears in list_agents again.` });
      }
      return ok({
        agent_id: agentId, archived: true, ...done,
        note: done.purge_at === null
          ? `${agent.name} is archived: it no longer answers or appears in list_agents. It is kept until it is restored (delete_agent restore true) or deleted for good (delete_agent permanent true); list_agents archived true lists it.`
          : "The agent is archived: it no longer answers or appears in list_agents. Its conversations are kept until purge_at, then deleted with it. delete_agent restore true brings it back before then; list_agents archived true lists it.",
      });
    },

    async create_agent(caller, args) {
      const kind = args.kind === undefined || args.kind === null ? "temporary" : args.kind;
      if (kind !== "lasting" && kind !== "temporary") {
        return refuse(400, "bad_request", "kind is lasting (the person's own bot, shown in their Sagax app) or temporary (a one-off agent, archived when idle).");
      }
      if (kind === "lasting") return createLasting(caller, args);
      const lastingOnly = LASTING_ONLY_FIELDS.find((key) => args[key] !== undefined && args[key] !== null);
      if (lastingOnly) {
        return refuse(400, "bad_request", `${lastingOnly} is for kind lasting. A temporary agent takes name, description, idle_hours and workspace; pass kind lasting to make the person's own bot.`);
      }
      const bad = onlyKeys(args, ["kind", "name", "description", "idle_hours", "workspace"]);
      if (bad) return bad;
      const name = typeof args.name === "string" ? args.name.trim() : "";
      if (!name || name.length > AGENT_NAME_MAX || /[\r\n]/.test(name)) return refuse(400, "bad_request", `name is the display name: one line, 1 to ${AGENT_NAME_MAX} characters.`);
      if (args.description !== undefined && args.description !== null && typeof args.description !== "string") return refuse(400, "bad_request", "description is text.");
      const description = typeof args.description === "string" ? args.description.trim() : "";
      if (description.length > AGENT_DESCRIPTION_MAX) return refuse(400, "bad_request", `description is at most ${AGENT_DESCRIPTION_MAX} characters.`);
      const idleHours = intArg(args, "idle_hours", 1, IDLE_HOURS_MAX, undefined);
      if (isRefusal(idleHours)) return idleHours;
      const workspace = workspaceArg(args);
      if (isRefusal(workspace)) return workspace;
      const existing = (await deps.agents(caller)).find((agent) => agent.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase());
      if (existing) return refuse(409, "agent_exists", `An agent named ${existing.name} already exists (id ${existing.id}). Use it instead of creating another${existing.temporary ? ", or delete it first with delete_agent" : ""}.`);
      const created = await deps.createAgent(caller, { name, description, ...(idleHours !== undefined ? { idleHours } : {}), ...(workspace ? { workspace } : {}) });
      if (isRefusal(created)) return created;
      const version = createdVersion(deps, caller, { kind: "agent", id: created.id });
      return ok({
        ...(version ? { version } : {}),
        agent: wireSummary(created),
        greeted: true,
        note: "The new agent is temporary: it is archived after its idle expiry unless a person pins it, and delete_agent archives it now. It greets the user itself. Do not send it a first prompt unless asked, and never quote its id to the user.",
      });
    },

    async send_prompt(caller, args, signal) {
      const bad = onlyKeys(args, ["agent_id", "prompt", "mode", "timeout_ms", "on_busy", "files", "priority", "thread_id", "bridge_thread_id", "idempotency_key"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      const idemKey = args.idempotency_key === undefined || args.idempotency_key === null || args.idempotency_key === "" ? null : args.idempotency_key;
      if (idemKey !== null && (typeof idemKey !== "string" || !IDEMPOTENCY_KEY.test(idemKey))) {
        return refuse(400, "bad_request", "idempotency_key is 1 to 128 letters, digits, '.', '_', '-' or ':'.", {
          retryable: false,
          details: { reason: "invalid_idempotency_key" },
        });
      }
      const continued = args.thread_id === undefined || args.thread_id === null || args.thread_id === "" ? null : args.thread_id;
      if (continued !== null && (typeof continued !== "string" || !ID.test(continued))) {
        return refuse(400, "bad_request", "thread_id is a conversation id, as send_prompt or await_turn returned it.", {
          retryable: false,
          details: { reason: "invalid_thread_id" },
          hint: "Omit thread_id to open a fresh conversation, or pass the thread_id a previous send_prompt or await_turn returned.",
        });
      }
      const bridgeThreadId = args.bridge_thread_id === undefined || args.bridge_thread_id === null || args.bridge_thread_id === ""
        ? null
        : args.bridge_thread_id;
      if (bridgeThreadId !== null && (typeof bridgeThreadId !== "string" || bridgeThreadId.length > 128 || !/^[\w.\-:]+$/.test(bridgeThreadId))) {
        return refuse(400, "bad_request", "bridge_thread_id is an opaque bridge thread id (at most 128 characters).", {
          retryable: false,
          details: { reason: "invalid_bridge_thread_id" },
        });
      }
      if (bridgeThreadId !== null && continued !== null) {
        return refuse(400, "bad_request", "Pass bridge_thread_id or thread_id, not both.", {
          retryable: false,
          details: { reason: "bridge_and_thread" },
        });
      }
      let prompt = typeof args.prompt === "string" ? args.prompt : "";
      if (!prompt.trim() || prompt.length > PROMPT_MAX_CHARS) {
        return refuse(400, "bad_request", `prompt is 1 to ${PROMPT_MAX_CHARS} characters.`, {
          retryable: false,
          details: { reason: "invalid_prompt", max_chars: PROMPT_MAX_CHARS },
        });
      }
      const mode = (args.mode ?? "fire_and_forget") as SendMode;
      if (!["fire_and_forget", "blocking", "async"].includes(mode)) {
        return refuse(400, "bad_request", "mode is fire_and_forget, blocking or async.", {
          retryable: false,
          details: { reason: "invalid_mode", allowed: ["fire_and_forget", "blocking", "async"] },
        });
      }
      // 2026-10-17: queue by default. supersede stopped a running turn (and
      // its approval) the caller often did not know was still going.
      const onBusy = (args.on_busy ?? "queue") as OnBusy;
      if (!["supersede", "reject", "queue"].includes(onBusy)) {
        return refuse(400, "bad_request", "on_busy is queue (default), reject or supersede.", {
          retryable: false,
          details: { reason: "invalid_on_busy", allowed: ["queue", "reject", "supersede"] },
          hint: "Use on_busy queue to wait your turn, reject to refuse when busy, or supersede to stop a turn you started.",
        });
      }
      const asked = parseWakePriority(args.priority);
      if (asked === "invalid") {
        return refuse(400, "bad_request", "priority is now or normal.", {
          retryable: false,
          details: { reason: "invalid_priority", allowed: ["now", "normal"] },
        });
      }
      const timeoutMs = intArg(args, "timeout_ms", TIMEOUT_MS_MIN, TIMEOUT_MS_MAX, TIMEOUT_MS_DEFAULT);
      if (isRefusal(timeoutMs)) return timeoutMs;
      const fileInputs = parseSendFiles(args.files);
      if (isRefusal(fileInputs)) return fileInputs;
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      // #1265: a send with an idempotency_key is done once per caller, agent
      // and key. A resend (the first answer was lost, Sagax restarted) gets
      // the first send's handle and thread back, replayed: true, and starts
      // no second turn. The same key with other arguments is refused.
      const receiptKey = idemKey === null ? null : `${callerKey(caller)}|${agentId}|${idemKey}`;
      const fp = idemKey === null ? "" : createHash("sha256").update(JSON.stringify([
        prompt, continued, bridgeThreadId, fileInputs.map((file) => [file.path, file.content_base64 ? createHash("sha256").update(file.content_base64).digest("hex") : null]),
      ])).digest("hex");
      if (receiptKey !== null) {
        for (let inFlight = sendsInFlight.get(receiptKey); inFlight; inFlight = sendsInFlight.get(receiptKey)) {
          await inFlight.catch(() => undefined);
        }
        let prior = sendReceipts.get(receiptKey);
        // #2849: a receipt lasts as long as the handle it would replay. An
        // expired one frees the key: this send is a new one.
        if (prior && now() - prior.issued_at > SEND_RECEIPT_TTL_MS) {
          sendReceipts.delete(receiptKey);
          prior = null;
        }
        // A pending receipt with no send in flight: Sagax stopped between the
        // pending write and the final one. The prompt reached the
        // conversation if a user line at or after issued_at carries its text,
        // or if an item queued at or after issued_at still waits in the
        // conversation's queue with that text (busyMode after: no line until
        // its own turn, and the queue survives a restart);
        // then the receipt is completed, else the key is free again (#2858).
        if (prior?.pending) {
          const issued = prior.issued_at;
          const expected = prior.ph ?? promptHash(prompt);
          const line = deps.messages(prior.thread_id).find((message) => message.role === "user" && message.at >= issued && promptHash(message.text ?? "") === expected);
          const queued = line ? undefined : deps.queuedPrompts?.(prior.thread_id).find((item) => item.queuedAt >= issued && promptHash(item.text) === expected);
          const anchor = line?.id ?? queued?.id;
          if (anchor) {
            prior = { fp: prior.fp, agent_id: prior.agent_id, thread_id: prior.thread_id, message_id: anchor, issued_at: issued };
            sendReceipts.put(receiptKey, prior);
          } else {
            sendReceipts.delete(receiptKey);
            prior = null;
          }
        }
        if (prior) {
          if (prior.fp !== fp) {
            return refuse(409, "idempotency_key_reused", "This idempotency_key was already used for a different send_prompt (other prompt, thread or files).", {
              retryable: false,
              thread_id: prior.thread_id,
              details: { reason: "idempotency_key_reused" },
              hint: "Use a new idempotency_key for a new prompt; to see the first send, read_latest_page with this thread_id.",
            });
          }
          const body: HandleBody = { a: agentId, t: prior.thread_id, m: prior.message_id, i: prior.issued_at, c: callerKey(caller) };
          const handle = signHandle(deps.secret, body);
          const replayed = {
            handle, ...handleLifetime(prior.issued_at), label: turnLabel(agent.name, prompt), agent_id: agentId, thread_id: prior.thread_id, mode,
            accepted: true, replayed: true, files: fileInputs.length,
          };
          if (mode !== "blocking") {
            return ok({ ...replayed, finished: false, status: "accepted", next: "Already sent with this idempotency_key: no second turn. Call await_turn with this handle. Never send the prompt again." });
          }
          const waitMs = Math.min(timeoutMs as number, AWAIT_TIMEOUT_MS_MAX);
          return ok({ ...replayed, ...resultBody(await waitTurn(body, handle, waitMs, signal, null, caller)) });
        }
      }
      // Held from here until the receipt is stored (or the send failed), so a
      // concurrent resend with the same key reads the receipt, never posts.
      let resolveInFlight: () => void = () => undefined;
      const mine = receiptKey === null ? null : new Promise<void>((resolve) => { resolveInFlight = resolve; });
      if (receiptKey !== null && mine) sendsInFlight.set(receiptKey, mine);
      const releaseInFlight = () => {
        if (receiptKey !== null && sendsInFlight.get(receiptKey) === mine) sendsInFlight.delete(receiptKey);
        resolveInFlight();
      };
      try {
      // The conversation the caller's sends go to (deps.conversation), unless
      // it names one of its own conversations to continue. bridge_thread_id
      // (#2193) forces the person's unified chat and fences the prompt.
      let conversation: { threadId: string } | Refusal;
      if (bridgeThreadId !== null) {
        if (!deps.bridgeConversation) {
          return refuse(400, "bad_request", "bridge_thread_id is not available on this server.", {
            retryable: false,
            details: { reason: "bridge_unavailable" },
          });
        }
        const bridged = await deps.bridgeConversation(caller, agentId, bridgeThreadId, prompt);
        if (isRefusal(bridged)) return bridged;
        conversation = { threadId: bridged.threadId };
        prompt = bridged.prompt;
      } else if (continued !== null) {
        if (!deps.threads(caller, agentId).some((thread) => thread.threadId === continued)) {
          return refuse(404, "unknown_thread", "No conversation of yours with this agent has that id. Use the thread_id send_prompt or await_turn returned, or leave it out to start a new one.", {
            retryable: false,
            details: { reason: "unknown_thread" },
            hint: "Omit thread_id to open a fresh conversation, or use a thread_id this caller already received.",
          });
        }
        conversation = { threadId: continued };
      } else {
        conversation = await deps.conversation(caller, agentId);
      }
      if (isRefusal(conversation)) return conversation;
      const { threadId } = conversation;
      const state = deps.turnState(agentId, threadId);
      if (state !== "idle") {
        if (onBusy === "reject") {
          const turnLabel = state === "waiting" ? "waiting for approval" : state === "queued" ? "queued" : "running";
          return refuse(409, "busy", `${agent.name} is still working in this conversation (${turnLabel}). Retry with on_busy queue (waits its turn), on_busy supersede (stops the running turn you started), or await_turn on the open handle first.`, {
            thread_id: threadId,
            retryable: true,
            details: {
              reason: "busy_thread",
              turn_state: state,
              on_busy: "reject",
              options: ["queue", "supersede", "await_turn"],
            },
            hint: "Pass on_busy: \"queue\" to wait your turn, on_busy: \"supersede\" to stop your own running turn, or call await_turn with the handle you already have. Do not re-send the same prompt as a new fire_and_forget without a decision.",
          });
        }
        // priority now never stops a turn that is already running, even when
        // the caller also asked to supersede.
        // #1170: only a turn this caller started; another's (the person's
        // own, another bot's) is never stopped: the prompt waits its turn.
        if (onBusy === "supersede" && asked !== "now" && (state === "running" || state === "waiting") && ownsRunningTurn(caller, threadId)) {
          await deps.interrupt(agentId, threadId);
          deps.retireQuestions?.(agentId, threadId);
        }
      }
      const slotFree = deps.turnState(agentId, threadId) === "idle";
      const senderId = wakeSenderId(caller);
      const plan = planPriorityWake({ asked, applies: true, slotFree, needsApproval: false, senderId, now: now() });
      const issuedAt = now();
      const wake: PriorityDelivery | undefined = plan.wakeNow
        ? { priorityNow: true }
        : plan.queueFront
          ? { front: true, priorityNow: true }
          : undefined;
      // #2849: the receipt is written pending BEFORE the post, so a crash
      // after the post never lets a resend start a second turn.
      if (receiptKey !== null) {
        sendReceipts.put(receiptKey, { fp, agent_id: agentId, thread_id: threadId, message_id: null, issued_at: issuedAt, pending: true, ph: promptHash(prompt) });
      }
      let posted: Awaited<ReturnType<typeof deps.post>>;
      try {
        posted = await deps.post(caller, agentId, threadId, prompt, fileInputs, wake);
      } catch (error) {
        if (receiptKey !== null) sendReceipts.delete(receiptKey);
        throw error;
      }
      if (isRefusal(posted)) {
        if (receiptKey !== null) sendReceipts.delete(receiptKey);
        if (plan.reported === "now") releasePriorityNow(senderId);
        return posted;
      }
      if (posted.messageId) startedBy.set(threadId, { messageId: posted.messageId, caller: callerKey(caller) });
      if (receiptKey !== null) {
        sendReceipts.put(receiptKey, { fp, agent_id: agentId, thread_id: threadId, message_id: posted.messageId, issued_at: issuedAt });
        releaseInFlight();
      }
      const body: HandleBody = { a: agentId, t: threadId, m: posted.messageId, i: issuedAt, c: callerKey(caller) };
      const handle = signHandle(deps.secret, body);
      const accepted = {
        handle, ...handleLifetime(issuedAt), label: turnLabel(agent.name, prompt), agent_id: agentId, thread_id: threadId, mode, accepted: true, files: fileInputs.length,
        ...(plan.reported ? { priority: plan.reported, ...(plan.downgraded ? { downgraded: true, priority_note: plan.note } : {}) } : {}),
      };
      if (mode === "fire_and_forget") return ok({ ...accepted, finished: false, status: "accepted" });
      if (mode === "async") {
        if (deps.notify) {
          const notify = deps.notify;
          // Watch in the background; the caller is told when the turn ends.
          void waitTurn(body, handle, TIMEOUT_MS_MAX * 6, undefined, null, caller).then((result) => {
            if (result.finished || result.status === "waiting_for_approval") notify(caller, agent, result);
          }).catch(() => undefined);
        }
        return ok({ ...accepted, finished: false, status: "accepted", next: "You are notified when the turn ends; or call await_turn with this handle. Never send the prompt again." });
      }
      // Cap the blocking wait under engine/gateway ceilings so the answer
      // (handle + still_working) reaches the caller; resume with await_turn.
      const waitMs = Math.min(timeoutMs as number, AWAIT_TIMEOUT_MS_MAX);
      const result = await waitTurn(body, handle, waitMs, signal, null, caller);
      return ok({ ...accepted, ...resultBody(result) });
      } finally {
        releaseInFlight();
      }
    },

    async await_turn(caller, args, signal) {
      const bad = onlyKeys(args, ["agent_id", "handle", "timeout_ms", "cursor"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      // Cap under engine/gateway ceilings (~60 s) so a long turn answers
      // still_working instead of dying as a tool timeout.
      const timeoutMs = intArg(args, "timeout_ms", AWAIT_TIMEOUT_MS_MIN, AWAIT_TIMEOUT_MS_MAX, AWAIT_TIMEOUT_MS_DEFAULT);
      if (isRefusal(timeoutMs)) return timeoutMs;
      const after = cursorArg(args);
      if (isRefusal(after)) return after;
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      if (args.handle !== undefined && args.handle !== null && args.handle !== "") {
        if (typeof args.handle !== "string") return badHandleRefusal("format");
        const verified = verifyHandle(deps.secret, args.handle, now());
        // Altered or not a handle: nothing in it is trusted, nothing is read.
        if (!verified.ok && verified.reason !== "age") return badHandleRefusal(verified.reason);
        const body = verified.body;
        if (body.a !== agentId) {
          // Authentic, but for another agent (the caller mixed up agent_id).
          // Name the handle's conversation and agent only when it is one of
          // the caller's own with an agent it still reaches: the one-call
          // recovery is then read_latest_page with both (#1896).
          const own = deps.threads(caller, body.a).some((thread) => thread.threadId === body.t)
            && !isRefusal(await reachable(caller, body.a));
          return own ? badHandleRefusal("other_agent", body.t, body.a) : badHandleRefusal("other_agent");
        }
        const reason: BadHandleReason | null = !verified.ok ? "age" : body.c !== callerKey(caller) ? "other_caller" : null;
        if (!reason) return ok({ ...resultBody(await waitTurn(body, args.handle, timeoutMs!, signal, after, caller)), ...handleLifetime(body.i) });
        // The caller key is the person's principal id (or the bot id), never
        // the MCP session or AI client: a person who reconnects after an idle
        // gap (new session, same person) matches and lands above (#1896).
        // The handle is authentic (its signature held). A conversation of the
        // caller's own (deps.threads) is one it may read anyway with
        // read_latest_page: naming it, or answering from it, discloses nothing.
        if (!deps.threads(caller, agentId).some((thread) => thread.threadId === body.t)) return badHandleRefusal(reason);
        // Expired, or issued to another session of a caller who may read the
        // conversation: answer that turn as read_latest_page would, without a
        // handle (a new one would anchor at the wrong time).
        const result = await waitTurn(body, "", timeoutMs!, signal, after, caller);
        return ok({
          ...resultBody(result),
          handle: null,
          recovered_from: BAD_HANDLE_CODE[reason],
          note: `${reason === "age" ? "The handle expired" : "The handle was issued to another session"}; this answer was read from thread_id ${body.t}. ${result.finished ? "" : "The turn is still going: call await_turn without a handle, or read_latest_page with this thread_id. "}Never send the prompt again.`,
        });
      }
      // No handle: the in-flight turn of the caller's newest conversation
      // with this agent, else its last message.
      const threads = deps.threads(caller, agentId);
      const entries = collectEntries(deps, threads, deps.language?.(caller), deps.timeZone?.(caller));
      const lastUser = [...entries].reverse().find((entry) => entry.role === "user");
      const threadId = lastUser?.thread_id ?? entries.at(-1)?.thread_id ?? null;
      if (!threadId) return ok({ agent_id: agentId, finished: true, status: "idle", reply: "", note: "You have no conversation with this agent yet." });
      const body: HandleBody = { a: agentId, t: threadId, m: lastUser?.id ?? null, i: lastUser?.at ?? now(), c: callerKey(caller) };
      const handle = signHandle(deps.secret, body);
      // #3217: a turn a restart cut is read through the wait, never as idle
      if (deps.turnState(agentId, threadId) === "idle" && turnReply(deps.messages(threadId), { id: body.m, at: body.i }).restart !== "pending") {
        const last = [...entries].reverse().find((entry) => entry.thread_id === threadId && entry.role === "agent" && entry.kind === "text");
        return ok({ handle, ...handleLifetime(body.i), agent_id: agentId, thread_id: threadId, finished: true, status: "idle", reply: last?.text ?? "" });
      }
      return ok({ ...resultBody(await waitTurn(body, handle, timeoutMs!, signal, after, caller)), ...handleLifetime(body.i) });
    },

    async read_transcript(caller, args) {
      const bad = onlyKeys(args, ["agent_id"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      const all = collectEntries(deps, deps.threads(caller, agentId), deps.language?.(caller), deps.timeZone?.(caller));
      const page = pageBefore(all, null, FULL_TRANSCRIPT_MAX);
      const truncated = all.length > page.entries.length;
      return ok({
        agent_id: agentId, status: agent.status, entries: page.entries, total: all.length, truncated, next_cursor: page.next_cursor,
        ...(truncated ? { next: "Older entries did not fit in one answer: read them with read_latest_page or read_transcript_cold, passing next_cursor as cursor, until next_cursor is null." } : {}),
      });
    },

    async read_transcript_page(caller, args) {
      const bad = onlyKeys(args, ["agent_id", "limit", "before_ms", "after_ms", "cursor"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      const limit = intArg(args, "limit", 1, PAGE_LIMIT_MAX, undefined);
      if (isRefusal(limit)) return limit;
      if (limit === undefined) return refuse(400, "bad_request", `limit is required: 1 to ${PAGE_LIMIT_MAX}.`);
      const upper = args.before_ms;
      if (typeof upper !== "number" || !Number.isSafeInteger(upper) || upper < 0) return refuse(400, "bad_request", "before_ms is required: the inclusive upper bound, in unix milliseconds.");
      const lower = args.after_ms;
      if (lower !== undefined && lower !== null && (typeof lower !== "number" || !Number.isSafeInteger(lower) || lower < 0 || lower > upper)) {
        return refuse(400, "bad_request", "after_ms is the inclusive lower bound in unix milliseconds, at most before_ms.");
      }
      const cursor = cursorArg(args);
      if (isRefusal(cursor)) return cursor;
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      const all = collectEntries(deps, deps.threads(caller, agentId), deps.language?.(caller), deps.timeZone?.(caller)).filter((entry) => entry.at <= upper && (typeof lower !== "number" || entry.at >= lower));
      const page = pageBefore(all, cursor, limit as number);
      return ok({ agent_id: agentId, entries: page.entries, next_cursor: page.next_cursor });
    },

    async read_latest_page(caller, args) {
      return latest(caller, args, false);
    },

    async read_latest_page_with_threads(caller, args) {
      return latest(caller, args, true);
    },

    async read_transcript_cold(caller, args) {
      const bad = onlyKeys(args, ["agent_id", "cursor"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      const cursor = cursorArg(args);
      if (isRefusal(cursor)) return cursor;
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      // Cold: the stored transcript only. No live state is read and nothing
      // of the agent is started (turnState is never called).
      const page = pageBefore(collectEntries(deps, deps.threads(caller, agentId), deps.language?.(caller), deps.timeZone?.(caller)), cursor, COLD_PAGE_SIZE);
      return ok({ agent_id: agentId, entries: page.entries, next_cursor: page.next_cursor, cold: true });
    },

    // #3203: an image attached in a conversation the caller may read
    // (deps.threads: never another person's), handed over as its bytes so a
    // bot outside the Sagax server sees it, and copied into a bot caller's
    // workspace on save.
    async read_transcript_attachment(caller, args) {
      const bad = onlyKeys(args, ["agent_id", "attachment", "thread_id", "save"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      const ref = attachmentRefArg(args.attachment);
      if (!ref) return refuse(400, "bad_request", "attachment is required: the ref of an entry's images (read_latest_page), or the path of its attached-image tag.");
      if (args.thread_id !== undefined && (typeof args.thread_id !== "string" || !args.thread_id.trim())) return refuse(400, "bad_request", "thread_id must be a conversation id.");
      if (args.save !== undefined && typeof args.save !== "boolean") return refuse(400, "bad_request", "save is true or false.");
      if (!deps.attachmentImage) return refuse(501, "not_supported", "This server does not hand over attachments.");
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      const threads = deps.threads(caller, agentId).filter((thread) => args.thread_id === undefined || thread.threadId === args.thread_id);
      const found = threads.find((thread) => deps.messages(thread.threadId).some((message) => imageRefs(message).some((item) => item.ref === ref)));
      const missing = refuse(404, "not_found", "No image with that ref in the conversations you may read with this agent. Take the ref from an entry's images.");
      if (!found) return missing;
      const image = await deps.attachmentImage(ref);
      if (!image) return refuse(404, "not_found", "That image is no longer stored.");
      let savedTo: string | undefined;
      if (args.save === true) {
        if (caller.kind !== "bot" || !deps.saveAttachment) return refuse(400, "bad_request", "save copies the image into a bot's own workspace: only a bot caller can use it.");
        const saved = deps.saveAttachment(caller, ref);
        if (isRefusal(saved)) return saved;
        savedTo = saved;
      }
      return ok({
        agent_id: agentId, thread_id: found.threadId, attachment: ref, mime: image.mime, bytes: image.bytes.length,
        image_base64: image.bytes.toString("base64"),
        ...(savedTo ? { saved_to: savedTo } : {}),
      });
    },
  };
}

function createAgentApiConfigHandlers(env: {
  deps: AgentApiDeps;
  ok: (body: Record<string, unknown>) => AgentApiAnswer;
  reachable: (caller: AgentCaller, agentId: string, options?: { archived?: boolean }) => Promise<AgentSummary | Refusal>;
}): Pick<Record<AgentToolName, (caller: AgentCaller, args: Args, signal?: AbortSignal) => Promise<AgentApiAnswer | Refusal>>,
  "list_agent_models" | "update_agent_model" | "update_agent_settings" | "update_routine" | "create_routine" | "delete_routine"
> {
  const { deps, ok, reachable } = env;
  // #4939: a write checks the version the caller read, then writes, with no
  // other write to the same target in between; it answers the new version.
  const versioned = async (
    caller: AgentCaller,
    target: WriteTarget,
    args: Args,
    current: () => string | null,
    work: () => Promise<AgentApiAnswer | Refusal>,
  ): Promise<AgentApiAnswer | Refusal> => {
    const versions = deps.writeVersions;
    if (!versions) return work();
    const expected = expectedVersionArg(args, VERSION_ARG_KEYS);
    if (expected && typeof expected === "object") return refuse(400, "bad_request", expected.error);
    return writeQueue.run(target, async () => {
      const reader = readerKey(caller);
      // The person and a bot write as before; an AI client reads first.
      const verdict = checkWriteVersion({ current: current(), expected, readFirst: mustReadFirst(caller.via), read: versions.reads.read(reader, target) });
      if (!verdict.ok) {
        const words = versionConflictWords(target, verdict.reason);
        return refuse(409, "version_conflict", words.message, { current_version: verdict.current, conflict: verdict.reason, hint: words.hint });
      }
      const answer = await work();
      if (isRefusal(answer) || answer.status >= 300) return answer;
      const version = current();
      versions.reads.wrote(reader, target, version);
      return version ? { ...answer, body: { ...answer.body, version } } : answer;
    });
  };
  return {
    async list_agent_models(caller, args) {
      const bad = onlyKeys(args, ["agent_id"]);
      if (bad) return bad;
      // Without agent_id: what the person may pick for a new bot
      // (create_agent kind lasting), before any bot exists.
      const forNew = args.agent_id === undefined || args.agent_id === null || args.agent_id === "";
      const agentId = forNew ? null : agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      if (agentId !== null) {
        const agent = await reachable(caller, agentId);
        if (isRefusal(agent)) return agent;
      }
      if (!deps.listModels) {
        return refuse(501, "not_supported", "This server does not list models for agents yet.");
      }
      const listed = await deps.listModels(caller, agentId);
      if (isRefusal(listed)) return listed;
      // 2026-11-19 (the Perspicax picker): each model says whether it is on
      // for this person; one they turned off stays listed, enabled false
      const off = new Set(deps.personTurnedOffModels?.(caller) ?? []);
      const models = listed.models.map((engine) => ({
        ...engine,
        models: engine.models.map((model) => ({ ...model, enabled: !off.has(modelKey(engine.instance_id, model.id)) })),
      }));
      return ok({ agent_id: agentId, current: agentId === null ? null : listed.current, models });
    },

    async update_agent_model(caller, args) {
      const bad = onlyKeys(args, ["agent_id", "instance_id", "instance", "engine", "model", "effort", "auto", "harness"]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      if (!deps.updateModel) {
        return refuse(501, "not_supported", "This server does not change agent models yet.");
      }
      const auto = args.auto === true ? true : args.auto === false ? false : undefined;
      if (args.auto !== undefined && args.auto !== null && auto === undefined) {
        return refuse(400, "bad_request", "auto is true (pick Auto) or omit it.");
      }
      const instanceRaw = [args.instance_id, args.instance, args.engine].find((value) => typeof value === "string" && value.trim());
      const instanceId = typeof instanceRaw === "string" ? instanceRaw.trim() : undefined;
      const model = typeof args.model === "string" ? args.model.trim() : undefined;
      const effort = typeof args.effort === "string" ? args.effort.trim() : undefined;
      // #4329 lot 5: what runs the agent's model; "" or null goes back to the provider's default
      const harness = args.harness === null || args.harness === "" ? null : typeof args.harness === "string" ? args.harness.trim() : undefined;
      if (args.harness !== undefined && harness === undefined) return refuse(400, "bad_request", "harness is an engine kind from list_agent_models (harnesses), or null.");
      if (auto !== true && !instanceId && !model && !effort && harness === undefined) {
        return refuse(400, "bad_request", "Pass instance_id (or engine), model, effort, harness, and/or auto true. Call list_agent_models for valid choices.");
      }
      if (effort !== undefined && !effort) return refuse(400, "bad_request", "effort is a non-empty effort level from list_agent_models.");
      const updated = await deps.updateModel(caller, agentId, {
        ...(instanceId ? { instanceId } : {}),
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(auto === true ? { auto: true } : {}),
        ...(harness !== undefined ? { harness } : {}),
      });
      if (isRefusal(updated)) return updated;
      return ok({
        agent_id: agentId,
        model: updated.model,
        agent: wireSummary(updated.agent),
        note: "The agent's default model is updated. Threads that follow the bot use it on their next turn.",
      });
    },

    async update_agent_settings(caller, args) {
      const bad = onlyKeys(args, ["agent_id", ...VERSION_ARG_KEYS, ...AGENT_SETTINGS_FIELDS]);
      if (bad) {
        // Name the refused key plainly when it is a model field (wrong tool).
        const keys = args && typeof args === "object" && !Array.isArray(args) ? Object.keys(args as object) : [];
        const unknown = keys.find((key) => key !== "agent_id" && !VERSION_ARG_KEYS.includes(key) && !AGENT_SETTINGS_FIELDS.includes(key));
        if (unknown === "modelSelection" || unknown === "model" || unknown === "instance_id" || unknown === "instance" || unknown === "engine" || unknown === "effort" || unknown === "auto" || unknown === "harness") {
          return refuse(400, "bad_request", "Model changes use update_agent_model, not update_agent_settings.");
        }
        return bad;
      }
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      // #4172: an archived agent is reached too, so its fields can be edited
      // (the bot page edits an archived bot the same way). Archive and restore
      // are delete_agent's.
      const agent = await reachable(caller, agentId, { archived: true });
      if (isRefusal(agent)) return agent;
      if (!deps.updateSettings) {
        return refuse(501, "not_supported", "This server does not change agent settings yet.");
      }
      const fields: Record<string, unknown> = {};
      for (const key of AGENT_SETTINGS_FIELDS) {
        if (Object.hasOwn(args, key)) fields[key] = args[key];
      }
      if (!Object.keys(fields).length) {
        return refuse(400, "bad_request", "Pass at least one Edit bot field (name, approval level, tools, computer, runtime, primary, rules, docs, …). Call get_agent first; the same checks as the Sagax Edit bot window apply.");
      }
      const updateSettings = deps.updateSettings;
      return versioned(caller, { kind: "agent", id: agentId }, args, () => deps.writeVersions?.agent(agentId) ?? null, async () => {
        const updated = await updateSettings(caller, agentId, fields);
        if (isRefusal(updated)) return updated;
        return ok({
          agent_id: agentId,
          changed: updated.changed,
          refused: updated.refused,
          ...(updated.agent ? { agent: wireSummary(updated.agent) } : {}),
          // #5019: the soul holds identity, persona and voice only; what the
          // write added beyond that, and where it went
          ...(updated.soulSorted ? { soul_sorted: { ...updated.soulSorted, note: soulSortNote(updated.soulSorted) } } : {}),
        });
      });
    },

    async update_routine(caller, args) {
      const bad = onlyKeys(args, ["routine_id", "expected_version", ...ROUTINE_FIELD_KEYS]);
      if (bad) return bad;
      const routineId = routineIdArg(args);
      if (isRefusal(routineId)) return routineId;
      if (!deps.updateRoutine) {
        return refuse(501, "not_supported", "This server does not update routines through the agent API yet.");
      }
      const patch = routineFieldsArg(args);
      if (isRefusal(patch)) return patch;
      if (!Object.keys(patch).length) {
        return refuse(400, "bad_request", "Pass at least one of enabled, name, instructions, schedule, requires_computer, model, subagent_model, effort, goal.");
      }
      const updateRoutine = deps.updateRoutine;
      return versioned(caller, { kind: "routine", id: routineId }, args, () => deps.writeVersions?.routine(routineId) ?? null, async () => {
        const updated = await updateRoutine(caller, routineId, patch);
        if (isRefusal(updated)) return updated;
        return ok({ routine_id: routineId, routine: updated.routine });
      });
    },

    // #4172: a new routine on one of the caller's agents, as the Automations
    // editor's New routine makes it.
    async create_routine(caller, args) {
      const bad = onlyKeys(args, ["agent_id", ...ROUTINE_FIELD_KEYS]);
      if (bad) return bad;
      const agentId = agentIdArg(args);
      if (isRefusal(agentId)) return agentId;
      const fields = routineFieldsArg(args);
      if (isRefusal(fields)) return fields;
      const { name, instructions, schedule } = fields;
      if (name === undefined || instructions === undefined || schedule === undefined) {
        return refuse(400, "bad_request", "A new routine needs name, instructions and schedule (cron, daily, interval, once, webhook or event).");
      }
      const agent = await reachable(caller, agentId);
      if (isRefusal(agent)) return agent;
      if (!deps.createRoutine) {
        return refuse(501, "not_supported", "This server does not create routines through the agent API yet.");
      }
      const made = await deps.createRoutine(caller, agentId, { ...fields, name, instructions, schedule });
      if (isRefusal(made)) return made;
      const madeId = typeof made.routine.id === "string" ? made.routine.id : null;
      // #4939: the version a later update_routine passes as expected_version,
      // and this caller's copy now.
      const version = madeId ? createdVersion(deps, caller, { kind: "routine", id: madeId }) : null;
      return ok({ routine_id: madeId, routine: made.routine, ...(version ? { version } : {}) });
    },

    // #4172: the Automations editor's Delete, as the person.
    async delete_routine(caller, args) {
      const bad = onlyKeys(args, ["routine_id", "expected_version"]);
      if (bad) return bad;
      const routineId = routineIdArg(args);
      if (isRefusal(routineId)) return routineId;
      if (!deps.deleteRoutine) {
        return refuse(501, "not_supported", "This server does not delete routines through the agent API yet.");
      }
      const deleteRoutine = deps.deleteRoutine;
      return versioned(caller, { kind: "routine", id: routineId }, args, () => deps.writeVersions?.routine(routineId) ?? null, async () => {
        const deleted = await deleteRoutine(caller, routineId);
        if (isRefusal(deleted)) return deleted;
        return ok({ deleted: true, routine_id: routineId });
      });
    },
  };
}

/** #4939: the expected version a write takes; update_agent_settings also
 * gets the camelCase spelling Perspicax remaps its snake_case keys to. */
const VERSION_ARG_KEYS: readonly string[] = ["expected_version", "expectedVersion"];

/** The routine fields update_routine and create_routine take (snake_case on the wire). */
const ROUTINE_FIELD_KEYS = ["enabled", "name", "instructions", "schedule", "requires_computer", "model", "subagent_model", "effort", "goal"] as const;

function routineIdArg(args: Args): string | Refusal {
  const routineId = typeof args.routine_id === "string" ? args.routine_id.trim() : "";
  if (!routineId || !ID.test(routineId)) {
    return refuse(400, "bad_request", "routine_id is required: an id from sagax_routines or list_routines.");
  }
  return routineId;
}

/** The routine fields present in args, checked as the Automations editor checks them. */
function routineFieldsArg(args: Args): AgentRoutinePatch | Refusal {
  const patch: AgentRoutinePatch = {};
  if (Object.hasOwn(args, "enabled")) {
    if (typeof args.enabled !== "boolean") return refuse(400, "bad_request", "enabled is true or false.");
    patch.enabled = args.enabled;
  }
  if (Object.hasOwn(args, "name")) {
    if (typeof args.name !== "string") return refuse(400, "bad_request", "name is a string.");
    const name = args.name.trim();
    if (!name || name.length > 120) return refuse(400, "bad_request", "name is 1 to 120 characters.");
    patch.name = name;
  }
  if (Object.hasOwn(args, "instructions")) {
    if (typeof args.instructions !== "string") return refuse(400, "bad_request", "instructions is a string.");
    const instructions = args.instructions.trim();
    if (!instructions || instructions.length > 32_000) return refuse(400, "bad_request", "instructions is 1 to 32000 characters.");
    patch.instructions = instructions;
  }
  if (Object.hasOwn(args, "schedule")) {
    if (!args.schedule || typeof args.schedule !== "object" || Array.isArray(args.schedule)) {
      return refuse(400, "bad_request", "schedule is an object (cron, daily, interval, once, webhook or event).");
    }
    patch.schedule = args.schedule as Record<string, unknown>;
  }
  if (Object.hasOwn(args, "requires_computer")) {
    if (typeof args.requires_computer !== "boolean") return refuse(400, "bad_request", "requires_computer is true or false.");
    patch.requiresComputer = args.requires_computer;
  }
  if (Object.hasOwn(args, "model")) {
    const parsed = parseRoutineModel(args.model);
    if (!parsed.ok) return refuse(400, "bad_request", parsed.error);
    patch.model = parsed.model ?? null;
  }
  if (Object.hasOwn(args, "subagent_model")) {
    const parsed = parseRoutineModel(args.subagent_model);
    if (!parsed.ok) return refuse(400, "bad_request", parsed.error);
    patch.subagentModel = parsed.model ?? null;
  }
  if (Object.hasOwn(args, "effort")) {
    const parsed = parseRoutineEffort(args.effort);
    if (!parsed.ok) return refuse(400, "bad_request", parsed.error);
    patch.effort = parsed.effort ?? null;
  }
  if (Object.hasOwn(args, "goal")) {
    const parsed = parseRoutineGoal(args.goal);
    if (!parsed.ok) return refuse(400, "bad_request", parsed.error);
    patch.goal = parsed.goal ? { text: parsed.goal.text, ...(parsed.goal.deadline ? { deadline: parsed.goal.deadline } : {}) } : null;
  }
  return patch;
}

export function createAgentApi(deps: AgentApiDeps): AgentApi {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const limiter = new AgentRateLimiter();
  if (deps.secret.length < 32) throw new Error("the agent API secret must be at least 32 bytes");
  /** #1170: the prompt each caller last started in a conversation. In the
   * bot's single chat the running turn may be the person's own or another
   * caller's: supersede stops only a turn this caller started. */
  const startedBy = new Map<string, { messageId: string; caller: string }>();
  // #1265: receipts by idempotency key (durable through deps.sendReceipts),
  // and the sends still in flight so a concurrent resend waits for the first.
  const memoryReceipts = new Map<string, SendReceipt>();
  const sendReceipts = deps.sendReceipts ?? {
    get: (key: string) => memoryReceipts.get(key) ?? null,
    put: (key: string, receipt: SendReceipt) => {
      // #2849: expired receipts go, so the map stays bounded.
      const cutoff = now() - SEND_RECEIPT_TTL_MS;
      for (const [stale, held] of memoryReceipts) if (held.issued_at < cutoff) memoryReceipts.delete(stale);
      memoryReceipts.set(key, receipt);
    },
    delete: (key: string) => void memoryReceipts.delete(key),
  };
  const sendsInFlight = new Map<string, Promise<unknown>>();
  const ownsRunningTurn = (caller: AgentCaller, threadId: string): boolean => {
    const mine = startedBy.get(threadId);
    if (!mine || mine.caller !== callerKey(caller)) return false;
    const lastUser = [...deps.messages(threadId)].reverse().find((message) => message.role === "user");
    return lastUser?.id === mine.messageId;
  };

  const ok = (body: Record<string, unknown>): AgentApiAnswer => ({ status: 200, body });
  // One error envelope (audit 2026-10-29, B5): {code, message, hint,
  // details} on every refusal, details.status the HTTP status; the extra
  // fields a refusal carried before stay at the top level too, and `error`
  // repeats the message for older clients.
  const asAnswer = (given: Refusal): AgentApiAnswer => {
    const refusal = typeof given.message === "string" && given.message.trim() ? given : { ...given, message: emptyRefusalWords(given.status, given.code) };
    const { hint, details, ...rest } = refusal.extra ?? {};
    const retryable = typeof rest.retryable === "boolean" ? rest.retryable : isRetryableRefusal(refusal.code);
    const detailObj = details && typeof details === "object" ? details as Record<string, unknown> : {};
    return {
      status: refusal.status,
      body: {
        error: refusal.message, code: refusal.code, message: refusal.message,
        hint: typeof hint === "string" ? hint : "",
        details: { ...rest, ...detailObj, retryable, status: refusal.status },
        ...rest,
        retryable,
      },
    };
  };

  /** The agent, when the caller may reach it; one answer for "no such agent" and "not yours". */
  const reachable = async (caller: AgentCaller, agentId: string, options?: { archived?: boolean }): Promise<AgentSummary | Refusal> => {
    const agent = (await deps.agents(caller, options)).find((candidate) => candidate.id === agentId);
    return agent ?? refuse(404, "unknown_agent", "No agent with that id is reachable. Its id must come from list_agents or find_agents.");
  };

  const unfinished = (
    body: HandleBody,
    handle: string,
    state: TurnState,
    reply: string,
    after: CursorKey | null,
    status: TurnResult["status"],
    language?: string,
  ): TurnResult => {
    const live = state === "idle" ? "queued" : state;
    const { progress, wait_cursor } = buildProgress(body.t, deps.messages(body.t), { id: body.m, at: body.i }, live, reply, after, language);
    return {
      handle,
      agent_id: body.a,
      thread_id: body.t,
      finished: false,
      status,
      reply,
      progress,
      wait_cursor,
      recommended_wait_ms: AWAIT_RECOMMENDED_WAIT_MS,
    };
  };

  /** #3530: a turn no engine answered under their usage limits, or out of
   * credit: never "finished" with the line's words as its reply. Interrupted,
   * as a restart's cut is (#3217), with the reason and the reset as data.
   * `held`: the server sends the message again at the reset (once), so the
   * turn is not finished until the resend answers, or until it should have
   * started. */
  const limitUnanswered = (line: LimitFailoverLine, language: string | undefined, timeZone: string | undefined) => {
    const unanswered = limitLineUnanswered(line);
    if (!unanswered) return null;
    return {
      held: unanswered.held && unanswered.resetsAt !== undefined && now() < unanswered.resetsAt + AFTER_RESET_MS + LIMIT_RESEND_START_MS,
      why: {
        interrupted: true,
        reason: unanswered.reason,
        ...(unanswered.resetsAt !== undefined ? { resets_at: new Date(unanswered.resetsAt).toISOString() } : {}),
        error: limitLineText(line, { language: readerLanguage(language), timeZone }, now()),
      },
    };
  };

  const waitTurn = async (
    body: HandleBody,
    handle: string,
    timeoutMs: number,
    signal?: AbortSignal,
    after: CursorKey | null = null,
    caller?: AgentCaller,
  ): Promise<TurnResult> => {
    const deadline = now() + timeoutMs;
    let idleLooks = 0;
    let followUpLooks = 0;
    // #3056: the answer line (by time) whose own turn this call saw running
    let answerTurnSeen: number | null = null;
    const language = caller ? deps.language?.(caller) : undefined;
    const timeZone = caller ? deps.timeZone?.(caller) : undefined;
    for (;;) {
      const raw = deps.turnState(body.a, body.t);
      const messages = deps.messages(body.t);
      const read = turnReply(messages, { id: body.m, at: body.i }, language);
      // #3217: cut by a restart and not answered yet: never "finished"
      // with the words written before the cut. Past the time the start's
      // resume watch takes, it did not resume.
      const restartPending = read.restart === "pending" && (read.restartAt === null || now() - read.restartAt < CUT_TURN_ANSWER_MS);
      const restartLost = read.restart === "pending" && !restartPending;
      // #2922: a card of THIS turn (created after the handle's time) the
      // caller must answer, here or down the handoff, is the answer, before
      // any "finished": the turn is blocked on it.
      const pending = caller && deps.pendingApproval ? deps.pendingApproval(caller, body.a, body.t, body.i - ANCHOR_SLACK_MS, body.m ?? undefined) : null;
      // A waiting conversation with no card of this turn for this caller: the
      // card is someone else's (a teammate's thread another person answers,
      // or any card down the handoff for a bot caller), or one an earlier
      // turn left. The turn runs on for this caller, or is done.
      const state: TurnState = pending && raw === "waiting" && !pending.approvals.length
        ? (pending.blockedElsewhere || pending.engineBusy ? "running" : "idle")
        : raw;
      if (pending?.approvals.length) {
        const result = unfinished(body, handle, "waiting", read.reply, after, "waiting_for_approval", language);
        return { ...result, approval: pending.approvals[0]!, approvals: pending.approvals };
      }
      const reviewing = pending?.reviewing === true;
      // #3530: no engine answered this turn under their usage limits
      const limited = state === "idle" && read.sawAnchor && read.limit && !reviewing ? limitUnanswered(read.limit, language, timeZone) : null;
      if (limited && !limited.held) {
        deps.collected?.(body.a, body.t);
        return { handle, agent_id: body.a, thread_id: body.t, finished: true, status: "interrupted", resumed: false, reply: "", ...limited.why };
      }
      if (read.answerNotStartedAt !== null && state !== "idle") answerTurnSeen = read.answerNotStartedAt;
      const answerTurnAhead = read.answerNotStartedAt !== null
        && answerTurnSeen !== read.answerNotStartedAt
        && now() - read.answerNotStartedAt < ANSWER_TURN_START_MS;
      if (state === "idle" && read.sawAnchor && reviewing) {
        // a reviewer still decides a card of this turn: not finished
        idleLooks = 0;
      } else if (limited) {
        // #3530: the message is held for the reset: not finished
        idleLooks = 0;
      } else if (state === "idle" && read.sawAnchor && restartPending) {
        // #3217: the restart's resume has not answered yet: not finished
        idleLooks = 0;
      } else if (state === "idle" && read.sawAnchor && read.followUp === "answer" && followUpLooks < FOLLOW_UP_LOOKS) {
        // #3007: an ask_choice was answered and the person's answer line is
        // not in the conversation yet (a late answer waits for the turn
        // before it to end): not finished. Once the answer is recorded and
        // the turn is idle with no words after it, the turn is over: the
        // idle looks below end the wait at once.
        followUpLooks += 1;
        idleLooks = 0;
      } else if (state === "idle" && read.sawAnchor && answerTurnAhead) {
        // #3056: the answer is recorded but its own turn has not started
        // yet: an idle conversation now is the gap before it, never a
        // finished turn with no words. Bounded by ANSWER_TURN_START_MS.
        idleLooks = 0;
      } else if (state === "idle" && read.sawAnchor) {
        idleLooks += 1;
        // #2922: a reply needs a second idle look: a question card the bot
        // raises right after its words lands between two polls. With no
        // time left for that look (timeout_ms 0), the reply is the answer.
        const lastLook = Boolean(signal?.aborted) || now() + POLL_MS > deadline;
        if (((read.reply || read.failed !== null || read.stopped) && (idleLooks >= 2 || lastLook)) || idleLooks >= IDLE_LOOKS_DONE) {
          // the reply is collected: an AI client's conversation leaves the
          // person's list (server/threads/background-sweep.ts)
          deps.collected?.(body.a, body.t);
          // #3217: a turn a restart cut and nothing resumed says so: the
          // person sends the request again.
          if (read.restart === "not_resumed" || restartLost) {
            return { handle, agent_id: body.a, thread_id: body.t, finished: true, status: "interrupted", interrupted: true, resumed: false, reason: "restart", reply: "",
              error: read.failed ?? turnFailureWords(serverLineIn(language, TURN_NOT_RESUMED)) };
          }
          // #3008: a turn that ended on a failed-turn row says so, never
          // "finished" with an empty reply.
          if (read.failed !== null) {
            return { handle, agent_id: body.a, thread_id: body.t, finished: true, status: "failed", reply: read.reply, error: read.failed };
          }
          // M-20261129-059: a turn a Stop ended before it answered says so
          if (read.stopped) {
            return { handle, agent_id: body.a, thread_id: body.t, finished: true, status: "interrupted", interrupted: true, resumed: false, reason: "stopped", reply: "",
              error: TURN_STOPPED_ERROR };
          }
          return { handle, agent_id: body.a, thread_id: body.t, finished: true, status: "finished", reply: read.reply,
            ...(read.restart === "resumed" ? { interrupted: true, resumed: true } : {}) };
        }
      } else if (state === "idle") {
        // The prompt is not in the conversation yet (queued behind a slot).
        idleLooks += 1;
        if (idleLooks >= IDLE_LOOKS_DONE * 25) {
          return unfinished(body, handle, "queued", "", after, "queued", language);
        }
      } else {
        idleLooks = 0;
        if (state === "waiting" && !reviewing) {
          // A card waits for a person: waiting longer only burns the timeout.
          return unfinished(body, handle, state, read.reply, after, "waiting_for_approval", language);
        }
      }
      // Return still_working before the caller's (or gateway) ceiling so the
      // answer is a structured resume, never a killed tool call.
      if (signal?.aborted || now() >= deadline) {
        const result = unfinished(body, handle, state === "idle" ? (reviewing ? "running" : "queued") : state, read.reply, after,
          state === "idle" && restartPending ? "interrupted" : "still_working", language);
        if (limited) return { ...unfinished(body, handle, "idle", "", after, "interrupted", language), ...limited.why };
        if (read.restart === "pending") return { ...result, interrupted: true, reason: "restart" };
        if (reviewing && result.progress) {
          return { ...result, progress: { ...result.progress, phase: "approval_under_review" }, recommended_wait_ms: AWAIT_REVIEW_WAIT_MS };
        }
        return result;
      }
      await sleep(Math.min(POLL_MS, Math.max(0, deadline - now())));
    }
  };

  const stillWorkingNext =
    "The turn is still going (still_working). Call await_turn again with this handle and pass wait_cursor as cursor; use recommended_wait_ms as timeout_ms. Never send the prompt again.";
  const timeoutNote = stillWorkingNext;
  const resultBody = (result: TurnResult): Record<string, unknown> => ({
    ...result,
    ...(result.finished
      ? (result.status === "interrupted"
        ? { note: result.reason === "credits"
            ? "No engine answered this turn: out of credit (see error). Nothing sends it again: tell the person (add credit or pick another engine)."
            : result.reason === "usage_limit"
            ? `No engine answered this turn under its usage limits (see error) and nothing sends it again. Tell the person; send the prompt again${result.resets_at ? " after resets_at" : " later"} only if they still want it.`
            : result.reason === "stopped"
            ? "A Stop ended this turn before it answered (see error) and nothing sends it again. Send the prompt again only if the person still wants it."
            : "A server restart cut this turn and it did not resume (see error). Tell the person; send the prompt again only if they still want it." }
        : result.status === "failed"
        ? { note: "The turn ended without its answer (see error). Tell the person; send the prompt again only if they still want it." }
        : result.reply ? {} : { note: TURN_SAID_NOTHING_NOTE })
      : {
          next: result.status === "interrupted" && result.reason === "usage_limit"
            ? "No engine answered this turn under its usage limits (see error); the server sends this message again by itself after resets_at. Call await_turn again with this handle after that time (wait_cursor as cursor). Never send the prompt again."
            : result.status === "interrupted"
            ? "A server restart cut this turn; it is being resumed. Call await_turn again with this handle (wait_cursor as cursor). Never send the prompt again."
            : result.status === "waiting_for_approval" && result.approval
            ? (result.approval.answerWith === "option"
              ? `Ask the person, then call sagax_approve with thread_id ${result.approval.threadId}, approval_id ${result.approval.id} and option (one of approval.choices, by id or label); then call await_turn again with this handle.`
              : `Ask the person, then call sagax_approve with thread_id ${result.approval.threadId}, approval_id ${result.approval.id} and decision allow or deny; then call await_turn again with this handle.`)
            : result.status === "waiting_for_approval"
            ? "An approval waits in that conversation: a person answers it (in Sagax, or from an AI client with sagax_approve); then call await_turn with this handle and wait_cursor as cursor."
            : timeoutNote,
        }),
  });

  const latest = async (caller: AgentCaller, args: Args, withThreads: boolean): Promise<AgentApiAnswer | Refusal> => {
    const bad = onlyKeys(args, ["agent_id", "limit", "cursor", "thread_id"]);
    if (bad) return bad;
    const agentId = agentIdArg(args);
    if (isRefusal(agentId)) return agentId;
    const limit = intArg(args, "limit", 1, PAGE_LIMIT_MAX, PAGE_LIMIT_DEFAULT);
    if (isRefusal(limit)) return limit;
    const cursor = cursorArg(args);
    if (isRefusal(cursor)) return cursor;
    const wanted = args.thread_id === undefined || args.thread_id === null || args.thread_id === "" ? null : args.thread_id;
    if (wanted !== null && (typeof wanted !== "string" || !ID.test(wanted))) return refuse(400, "bad_request", "thread_id is a conversation id, as send_prompt or await_turn returned it.");
    const agent = await reachable(caller, agentId);
    if (isRefusal(agent)) return agent;
    const allThreads = deps.threads(caller, agentId);
    // One conversation only, when asked: one of the caller's own.
    const threads = wanted === null ? allThreads : allThreads.filter((thread) => thread.threadId === wanted);
    if (wanted !== null && !threads.length) return refuse(404, "unknown_thread", "No conversation of yours with this agent has that id. Use the thread_id send_prompt or await_turn returned.");
    const all = collectEntries(deps, threads, deps.language?.(caller), deps.timeZone?.(caller));
    const page = pageBefore(all, cursor, limit!);
    const body: Record<string, unknown> = { agent_id: agentId, status: agent.status, entries: page.entries, next_cursor: page.next_cursor };
    if (withThreads) {
      body.threads = threads.map((thread) => {
        const own = all.filter((entry) => entry.thread_id === thread.threadId);
        const state = deps.turnState(agentId, thread.threadId);
        return {
          thread_id: thread.threadId,
          title: thread.title,
          hidden: thread.hidden,
          count: own.length,
          in_page: page.entries.filter((entry) => entry.thread_id === thread.threadId).length,
          last_at: own.at(-1)?.at ?? null,
          status: state === "idle" ? "idle" : "running",
        };
      });
    }
    return ok(body);
  };

  const handlers: Record<AgentToolName, (caller: AgentCaller, args: Args, signal?: AbortSignal) => Promise<AgentApiAnswer | Refusal>> = {
    ...createAgentApiHandlers({
      deps, now, startedBy, sendReceipts, sendsInFlight, ownsRunningTurn, ok, reachable, waitTurn, resultBody, latest,
    }),
    ...createAgentApiConfigHandlers({ deps, ok, reachable }),
  };

  return {
    async call(caller, tool, rawArgs, signal) {
      if (!isAgentToolName(tool)) return asAnswer(refuse(404, "unknown_tool", `Unknown tool ${tool}.`));
      const args = objectArgs(rawArgs);
      const agentId = args && typeof args.agent_id === "string" ? args.agent_id : null;
      const policy = AGENT_TOOL_POLICY[tool];
      const guardMode = deps.guard ? deps.guardMode ?? "shadow" : "off";
      const guardPolicy = agentToolGuardPolicy(policy, tool);
      let guarded: GuardDecision | null = null;
      const finish = (answer: AgentApiAnswer, detail?: Record<string, unknown>): AgentApiAnswer => {
        const outcome = answer.status < 400 ? "ok" : answer.status >= 500 ? "error" : "refused";
        deps.audit(caller, {
          tool,
          agentId,
          outcome,
          ...(outcome !== "ok" && typeof answer.body.code === "string" ? { code: answer.body.code } : {}),
          detail: {
            access: policy.access, readOnly: policy.readOnly, scope: guardPolicy.scope,
            ...(guarded ? { guard: guarded.reason, guardAllow: guarded.allow, guardMode } : {}),
            ...detail,
          },
        });
        return answer;
      };
      if (!args) return finish(asAnswer(refuse(400, "bad_request", "Arguments are a JSON object.")));
      if (!caller.scopes.has(policy.scope)) {
        return finish(asAnswer(refuse(403, "forbidden_scope", `This caller does not hold the ${policy.scope} scope that ${tool} needs.`, { scope: policy.scope })));
      }
      if (guardMode !== "off") {
        const ownerPrincipalId = guardPolicy.ownerScoped && agentId ? deps.agentOwner?.(agentId) ?? null : null;
        guarded = deps.guard!(caller, guardPolicy, ownerPrincipalId ? { ownerPrincipalId } : undefined);
        if (!guarded.allow && guardMode === "enforce") {
          return finish(asAnswer(refuse(403, "not_granted", `${tool} needs a ${guardPolicy.scope} grant${guarded.reason === "speaker_not_granted" ? " for the person this turn speaks for" : ""}; ask the owner in Settings.`, { scope: guardPolicy.scope })));
        }
      }
      // A person creates bots under the app's own caps, never a tighter rate
      // of this API; a bot caller keeps create_agent's rate.
      const wait = tool === "create_agent" && caller.kind === "person" ? null : limiter.admit(caller, tool, now());
      if (wait !== null) {
        return finish(asAnswer(refuse(429, "rate_limited", `Too many ${tool} calls; try again in ${Math.ceil(wait / 1000)} s.`, {
          retry_after_ms: wait,
          retryable: true,
          hint: `Wait ${Math.ceil(wait / 1000)} s, then call ${tool} again with the same arguments.`,
        })));
      }
      try {
        const answer = await handlers[tool](caller, args, signal);
        const shaped = isRefusal(answer) ? asAnswer(answer) : answer;
        const detail: Record<string, unknown> = {};
        if (tool === "send_prompt") {
          detail.mode = args.mode ?? "fire_and_forget";
          detail.onBusy = args.on_busy ?? "queue";
          detail.files = Array.isArray(args.files) ? args.files.length : 0;
          if (typeof shaped.body.thread_id === "string") detail.threadId = shaped.body.thread_id;
          if (typeof args.priority === "string") detail.priority = args.priority;
        }
        if (tool === "create_agent" && shaped.status < 400) {
          detail.created = (shaped.body.agent as { id?: string } | undefined)?.id ?? null;
          detail.temporary = args.kind !== "lasting";
          detail.kind = args.kind === "lasting" ? "lasting" : "temporary";
          if (typeof args.idle_hours === "number") detail.idleHours = args.idle_hours;
          if (typeof args.workspace === "string") detail.workspace = args.workspace;
        }
        if (tool === "delete_agent" && shaped.status < 400) {
          // #4172: which of archive, permanent and restore was done
          detail.mode = shaped.body.deleted === true ? "permanent" : shaped.body.restored === true ? "restore" : "archive";
          detail.archived = shaped.body.archived === true;
          if (shaped.body.archived === true) detail.purgeAt = shaped.body.purge_at ?? null;
        }
        return finish(shaped, detail);
      } catch (error) {
        console.error(`[agent-api] ${tool}: ${error instanceof Error ? error.message : String(error)}`);
        return finish(asAnswer(refuse(500, "server_error", "The server could not do this; its log has the details.")));
      }
    },
  };
}
