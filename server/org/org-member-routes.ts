// The organization member API (Perspicax master plan 2026-10-09, lot C.1):
// what a person may do with their own bots from an AI client attached to
// Perspicax (Claude Code, claude.ai, Cursor), under their own identity.
//
//   GET  /api/org/member/capabilities          the version and the routes
//   GET  /api/org/member/bots                  the bots the person can see
//   POST /api/org/member/bots/{id}/messages    send, optionally wait (120 s)
//   GET  /api/org/member/threads/{id}          messages since a cursor
//   GET  /api/org/member/routines              the person's own routines
//   GET  /api/org/member/routines/{id}         one routine, full instructions
//   PATCH /api/org/member/routines/{id}        enable/disable, rename, schedule, instructions
//   POST /api/org/member/routines/{id}/run     run a routine now
//   GET  /api/org/member/routines/runs/{id}    one run
//   GET  /api/org/member/bots/{id}/rules       the owner's rules
//   GET  /api/org/member/bots/{id}/docs        the owner's documents
//   GET  /api/org/member/bots/{id}/memory      the owner's memory
//   GET  /api/org/member/bots/{id}/connectors  connector names of an owned bot
//   GET  /api/org/member/bots/{id}/files/roots|list|stat|read|download
//                                               every file of an owned bot,
//                                               the admin file browser's code
//                                               (server/org/org-admin-files.ts)
//   GET  /api/org/member/approvals?status=pending  what waits on the person
//                                               (#3512: every kind, the one
//                                               source of shared/waiting-items.ts)
//   GET  /api/org/member/approvals/{id}        may the person answer it
//   POST /api/org/member/approvals/{id}        allow, deny, pick an option,
//                                               send words, or skip
//   POST /api/org/member/people/{id}/nudge     nudge a person
//   GET  /api/org/member/threads/{id}/stream   watch a running turn (NDJSON)
//   POST /api/org/member/agents/{tool}          the agent-to-agent API
//                                               (server/agent-api.ts, docs/agent-api.md)
//
// Lot C.3 (the subagent experience): `POST bots/{id}/messages` with
// `stream: true`, and `GET threads/{id}/stream`, answer NDJSON: progress at
// most every MEMBER_PROGRESS_MIN_MS (status, steps, the words being
// written), one `approval` event when a card waits (the stream then ends, so
// the client asks its person and answers through `POST approvals/{id}`),
// and a `final` event with the structured summary of the turn (reply, tool
// calls, files, cost, approvals and who answered them, the thread link).
//
// Answered before the session gate and before loopback trust, like the admin
// API (server/org/org-admin-routes.ts): the only credential is an assertion
// Perspicax signs per request for the acting person (typ
// `pulsabot-console+jwt`, `act.sub` `perspicax-mcp` or `console`, at most
// 120 s, single use). The person must be known here, active in the
// directory and not turned off in Sagax.
//
// Each route then checks its `clients.*` permission (shared/permissions.ts)
// and performs the matching Sagax route AS that person, through a 60 s
// session of theirs (SessionRegistry.actAs): every rule the person meets in
// Sagax (visibility, private threads, who may answer a card, Run now) holds
// here unchanged, and a refusal from that route passes through. Every write
// leaves one admin activity row, category `client`, actor the person,
// `via: "perspicax-mcp"`. No row carries message text. Reads are not
// audited. A routine or a bot file is answered only when the catalogue
// says the person owns it; anyone else's is 404, an admin's included.
import type { IncomingMessage, ServerResponse } from "node:http";
import { readableRoutineProblems } from "../../shared/routine-problems.ts";
import { clipReadable } from "../../shared/routine-result.ts";
import type { RoutineRunCardData } from "../../shared/routine-run.ts";
import { botTextIn, serverLineIn } from "../people/person-words.ts";
import { oldCardBody, oldCardOption, oldCardTitle } from "../../shared/old-card-words.ts";
import type { RunStatusNote } from "../../shared/person-attention.ts";
import { routineRunFallbackText } from "../routines/routine-run-card.ts";

import { FORM_MAX_QUESTIONS, formatQuestionAnswers, MAX_CUSTOM_ANSWER, MAX_OPTIONS, parseAskQuestions, parseChoices, type AnswerKind, type AskQuestion } from "../../shared/ask-question.ts";
import { meetingRequestBehavior } from "../../shared/meeting-request.ts";
import { APPROVAL_EN, type ApprovalTranslate } from "../../shared/approval-describe.ts";
import { buildNotificationContext } from "../../shared/notification-context.ts";
import { jsonLineSender, readMessageRole, type MessageRole } from "../../shared/outside-line.ts";
import { can, permissionLabel, type PermissionKey, type PermissionPrincipal } from "../../shared/permissions.ts";
import { parseToolScope, type ToolScope } from "../../shared/tool-scope.ts";
import { mask, redactSecretsInText } from "../../shared/redact.ts";
import { redactSecretsInText as redactNumbered, restoredInstructions } from "../redact.ts";
import { reviewedSkillSha256, skillRequestBehavior } from "../../shared/skill-request.ts";
import { terminalRequestBehavior } from "../../shared/terminal-request.ts";
import { CARD_REPLY_PREFIX, FORM_ID_PREFIX, OFFER_ID_PREFIX, REQUEST_ID_PREFIX, type WaitingItem } from "../../shared/waiting-items.ts";
import { parseMemoryPath } from "../memory/memory-store.ts";
import type { ConsoleAssertion } from "../auth/oidc-rp.ts";
import { AssertionReplayCache } from "./org-admin-routes.ts";
import { compileRoutes, matchRoutes } from "./org-admin-console.ts";
import { readRouteRefusal } from "../route-refusal.ts";
import { isRefusal, parseSendFiles, type FileInput } from "../agent-api.ts";
import { checkWriteVersion, expectedVersionArg, mustReadFirst, readerKey, routineVersion, versionConflictWords, writeQueue, type VersionReads } from "../write-versions.ts";
import { SEND_ID_PATTERN } from "../messages/send-idempotency.ts";
import { sensitiveEnvironmentPath } from "../safety/sensitive-path.ts";
import { answerBotFiles, type BotAttachment, type BotFileRoot, type FilesView } from "./org-admin-files.ts";
import { isEffortLevel, type ModelSelection } from "../../shared/model-selection.ts";
import { AGENT_CALLER_FALLBACK } from "../../shared/agent-conversation.ts";

export const ORG_MEMBER_PREFIX = "/api/org/member/";
/** The `act.sub` values the member API accepts: never `perspicax-mail` nor
 * `perspicax-voice` (those actors are the inbound mail route's and the
 * inbound telephony route's alone, server/mail/bot-inbound-mail.ts and
 * server/bots/bot-inbound-telephony.ts). */
export const ORG_MEMBER_ASSERTION_ACTORS: readonly ConsoleAssertion["actor"][] = ["console", "perspicax-mcp"];
/** The version `GET capabilities` reports. */
export const ORG_MEMBER_API_VERSION = 1;
export const MEMBER_WAIT_MAX_SECONDS = 120;
export const MEMBER_TEXT_MAX = 32_000;
export const MEMBER_THREAD_LIMIT_MAX = 200;
export const MEMBER_THREAD_LIMIT_DEFAULT = 50;
/** How often a wait looks at the thread. */
export const MEMBER_WAIT_POLL_MS = 400;
/** The longest reply text answered at once; the thread read has the rest. */
export const MEMBER_REPLY_MAX = 32_000;
/** The shortest gap between two progress events of a streamed turn. */
export const MEMBER_PROGRESS_MIN_MS = 2_000;
/** A progress event is sent at least this often, even when nothing moved. */
export const MEMBER_HEARTBEAT_MS = 10_000;
/** The most of the words being written a progress event carries. */
export const MEMBER_PARTIAL_MAX = 600;
/** The most tool calls and files a turn summary lists. */
export const MEMBER_SUMMARY_LIST_MAX = 50;
const MAX_BODY_BYTES = 64 * 1024;
/** send_prompt carries files (base64): up to 8 of 25 MiB each is checked by
 * the tool; one request is capped here. */
const AGENT_SEND_BODY_BYTES = 64 * 1024 * 1024;
const MAX_TOKEN_CHARS = 8_192;
const THREAD_ID = /^[\w-]{1,160}$/;
/** Lot S1: the surface bot's name, the first time it is made. */
export const SURFACE_BOT_NAME_MAX = 80;
export const SURFACE_BOT_NAME_DEFAULT = "Assistant";
/** Lot S1: how long a delete waits for a stopped turn to settle. */
export const MEMBER_STOP_SETTLE_MS = 5_000;
/** Lot S1: how long a `sendId` keeps the conversation its `newThread` send
 * opened, so a retry lands in it (a durable receipt, server/commands.ts). */
export const MEMBER_NEW_THREAD_SEND_TTL_MS = 24 * 3_600_000;

/** The acting person, once the assertion verified. */
export interface MemberPerson {
  principalId: string;
  /** The Perspicax user id. */
  sub: string;
  name: string;
  /** An organization admin (Perspicax role admin). */
  admin: boolean;
  /** The assertion's actor, for the audit row. */
  actor: ConsoleAssertion["actor"];
  /** The AI client or connection that made the call (the signed
   * `client_name`), when Perspicax sent one: it names the outside agent's
   * conversation with a bot (shared/agent-conversation.ts). */
  client?: string;
}

/** One Sagax route performed as the person. */
export interface MemberRequest {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

export interface MemberReply {
  status: number;
  body: unknown;
}

export type ThreadStatus = "idle" | "working" | "waiting";

export interface OrgMemberRouteDeps {
  /** #4939: the versions each AI client read (shared with the agent API),
   * so a write without expected_version is checked against its read. */
  versionReads?: VersionReads;
  identity: "solo" | "perspicax";
  issuer: string;
  publicOrigin(): string | null;
  linkServerId(): string | null;
  /** Throws on any failure; accepts the `console` and `perspicax-mcp` actors. */
  verify(token: string, audienceOrigin: string, serverId: string | null): Promise<ConsoleAssertion>;
  /** The person behind (issuer, sub): known, else null; `active` false when
   * Perspicax lists them out or Sagax turned them off. */
  personFor(iss: string, sub: string): { principalId: string; name: string; active: boolean; admin: boolean } | null;
  /** What the person holds (server/org/org-permissions.ts). */
  permissions(principalId: string): PermissionPrincipal;
  /** Perform one Sagax route as this person (a 60 s session of theirs). */
  perform(person: MemberPerson, request: MemberRequest): Promise<MemberReply>;
  /** The live state of a thread the person already reached through
   * `perform`: busy, waiting on a card, or idle. Null when gone. */
  threadStatus(threadId: string): ThreadStatus | null;
  /** #1996: an open proposal card (a routine, profile, model, rule, team or
   * meeting request) the thread holds while its status is idle. */
  openProposal?(threadId: string): boolean;
  /** A principal id from a principal id or a Perspicax user id. */
  resolvePerson(ref: string): string | null;
  /** The words the bot is writing in this thread right now, or null
   * (server/people/member-live-text.ts). */
  liveText?(threadId: string): string | null;
  /** The link that opens the thread in Sagax, or null. */
  threadLink?(threadId: string, botId: string | null): string | null;
  /** A card the person answered through this API: mark its recorded
   * answerer `via: "ai-client"` (the name is the person's). */
  noteAnsweredVia?(person: MemberPerson, threadId: string, requestId: string): void;
  /** Who may answer a card (lot C.3): null when the thread has no such
   * card. */
  approvalAnswerer?(threadId: string, requestId: string): ApprovalAnswerer | null;
  /** The bot whose thread this is, or null (a room, or gone). */
  botOfThread?(threadId: string): string | null;
  /** A confidential thread (server/threads/confidential-threads.ts): an AI client
   * never reads, streams, writes or answers a card in one; it reads as
   * missing. */
  confidential?(threadId: string): boolean;
  /** The person's single chat with this bot (#1170); null when they have
   * none yet. */
  hiddenThreadOf?(botId: string, principalId: string): string | null;
  /** 2026-10-29: the outside agent's conversation with this bot
   * (shared/agent-conversation.ts), where an AI client's message lands when
   * it names no thread: reused, or opened for this person and client
   * (`fresh`: a new one). Null when it cannot be opened. */
  agentConversation?(botId: string, person: MemberPerson, fresh: boolean): string | null;
  /** The outside agents' conversations of this person with this bot. */
  agentConversationsOf?(botId: string, principalId: string): string[];
  /** #4879: the AI client that holds an outside agent's conversation (its
   * `openedBy` name), or null. */
  agentConversationClient?(threadId: string): string | null;
  /** #291: stamp a line an AI client sent, so the chat folds it with the
   * bot's answer instead of showing it as the person typing. */
  markAiClientLine?(threadId: string, messageId: string): void;
  /** MEMORY.md of a bot the caller already owns. Null when it cannot be
   * read. The admin memory route is not used: it has no owner check. */
  readBotMemory?(botId: string): { text: string } | null;
  /** Lot S1: the person's one surface bot (server/temporary-agents.ts
   * isSurfaceBot), made the first time; `reply` is the creation route's
   * refusal. */
  ensureSurfaceBot?(person: MemberPerson, input: { name: string }): Promise<
    { ok: true; id: string; name: string; created: boolean; approvalMode: string | null } | { ok: false; reply: MemberReply }>;
  /** Lot S1: whether this bot is a surface bot (every send to it is hidden;
   * another person's is refused once, by the app's own routes). */
  surfaceBot?(botId: string): boolean;
  /** Lot S1: the conversation a `newThread` send opened, by its key (the
   * person, the bot and its `sendId`), kept as a durable receipt (#1265's,
   * server/commands.ts) so a retry after a restart lands in it. */
  newThreadReceipt?: { get(key: string): string | null; put(key: string, threadId: string): void };
  /** Lot S1: sends queued in this conversation and not started yet. */
  threadQueued?(threadId: string): boolean;
  /** Lot S1: a hidden conversation was deleted: what the logs kept of it
   * goes down to its metadata. */
  forgetThread?(threadId: string, principalId: string): void;
  /** Lot S1: the bot of a hidden conversation this person owns (an outside
   * agent's conversation, or any conversation of their surface bot), never a
   * confidential one; else null. */
  hiddenConversationOf?(threadId: string, principalId: string): { botId: string } | null;
  /** #4632: put the files of a send in the bot's workspace inbox, exactly as
   * send_prompt does (server/index-leaves/agentApiStageFiles.ts), for a bot
   * the person may send to, and answer the text with the note that names
   * them (agentPromptWithFiles). */
  stageSendFiles?(person: MemberPerson, botId: string, text: string, files: FileInput[]): Promise<{ text: string; staged: string[] } | { status: number; code: string; message: string }>;
  /** A send's `toolScope`: narrow the conversation it opens before its first
   * turn (a host product's helper agent that only reads). False: no such
   * conversation. */
  narrowThreadTools?(botId: string, threadId: string, scope: ToolScope): boolean;
  /** #4632: remove files staged for a send that was then refused. */
  removeStagedFiles?(botId: string, paths: readonly string[]): void;
  /** #4632: the conversation keeps the files the server staged for its send
   * (server-owned, never read from a line's text); they go with it. */
  recordStagedFiles?(botId: string, threadId: string, paths: readonly string[]): void;
  /** #4632: the text a send with this sendId already put in this
   * conversation (a stored line, or one waiting in its queue), else null: a
   * retry reuses it and stages nothing twice. */
  sentText?(botId: string, threadId: string, sendId: string): string | null;
  /** Lot S1: the model a conversation runs on now (its own, else its bot's). */
  threadModel?(botId: string, threadId: string): ModelSelection | null;
  /** #4625: the files of a bot the person owns, as this person may read
   * them (server/org/org-admin-files.ts): a conversation folder or an
   * attachment only from a conversation they may read (the private threads
   * rule). Null when there is no such bot. */
  botFiles?: {
    files(botId: string, principalId: string): { name: string; roots: BotFileRoot[] } | null;
    attachments(botId: string, principalId: string): Promise<BotAttachment[]>;
    /** The person a surface bot (lot S1) is, else null. */
    surfaceOwner(botId: string): string | null;
  };
  /** One admin activity row, category `client`, actor the person. */
  record(person: MemberPerson, entry: { action: string; target: { kind: string; id?: string; name?: string }; after?: Record<string, unknown> }): void;
  /** The agent-to-agent API (server/agent-api.ts) for this person: the
   * tool checks its scope (from the person's clients.* keys), its rate and
   * audits every call itself. */
  agentApi?(person: MemberPerson, tool: string, args: unknown, signal?: AbortSignal): Promise<{ status: number; body: Record<string, unknown> }>;
  version?(): string;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  /** #1940: expire due pending approvals in this thread (lazy on read). */
  expireDueApprovals?(threadId: string): void;
  /** #1940: effective pending-approval expire days for this person (0 = never). */
  pendingApprovalExpireDays?(person: MemberPerson): number;
  /** #2633: the person's words for the text Sagax itself puts on a card (the
   * generic question title), in their language. English without it. */
  approvalWords?(person: MemberPerson): ApprovalTranslate;
  /** #3515: the person's language, for the lines the server stored in a
   * conversation (server/people/person-words.ts). English without it. */
  language?(person: MemberPerson): string | undefined;
  /** #3515: the person's time zone, for the times a routine run's line says. */
  timeZone?(person: MemberPerson): string | undefined;
  /** #3512: what waits on the person (shared/waiting-items.ts), the one
   * source Today and the pinned row read, each item with its message as the
   * person's conversation shows it. Null when it cannot be read now. */
  waitingItems?(person: MemberPerson): Array<{ item: WaitingItem; message?: unknown }> | null;
  /** #3512: a question in words settled from an AI client: `answered` once
   * the person's words went to the waiting work, `skipped` without an
   * answer (the waiting work is told). False when it is not open. */
  settleRequest?(person: MemberPerson, where: { botId: string; threadId: string; messageId: string; answer?: string }, how: "answered" | "skipped"): boolean;
}

interface Answer {
  status: number;
  body: unknown;
}

/** A card and who may answer it, as Sagax records it. */
export interface ApprovalAnswerer {
  found: boolean;
  /** Not answered, dismissed or expired. */
  open: boolean;
  /** The owner of the bot that raised it, or null (no live bot). */
  ownerPrincipalId: string | null;
  ownerName: string | null;
  /** A server command of a member's bot: an organization admin's. */
  adminOnly: boolean;
}

/** Who can approve a card, for a client that cannot. */
export interface WhoCanApprove {
  kind: "owner" | "admin";
  principalId: string | null;
  name: string | null;
  sentence: string;
}

/** One event of a streamed answer (one NDJSON line). */
export type StreamEvent = Record<string, unknown> & { event: string };

/** A streamed answer: `run` writes events and returns the final body. */
interface StreamAnswer {
  stream: (emit: (event: StreamEvent) => void, closed: () => boolean) => Promise<Record<string, unknown>>;
  /** Headers sent with the status line, before any event. */
  headers?: Record<string, string>;
}

/** An answer the route writes itself (a file download). */
interface RawAnswer {
  raw: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

interface MemberContext {
  person: MemberPerson;
  params: Record<string, string>;
  url: URL;
  body: unknown;
  /** Aborted when the client goes away. */
  signal?: AbortSignal;
}

interface MemberRoute {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  /** The permission the route needs; none for capabilities. */
  permission?: PermissionKey;
  /** What the route takes beyond its first contract, announced by `GET
   * capabilities` as `METHOD path:feature` (#4632: `files`). */
  features?(): readonly string[];
  handle(ctx: MemberContext): Promise<Answer | StreamAnswer | RawAnswer>;
}

/** Caps for a member routine PATCH (match Sagax / agents catalog). */
const MEMBER_ROUTINE_NAME_MAX = 80;
const MEMBER_ROUTINE_INSTRUCTIONS_MAX = 20_000;
const MEMBER_ROUTINE_PATCH_FIELDS = ["enabled", "name", "instructions", "schedule"] as const;

const answer = (body: unknown, status = 200): Answer => ({ status, body });

/** A refusal: `{code, message, reason, error}` like the admin API. */
function fail(status: number, code: string, message: string, extra: Record<string, unknown> = {}): Answer {
  return { status, body: { code, message, reason: message, error: message, ...extra } };
}

/** A Sagax route's refusal, passed through: read by the one reader the
 * agent API shares (status, code, sentence, permission, field, run). */
function passThrough(reply: MemberReply, fallback: string): Answer {
  const { status, code, message, ...extra } = readRouteRefusal(reply, fallback);
  return fail(status, code, message, extra);
}

const okStatus = (reply: MemberReply) => reply.status >= 200 && reply.status < 300;

function objectOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** Names that must never leave this API, whatever their value looks like. */
const SECRET_FIELD = /^(?:secret|signingsecret|webhookkey|pendingtoken|secrethash|token|password|credentials|authorization|apikey|accesstoken|refreshtoken|clientsecret)$/;
const WEBHOOK_KEY = /\bwhsec_[A-Za-z0-9_-]+/g;

function scrubText(value: string): string {
  return redactSecretsInText(value).replace(WEBHOOK_KEY, (match) => mask(match));
}

/** Drop secret-shaped fields and mask secret-shaped text. Depth and width
 * are capped so a hostile listing cannot grow the answer without bound. */
function scrubValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return null;
  if (typeof value === "string") return scrubText(value);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 40).map((item) => scrubValue(item, depth + 1));
  const obj = objectOf(value);
  if (!obj) return null;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(obj).slice(0, 40)) {
    if (SECRET_FIELD.test(key.toLowerCase().replace(/[_-]/g, ""))) continue;
    out[key] = scrubValue(child, depth + 1);
  }
  return out;
}

/** #4625: how a person sees the files of their own bot. Never listed nor
 * served: a name of the central sensitive rule (server/safety/
 * sensitive-path.ts sensitiveEnvironmentPath) anywhere in the path: a
 * dotfile or dot folder (`.env`, `.mcp.json`, `.claude/`, `.git/`, `.ssh/`),
 * a credential or key file name (`credentials.json`, `secrets.yaml`,
 * `token.txt`, `*.pem`, `*.key`, `id_rsa`, `kubeconfig`), or a
 * percent-encoded name. A text read goes through the member API's secret
 * mask; a download is the file as it is. */
export const MEMBER_FILES_VIEW: FilesView = {
  withheld: (path) => sensitiveEnvironmentPath(path),
  text: (text) => scrubText(text),
  marker: "x-sagax-member-api",
  recursive: true,
};

/** A document path (`docs/<name>.md`) or null. Anything else, including a
 * traversal, is refused before a file is opened. */
function docPath(path: string): string | null {
  try {
    const ref = parseMemoryPath(path);
    return ref.kind === "doc" ? ref.path : null;
  } catch {
    return null;
  }
}

/** What started a run, when it was due, why it was retried, and its outcome:
 * a completed run with problems is "completed_with_problems", never a plain
 * success (#2603, #2605). */
function runFacts(run: Record<string, unknown>) {
  const status = str(run.status);
  const hasProblems = typeof run.problems === "string" && run.problems.trim() !== "";
  const trigger = str(run.triggerSource) ?? (run.manual === true ? "manual" : "schedule");
  return {
    trigger,
    ...(typeof run.scheduledFor === "number" ? { scheduledFor: run.scheduledFor } : {}),
    ...(typeof run.retried === "string" && run.retried ? { retried: run.retried } : {}),
    outcome: status === "completed" && hasProblems ? "completed_with_problems" : status,
    hasProblems,
  };
}

function lastRunOf(runs: readonly Record<string, unknown>[], routineId: string) {
  const mine = runs.filter((run) => run.routineId === routineId);
  // A run that has not started yet (queued) is the newest too (2026-11-01).
  const at = (run: Record<string, unknown>) => typeof run.startedAt === "number" ? run.startedAt : typeof run.createdAt === "number" ? run.createdAt : 0;
  mine.sort((a, b) => at(b) - at(a));
  const run = mine[0];
  if (!run || typeof run.id !== "string") return null;
  return {
    id: run.id,
    status: str(run.status),
    startedAt: typeof run.startedAt === "number" ? run.startedAt : null,
    endedAt: typeof run.finishedAt === "number" ? run.finishedAt : typeof run.endedAt === "number" ? run.endedAt : null,
    ...runFacts(run),
    ...(typeof run.problems === "string" && run.problems ? { problems: readableRoutineProblems(scrubText(run.problems)).slice(0, 1_000) } : {}),
  };
}

/** The list shape. `detail` adds the full instructions; the list never does. */
function projectRoutine(row: Record<string, unknown>, runs: readonly Record<string, unknown>[], detail: boolean) {
  const suspended = objectOf(row.suspended);
  return {
    id: str(row.id),
    name: scrubText(str(row.name) ?? ""),
    botId: str(row.botId),
    enabled: row.enabled === true,
    suspended: suspended
      ? { reason: scrubText(str(suspended.reason) ?? ""), at: typeof suspended.at === "number" ? suspended.at : null }
      : false,
    schedule: scrubValue(row.schedule),
    nextRunAt: typeof row.nextRunAt === "number" ? row.nextRunAt : null,
    // #4939: pass it back as expected_version to update_routine
    ...(routineVersion(row) ? { version: routineVersion(row) } : {}),
    lastRun: lastRunOf(runs, str(row.id) ?? ""),
    // Numbered masks: an AI client that rewrites them keeps each secret (#4971).
    ...(detail ? { instructions: redactNumbered(typeof row.prompt === "string" ? row.prompt : "", { numbered: true }).replace(WEBHOOK_KEY, (match) => mask(match)) } : {}),
  };
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json", "x-sagax-member-api": "1", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function readSmallJson(req: IncomingMessage, max = MAX_BODY_BYTES): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let over = false;
    req.on("data", (chunk: Buffer) => {
      if (over) return;
      bytes += chunk.length;
      if (bytes > max) {
        over = true;
        resolve(undefined);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (over) return;
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) return resolve(null);
      try {
        resolve(JSON.parse(text));
      } catch {
        resolve(undefined);
      }
    });
    req.on("error", () => resolve(undefined));
  });
}

/** One message as an AI client reads it: text messages only, never a tool's
 * input or output. */
export interface MemberMessage {
  id: string;
  role: MessageRole;
  kind: string;
  text: string;
  at: number | null;
  sender: { name: string } | null;
  /** The queue slot a waiting prompt held before its line was stored. */
  queueId?: string;
}

/** How a card is answered (2026-10-17, the AI-client approval loop):
 * `permission` and `request` cards take a decision (allow or deny);
 * `question` cards (ask_user, AskUserQuestion) take one of their options,
 * or words of the person's own when `freeText`. */
export type ApprovalKind = "permission" | "question" | "request";

/** One option of a card: `id` is its position from 1, `label` its words. */
export interface ApprovalChoice {
  id: string;
  label: string;
  /** #2909: what this answer does, when the bot said so. */
  description?: string;
}

/** A question of a card that asks several at once. */
export interface ApprovalQuestion {
  question: string;
  multiSelect: boolean;
  options: ApprovalChoice[];
  /** #4490, additive: a form row's control, an optional row, a checklist's buttons */
  kind?: AnswerKind;
  optional?: true;
  actions?: string[];
}

/** #3512, additive (an older client ignores them): what waits, read from
 * the one source. `waitingKind` names the kind (approval, question, request:
 * a question in words, proposal: a proposal or offer card), `text` its whole
 * text, `ageMs` how long it has waited, `skippable` that `POST approvals/{id}`
 * with `{ threadId, skip: true }` closes it without an answer. */
export interface MemberWaitingFields {
  waitingKind?: WaitingItem["kind"];
  text?: string;
  ageMs?: number;
  skippable?: true;
}

export interface MemberApproval extends MemberWaitingFields {
  id: string;
  threadId: string;
  title: string;
  subtitle: string;
  tool: string | null;
  /** The card's option labels (older clients read these). */
  options: string[];
  kind: ApprovalKind;
  /** decision: send allow or deny; option: send one of `choices`. */
  answerWith: "decision" | "option";
  /** The options to choose from, with their ids; empty for a decision. */
  choices: ApprovalChoice[];
  /** A card with several questions: one option per question. */
  questions?: ApprovalQuestion[];
  /** Words of the person's own are accepted (`text`). */
  freeText: boolean;
  /** #2909: the whole context in readable lines (markdown tables as text):
   * the question, what happened, and what each answer does. Show it with
   * the choices, never the choices alone. */
  context: string;
  createdAt: number | null;
  expiresAt: number | null;
}

/** The sentence a question gets when the person declines it: an answer (a
 * question takes no deny), which closes the card and tells the bot. The body
 * also says `declined`: the respond route words it in the person's language
 * (#2633) and never turns it into a message of theirs (#2634). */
export const QUESTION_DECLINED_MESSAGE = APPROVAL_EN["question.card.declinedByClient"]!;
/** The generic title Sagax gives a question with none of its own. */
const GENERIC_QUESTION_TITLE = APPROVAL_EN["question.card.title"]!;

/** How long an answer waits for its card to close before it says so. */
export const APPROVAL_CLOSE_WAIT_MS = 3_000;
const APPROVAL_CLOSE_POLL_MS = 100;
/** The most threads one pending list reads. */
export const PENDING_THREADS_MAX = 50;

const YES_LABELS = new Set(["yes", "yeah", "yep", "yup", "oui", "ouais", "allow", "ok", "okay", "oké", "oke", "confirm", "confirmer", "approve", "approuver", "continue", "continuer", "go", "proceed", "accept", "accepter", "vas-y", "vas y", "allez-y", "allez y"]);
const NO_LABELS = new Set(["no", "non", "deny", "refuser", "cancel", "annuler", "stop", "decline", "reject", "rejeter"]);
const normalLabel = (label: string) => label.trim().toLocaleLowerCase().replace(/[.!?]+$/, "");

/** How a card is answered: the card decides, never its labels (src/lib/card-answer.ts). */
export function approvalKind(card: Record<string, unknown>): ApprovalKind {
  if (card.requestType === "question" || objectOf(card.questionRequest)) return "question";
  if (card.requestType === "permission" || typeof card.tool === "string") return "permission";
  return "request";
}

const choicesOf = (labels: readonly (string | { label: string; description?: string })[]): ApprovalChoice[] => labels.map((option, index) => {
  const label = typeof option === "string" ? option : option.label;
  const description = typeof option === "string" ? undefined : option.description?.trim();
  return description ? { id: String(index + 1), label, description } : { id: String(index + 1), label };
});

/** The questions of a card that carries a structured set (AskUserQuestion). */
function cardQuestions(card: Record<string, unknown>): AskQuestion[] | null {
  const request = objectOf(card.questionRequest);
  // #4490: a form holds up to FORM_MAX_QUESTIONS rows, all read
  return request ? parseAskQuestions({ questions: request.questions }, FORM_MAX_QUESTIONS) : null;
}

/** A card as an AI client reads it. Not shared/approval-describe's tool-card
 * wording: this builds the MemberApproval shape for the member API. */
export function describeMemberApproval(
  threadId: string,
  message: Record<string, unknown>,
  card: Record<string, unknown>,
  /** #1940: when the card has no expiresAt, fill from createdAt + policy days. */
  expireDays?: number,
  /** #2633: the reader's words for Sagax's own generic question title. */
  translate?: ApprovalTranslate,
): MemberApproval {
  const kind = approvalKind(card);
  // #3515: the context says the title as the card does, in the reader's language
  const title = memberCardTitle(kind, str(card.title), translate);
  const labels = oldCardAnswers(kind, card, parseChoices(card.options, MAX_OPTIONS) ?? [], translate);
  const questions = kind === "question" ? cardQuestions(card) : null;
  const several = questions && questions.length > 1 ? questions : null;
  const single = questions && questions.length === 1 ? questions[0]! : null;
  // #2922: a permission lists its two answers, so option "1"/"2" works too
  const choices = kind === "permission" ? choicesOf(["allow", "deny"]) : several ? [] : choicesOf(single ? single.options : labels);
  const createdAt = typeof message.at === "number" ? message.at : null;
  const cardExpires = typeof card.expiresAt === "number" ? card.expiresAt : null;
  let expiresAt: number | null = cardExpires;
  if (expiresAt === null && createdAt !== null && typeof expireDays === "number" && expireDays > 0) {
    expiresAt = createdAt + expireDays * 86_400_000;
  }
  return {
    id: str(card.requestId) ?? "",
    threadId,
    title,
    subtitle: str(card.subtitle) ?? "",
    tool: str(card.tool),
    options: labels,
    kind,
    answerWith: kind === "question" ? "option" : "decision",
    choices,
    ...(several ? { questions: several.map((q) => ({
      question: q.question, multiSelect: q.multiSelect === true, options: choicesOf(q.options),
      ...(q.kind ? { kind: q.kind } : {}), ...(q.optional ? { optional: true as const } : {}), ...(q.actions?.length ? { actions: q.actions } : {}),
    })) } : {}),
    freeText: kind === "question" && (questions ? questions.every((q) => q.custom !== false) : true),
    context: buildNotificationContext({
      question: single?.question || title,
      detail: [str(card.subtitle), ...(several ?? []).map((q) => q.question)].filter(Boolean).join("\n\n"),
      choices: choices.map((choice) => ({ answer: choice.label, ...(choice.description ? { detail: choice.description } : {}) })),
    }),
    createdAt,
    expiresAt,
  };
}

/** #3515: an old card's English options (a question card from before
 * 0.8.78: "Yes" / "No") in the person's language (shared/old-card-words.ts).
 * The stored labels still answer it (planAnswer). */
function oldCardAnswers(kind: ApprovalKind, card: Record<string, unknown>, labels: string[], translate?: ApprovalTranslate): string[] {
  if (kind !== "question" || !translate) return labels;
  return labels.map((label) => oldCardOption(card.title, label, translate));
}

/** #3515: an offer card stamped in English before its words came from the
 * catalogs ("Keep today's brief?"), in the person's language: its title,
 * its body and its options (shared/old-card-words.ts). Any other item as it is. */
function oldOfferIn(item: WaitingItem, translate?: ApprovalTranslate): WaitingItem {
  const title = item.kind === "proposal" && translate ? oldCardTitle(item.title, translate) : undefined;
  if (!title || !translate) return item;
  const rest = item.text.startsWith(item.title) ? item.text.slice(item.title.length).trim() : "";
  const body = rest ? oldCardBody(item.title, rest, translate) ?? rest : "";
  return { ...item, title, text: body ? `${title}\n\n${body}` : title, options: item.options.map((label) => oldCardOption(item.title, label, translate)) };
}

/** A question's generic title (Sagax's words, not the bot's) in the reader's
 * language (#2633); any other title as the card has it. */
function memberCardTitle(kind: ApprovalKind, title: string | null, translate?: ApprovalTranslate): string {
  if (kind === "question" && translate && (title === null || title === GENERIC_QUESTION_TITLE)) return translate("question.card.title");
  return title ?? "";
}

/** #3512: a question in words or an offer, as an AI client reads a card: a
 * question answered by option or text (an offer by option, or allow or
 * deny), so an older client answers it as it answers any question. */
export function memberWaitingApproval(item: WaitingItem): MemberApproval {
  const choices = choicesOf(item.options);
  return {
    id: item.id,
    threadId: item.threadId,
    title: item.title,
    subtitle: item.text,
    tool: null,
    options: item.options,
    kind: "question",
    answerWith: "option",
    choices,
    freeText: item.freeText,
    context: buildNotificationContext({
      question: item.title,
      detail: item.text === item.title ? "" : item.text,
      choices: choices.map((choice) => ({ answer: choice.label })),
    }),
    createdAt: item.at,
    expiresAt: null,
  };
}

/** #3512: an id of the one source of what waits that is not a card's: a
 * question in words, an offer, or (#4234) a routine run's form. */
function waitingItemId(id: string): boolean {
  return id.startsWith(REQUEST_ID_PREFIX) || id.startsWith(OFFER_ID_PREFIX) || id.startsWith(FORM_ID_PREFIX);
}

/** What `POST approvals/{id}` asks Sagax's respond route, or why it cannot. */
export type AnswerPlan =
  | { ok: true; body: { behavior: "allow" | "deny" | "answer"; message?: string; reviewedSha256?: string; declined?: true }; decision: "allow" | "deny"; picked: string | null; via: "decision" | "option" | "text" }
  | { ok: false; status: number; code: string; message: string; extra?: Record<string, unknown> };

export interface AnswerInput {
  decision?: "allow" | "deny";
  option?: string | string[];
  text?: string;
}

const optionList = (choices: readonly ApprovalChoice[]) => choices.map((c) => `${c.id}. ${c.label}`).join("; ");

/** One option by its id or its exact label (case and a trailing point aside). */
function matchChoice(choices: readonly ApprovalChoice[], wanted: string): ApprovalChoice | null {
  const exact = choices.find((c) => c.label === wanted);
  if (exact) return exact;
  const loose = choices.find((c) => normalLabel(c.label) === normalLabel(wanted));
  return loose ?? choices.find((c) => c.id === wanted.trim()) ?? null;
}

/** The yes of a yes/no pair, or the only option: what a bare allow means. */
function impliedChoice(choices: readonly ApprovalChoice[]): ApprovalChoice | null {
  if (choices.length === 1) return choices[0]!;
  if (choices.length !== 2) return null;
  const [a, b] = choices as [ApprovalChoice, ApprovalChoice];
  if (YES_LABELS.has(normalLabel(a.label)) && NO_LABELS.has(normalLabel(b.label))) return a;
  if (YES_LABELS.has(normalLabel(b.label)) && NO_LABELS.has(normalLabel(a.label))) return b;
  return null;
}

/** The no of a yes/no pair, when a bare deny should pick it. */
function declineChoice(choices: readonly ApprovalChoice[]): ApprovalChoice | null {
  if (choices.length !== 2) return null;
  const yes = impliedChoice(choices);
  return yes ? choices.find((c) => c !== yes) ?? null : null;
}

/** Plans the answer of one card from what the client sent. */
export function planAnswer(approval: MemberApproval, card: Record<string, unknown>, input: AnswerInput): AnswerPlan {
  const needOption = (code: string, message: string): AnswerPlan => ({
    ok: false, status: 409, code, message,
    extra: { options: approval.choices, ...(approval.questions ? { questions: approval.questions } : {}), freeText: approval.freeText },
  });
  const options = Array.isArray(input.option) ? input.option : input.option !== undefined ? [input.option] : [];
  if (approval.kind === "permission") {
    let decision = input.decision;
    if (options.length) {
      if (options.length > 1) return { ok: false, status: 400, code: "bad_request", message: "A permission takes one option: allow or deny." };
      const byId = approval.choices.find((c) => c.id === options[0]!.trim());
      const word = normalLabel(byId ? byId.label : options[0]!);
      const label = approval.options.find((o) => normalLabel(o) === word) ?? null;
      const picked: "allow" | "deny" | null = word === "allow" || word === "deny" ? word : label ? (normalLabel(label) === "deny" ? "deny" : "allow") : null;
      if (!picked) return needOption("option_unknown", `This approval is answered allow or deny${approval.options.length ? ` (its buttons: ${approval.options.join(", ")})` : ""}.`);
      if (decision && decision !== picked) return { ok: false, status: 400, code: "bad_request", message: "decision and option disagree." };
      decision = picked;
    }
    if (!decision) return { ok: false, status: 400, code: "decision_required", message: "Send decision allow or deny." };
    return { ok: true, decision, picked: null, via: options.length ? "option" : "decision",
      body: decision === "deny" && input.text ? { behavior: "deny", message: input.text } : { behavior: decision } };
  }
  if (approval.kind === "request") {
    let decision = input.decision;
    if (options.length && !decision) {
      const choice = options.length === 1 ? matchChoice(approval.choices, options[0]!) : null;
      if (!choice) return needOption("option_unknown", `No such option. This card's options: ${optionList(approval.choices) || "none"}; or send decision allow or deny.`);
      const label = choice.label;
      decision = card.skillRequest ? skillRequestBehavior(label)
        : card.terminalRequest ? terminalRequestBehavior(label)
          : card.meetingRequest ? meetingRequestBehavior(label)
            : approval.choices.length === 2 ? (choice === approval.choices[0] ? "allow" : "deny")
              : undefined;
      if (!decision) return { ok: false, status: 409, code: "decision_required", message: "This card is answered with decision allow or deny." };
    }
    if (!decision) return { ok: false, status: 400, code: "decision_required", message: "Send decision allow or deny." };
    // a skill card binds approval to the exact SKILL.md the person saw: the
    // member API echoes the hash of the card it just described (sagax_approve
    // has no field for it), like the app and the Primary Bot do
    const skill = decision === "allow" && card.skillRequest ? reviewedSkillSha256(card.skillRequest as never) : undefined;
    return { ok: true, decision, picked: null, via: options.length ? "option" : "decision", body: { behavior: decision, ...(skill ? { reviewedSha256: skill } : {}) } };
  }
  // A question: an answer, never allow or deny (the broker refuses those
  // and the card would stay open; server/drivers/claude.ts).
  const questions = cardQuestions(card);
  const several = questions && questions.length > 1 ? questions : null;
  const single = questions && questions.length === 1 ? questions : null;
  const words = (labels: string[]): string => {
    if (several) return formatQuestionAnswers(several, labels.map((label) => [label]));
    if (single) return formatQuestionAnswers(single, [labels]);
    return labels.join(", ");
  };
  if (input.text !== undefined) {
    if (options.length) return { ok: false, status: 400, code: "bad_request", message: "Send option or text, not both." };
    if (!approval.freeText) return needOption("free_text_refused", `This question takes one of its options only: ${optionList(approval.choices)}.`);
    const text = input.text.trim();
    return { ok: true, decision: input.decision ?? "allow", picked: null, via: "text", body: { behavior: "answer", message: several ? text : words([text]) } };
  }
  if (several) {
    if (!options.length) {
      if (input.decision === "deny") return { ok: true, decision: "deny", picked: null, via: "decision", body: { behavior: "answer", message: QUESTION_DECLINED_MESSAGE, declined: true } };
      return needOption("option_required", `This card asks ${several.length} questions: send option as a list, one option per question, in order.`);
    }
    if (options.length !== several.length) return needOption("option_required", `Send ${several.length} options, one per question, in order.`);
    const labels: string[] = [];
    for (const [index, question] of several.entries()) {
      const choice = matchChoice(choicesOf(question.options.map((o) => o.label)), options[index]!);
      if (!choice) return needOption("option_unknown", `No such option for question ${index + 1} (${question.question.slice(0, 120)}).`);
      labels.push(choice.label);
    }
    return { ok: true, decision: "allow", picked: labels.join(" | "), via: "option", body: { behavior: "answer", message: words(labels) } };
  }
  // #3515: an old card shows its options in the person's words
  // (oldCardAnswers): the shown label or the stored one answers it, and the
  // bot always receives the stored one, whichever way the person answers
  const stored = parseChoices(card.options, MAX_OPTIONS) ?? [];
  const storedOf = (label: string): string => {
    const at = approval.options.indexOf(label);
    return at >= 0 && stored[at] !== undefined ? stored[at]! : label;
  };
  const pick = (wanted: string): ApprovalChoice | null => {
    const found = matchChoice(approval.choices, wanted);
    if (found) return found;
    const at = stored.findIndex((label) => normalLabel(label) === normalLabel(wanted));
    return at >= 0 ? approval.choices.find((choice) => choice.label === approval.options[at]) ?? null : null;
  };
  if (!options.length) {
    if (input.decision === "deny") {
      const no = card.personOnly === true ? null : declineChoice(approval.choices); // a connected server's form: a decline stays a decline
      if (no) return { ok: true, decision: "deny", picked: storedOf(no.label), via: "decision", body: { behavior: "answer", message: words([storedOf(no.label)]) } };
      return { ok: true, decision: "deny", picked: null, via: "decision", body: { behavior: "answer", message: QUESTION_DECLINED_MESSAGE, declined: true } };
    }
    const implied = impliedChoice(approval.choices);
    if (!implied) {
      return needOption("option_required", approval.choices.length
        ? `This approval has options: choose one of ${optionList(approval.choices)} (send option with its id or its label).`
        : "This question has no options: send text with the answer.");
    }
    return { ok: true, decision: "allow", picked: storedOf(implied.label), via: "decision", body: { behavior: "answer", message: words([storedOf(implied.label)]) } };
  }
  const multi = single?.[0]?.multiSelect === true;
  if (options.length > 1 && !multi) return needOption("option_required", "This question takes one option.");
  const labels: string[] = [];
  for (const wanted of options) {
    const choice = pick(wanted);
    if (!choice) return needOption("option_unknown", `No such option: ${wanted.slice(0, 120)}. Choose one of ${optionList(approval.choices)}.`);
    labels.push(storedOf(choice.label));
  }
  return { ok: true, decision: "allow", picked: labels.join(", "), via: "option", body: { behavior: "answer", message: words(labels) } };
}

/** Where a card stands, in one word. */
export type ApprovalState = "pending" | "allowed" | "denied" | "answered" | "dismissed" | "expired" | "unavailable";

export function approvalState(card: Record<string, unknown> | null, declined = false): ApprovalState {
  if (!card) return "answered";
  const answered = str(card.answered);
  if (card.expired === true) return "expired";
  if (answered === "allow") return "allowed";
  if (answered === "deny") return "denied";
  if (answered === "unavailable") return "unavailable";
  if (answered) return declined ? "denied" : "answered";
  if (card.dismissed === true) return "dismissed";
  return "pending";
}

interface ThreadRead {
  messages: MemberMessage[];
  steps: { count: number; recent: MemberStep[] };
  approvals: MemberApproval[];
  cursor: string | null;
  /** The cursor was not in the page read: older messages may be missing. */
  gap: boolean;
}

/** One tool step as an AI client reads it; a failed step carries its own error (#3126). */
export interface MemberStep { tool: string; ok: boolean | null; error?: string }

const MEMBER_STEP_ERROR_MAX = 300;

/** A failed step's error, redacted and cut, as the chat row shows it; absent otherwise. */
function memberStep(tool: Record<string, unknown> | null, language?: string): MemberStep {
  const ok = typeof tool?.ok === "boolean" ? tool.ok : null;
  // #3515: a line the server stored, in the person's language
  const name = str(tool?.name);
  const step: MemberStep = { tool: name ? serverLineIn(language, name) : "tool", ok };
  const output = ok === false ? str(tool?.output)?.trim() : undefined;
  if (output) {
    // #3515: shortened at a sentence, never in the middle of a word
    step.error = clipReadable(serverLineIn(language, redactSecretsInText(output)), MEMBER_STEP_ERROR_MAX + 1);
  }
  return step;
}

/** The message kinds a person reads as chat. A routine run's result card
 * (#3152) is one: it lands in the bot's main conversation, so a thread read
 * shows it there. A turn's reply (replyAfter) stays the bot's own text. */
const MEMBER_TEXT_KINDS = new Set(["text", "nudge", "access", "routine.run"]);

/** #3515: a row's runStatus as the page sent it, when it is one. */
function runStatusOf(value: unknown): RunStatusNote | undefined {
  const note = objectOf(value);
  const state = note?.state === "failed" || note?.state === "partial" ? note.state : null;
  if (!state) return undefined;
  const reason = str(note!.reason);
  return reason ? { state, reason } : { state };
}

/** Reads a Sagax message page (as the person saw it) after a cursor. */
export function readThreadPage(threadId: string, raw: unknown, since: string | null, expireDays?: number, translate?: ApprovalTranslate, language?: string, timeZone?: string): ThreadRead {
  const list = Array.isArray(objectOf(raw)?.messages) ? (objectOf(raw)!.messages as unknown[]) : [];
  const all = list.map(objectOf).filter((m): m is Record<string, unknown> => Boolean(m) && typeof m!.id === "string");
  const index = since ? all.findIndex((m) => m.id === since) : -1;
  const after = since && index >= 0 ? all.slice(index + 1) : all;
  const messages: MemberMessage[] = [];
  const recent: MemberStep[] = [];
  let count = 0;
  for (const m of after) {
    const kind = str(m.kind) ?? "text";
    if (kind === "activity") {
      count += 1;
      recent.push(memberStep(objectOf(m.tool), language));
      continue;
    }
    // #3515: a routine run's line in the person's language, from its card
    const card = kind === "routine.run" && language && m.role === "bot" ? objectOf(m.routineRun) : null;
    const said = card && str(card.routineName) ? routineRunFallbackText(card as unknown as RoutineRunCardData, language, timeZone) : str(m.text);
    // #3515: a failed or partial status the row ended on is said, in the
    // person's language; a run's card already says how it ended: never twice
    const status = m.role === "bot" && kind !== "routine.run" ? runStatusOf(m.runStatus) : undefined;
    const text = status ? botTextIn(language, said ?? "", status) : said;
    if (MEMBER_TEXT_KINDS.has(kind) && text !== null) {
      messages.push({ id: m.id as string, role: readMessageRole(m.role), kind, text, at: typeof m.at === "number" ? m.at : null, sender: str(m.application) ? { name: m.application as string } : jsonLineSender(m), ...(str(m.queueId) ? { queueId: m.queueId as string } : {}) });
    }
  }
  // Pending cards are read from the whole page: a card raised before the
  // cursor may still wait.
  const approvals: MemberApproval[] = [];
  for (const m of all) {
    const card = objectOf(m.card);
    const requestId = str(card?.requestId);
    if (!card || !requestId || card.answered !== undefined || card.dismissed === true || card.expired === true) continue;
    approvals.push(describeMemberApproval(threadId, m, card, expireDays, translate));
  }
  const last = all.at(-1);
  return {
    messages,
    steps: { count, recent: recent.slice(-10) },
    approvals,
    cursor: typeof last?.id === "string" ? last.id : since,
    gap: Boolean(since) && index < 0,
  };
}

/** The bot's words after the person's message: every bot text that follows
 * it, joined, at most MEMBER_REPLY_MAX characters. */
export function replyAfter(messages: readonly MemberMessage[], userMessageId: string | null): string | null {
  const start = userMessageId ? messages.findIndex((m) => m.id === userMessageId) : -1;
  const after = start >= 0 ? messages.slice(start + 1) : userMessageId ? [] : messages;
  const texts = after.filter((m) => m.role === "bot" && m.kind === "text" && m.text.trim()).map((m) => m.text.trim());
  if (!texts.length) return null;
  const joined = texts.join("\n\n");
  // #3515: shortened at a sentence, never in the middle of a word
  return clipReadable(joined, MEMBER_REPLY_MAX + 6, "\n[...]");
}

/** One approval of a turn, as the summary reports it. */
export interface SummaryApproval {
  id: string;
  tool: string | null;
  title: string;
  /** allow or deny; `answered` for another answer (a question), else
   * `pending`, `dismissed` or `expired`. */
  decision: "allow" | "deny" | "answered" | "pending" | "dismissed" | "expired";
  /** Who answered, as the organization knows them; null when nobody did. */
  by: string | null;
  /** `ai-client` when answered from an AI client, `call` by voice. */
  via: string | null;
}

/** The structured summary of a turn an AI client reads at the end. */
export interface TurnSummary {
  text: string | null;
  toolCalls: MemberStep[];
  toolCallCount: number;
  files: string[];
  /** Summed over the turns after the person's message; null when no turn
   * reported usage yet. `costUsd` is null when the engine reports none. */
  cost: { inputTokens: number; outputTokens: number; costUsd: number | null; turns: number } | null;
  approvals: SummaryApproval[];
  threadUrl: string | null;
}

/** The summary of what followed `anchor` (the person's message) in a raw
 * Sagax message page: the reply, the tool calls (name, outcome and a failed call's error, never
 * input or other output), the files the calls wrote, the usage of the finished
 * turns and every card with its outcome and answerer. */
export function summarizeTurn(raw: unknown, anchor: string | null, threadUrl: string | null): TurnSummary {
  const list = Array.isArray(objectOf(raw)?.messages) ? (objectOf(raw)!.messages as unknown[]) : [];
  const all = list.map(objectOf).filter((m): m is Record<string, unknown> => Boolean(m) && typeof m!.id === "string");
  const start = anchor ? all.findIndex((m) => m.id === anchor) : -1;
  const after = start >= 0 ? all.slice(start + 1) : all;
  const texts: MemberMessage[] = [];
  const toolCalls: MemberStep[] = [];
  const files = new Set<string>();
  const addFiles = (value: unknown) => {
    if (!Array.isArray(value)) return;
    for (const path of value) if (typeof path === "string" && path.trim() && files.size < MEMBER_SUMMARY_LIST_MAX) files.add(path.trim());
  };
  let usage: { inputTokens: number; outputTokens: number; costUsd: number | null; turns: number } | null = null;
  const approvals: SummaryApproval[] = [];
  for (const m of after) {
    const kind = str(m.kind) ?? "text";
    if (kind === "activity") {
      const tool = objectOf(m.tool);
      const step = memberStep(tool);
      toolCalls.push(step);
      if (step.ok !== false) addFiles(tool?.files);
    } else if (kind === "digest") {
      const digest = objectOf(m.digest);
      const digestFiles = objectOf(digest?.files);
      addFiles(digestFiles?.added);
      addFiles(digestFiles?.changed);
      const used = objectOf(digest?.usage);
      if (used) {
        const input = typeof used.input === "number" ? used.input : 0;
        const output = typeof used.output === "number" ? used.output : 0;
        const cost = typeof used.costUsd === "number" ? used.costUsd : null;
        usage = usage ?? { inputTokens: 0, outputTokens: 0, costUsd: null, turns: 0 };
        usage.inputTokens += input;
        usage.outputTokens += output;
        usage.turns += 1;
        if (cost !== null) usage.costUsd = Math.round(((usage.costUsd ?? 0) + cost) * 1e6) / 1e6;
      }
    } else if ((kind === "text" || kind === "nudge" || kind === "access") && typeof m.text === "string") {
      texts.push({ id: m.id as string, role: readMessageRole(m.role), kind, text: m.text, at: null, sender: null });
    }
    const card = objectOf(m.card);
    const requestId = str(card?.requestId);
    if (card && requestId) {
      const answered = str(card.answered);
      const by = objectOf(card.answeredBy);
      approvals.push({
        id: requestId,
        tool: str(card.tool),
        title: str(card.title) ?? "",
        decision: answered === "allow" || answered === "deny" ? answered
          : answered && answered !== "unavailable" ? "answered"
          : card.expired === true || answered === "unavailable" ? "expired"
          : card.dismissed === true ? "dismissed" : "pending",
        by: by ? str(by.name) ?? (by.kind === "loopback" ? "this computer" : by.kind === "worker" ? "a local service" : null) : null,
        via: by ? str(by.via) : null,
      });
    }
  }
  return {
    text: replyAfter(texts, null),
    toolCalls: toolCalls.slice(-MEMBER_SUMMARY_LIST_MAX),
    toolCallCount: toolCalls.length,
    files: [...files],
    cost: usage,
    approvals,
    threadUrl,
  };
}

/** The person's own conversations with a bot as the app shows them (the
 * `busy` and `activity` of `GET /api/bots`, the viewer's own activity):
 * waiting on a card wins over working. */
export function ownChatStatus(view: { busy?: unknown; activity?: unknown } | undefined): ThreadStatus {
  if (view?.activity === "waiting-on-you") return "waiting";
  return view?.busy === true ? "working" : "idle";
}

/** The name of the person's own conversations in a bot's live paths. */
export const OWN_CHAT_PATH = "Sagax chat";

/** #4879: the one rule for a bot's run state over every path a person
 * reaches it by, read by the member list (`GET bots` `status` and `liveVia`)
 * and by get_agent (`live_via`) alike. `own` is the person's own
 * conversations in Sagax (`ownChatStatus`); `conversations` are each AI
 * client's conversation with the bot (send_prompt through Perspicax,
 * whatever the client), read by `status` (the member API's `threadStatus`:
 * a question card that outlived its turn still waits) and named by
 * `clientOf`. The app's own view leaves an AI client's conversation out of
 * its dots (#291); here every client reads one state, and `liveVia` names
 * the paths where a turn works or waits now, the person's own chat first.
 * Waiting wins over working. */
export function livePaths(
  own: ThreadStatus,
  conversations: readonly string[],
  status: (threadId: string) => ThreadStatus | null,
  clientOf: (threadId: string) => string | null,
): { status: ThreadStatus; liveVia: string[] } {
  let state = own;
  const liveVia = own === "idle" ? [] : [OWN_CHAT_PATH];
  for (const threadId of conversations) {
    const turn = status(threadId);
    if (turn !== "working" && turn !== "waiting") continue;
    if (turn === "waiting" || state === "idle") state = turn;
    const client = clientOf(threadId)?.trim() || AGENT_CALLER_FALLBACK;
    if (!liveVia.includes(client)) liveVia.push(client);
  }
  return { status: state, liveVia };
}

/** A listed bot's run state for the member list: archived, else `livePaths`
 * over the person's own chat and their AI client conversations. */
function liveBotState(deps: OrgMemberRouteDeps, botId: string, bot: Record<string, unknown> | undefined, person: MemberPerson, archived: boolean): {
  status: ThreadStatus | "archived"; liveVia: string[];
} {
  if (archived) return { status: "archived", liveVia: [] };
  if (!bot) return { status: "idle", liveVia: [] };
  return livePaths(ownChatStatus(bot), deps.agentConversationsOf?.(botId, person.principalId) ?? [],
    (threadId) => deps.threadStatus(threadId), (threadId) => deps.agentConversationClient?.(threadId) ?? null);
}

/** The routes, in one table. */
function memberRoutes(deps: OrgMemberRouteDeps): MemberRoute[] {
  const tools = memberRouteTools(deps);
  const routes: MemberRoute[] = [
    ...memberRoutesRead(deps, tools, () => routes),
    ...memberRoutesWrite(deps, tools),
  ];
  return routes;
}

/** A run as an AI client reads it; `detail` adds the output and the error. */
function wireRun(run: Record<string, unknown> | null | undefined, detail = false) {
  if (!run || typeof run.id !== "string") return null;
  const task = str(run.threadId) ?? str(run.executionThreadId);
  const cut = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : null);
  return {
    id: run.id,
    routineId: str(run.routineId),
    routineName: str(run.routineName),
    botId: str(run.botId),
    status: str(run.status),
    // QA 0.8.67 G7: one threadId from the moment the run is queued. It was
    // the results conversation while queued and the run's own task once
    // running (two ids for one run). It is now the conversation the run
    // reports into, queued or running; the task it works in is
    // executionThreadId once it has one.
    threadId: str(run.resultsThreadId) ?? task,
    ...(task ? { executionThreadId: task } : {}),
    startedAt: typeof run.startedAt === "number" ? run.startedAt : null,
    endedAt: typeof run.finishedAt === "number" ? run.finishedAt : null,
    ...runFacts(run),
    // 2026-11-01: completed, but not all of it went right: never a plain success.
    ...(typeof run.problems === "string" && run.problems ? { problems: readableRoutineProblems(scrubText(run.problems)).slice(0, 1_000) } : {}),
    ...(detail ? { attention: cut(run.attention, 500), error: cut(run.error, 500), output: cut(run.output, MEMBER_REPLY_MAX) } : {}),
  };
}

/** Lot S1: whether a conversation still has a queued send that will start
 * (a row left `interrupted` never will, so it never keeps it busy). */
export function queuedSendWillStart(rows: Iterable<{ threadId?: unknown; status?: unknown }>, threadId: string): boolean {
  for (const row of rows) if (row.threadId === threadId && (row.status === "pending" || row.status === "dispatching")) return true;
  return false;
}

/** Lot S1: a send's `modelSelection`, read like `update_agent_model` reads
 * one (the route then judges it); a sentence when it is malformed. */
export function memberModelSelection(raw: unknown): ModelSelection | string {
  const value = objectOf(raw);
  if (!value) return "modelSelection is { instanceId, model, effort?, auto? }.";
  const unknown = Object.keys(value).find((key) => !["instanceId", "model", "effort", "auto"].includes(key));
  if (unknown) return `Unknown field: modelSelection.${unknown}.`;
  const instanceId = typeof value.instanceId === "string" ? value.instanceId.trim() : "";
  const model = typeof value.model === "string" ? value.model.trim() : "";
  if (!instanceId || instanceId.length > 200) return "modelSelection.instanceId is an engine id.";
  if (!model || model.length > 200) return "modelSelection.model is a model id.";
  if (value.effort !== undefined && !isEffortLevel(value.effort)) return "modelSelection.effort is an effort level.";
  if (value.auto !== undefined && typeof value.auto !== "boolean") return "modelSelection.auto is true or false.";
  return { instanceId, model, ...(value.effort !== undefined ? { effort: value.effort as ModelSelection["effort"] } : {}), ...(value.auto === true ? { auto: true as const } : {}) };
}

/** Whether a conversation already runs on the model a send asks for: same
 * engine and model, the same effort when the send names one, Auto alike. */
export function sameMemberModel(asked: ModelSelection, current: ModelSelection | null): boolean {
  if (!current) return false;
  return current.instanceId === asked.instanceId && current.model === asked.model
    && (asked.effort === undefined || current.effort === asked.effort) && (asked.auto === true) === (current.auto === true);
}

/** Write a streamed answer: NDJSON, one event per line, the last one
 * `final` (or `error` when the work failed after the stream began). Stops
 * early when the client goes away. */
async function streamAnswer(res: ServerResponse, answer: StreamAnswer): Promise<void> {
  let gone = false;
  const onClose = () => {
    gone = true;
  };
  // The response's close, not the request's: a request closes as soon as its
  // body was read.
  res.on("close", onClose);
  res.writeHead(200, {
    ...answer.headers,
    "content-type": "application/x-ndjson; charset=utf-8",
    "x-sagax-member-api": "1",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
  });
  const emit = (event: StreamEvent) => {
    if (gone || res.writableEnded) return;
    res.write(`${JSON.stringify(event)}\n`);
  };
  try {
    const final = await answer.stream(emit, () => gone || res.writableEnded);
    emit({ event: "final", ...final });
  } catch (error) {
    console.error(`[org-member] stream: ${error instanceof Error ? error.message : String(error)}`);
    emit({ event: "error", code: "server_error", message: "The server could not finish this; its log has the details." });
  } finally {
    res.off("close", onClose);
    if (!res.writableEnded) res.end();
  }
}

/** The handler: true when the request was one of ours (answered). */
export function createOrgMemberRoutes(deps: OrgMemberRouteDeps): (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean> {
  const replay = new AssertionReplayCache();
  const now = deps.now ?? Date.now;
  const compiled = compileRoutes(memberRoutes(deps).map((route) => ({ method: route.method, path: route.path, min: "employee" as const, handle: () => ({ status: 500, body: null }), member: route })));
  const answer = async (req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> => {
    const path = url.pathname;
    if (path !== "/api/org/member" && !path.startsWith(ORG_MEMBER_PREFIX)) return false;
    const refuse = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) => {
      send(res, status, { code, message, reason: message, error: message, ...extra });
      return true;
    };
    const method = req.method ?? "GET";
    if (deps.identity !== "perspicax") return refuse(403, "identity_perspicax", "This server does not sign people in with Pulsatrix.");
    const header = req.headers.authorization;
    const bearer = typeof header === "string" ? /^Bearer\s+(\S+)\s*$/i.exec(header)?.[1] : undefined;
    if (!bearer) return refuse(401, "assertion_missing", "A Perspicax assertion is required.");
    const audience = deps.publicOrigin();
    if (!audience || bearer.length > MAX_TOKEN_CHARS) {
      return refuse(401, "assertion_invalid", audience ? "The assertion is too long." : "This server has no public address to check the assertion against.");
    }
    let assertion: ConsoleAssertion;
    try {
      assertion = await deps.verify(bearer, audience, deps.linkServerId());
    } catch (error) {
      return refuse(401, "assertion_invalid", (error instanceof Error ? error.message : "The assertion does not verify.").slice(0, 300));
    }
    if (!replay.admit(assertion.jti, assertion.exp * 1000, now())) return refuse(401, "assertion_replayed", "This assertion was already used.");
    const found = deps.personFor(deps.issuer, assertion.sub);
    if (!found) return refuse(403, "unknown_person", "This person is not in this server's directory yet.");
    if (!found.active) return refuse(403, "person_disabled", "This person is turned off in Perspicax or on this server.");
    const person: MemberPerson = {
      principalId: found.principalId,
      sub: assertion.sub,
      name: found.name,
      // Both must say admin: the assertion is fresh, the principal is ours.
      admin: found.admin && assertion.role === "admin",
      actor: assertion.actor,
      ...(assertion.actor === "perspicax-mcp" && assertion.clientName ? { client: assertion.clientName } : {}),
    };
    const sub = path.startsWith(ORG_MEMBER_PREFIX) ? path.slice(ORG_MEMBER_PREFIX.length) : "";
    const hits = matchRoutes(compiled, sub);
    if (!hits.length) return refuse(404, "not_found", "No such member route.");
    const hit = hits.find((candidate) => candidate.route.method === method);
    if (!hit) {
      const allowed = [...new Set(hits.map((candidate) => candidate.route.method))].join(", ");
      res.setHeader("allow", allowed);
      return refuse(405, "method_not_allowed", `Use ${allowed} here.`);
    }
    const route = (hit.route as unknown as { member: MemberRoute }).member;
    if (route.permission && !can(person.admin ? { admin: true, permissions: [] } : deps.permissions(person.principalId), route.permission)) {
      return refuse(403, "forbidden_permission", `Your profile does not include ${permissionLabel(route.permission, typeof assertion.locale === "string" ? assertion.locale : "en")}. Ask an admin to add it in Perspicax.`, { permission: route.permission });
    }
    let body: unknown = null;
    if (method === "POST" || method === "PATCH") {
      // #4632: a message with files carries them as send_prompt does (base64)
      const max = sub === "agents/send_prompt" || /^bots\/[^/]+\/messages$/.test(sub) ? AGENT_SEND_BODY_BYTES : MAX_BODY_BYTES;
      const declared = Number(req.headers["content-length"] ?? 0);
      if (Number.isFinite(declared) && declared > max) return refuse(413, "too_large", `The body is larger than ${max} bytes.`);
      body = await readSmallJson(req, max);
      if (body === undefined) return refuse(400, "bad_request", `The body is not JSON, or larger than ${max} bytes.`);
    }
    try {
      const aborted = new AbortController();
      res.on("close", () => aborted.abort());
      const reply = await route.handle({ person, params: hit.params, url, body, signal: aborted.signal });
      if ("stream" in reply) {
        await streamAnswer(res, reply);
        return true;
      }
      if ("raw" in reply) {
        await reply.raw(req, res);
        return true;
      }
      send(res, reply.status, reply.body);
    } catch (error) {
      console.error(`[org-member] ${method} ${sub}: ${error instanceof Error ? error.message : String(error)}`);
      refuse(500, "server_error", "The server could not do this; its log has the details.");
    }
    return true;
  };
  // 2026-10-20: a throw before the route's own try (the directory, the
  // permissions, the body read) fell through to the server's generic 500,
  // without the member API marker and without a log line: Perspicax then
  // reports "does not offer the member API yet" with nothing to go on.
  // Every answer under the prefix stays marked, and the throw is logged.
  return async (req, res, url) => {
    try {
      return await answer(req, res, url);
    } catch (error) {
      const route = url.pathname.slice(ORG_MEMBER_PREFIX.length).split("/")[0] ?? "";
      console.error(`[org-member] ${req.method ?? "GET"} ${route}: unhandled before the route: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) send(res, 500, { code: "server_error", message: "The server could not do this; its log has the details.", reason: "The server could not do this; its log has the details.", error: "The server could not do this; its log has the details." });
      else if (!res.writableEnded) res.end();
      return true;
    }
  };
}


function memberRouteTools(deps: OrgMemberRouteDeps) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const expireDaysFor = (person: MemberPerson): number | undefined => deps.pendingApprovalExpireDays?.(person);

  const readThread = async (person: MemberPerson, threadId: string, since: string | null, limit: number): Promise<ThreadRead | Answer> => {
    // #1940: expire due cards before the person (or list_pending_approvals) reads them.
    deps.expireDueApprovals?.(threadId);
    const reply = await deps.perform(person, { method: "GET", path: `/api/threads/${encodeURIComponent(threadId)}/messages`, query: { limit: String(limit) } });
    if (!okStatus(reply)) return passThrough(reply, "This conversation cannot be read.");
    return readThreadPage(threadId, reply.body, since, expireDaysFor(person), deps.approvalWords?.(person), deps.language?.(person), deps.timeZone?.(person));
  };
  const isRead = (value: ThreadRead | Answer): value is ThreadRead => "messages" in value;

  /** Lot C.3: the answer permission for one card. The bot's owner holds it
   * for the cards of their own bots (derived here, nothing stored); anyone
   * else needs clients.approvalsAnswer; an admin holds every key. */
  const holdsAnswerPermission = (person: MemberPerson, info: ApprovalAnswerer | null): boolean =>
    person.admin
    || Boolean(info?.ownerPrincipalId && info.ownerPrincipalId === person.principalId)
    || can(deps.permissions(person.principalId), "clients.approvalsAnswer");

  /** Whether the person may answer this card through this API, with Sagax's
   * own rule on top of the permission: a server command of a member's bot is
   * an organization admin's, any other card its bot owner's. */
  const answerCheck = (person: MemberPerson, info: ApprovalAnswerer): { canAnswer: boolean; reason: string | null; permission: string | null; whoCanApprove: WhoCanApprove } => {
    const whoCanApprove: WhoCanApprove = info.adminOnly
      ? { kind: "admin", principalId: null, name: null, sentence: "An organization admin (this command would run on the server)." }
      : { kind: "owner", principalId: info.ownerPrincipalId, name: info.ownerName, sentence: info.ownerName ? `The bot's owner, ${info.ownerName}.` : "The bot's owner." };
    if (!info.open) return { canAnswer: false, reason: "This approval is no longer open.", permission: null, whoCanApprove };
    if (!holdsAnswerPermission(person, info)) {
      return { canAnswer: false, reason: "Your profile does not include answering approvals of bots that are not yours.", permission: "clients.approvalsAnswer", whoCanApprove };
    }
    const byRule = info.adminOnly ? person.admin : !info.ownerPrincipalId || info.ownerPrincipalId === person.principalId;
    if (!byRule) return { canAnswer: false, reason: info.adminOnly ? "Only an organization admin can approve this command." : "Only the bot owner can answer this approval.", permission: null, whoCanApprove };
    return { canAnswer: true, reason: null, permission: null, whoCanApprove };
  };

  /** The raw page of a thread as the person reads it, or a refusal. */
  const rawPage = async (person: MemberPerson, threadId: string): Promise<{ raw: unknown } | Answer> => {
    const reply = await deps.perform(person, { method: "GET", path: `/api/threads/${encodeURIComponent(threadId)}/messages`, query: { limit: String(MEMBER_THREAD_LIMIT_MAX) } });
    if (!okStatus(reply)) return passThrough(reply, "This conversation cannot be read.");
    return { raw: reply.body };
  };

  /** Wait on a thread's turn: until the bot answered after `anchor`, a card
   * waits, or `wait` seconds passed. With `emit` (a streamed answer), a
   * progress event at most every MEMBER_PROGRESS_MIN_MS and at least every
   * MEMBER_HEARTBEAT_MS, and one `approval` event per open card, which ends
   * the wait. Returns the final body, with its summary. */
  const watchTurn = async (input: {
    person: MemberPerson;
    botId: string | null;
    threadId: string;
    anchor: string | null;
    /** The queue slot of a prompt that waits for the running turn: its line is
     * stored only when its own turn starts. */
    queueId?: string | null;
    wait: number;
    emit?: (event: StreamEvent) => void;
    closed?: () => boolean;
  }): Promise<Record<string, unknown>> => {
    const { person, botId, threadId, wait, emit, closed } = input;
    const startedAt = now();
    const deadline = startedAt + wait * 1000;
    let status: ThreadStatus = deps.threadStatus(threadId) ?? "idle";
    // A queued message has no id yet: its answer is whatever the bot says
    // after the person's newest line.
    // Done when the thread is idle and the bot answered after the message,
    // or idle three looks in a row (a turn that failed or said nothing); a
    // card stops the wait at once.
    let idleLooks = 0;
    let lastEmit = Number.NEGATIVE_INFINITY;
    let lastKey = "";
    const announced = new Set<string>();
    // #3220: a queued prompt is anchored by its queue slot, so its reply is
    // never the previous prompt's. Until its line is stored nothing answers it.
    const anchorOf = (read: ThreadRead) => input.anchor
      ?? (input.queueId ? read.messages.find((m) => m.queueId === input.queueId)?.id ?? `queue:${input.queueId}` : null)
      ?? read.messages.findLast((m) => m.role === "user")?.id ?? null;
    while (wait > 0 && now() < deadline) {
      if (closed?.()) break;
      status = deps.threadStatus(threadId) ?? "idle";
      if (status === "waiting") {
        if (!emit) break;
        const read = await readThread(person, threadId, null, MEMBER_THREAD_LIMIT_MAX);
        if (!isRead(read)) break;
        const fresh = read.approvals.filter((approval) => !announced.has(approval.id));
        for (const approval of fresh) {
          announced.add(approval.id);
          emit({ event: "approval", approval });
        }
        // A card waits: the client asks its person. A waiting flag with no
        // open card is a card just answered: keep watching.
        if (read.approvals.length) break;
      } else if (status === "idle") {
        idleLooks += 1;
        if (idleLooks >= 3) break;
        const read = await readThread(person, threadId, null, MEMBER_THREAD_LIMIT_MAX);
        if (!isRead(read)) break;
        if (replyAfter(read.messages, anchorOf(read)) !== null) break;
      } else {
        idleLooks = 0;
      }
      if (emit && now() - lastEmit >= MEMBER_PROGRESS_MIN_MS) {
        const read = await readThread(person, threadId, input.anchor, MEMBER_THREAD_LIMIT_MAX);
        const steps = isRead(read) ? read.steps : { count: 0, recent: [] };
        const live = deps.liveText?.(threadId) ?? null;
        const partial = live ? (live.length > MEMBER_PARTIAL_MAX ? `[...]${live.slice(-MEMBER_PARTIAL_MAX)}` : live) : null;
        const key = JSON.stringify([status, steps.count, partial]);
        if (key !== lastKey || now() - lastEmit >= MEMBER_HEARTBEAT_MS) {
          emit({ event: "progress", status, steps, partial, elapsedMs: now() - startedAt });
          lastKey = key;
          lastEmit = now();
        }
      }
      await sleep(Math.min(MEMBER_WAIT_POLL_MS, Math.max(0, deadline - now())));
    }
    status = deps.threadStatus(threadId) ?? "idle";
    const page = await rawPage(person, threadId);
    if (!("raw" in page)) return { botId, threadId, messageId: input.anchor, status, pending: true, reply: null, approvals: [], cursor: null, summary: null };
    const read = readThreadPage(threadId, page.raw, null, expireDaysFor(person), deps.approvalWords?.(person), deps.language?.(person), deps.timeZone?.(person));
    const anchor = anchorOf(read);
    const reply = status === "idle" ? replyAfter(read.messages, anchor) : null;
    // Idle after a wait is done even without words (a failed turn says why
    // in the thread); without a wait, only an answer is.
    const done = status === "idle" && (reply !== null || wait > 0);
    // A waiting flag with no open card is not waiting for anyone.
    const shownStatus = done ? "done" : status === "waiting" && !read.approvals.length ? "working" : status;
    return {
      botId,
      threadId,
      messageId: input.anchor,
      status: shownStatus,
      pending: !done,
      reply,
      approvals: read.approvals,
      // The card the turn waits on, in line: answer it with POST
      // approvals/{id} without reading the thread first.
      ...(shownStatus === "waiting" ? { approval: read.approvals[0] ?? null } : {}),
      cursor: read.cursor,
      summary: summarizeTurn(page.raw, anchor, deps.threadLink?.(threadId, botId) ?? null),
    };
  };

  /** A card in a raw page, with the message that carries it. */
  const cardIn = (raw: unknown, requestId: string): { message: Record<string, unknown>; card: Record<string, unknown> } | null => {
    const list = Array.isArray(objectOf(raw)?.messages) ? (objectOf(raw)!.messages as unknown[]) : [];
    for (const entry of list) {
      const message = objectOf(entry);
      const card = objectOf(message?.card);
      if (message && card && card.requestId === requestId) return { message, card };
    }
    return null;
  };

  /** One answer at a time per card: a second call while the first runs
   * gets the first one's outcome (dedupe by card id). */
  const answering = new Map<string, Promise<Answer>>();

  /** Answer one card, then wait until Sagax really closed it. */
  const answerCard = async (person: MemberPerson, threadId: string, requestId: string, input: AnswerInput): Promise<Answer> => {
    const page = await rawPage(person, threadId);
    if (!("raw" in page)) return page;
    deps.expireDueApprovals?.(threadId);
    const found = cardIn(page.raw, requestId);
    const approval = found ? describeMemberApproval(threadId, found.message, found.card, expireDaysFor(person), deps.approvalWords?.(person)) : null;
    // A card older than the page read: answered by decision, as before.
    const plan = approval && found ? planAnswer(approval, found.card, input)
      : input.decision ? { ok: true as const, decision: input.decision, picked: null, via: "decision" as const, body: { behavior: input.decision } }
        : { ok: false as const, status: 400, code: "decision_required", message: "Send decision allow or deny." };
    if (!plan.ok) return fail(plan.status, plan.code, plan.message, plan.extra);
    const reply = await deps.perform(person, { method: "POST", path: `/api/threads/${encodeURIComponent(threadId)}/respond`, body: { requestId, ...plan.body, ...(found && plan.body.behavior === "allow" && found.card.wholeText ? { shown: found.card.wholeText } : {}) } }); // the client was given its text whole (describeMemberApproval)
    if (!okStatus(reply)) return passThrough(reply, "This card cannot be answered.");
    // Answered means closed: Sagax said yes, now the card must say so too.
    const deadline = now() + APPROVAL_CLOSE_WAIT_MS;
    let open = deps.approvalAnswerer?.(threadId, requestId)?.open ?? false;
    while (open && now() < deadline) {
      await sleep(APPROVAL_CLOSE_POLL_MS);
      open = deps.approvalAnswerer?.(threadId, requestId)?.open ?? false;
    }
    if (open) {
      return fail(409, "not_closed", "Sagax took the answer, but this approval is still open. Answer it in the Sagax app, or read it again and send one of its options.", {
        closed: false, ...(approval ? { options: approval.choices, kind: approval.kind } : {}),
      });
    }
    deps.noteAnsweredVia?.(person, threadId, requestId);
    deps.record(person, { action: "client.approval", target: { kind: "thread", id: threadId }, after: { requestId, decision: plan.decision, answer: plan.via } });
    const after = await rawPage(person, threadId);
    const settled = "raw" in after ? cardIn(after.raw, requestId)?.card ?? null : null;
    const state = approvalState(settled, plan.decision === "deny" && plan.body.behavior === "answer");
    return answer({
      answered: state !== "unavailable",
      closed: true,
      decision: plan.decision,
      state,
      ...(plan.picked ? { option: plan.picked } : {}), ...(typeof objectOf(reply.body)?.notice === "string" ? { message: objectOf(reply.body)!.notice } : {}),
      ...(state === "unavailable" ? { message: "The approval closed, but the bot's turn had already ended: the answer did not reach it. Send it a new prompt if the work still matters." } : {}),
    });
  };

  /** Threads where a card may wait for this person: each bot's threads the
   * person sees in Sagax, and their hidden AI-client conversation with it. */
  const pendingApprovals = async (person: MemberPerson): Promise<Answer> => {
    if (deps.waitingItems) return waitingApprovals(person);
    const listed = await deps.perform(person, { method: "GET", path: "/api/bots", query: { messages: "0" } });
    if (!okStatus(listed)) return passThrough(listed, "Your bots cannot be read.");
    const threads = new Map<string, { botId: string; botName: string }>();
    for (const raw of (objectOf(listed.body)?.bots as unknown[] | undefined) ?? []) {
      const bot = objectOf(raw);
      if (!bot || typeof bot.id !== "string") continue;
      const about = { botId: bot.id, botName: str(bot.name) ?? "" };
      const ids = [str(bot.threadId), deps.hiddenThreadOf?.(bot.id, person.principalId) ?? null,
        ...(deps.agentConversationsOf?.(bot.id, person.principalId) ?? []),
        ...((bot.tasks as unknown[] | undefined) ?? []).map((task) => str(objectOf(task)?.threadId))];
      for (const id of ids) if (id && THREAD_ID.test(id) && !threads.has(id)) threads.set(id, about);
    }
    const approvals: Array<MemberApproval & { botId: string; botName: string; canAnswer: boolean; whoCanApprove: WhoCanApprove | null }> = [];
    let read = 0;
    for (const [threadId, about] of threads) {
      // A confidential thread is answered in Sagax only (#683): never listed.
      if (deps.confidential?.(threadId)) continue;
      // #1996: a proposal card (manage_routine) leaves the thread idle: still listed
      if (deps.threadStatus(threadId) !== "waiting" && deps.openProposal?.(threadId) !== true) continue;
      if (read >= PENDING_THREADS_MAX) break;
      read += 1;
      // The person's own read: a thread they cannot see stays out.
      const page = await readThread(person, threadId, null, MEMBER_THREAD_LIMIT_MAX);
      if (!isRead(page)) continue;
      for (const approval of page.approvals) {
        const info = deps.approvalAnswerer?.(threadId, approval.id) ?? null;
        const check = info ? answerCheck(person, info) : null;
        approvals.push({ ...approval, ...about, canAnswer: check?.canAnswer ?? false, whoCanApprove: check?.whoCanApprove ?? null });
      }
    }
    approvals.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id));
    return answer({ approvals, count: approvals.length });
  };

  /** #3512: the pending list read from the one source of what waits on the
   * person (Today's rows, shared/waiting-items.ts): every approval and
   * question card, every question in words and every proposal or offer card
   * of their conversations, with its text and options, oldest first. A card
   * keeps the shape it always had; a question in words and an offer read as
   * a question answered by option or text. Never a confidential one. */
  const waitingApprovals = (person: MemberPerson): Answer => {
    const entries = deps.waitingItems?.(person);
    if (!entries) return fail(503, "not_ready", "What waits on you cannot be read now. Try again in a moment.");
    const approvals: Array<MemberApproval & { botId: string; botName: string; canAnswer: boolean; whoCanApprove: WhoCanApprove | null }> = [];
    for (const { item, message } of entries) {
      if (item.confidential || deps.confidential?.(item.threadId)) continue;
      const about = { botId: item.botId, botName: item.botName };
      const extra: MemberWaitingFields = { waitingKind: item.kind, text: item.text, ageMs: item.ageMs, skippable: true };
      const shown = objectOf(message);
      const card = objectOf(shown?.card);
      if (!waitingItemId(item.id) && shown && card) {
        deps.expireDueApprovals?.(item.threadId);
        const info = deps.approvalAnswerer?.(item.threadId, item.id) ?? null;
        if (info && !info.open) continue;
        const check = info ? answerCheck(person, info) : null;
        approvals.push({ ...describeMemberApproval(item.threadId, shown, card, expireDaysFor(person), deps.approvalWords?.(person)), ...extra, ...about,
          canAnswer: check?.canAnswer ?? true, whoCanApprove: check?.whoCanApprove ?? null });
        continue;
      }
      // #3515: an old offer card stamped in English reads in the person's language
      const said = oldOfferIn(item, deps.approvalWords?.(person));
      approvals.push({ ...memberWaitingApproval(said), ...extra, text: said.text, ...about, canAnswer: true, whoCanApprove: null });
    }
    approvals.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id));
    return answer({ approvals, count: approvals.length });
  };

  /** #3512: answer or skip a question in words or an offer from an AI
   * client, as the person: their words go to the thread the bot asked in
   * (the app's own route), an offer takes its yes or its no, and a skip
   * closes it without an answer. */
  const answerWaiting = async (person: MemberPerson, threadId: string, id: string, input: AnswerInput & { skip?: boolean }): Promise<Answer> => {
    const entries = deps.waitingItems?.(person);
    if (!entries) return fail(503, "not_ready", "What waits on you cannot be read now. Try again in a moment.");
    const item = entries.find((entry) => entry.item.id === id && entry.item.threadId === threadId)?.item;
    if (!item || item.confidential) return fail(404, "not_found", "Nothing waits on you under this id in this conversation: it was answered, skipped or expired.");
    const choices = choicesOf(item.options);
    const done = (decision: "allow" | "deny" | null, state: string, how: string, picked?: string) => {
      deps.record(person, { action: "client.approval", target: { kind: "thread", id: threadId }, after: { requestId: id, decision: decision ?? "skip", answer: how } });
      return answer({ answered: state !== "skipped", closed: true, decision, state, ...(picked ? { option: picked } : {}) });
    };
    const options = Array.isArray(input.option) ? input.option : input.option !== undefined ? [input.option] : [];
    if (options.length > 1) return fail(400, "bad_request", "This item takes one option.");
    // #3515: an old offer's option in the person's words answers it as its stored label does
    const shownOptions = oldOfferIn(item, deps.approvalWords?.(person)).options;
    const shownAt = options.length ? shownOptions.findIndex((label) => normalLabel(label) === normalLabel(options[0]!)) : -1;
    const picked = options.length ? matchChoice(choices, options[0]!) ?? (shownAt >= 0 ? choices[shownAt] ?? null : null) : null;
    if (options.length && !picked) return fail(409, "option_unknown", `No such option. Its options: ${optionList(choices) || "none"}.`, { options: choices, freeText: item.freeText });
    if (item.kind === "proposal" && item.proactiveId) {
      if (input.text !== undefined) return fail(400, "bad_request", "An offer takes one of its options, or decision allow or deny.");
      const accept = picked ? picked === choices[0] : input.decision === "allow" ? true : input.decision === "deny" ? false : null;
      const body = input.skip ? { skip: true } : accept === null ? null : { accept };
      if (!body) return fail(409, "option_required", `Choose one of ${optionList(choices)}, or skip it.`, { options: choices, freeText: false });
      const reply = await deps.perform(person, { method: "POST", path: `/api/bots/${encodeURIComponent(item.botId)}/proactive/${encodeURIComponent(item.proactiveId)}`, body });
      if (!okStatus(reply)) return passThrough(reply, "This offer cannot be answered.");
      if (input.skip) return done(null, "skipped", "skip");
      return done(accept ? "allow" : "deny", accept ? "allowed" : "denied", picked ? "option" : "decision", picked?.label ?? choices[accept ? 0 : 1]?.label);
    }
    const where = { botId: item.botId, threadId: item.threadId, messageId: item.messageId ?? id.slice(REQUEST_ID_PREFIX.length) };
    if (input.skip || (input.decision === "deny" && !picked && input.text === undefined)) {
      if (!deps.settleRequest?.(person, where, "skipped")) return fail(409, "not_closed", "This item could not be skipped. Read the list again.");
      return done(null, "skipped", "skip");
    }
    const words = input.text?.trim() || picked?.label || "";
    if (!words) return fail(409, "text_required", choices.length ? `Send text with the person's own words, or option, one of ${optionList(choices)}.` : "Send text with the person's own words.", { options: choices, freeText: true });
    const reply = await deps.perform(person, { method: "POST", path: `/api/bots/${encodeURIComponent(item.workBotId ?? item.botId)}/messages`, body: { text: words, threadId: item.workThreadId ?? item.threadId, sendId: CARD_REPLY_PREFIX + crypto.randomUUID(), typed: false, pressedOn: { threadId: where.threadId, messageId: where.messageId } } });
    if (!okStatus(reply)) return passThrough(reply, "The answer could not be sent.");
    // #4234: a routine run's form is drawn answered with the person's words
    deps.settleRequest?.(person, item.kind === "form" ? { ...where, answer: words } : where, "answered");
    return done("allow", "answered", picked ? "option" : "text", picked?.label);
  };

  /** An agent tool that stopped on a card (send_prompt, await_turn): the
   * card in line, so the client answers it without reading the thread. */
  const withApproval = async (person: MemberPerson, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const threadId = str(body.thread_id);
    if (body.status !== "waiting_for_approval" || !threadId || !THREAD_ID.test(threadId) || deps.confidential?.(threadId)) return body;
    const page = await readThread(person, threadId, null, MEMBER_THREAD_LIMIT_MAX);
    // #2922: when the agent API scoped the cards to this turn, the thread's
    // older cards (a proposal or question an earlier turn left open) are not
    // the ones this turn waits on
    const scoped = Array.isArray(body.approvals)
      ? new Set((body.approvals as unknown[]).map(objectOf).filter((row) => str(row?.threadId) === threadId).map((row) => str(row?.id)))
      : null;
    const own: MemberApproval[] = (isRead(page) ? page.approvals : []).filter((row) => !scoped || scoped.has(row.id));
    // #2922: the agent API already found the cards of this turn, those down
    // the handoff included (each with its own threadId): kept when this
    // person may answer them, never from a confidential thread.
    const carried = (Array.isArray(body.approvals) ? body.approvals : []).map(objectOf).filter((row): row is Record<string, unknown> => {
      const rowThread = str(row?.threadId);
      const id = str(row?.id);
      if (!row || !rowThread || !id || !THREAD_ID.test(rowThread) || deps.confidential?.(rowThread)) return false;
      if (rowThread === threadId) return false;
      const info = deps.approvalAnswerer?.(rowThread, id) ?? null;
      return Boolean(info?.open) && holdsAnswerPermission(person, info);
    }) as unknown as MemberApproval[];
    if (!isRead(page) && !carried.length) return body;
    // newest first: the card the turn raised last is the one it waits on
    const approvals = [...own, ...carried].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    const approval = approvals[0] ?? null;
    const at = approval?.threadId ?? threadId;
    return {
      ...body,
      approval,
      approvals,
      ...(approval ? {
        next: approval.answerWith === "option"
          ? `Ask the person, then call sagax_approve with thread_id ${at}, approval_id ${approval.id} and option (one of approval.choices, by id or label); then call await_turn again with this handle.`
          : `Ask the person, then call sagax_approve with thread_id ${at}, approval_id ${approval.id} and decision allow or deny; then call await_turn again with this handle.`,
      } : {}),
    };
  };

  /** The catalogue entry only when this person owns the bot. A shared bot,
   * a published bot, and another person's bot (an admin's view included)
   * are 404 before any file is read. */
  const ownedBot = async (person: MemberPerson, botId: string): Promise<Answer | { id: string }> => {
    const catalogue = await deps.perform(person, { method: "GET", path: "/api/bot-catalog" });
    if (!okStatus(catalogue)) return passThrough(catalogue, "Your bots cannot be read.");
    const entries = ((objectOf(catalogue.body)?.entries as unknown[] | undefined) ?? []).map(objectOf);
    const entry = entries.find((candidate) => candidate?.id === botId);
    const ownerId = str(objectOf(entry?.owner)?.principalId);
    if (!entry || str(entry.source) !== "mine" || ownerId !== person.principalId) return fail(404, "not_found", "No such bot.");
    return { id: botId };
  };

  const ownRoutineRows = async (person: MemberPerson): Promise<Answer | { routines: Record<string, unknown>[]; runs: Record<string, unknown>[] }> => {
    const reply = await deps.perform(person, { method: "GET", path: "/api/routines" });
    if (!okStatus(reply)) return passThrough(reply, "Routines cannot be read.");
    const body = objectOf(reply.body) ?? {};
    const routines = ((body.routines as unknown[] | undefined) ?? []).map(objectOf).filter((row): row is Record<string, unknown> => {
      if (!row || row.redacted === true) return false;
      return str(objectOf(row.owner)?.id) === person.principalId;
    });
    const ownedIds = new Set(routines.map((row) => row.id).filter((id): id is string => typeof id === "string"));
    const runs = ((body.runs as unknown[] | undefined) ?? []).map(objectOf).filter((row): row is Record<string, unknown> => {
      if (!row || row.redacted === true) return false;
      const routineId = str(row.routineId);
      return routineId !== null && ownedIds.has(routineId);
    });
    return { routines, runs };
  };
  return {
    readThread, isRead, holdsAnswerPermission, answerCheck, rawPage, watchTurn, cardIn,
    answering, answerCard, pendingApprovals, answerWaiting, withApproval, ownedBot, ownRoutineRows,
  };
}

type MemberRouteTools = ReturnType<typeof memberRouteTools>;

function memberRoutesRead(deps: OrgMemberRouteDeps, tools: MemberRouteTools, allRoutes: () => MemberRoute[]): MemberRoute[] {
  const { readThread, isRead, watchTurn, ownRoutineRows } = tools;
  // read at each call, like the rest of deps
  const now = () => (deps.now ?? Date.now)();
  const sleep = (ms: number) => (deps.sleep ? deps.sleep(ms) : new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // Lot S1: the sends of one conversation, one at a time, in arrival order.
  const sending = new Map<string, Promise<unknown>>();
  const inOrder = <T>(threadId: string | undefined, work: () => Promise<T>): Promise<T> => {
    if (!threadId) return work();
    const before = sending.get(threadId) ?? Promise.resolve();
    const mine = before.then(work, work);
    const settled = mine.then(() => undefined, () => undefined);
    sending.set(threadId, settled);
    void settled.then(() => {
      if (sending.get(threadId) === settled) sending.delete(threadId);
    });
    return mine;
  };
  return [
    {
      method: "GET", path: "capabilities",
      async handle() {
        return answer({ api: ORG_MEMBER_API_VERSION, version: deps.version?.() ?? "unknown", routes: allRoutes().flatMap((route) => [`${route.method} ${route.path}`, ...(route.features?.() ?? []).map((feature) => `${route.method} ${route.path}:${feature}`)]).sort() });
      },
    },
    {
      method: "GET", path: "bots", permission: "clients.botsRead",
      async handle({ person }) {
        const [listed, catalogue] = await Promise.all([
          deps.perform(person, { method: "GET", path: "/api/bots", query: { messages: "0" } }),
          deps.perform(person, { method: "GET", path: "/api/bot-catalog" }),
        ]);
        if (!okStatus(listed)) return passThrough(listed, "Your bots cannot be read.");
        const usable = new Map<string, Record<string, unknown>>();
        for (const raw of (objectOf(listed.body)?.bots as unknown[] | undefined) ?? []) {
          const bot = objectOf(raw);
          if (bot && typeof bot.id === "string") usable.set(bot.id, bot);
        }
        const entries = okStatus(catalogue) ? ((objectOf(catalogue.body)?.entries as unknown[] | undefined) ?? []).map(objectOf).filter((e): e is Record<string, unknown> => Boolean(e) && typeof e!.id === "string") : [];
        const seen = new Set<string>();
        const bots = entries.map((entry) => {
          const id = entry.id as string;
          seen.add(id);
          const bot = usable.get(id);
          const owner = objectOf(entry.owner);
          const ownerId = str(owner?.principalId) ?? "";
          return {
            id,
            name: str(entry.name) ?? str(bot?.name) ?? "",
            title: str(entry.title) ?? "",
            description: str(entry.description) ?? "",
            source: str(entry.source) ?? "shared",
            owner: { principalId: ownerId, sub: ownerId === person.principalId ? person.sub : null, name: str(owner?.name) ?? "" },
            ...liveBotState(deps, id, bot, person, entry.archived === true),
            canMessage: Boolean(bot) && entry.archived !== true,
            threadId: str(bot?.threadId),
          };
        });
        // A bot the person reaches that the catalogue does not list (a solo
        // server's own bots, a section bot): shared with them.
        for (const [id, bot] of usable) {
          if (seen.has(id)) continue;
          bots.push({ id, name: str(bot.name) ?? "", title: str(bot.title) ?? "", description: str(bot.description) ?? "", source: "shared",
            owner: { principalId: "", sub: null, name: "" }, ...liveBotState(deps, id, bot, person, false), canMessage: true, threadId: str(bot.threadId) });
        }
        bots.sort((a, b) => a.name.toLocaleLowerCase().localeCompare(b.name.toLocaleLowerCase()) || a.id.localeCompare(b.id));
        return answer({ bots });
      },
    },
    {
      method: "POST", path: "bots/{id}/messages", permission: "clients.botsMessage",
      // #4632: `files`, on send_prompt's path, where the server stages them;
      // `toolScope`, a fresh conversation's tools narrowed before it runs
      features: () => [...(deps.stageSendFiles ? ["files"] : []), ...(deps.narrowThreadTools ? ["toolScope"] : [])],
      async handle({ person, params, body }) {
        const input = objectOf(body);
        if (!input) return fail(400, "bad_request", "Send { \"text\": \"...\" }.");
        const extra = Object.keys(input).filter((key) => !["text", "threadId", "newThread", "wait", "sendId", "stream", "hidden", "modelSelection", "files", "toolScope"].includes(key));
        if (extra.length) return fail(400, "bad_request", `Unknown field: ${extra[0]}.`);
        const text = typeof input.text === "string" ? input.text.trim() : "";
        if (!text || text.length > MEMBER_TEXT_MAX) return fail(400, "bad_request", `text is 1 to ${MEMBER_TEXT_MAX} characters.`);
        if (input.threadId !== undefined && (typeof input.threadId !== "string" || !THREAD_ID.test(input.threadId))) return fail(400, "bad_request", "threadId is a thread id.");
        if (input.newThread !== undefined && typeof input.newThread !== "boolean") return fail(400, "bad_request", "newThread is true or false.");
        if (input.newThread === true && input.threadId !== undefined) return fail(400, "bad_request", "Send threadId or newThread, not both.");
        const wait = input.wait === undefined ? 0 : input.wait;
        if (typeof wait !== "number" || !Number.isFinite(wait) || wait < 0 || wait > MEMBER_WAIT_MAX_SECONDS) return fail(400, "bad_request", `wait is 0 to ${MEMBER_WAIT_MAX_SECONDS} seconds.`);
        if (input.sendId !== undefined && (typeof input.sendId !== "string" || !SEND_ID_PATTERN.test(input.sendId))) return fail(400, "bad_request", "sendId is 16 to 80 letters, digits, _ or -.");
        if (input.stream !== undefined && typeof input.stream !== "boolean") return fail(400, "bad_request", "stream is true or false.");
        if (input.hidden !== undefined && typeof input.hidden !== "boolean") return fail(400, "bad_request", "hidden is true or false.");
        const model = input.modelSelection === undefined ? null : memberModelSelection(input.modelSelection);
        if (typeof model === "string") return fail(400, "bad_request", model);
        // #4632: files, read by send_prompt's own parser (same shape, count and size)
        const files = input.files === undefined ? [] : parseSendFiles(input.files);
        if (isRefusal(files)) return fail(files.status, files.code, files.message, files.extra?.details ? { details: files.extra.details } : {});
        if (files.length && !deps.stageSendFiles) return fail(501, "not_supported", "This server does not take files with a message.");
        // `toolScope` narrows the conversation this send opens, before its
        // first turn, on the server: the engine is never offered what it
        // leaves out (a host product's read-only helper). Never a widening,
        // never an existing conversation.
        const toolScope = input.toolScope === undefined ? undefined : parseToolScope(input.toolScope);
        if (toolScope && !toolScope.ok) return fail(400, "bad_request", "toolScope is { allow?: [...], deny?: [...] } of native:<tool> and mcp:<server>:<tool> selectors.");
        if (toolScope && input.newThread !== true) return fail(400, "bad_request", "toolScope narrows the conversation this send opens: pass newThread true.");
        if (toolScope && !deps.narrowThreadTools) return fail(501, "not_supported", "This server does not narrow a conversation's tools.");
        const botId = params.id!;
        const surface = deps.surfaceBot?.(botId) === true;
        let threadId = input.threadId as string | undefined;
        if (threadId && deps.confidential?.(threadId)) return fail(404, "not_found", "No such conversation.");
        // 2026-10-29: an AI client is another agent talking to the bot, not
        // the person typing: it works in its own conversation with the bot
        // (shared/agent-conversation.ts), drawn like a bot-to-bot one and
        // silent for the person. A named threadId is honored as given. The
        // Perspicax console is the person typing, so it keeps their chat.
        // Lot S1: the console asks for a hidden conversation with
        // `hidden: true` (a host product's chat), and a surface bot only
        // ever works in hidden ones.
        const hidden = person.actor !== "console" || input.hidden === true || surface;
        const sendKey = input.newThread === true && input.sendId ? `${person.principalId.trim().toLowerCase()}|${botId}|${input.sendId as string}` : null;
        if (sendKey && !threadId) threadId = deps.newThreadReceipt?.get(sendKey) ?? undefined;
        const opening = !threadId;
        if (!threadId && hidden && deps.agentConversation) {
          threadId = deps.agentConversation(botId, person, input.newThread === true) ?? undefined;
          if (!threadId) return fail(502, "not_started", "A conversation with this bot could not be opened.");
        }
        if (!threadId && hidden && input.newThread !== true) threadId = deps.hiddenThreadOf?.(botId, person.principalId) ?? undefined;
        // Lot S1: a model for this send needs its conversation first (the
        // model is the conversation's own, so two conversations never mix)
        if (model && !threadId && input.newThread !== true) threadId = deps.hiddenThreadOf?.(botId, person.principalId) ?? undefined;
        if ((opening && input.newThread === true && !(hidden && deps.agentConversation)) || (hidden && !threadId) || (model && !threadId)) {
          const created = await deps.perform(person, { method: "POST", path: `/api/bots/${encodeURIComponent(botId)}/tasks`, body: { confidential: false } });
          if (!okStatus(created)) return passThrough(created, "A new conversation could not be started.");
          threadId = str(objectOf(objectOf(created.body)?.task)?.threadId) ?? undefined;
          if (!threadId) return fail(502, "server_error", "The new conversation has no id.");
        }
        // Lot S1: opened before anything is sent, and kept durably: a retry
        // with this sendId, after a restart too, lands in it, and the
        // message route's own sendId check never runs the work twice
        if (sendKey && opening && threadId) deps.newThreadReceipt?.put(sendKey, threadId);
        // narrowed before anything is sent, again on a retry (it only narrows)
        if (toolScope?.ok && toolScope.scope && (!threadId || !deps.narrowThreadTools!(botId, threadId, toolScope.scope))) {
          return fail(502, "not_started", "The conversation's tools could not be narrowed: nothing was sent.");
        }
        // Lot S1: the member API's sends of one conversation go one at a
        // time, in order (any bot). A send that changes the conversation's
        // model (set the way the app's model picker sets it, same checks as
        // update_agent_model; left alone when unchanged, so the engine keeps
        // its session) first waits, within its own `wait`, for the turns
        // before it, running or queued, to finish on their own model: two
        // models never cross in one conversation.
        const posted = await inOrder(threadId, async (): Promise<{ refused: Answer } | { sent: MemberReply; staged: string[] }> => {
          if (model && threadId && !sameMemberModel(model, deps.threadModel?.(botId, threadId) ?? null)) {
            const until = now() + wait * 1000;
            for (;;) {
              const state = deps.threadStatus(threadId);
              if (state === "waiting") return { refused: fail(409, "card_waiting", "A card waits in this conversation: answer it, then send this again.") };
              if (state !== "working" && !deps.threadQueued?.(threadId)) break;
              if (now() >= until) return { refused: fail(409, "conversation_busy", "This conversation is still working on another model. Send this again once it is done, or with a longer wait.") };
              await sleep(MEMBER_WAIT_POLL_MS);
            }
            const switched = await deps.perform(person, { method: "PATCH", path: `/api/bots/${encodeURIComponent(botId)}/tasks/${encodeURIComponent(threadId)}`, body: { modelSelection: model } });
            if (!okStatus(switched)) return { refused: passThrough(switched, "This model cannot be used for this conversation.") };
          }
          // #4632: the files go to the bot's workspace inbox as send_prompt
          // puts them, named in the line. A retry of a send already in this
          // conversation (same sendId) reuses its line and stages nothing.
          let line = text;
          let staged: string[] = [];
          if (files.length) {
            const before = threadId && input.sendId ? deps.sentText?.(botId, threadId, input.sendId as string) ?? null : null;
            if (before !== null) {
              if (before === text || before.startsWith(`${text}\n\n[`)) line = before;
            } else {
              const put = await deps.stageSendFiles!(person, botId, text, files);
              if ("code" in put) return { refused: fail(put.status, put.code, put.message) };
              line = put.text;
              staged = put.staged;
            }
          }
          const reply = await deps.perform(person, {
            method: "POST",
            path: `/api/bots/${encodeURIComponent(botId)}/messages`,
            // #3220: an AI client's prompt keeps its own turn and reply (queued
            // behind a running turn, never steered into it or merged with
            // another queued prompt); the console is the person typing.
            body: { text: line, ...(threadId ? { threadId } : {}), ...(input.sendId ? { sendId: input.sendId } : {}), ...(hidden ? { busyMode: "after", aiClient: true } : {}) },
          });
          // a refused send leaves no file behind
          if (!okStatus(reply) && staged.length) deps.removeStagedFiles?.(botId, staged);
          return { sent: reply, staged };
        });
        if ("refused" in posted) return posted.refused;
        const sent = posted.sent;
        if (!okStatus(sent)) return passThrough(sent, "The message could not be sent.");
        const receipt = objectOf(sent.body) ?? {};
        const finalThread = str(receipt.threadId) ?? threadId ?? null;
        const messageId = str(objectOf(receipt.message)?.id);
        const queueId = messageId ? null : str(receipt.queueId);
        const recordIn = finalThread ?? threadId;
        if (posted.staged.length && recordIn) deps.recordStagedFiles?.(botId, recordIn, posted.staged);
        if (hidden && finalThread && messageId) deps.markAiClientLine?.(finalThread, messageId);
        deps.record(person, { action: "client.message", target: { kind: "bot", id: botId }, after: { threadId: finalThread, waited: wait > 0, ...(input.newThread ? { newThread: true } : {}), ...(hidden && !input.threadId ? { hidden: true } : {}), ...(model ? { model: model.model } : {}), ...(surface ? { surface: true } : {}), ...(files.length ? { files: files.length } : {}) } });
        if (!finalThread) return answer({ botId, threadId: null, messageId, status: "working", pending: true, reply: null, approvals: [], cursor: null, summary: null });
        if (input.stream === true) {
          return {
            // Lot S1: the conversation id with the status line, before any event
            headers: { "x-sagax-thread-id": finalThread },
            stream: async (emit, closed) => {
              emit({ event: "started", botId, threadId: finalThread, messageId });
              return watchTurn({ person, botId, threadId: finalThread, anchor: messageId, queueId, wait, emit, closed });
            },
          };
        }
        return answer(await watchTurn({ person, botId, threadId: finalThread, anchor: messageId, queueId, wait }));
      },
    },
    {
      method: "GET", path: "threads/{id}/stream", permission: "clients.botsRead",
      async handle({ person, params, url }) {
        const anchor = url.searchParams.get("anchor") || null;
        if (anchor !== null && !THREAD_ID.test(anchor)) return fail(400, "bad_request", "anchor is a message id.");
        const rawWait = url.searchParams.get("wait");
        const wait = rawWait === null || rawWait === "" ? 30 : /^\d{1,3}$/.test(rawWait) ? Number(rawWait) : Number.NaN;
        if (!Number.isInteger(wait) || wait < 1 || wait > MEMBER_WAIT_MAX_SECONDS) return fail(400, "bad_request", `wait is 1 to ${MEMBER_WAIT_MAX_SECONDS} seconds.`);
        const threadId = params.id!;
        if (deps.confidential?.(threadId)) return fail(404, "not_found", "No such conversation.");
        // Read once before streaming: a thread the person cannot read is
        // refused with Sagax's own answer, as JSON.
        const first = await readThread(person, threadId, anchor, MEMBER_THREAD_LIMIT_MAX);
        if (!isRead(first)) return first;
        return {
          stream: async (emit, closed) => {
            emit({ event: "started", botId: deps.botOfThread?.(threadId) ?? null, threadId, messageId: anchor });
            return watchTurn({ person, botId: deps.botOfThread?.(threadId) ?? null, threadId, anchor, wait, emit, closed });
          },
        };
      },
    },
    {
      method: "GET", path: "threads/{id}", permission: "clients.botsRead",
      async handle({ person, params, url }) {
        const since = url.searchParams.get("since") || null;
        if (since !== null && !THREAD_ID.test(since)) return fail(400, "bad_request", "since is a message id.");
        const rawLimit = url.searchParams.get("limit");
        const limit = rawLimit === null || rawLimit === "" ? MEMBER_THREAD_LIMIT_DEFAULT : /^\d{1,4}$/.test(rawLimit) ? Number(rawLimit) : Number.NaN;
        if (!Number.isInteger(limit) || limit < 1 || limit > MEMBER_THREAD_LIMIT_MAX) return fail(400, "bad_request", `limit is 1 to ${MEMBER_THREAD_LIMIT_MAX}.`);
        const threadId = params.id!;
        if (deps.confidential?.(threadId)) return fail(404, "not_found", "No such conversation.");
        // Read a full page so the cursor is found, then cut to the limit.
        const read = await readThread(person, threadId, since, MEMBER_THREAD_LIMIT_MAX);
        if (!isRead(read)) return read;
        const messages = read.messages.slice(-limit);
        return answer({
          threadId,
          status: deps.threadStatus(threadId) ?? "idle",
          messages,
          steps: read.steps,
          approvals: read.approvals,
          cursor: read.cursor,
          ...(read.gap ? { gap: true } : {}),
        });
      },
    },
    {
      method: "GET", path: "routines", permission: "clients.routinesRead",
      async handle({ person }) {
        const rows = await ownRoutineRows(person);
        if ("status" in rows) return rows;
        const reader = readerKey(person);
        for (const row of rows.routines) if (typeof row.id === "string") deps.versionReads?.note(reader, { kind: "routine", id: row.id }, routineVersion(row));
        return answer({ routines: rows.routines.map((row) => projectRoutine(row, rows.runs, false)) });
      },
    },
    {
      method: "GET", path: "routines/{id}", permission: "clients.routinesRead",
      async handle({ person, params }) {
        const rows = await ownRoutineRows(person);
        if ("status" in rows) return rows;
        const found = rows.routines.find((row) => row.id === params.id);
        if (!found) return fail(404, "not_found", "No such routine.");
        deps.versionReads?.note(readerKey(person), { kind: "routine", id: params.id! }, routineVersion(found));
        return answer({ routine: projectRoutine(found, rows.runs, true) });
      },
    },
  ];
}

function memberRoutesWrite(deps: OrgMemberRouteDeps, tools: MemberRouteTools): MemberRoute[] {
  const {
    readThread, isRead, holdsAnswerPermission, answerCheck, rawPage, cardIn, answering,
    answerCard, pendingApprovals, answerWaiting, withApproval, ownedBot, ownRoutineRows,
  } = tools;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  return [
    {
      // 2026-11-01 (#1891): the person manages their own routine as themselves
      // (same as the Automations editor). Bot Ask/Auto still gates propose_*;
      // this path is the person's own write, never a bot proposal.
      method: "PATCH", path: "routines/{id}", permission: "clients.routinesWrite",
      async handle({ person, params, body }) {
        const input = objectOf(body);
        if (!input) return fail(400, "bad_request", "Send { \"enabled\", \"name\", \"instructions\" and/or \"schedule\" }.");
        const expected = expectedVersionArg(input);
        if (expected && typeof expected === "object") return fail(400, "bad_request", expected.error);
        const extra = Object.keys(input).filter((key) => key !== "expected_version" && !(MEMBER_ROUTINE_PATCH_FIELDS as readonly string[]).includes(key));
        if (extra.length) return fail(400, "bad_request", `Unknown field: ${extra[0]}.`);
        const patch: Record<string, unknown> = {};
        const fields: string[] = [];
        if (Object.hasOwn(input, "enabled")) {
          if (typeof input.enabled !== "boolean") return fail(400, "bad_request", "enabled is true or false.");
          patch.enabled = input.enabled;
          fields.push("enabled");
        }
        if (Object.hasOwn(input, "name")) {
          if (typeof input.name !== "string") return fail(400, "bad_request", "name is a string.");
          const name = input.name.trim();
          if (!name || name.length > MEMBER_ROUTINE_NAME_MAX) {
            return fail(400, "bad_request", `name is 1 to ${MEMBER_ROUTINE_NAME_MAX} characters.`);
          }
          patch.name = name;
          fields.push("name");
        }
        if (Object.hasOwn(input, "instructions")) {
          if (typeof input.instructions !== "string") return fail(400, "bad_request", "instructions is a string.");
          const instructions = input.instructions.trim();
          if (!instructions || instructions.length > MEMBER_ROUTINE_INSTRUCTIONS_MAX) {
            return fail(400, "bad_request", `instructions is 1 to ${MEMBER_ROUTINE_INSTRUCTIONS_MAX} characters.`);
          }
          // Sagax PATCH uses prompt; the member wire keeps instructions.
          patch.prompt = instructions;
          fields.push("instructions");
        }
        if (Object.hasOwn(input, "schedule")) {
          if (!input.schedule || typeof input.schedule !== "object" || Array.isArray(input.schedule)) {
            return fail(400, "bad_request", "schedule is an object (cron, daily/weekly, or interval, with a time zone when needed).");
          }
          const schedule = input.schedule as Record<string, unknown>;
          const type = str(schedule.type);
          if (type !== "cron" && type !== "daily" && type !== "interval" && type !== "once" && type !== "webhook" && type !== "event") {
            return fail(400, "bad_request", "schedule.type is cron, daily, interval, once, webhook or event.");
          }
          patch.schedule = schedule;
          fields.push("schedule");
        }
        if (!fields.length) return fail(400, "bad_request", "Send at least one of enabled, name, instructions, schedule.");

        // #4939: one write at a time per routine, on the queue the agent API
        // shares, so the version check and the write are never split.
        const target = { kind: "routine" as const, id: params.id! };
        return writeQueue.run(target, async () => {
          const rows = await ownRoutineRows(person);
          if ("status" in rows) return rows;
          const owned = rows.routines.find((row) => row.id === params.id);
          if (!owned) return fail(404, "not_found", "No such routine.");
          // #4939: a stale copy is refused; an AI client without
          // expected_version must have read this version first.
          const reader = readerKey(person);
          const verdict = checkWriteVersion({
            current: routineVersion(owned), expected,
            readFirst: mustReadFirst(person.actor) && deps.versionReads !== undefined,
            read: deps.versionReads?.read(reader, target),
          });
          if (!verdict.ok) {
            const words = versionConflictWords(target, verdict.reason);
            return fail(409, "version_conflict", words.message, { current_version: verdict.current, conflict: verdict.reason, hint: words.hint });
          }

          // A mask read in the instructions takes back its secret; the text
          // read and sent unchanged leaves the stored instructions alone (#4971).
          if (typeof patch.prompt === "string" && typeof owned.prompt === "string") {
            const restored = restoredInstructions(owned.prompt, patch.prompt);
            if (restored === null) delete patch.prompt;
            else patch.prompt = restored;
          }
          if (!Object.keys(patch).length) return answer({ routine: projectRoutine(owned, rows.runs, true) });
          const reply = await deps.perform(person, {
            method: "PATCH",
            path: `/api/routines/${encodeURIComponent(params.id!)}`,
            body: patch,
          });
          if (!okStatus(reply)) return passThrough(reply, "The routine could not be updated.");
          const updated = objectOf(objectOf(reply.body)?.routine) ?? objectOf(reply.body);
          deps.record(person, {
            action: "client.routine_update",
            target: { kind: "routine", id: params.id!, ...(typeof owned.name === "string" ? { name: scrubText(owned.name).slice(0, 80) } : {}) },
            after: { fields },
          });
          // Prefer the live Sagax row; fall back to the owned list row with the
          // patch applied so the answer still matches projectRoutine.
          const row = updated && typeof updated.id === "string"
            ? { ...owned, ...updated, ...(typeof updated.prompt === "string" ? { prompt: updated.prompt } : {}), ...(Object.hasOwn(patch, "prompt") ? { prompt: patch.prompt } : {}) }
            : { ...owned, ...patch, ...(Object.hasOwn(patch, "prompt") ? { prompt: patch.prompt } : {}) };
          deps.versionReads?.wrote(reader, target, routineVersion(row as Record<string, unknown>));
          return answer({ routine: projectRoutine(row, rows.runs, true), ...(typeof objectOf(reply.body)?.notice === "string" ? { message: objectOf(reply.body)!.notice } : {}) });
        });
      },
    },
    {
      method: "POST", path: "routines/{id}/run", permission: "clients.routinesRun",
      async handle({ person, params }) {
        const reply = await deps.perform(person, { method: "POST", path: `/api/routines/${encodeURIComponent(params.id!)}/run`, body: {} });
        if (!okStatus(reply)) return passThrough(reply, "The routine could not be run.");
        const body = objectOf(reply.body);
        const run = wireRun(objectOf(body?.run), true);
        deps.record(person, { action: "client.routine_run", target: { kind: "routine", id: params.id! }, after: { runId: run?.id ?? null } });
        // 2026-11-01: the start's receipt (what started, where it stands in
        // its bot's queue and why, where to follow it), passed on as said.
        const standing = objectOf(body?.standing);
        const message = str(body?.message);
        return answer({ run, ...(standing ? { standing: scrubValue(standing) } : {}), ...(message ? { message: scrubText(message).slice(0, 1_000) } : {}) }, 201);
      },
    },
    {
      method: "GET", path: "routines/runs/{id}", permission: "clients.routinesRun",
      async handle({ person, params }) {
        const reply = await deps.perform(person, { method: "GET", path: "/api/routines" });
        if (!okStatus(reply)) return passThrough(reply, "Routines cannot be read.");
        const runs = (objectOf(reply.body)?.runs as unknown[] | undefined) ?? [];
        const found = runs.map(objectOf).find((run) => run?.id === params.id);
        if (!found) return fail(404, "not_found", "No such run.");
        return answer({ run: wireRun(found, true) });
      },
    },
    {
      method: "GET", path: "bots/{id}/rules", permission: "clients.botsRead",
      async handle({ person, params }) {
        const owned = await ownedBot(person, params.id!);
        if ("status" in owned) return owned;
        const id = encodeURIComponent(owned.id);
        const [file, listing] = await Promise.all([
          deps.perform(person, { method: "GET", path: `/api/bots/${id}/workspace/file`, query: { path: "RULES.md" } }),
          deps.perform(person, { method: "GET", path: `/api/bots/${id}/rules` }),
        ]);
        if (!okStatus(file) && file.status !== 404) return passThrough(file, "Rules cannot be read.");
        if (!okStatus(listing)) return passThrough(listing, "Rules cannot be read.");
        const sets = ((objectOf(listing.body)?.sets as unknown[] | undefined) ?? []).map(objectOf).flatMap((set) => {
          if (!set) return [];
          return [{
            id: str(set.id),
            name: scrubText(str(set.name) ?? ""),
            enabled: set.enabled === true,
            text: scrubText(typeof set.text === "string" ? set.text : ""),
          }];
        });
        return answer({ rules: okStatus(file) ? scrubText(str(objectOf(file.body)?.text) ?? "") : "", sets });
      },
    },
    {
      method: "GET", path: "bots/{id}/docs", permission: "clients.botsRead",
      async handle({ person, params, url }) {
        const asked = url.searchParams.get("path");
        const ref = asked === null ? null : docPath(asked);
        if (asked !== null && !ref) return fail(400, "bad_request", "path must be docs/<name>.md");
        const owned = await ownedBot(person, params.id!);
        if ("status" in owned) return owned;
        const id = encodeURIComponent(owned.id);
        if (ref) {
          const file = await deps.perform(person, { method: "GET", path: `/api/bots/${id}/workspace/file`, query: { path: ref } });
          if (!okStatus(file)) return passThrough(file, "That document cannot be read.");
          return answer({ path: ref, text: scrubText(str(objectOf(file.body)?.text) ?? "") });
        }
        const tree = await deps.perform(person, { method: "GET", path: `/api/bots/${id}/workspace` });
        if (!okStatus(tree)) return passThrough(tree, "Documents cannot be read.");
        const docs = ((objectOf(tree.body)?.entries as unknown[] | undefined) ?? []).map(objectOf).flatMap((entry) => {
          const path = str(entry?.path);
          return path && docPath(path) ? [path] : [];
        });
        return answer({ docs });
      },
    },
    {
      method: "GET", path: "bots/{id}/memory", permission: "clients.botsRead",
      async handle({ person, params }) {
        const owned = await ownedBot(person, params.id!);
        if ("status" in owned) return owned;
        const read = deps.readBotMemory?.(owned.id) ?? null;
        return answer({ text: scrubText(read?.text ?? "") });
      },
    },
    {
      method: "GET", path: "bots/{id}/connectors", permission: "clients.botsRead",
      async handle({ person, params }) {
        const owned = await ownedBot(person, params.id!);
        if ("status" in owned) return owned;
        const detail = await deps.perform(person, { method: "GET", path: `/api/bot-catalog/${encodeURIComponent(owned.id)}` });
        if (!okStatus(detail)) return passThrough(detail, "Connectors cannot be read.");
        const connectors = ((objectOf(detail.body)?.integrations as unknown[] | undefined) ?? []).map(objectOf).flatMap((row) => {
          if (!row) return [];
          return [{
            name: scrubText(str(row.name) ?? ""),
            kind: row.kind === "browser" ? "browser" : "mcp",
            enabled: row.enabled !== false,
            scope: "bot",
          }];
        });
        return answer({ connectors });
      },
    },
    ...(["roots", "list", "stat", "read", "download"] as const).map((action): MemberRoute => ({
      method: "GET", path: `bots/{id}/files/${action}`, permission: "clients.botsRead",
      async handle({ person, params, url }) {
        const files = deps.botFiles;
        const botId = params.id!;
        if (!files) return fail(404, "not_found", "No such bot.");
        // Lot S1: a surface bot is its person's alone (no catalogue lists
        // it); any other bot only when the catalogue says the person owns it.
        const surfaceOwner = files.surfaceOwner(botId);
        if (surfaceOwner !== null) {
          if (surfaceOwner.trim().toLowerCase() !== person.principalId.trim().toLowerCase()) return fail(404, "not_found", "No such bot.");
        } else {
          const owned = await ownedBot(person, botId);
          if ("status" in owned) return owned;
        }
        const principalId = person.principalId;
        return {
          raw: (req, res) => answerBotFiles({
            req, res, url, botId, action, principalId,
            deps: {
              botFiles: (id) => files.files(id, principalId),
              attachments: (id) => files.attachments(id, principalId),
              // reads of the member API are not audited
              record: () => undefined,
            },
            send,
            view: MEMBER_FILES_VIEW,
          }),
        };
      },
    })),
    {
      method: "GET", path: "approvals/{id}", permission: "clients.botsRead",
      async handle({ person, params, url }) {
        const threadId = url.searchParams.get("threadId") ?? "";
        if (!THREAD_ID.test(threadId)) return fail(400, "bad_request", "threadId is a thread id.");
        // The person must reach the thread: Sagax's own read decides.
        if (deps.confidential?.(threadId)) return fail(404, "not_found", "No such approval in this conversation.");
        const read = await readThread(person, threadId, null, 1);
        if (!isRead(read)) return read;
        // #3512: a question in words or an offer is the person's own
        if (waitingItemId(params.id!)) {
          const listed = deps.waitingItems?.(person)?.some(({ item }) => item.id === params.id && item.threadId === threadId) ?? false;
          if (!listed) return fail(404, "not_found", "No such approval in this conversation.");
          return answer({ id: params.id!, threadId, open: true, canAnswer: true, whoCanApprove: { kind: "owner", principalId: person.principalId, name: person.name || null, sentence: "You." } });
        }
        const info = deps.approvalAnswerer?.(threadId, params.id!) ?? null;
        if (!info?.found) return fail(404, "not_found", "No such approval in this conversation.");
        const check = answerCheck(person, info);
        return answer({
          id: params.id!,
          threadId,
          open: info.open,
          canAnswer: check.canAnswer,
          ...(check.reason ? { reason: check.reason } : {}),
          ...(check.permission ? { permission: check.permission } : {}),
          whoCanApprove: check.whoCanApprove,
        });
      },
    },
    {
      method: "GET", path: "approvals", permission: "clients.botsRead",
      async handle({ person, url }) {
        const status = url.searchParams.get("status");
        if (status !== null && status !== "" && status !== "pending") return fail(400, "bad_request", "status is pending.");
        return pendingApprovals(person);
      },
    },
    {
      // No route-level permission: the bot's owner answers the cards of their
      // own bots by default; anyone else needs clients.approvalsAnswer
      // (decided per card below). An admin holds every key.
      //
      // 2026-10-17: { decision?, option?, text? }. A question takes one of its
      // options (by id or label) or words of the person's own; a bare allow
      // picks the only option or the yes of a yes/no pair, else 409
      // option_required with the options. `closed: true` only once the card
      // is really closed; a card already closed answers alreadyAnswered.
      method: "POST", path: "approvals/{id}",
      async handle({ person, params, body }) {
        const input = objectOf(body);
        const decision = input?.decision;
        const threadId = input?.threadId;
        const option = input?.option;
        const text = input?.text;
        const skip = input?.skip;
        const usage = "Send { \"threadId\": \"...\", \"decision\": \"allow\" or \"deny\" }, with \"option\" (an option id or label) for a question, or \"text\" (the person's own words); or { \"threadId\": \"...\", \"skip\": true } to close it without an answer.";
        if (!input || Object.keys(input).some((key) => !["decision", "threadId", "option", "text", "skip"].includes(key)) || typeof threadId !== "string" || !THREAD_ID.test(threadId)) return fail(400, "bad_request", usage);
        if (skip !== undefined && skip !== true) return fail(400, "bad_request", usage);
        if (decision !== undefined && decision !== "allow" && decision !== "deny") return fail(400, "bad_request", usage);
        const optionOk = option === undefined || (typeof option === "string" && option.trim().length > 0 && option.length <= 200)
          || (Array.isArray(option) && option.length > 0 && option.length <= MAX_OPTIONS && option.every((o) => typeof o === "string" && o.trim().length > 0 && o.length <= 200));
        if (!optionOk) return fail(400, "bad_request", "option is an option id or label, or a list of them (one per question).");
        if (text !== undefined && (typeof text !== "string" || !text.trim() || text.length > MAX_CUSTOM_ANSWER)) return fail(400, "bad_request", `text is 1 to ${MAX_CUSTOM_ANSWER} characters.`);
        if (decision === undefined && option === undefined && text === undefined && skip === undefined) return fail(400, "bad_request", usage);
        if (skip === true && (decision !== undefined || option !== undefined || text !== undefined)) return fail(400, "bad_request", "Send skip alone.");
        if (deps.confidential?.(threadId)) return fail(404, "not_found", "No such approval in this conversation.");
        // #3512: a question in words or an offer, from the one source
        if (waitingItemId(params.id!)) {
          if (!deps.waitingItems) return fail(404, "not_found", "No such approval in this conversation.");
          return answerWaiting(person, threadId, params.id!, {
            ...(decision ? { decision: decision as "allow" | "deny" } : {}),
            ...(option !== undefined ? { option: option as string | string[] } : {}),
            ...(text !== undefined ? { text: text as string } : {}),
            ...(skip === true ? { skip: true } : {}),
          });
        }
        const info = deps.approvalAnswerer?.(threadId, params.id!) ?? null;
        if (!holdsAnswerPermission(person, info)) {
          return fail(403, "forbidden_permission", `Your profile does not include ${permissionLabel("clients.approvalsAnswer", "en")}, and this bot is not yours. Ask an admin to add it in Perspicax.`, { permission: "clients.approvalsAnswer" });
        }
        if (!info?.found) return fail(404, "not_found", "No such approval in this conversation.");
        const key = `${threadId}/${params.id!}`;
        const running = answering.get(key);
        if (running) {
          const first = await running;
          return first.status === 200 ? answer({ ...(first.body as Record<string, unknown>), alreadyAnswered: true }) : first;
        }
        // #3512: an open card skipped from an AI client: closed as skipped,
        // never denied (the respond route's #3471 skip)
        if (skip === true && info.open) {
          const check = answerCheck(person, info);
          if (!check.canAnswer) return fail(403, "forbidden", check.reason ?? "This approval is not yours to answer.");
          const reply = await deps.perform(person, { method: "POST", path: `/api/threads/${encodeURIComponent(threadId)}/respond`, body: { requestId: params.id!, behavior: "deny", skip: true } });
          if (!okStatus(reply)) return passThrough(reply, "This card cannot be skipped.");
          deps.record(person, { action: "client.approval", target: { kind: "thread", id: threadId }, after: { requestId: params.id!, decision: "skip", answer: "skip" } });
          return answer({ answered: false, closed: true, decision: null, state: "skipped" });
        }
        if (!info.open) {
          // Idempotent: the same answer twice, or one given in Sagax.
          const page = await rawPage(person, threadId);
          if (!("raw" in page)) return page;
          const card = cardIn(page.raw, params.id!)?.card ?? null;
          const state = approvalState(card);
          return answer({ answered: true, closed: true, alreadyAnswered: true, state, decision: state === "denied" ? "deny" : state === "allowed" || state === "answered" ? "allow" : null });
        }
        const work = answerCard(person, threadId, params.id!, {
          ...(decision ? { decision: decision as "allow" | "deny" } : {}),
          ...(option !== undefined ? { option: option as string | string[] } : {}),
          ...(text !== undefined ? { text: text as string } : {}),
        });
        answering.set(key, work);
        try {
          return await work;
        } finally {
          answering.delete(key);
        }
      },
    },
    {
      // The agent-to-agent API. No route-level key: each tool needs its own
      // scope (read: clients.botsRead, send_prompt: clients.botsMessage,
      // create_agent: clients.agentsCreate), checked and audited by the tool.
      method: "POST", path: "agents/{tool}",
      async handle({ person, params, body, signal }) {
        if (!deps.agentApi) return fail(404, "not_found", "This server does not offer the agent API.");
        const reply = await deps.agentApi(person, params.tool!, body ?? {}, signal);
        if (reply.status === 200 && (params.tool === "send_prompt" || params.tool === "await_turn")) return answer(await withApproval(person, reply.body));
        return answer(reply.body, reply.status);
      },
    },
    {
      // Lot S1: the person's surface bot, the one bot their host product
      // drives to answer as Sagax in their name. Made the first time, the
      // same one after (idempotent). A member makes it without
      // clients.agentsCreate: it is their own service bot, in no list.
      method: "POST", path: "surface-bot", permission: "clients.botsMessage",
      async handle({ person, body }) {
        if (!deps.ensureSurfaceBot) return fail(404, "not_found", "This server does not offer a surface bot.");
        const input = objectOf(body ?? {});
        if (!input) return fail(400, "bad_request", "Send { \"name\": \"...\" } or {}.");
        const extra = Object.keys(input).find((key) => key !== "name");
        if (extra) return fail(400, "bad_request", `Unknown field: ${extra}.`);
        const name = input.name === undefined ? SURFACE_BOT_NAME_DEFAULT : typeof input.name === "string" ? input.name.trim() : "";
        if (!name || name.length > SURFACE_BOT_NAME_MAX || /[\r\n]/.test(name)) return fail(400, "bad_request", `name is one line of 1 to ${SURFACE_BOT_NAME_MAX} characters.`);
        const made = await deps.ensureSurfaceBot(person, { name });
        if (!made.ok) return passThrough(made.reply, "The surface bot could not be made.");
        // the person's own log keeps it; an administrator's never shows a surface row
        if (made.created) deps.record(person, { action: "client.surface_bot", target: { kind: "bot", id: made.id, name: made.name }, after: { surface: true } });
        return answer({ bot: { id: made.id, name: made.name, approvalMode: made.approvalMode }, created: made.created }, made.created ? 201 : 200);
      },
    },
    {
      // Lot S1: stop the turn running in one of the person's conversations
      // (the app's own stop, as the person: their own conversation only).
      method: "POST", path: "threads/{id}/stop", permission: "clients.botsMessage",
      async handle({ person, params }) {
        const threadId = params.id!;
        const botId = deps.botOfThread?.(threadId) ?? null;
        if (!botId || deps.confidential?.(threadId)) return fail(404, "not_found", "No such conversation.");
        const reply = await deps.perform(person, { method: "POST", path: `/api/bots/${encodeURIComponent(botId)}/interrupt`, body: { threadId } });
        if (!okStatus(reply)) return passThrough(reply, "This conversation's turn could not be stopped.");
        deps.record(person, { action: "client.stop", target: { kind: "thread", id: threadId }, ...(deps.surfaceBot?.(botId) ? { after: { surface: true } } : {}) });
        return answer({ stopped: true, threadId, status: deps.threadStatus(threadId) ?? "idle" });
      },
    },
    {
      // Lot S1: delete a hidden conversation of the person (an AI client's
      // or their surface bot's), with its messages: a running turn is
      // stopped first. Another person's conversation, a visible one and a
      // confidential one are unknown here.
      method: "DELETE", path: "threads/{id}", permission: "clients.botsMessage",
      async handle({ person, params }) {
        const threadId = params.id!;
        const owned = deps.hiddenConversationOf?.(threadId, person.principalId) ?? null;
        if (!owned) return fail(404, "not_found", "No such conversation.");
        const path = `/api/bots/${encodeURIComponent(owned.botId)}/tasks/${encodeURIComponent(threadId)}`;
        if (deps.threadStatus(threadId) === "working" || deps.threadStatus(threadId) === "waiting") {
          const stopped = await deps.perform(person, { method: "POST", path: `/api/bots/${encodeURIComponent(owned.botId)}/interrupt`, body: { threadId } });
          if (!okStatus(stopped)) return passThrough(stopped, "This conversation's turn could not be stopped.");
          const until = now() + MEMBER_STOP_SETTLE_MS;
          while (deps.threadStatus(threadId) === "working" && now() < until) await sleep(MEMBER_WAIT_POLL_MS);
        }
        const removed = await deps.perform(person, { method: "DELETE", path });
        if (!okStatus(removed)) return passThrough(removed, "This conversation could not be deleted.");
        deps.forgetThread?.(threadId, person.principalId);
        deps.record(person, { action: "client.thread_delete", target: { kind: "thread", id: threadId }, after: { botId: owned.botId, ...(deps.surfaceBot?.(owned.botId) ? { surface: true } : {}) } });
        return answer({ deleted: true, threadId });
      },
    },
    {
      method: "POST", path: "people/{id}/nudge", permission: "clients.peopleNudge",
      async handle({ person, params }) {
        const principalId = deps.resolvePerson(params.id!);
        if (!principalId) return fail(404, "not_found", "No such person.");
        const reply = await deps.perform(person, { method: "POST", path: "/api/nudges", body: { principalId } });
        if (!okStatus(reply)) return passThrough(reply, "This person cannot be nudged.");
        const result = objectOf(reply.body) ?? {};
        deps.record(person, { action: "client.nudge", target: { kind: "person", id: principalId } });
        return answer({ ok: true, id: str(result.id), at: typeof result.at === "number" ? result.at : null });
      },
    },
  ];
}
