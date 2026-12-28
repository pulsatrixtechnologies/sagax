import { type GuardOptions } from "../mcp/mcp-permissions.ts";
import { type WarmResourceBudget } from "../resources/warm-resources.ts";
import { type SubjectTokenOutcome } from "../auth/idp-session.ts";
import { type PerspicaxMcpLink } from "./perspicax-mcp-link.ts";
import { type IdentityFailure } from "./perspicax-identity.ts";
import { type ProductKeyState } from "./product-key-state.ts";
import { type CallRefusal } from "../../shared/approval-waiting.ts";
import { type RecordsMetaGroup } from "../../shared/record-cards.ts";
import { type CwPermission, type HeldRole, type ToolRole } from "../../shared/perspicax-roles.ts";

export interface PerspicaxMcpOptions {
  warmBudget?: WarmResourceBudget;
  /** SAGAX_PERSPICAX_ISSUER; a speaker's subject must come from it. */
  issuer: string;
  /** 2026-10-26: the GO a Perspicax server guard asks for during a call (MCP
   * elicitation, `elicitation/create`, the Flow guard's dry run, GO, read
   * back), shown to the person as an approval card on the turn's thread.
   * Only "allow" is a GO. Set: every session declares the `elicitation`
   * capability. Unset: none is declared and Perspicax refuses the write. */
  askGo?(input: { threadId: string; botId: string; message: string }): Promise<"allow" | "deny" | "timeout">;
  /** The link client, or null while this server is not linked (solo mode, no
   * link file): nothing mounts then. */
  link(): PerspicaxMcpLink | null;
  /** The speaker's Perspicax subject, and whether they are out now. */
  subjectOf(principalId: string): { iss: string; sub: string; disabled: boolean } | null;
  /** IdpSessionManager.subjectToken. */
  subjectToken(subject: { iss: string; sub: string }): Promise<SubjectTokenOutcome>;
  /** Slice 6: RoutineConsents.subjectToken, the subject of routine lineage. */
  routineSubjectToken?(principalId: string): Promise<SubjectTokenOutcome>;
  /** Slice 6: an exchange refused a delegation subject: forget its cache
   * (RoutineConsents.dropCache), so the next run learns the end at once. */
  delegationRefused?(principalId: string): void;
  /** False when the bot was deleted while its turn was still alive. */
  botExists?(botId: string): boolean;
  onIdentityWarning?(input: { threadId: string; botId: string; principalId: string; reason: IdentityFailure }): void;
  /** 2026-11-05 (visible roles): the role of every engine tools/call, a read
   * that fell back to "Moi", a refused write, a lapse
   * (server/perspicax/role-journal.ts). Never changes the answer itself. */
  onRole?(event: PerspicaxRoleEvent): void;
  /** The role a turn starts under: the person's composer pick (fixed for the
   * turn) or the routine's "Au nom de". Undefined: the default surface. */
  turnRole?(turn: { threadId: string; botId: string; principalId: string; routine: boolean }): { slug: string; reason: "person" | "routine" } | undefined;
  /** What a read refused (403) under `from` does: one fallback to "Moi"
   * with a card, the owner's saved rule (no card), or stay. Absent: fallback. */
  roleFallback?(turn: { threadId: string; botId: string; principalId: string; from: string; path: string; to?: string; write?: boolean }): "fallback" | "rule" | "stay";
  /** #2581: a read refused (403) under `from` that another held role `to`
   * may read: the person's approval card for this one call (with its
   * Always allow). Absent: the switch is never run. */
  askRoleSwitch?(input: { threadId: string; botId: string; principalId: string; from: { slug: string; name: string }; to: { slug: string; name: string }; tool: string; permission: CwPermission; write?: boolean }): Promise<"allow" | "deny" | "timeout">;
  /** #2581: the journal already saw `slug` refused (403) for a read on
   * `path`: that role is not offered again. */
  knownReadRefusal?(input: { principalId: string; botId: string; slug: string; path: string }): boolean;
  /** The thread is on a live voice call: a turn's tokens are kept for its
   * next turn instead of revoked, so the call's tools stay mounted from turn
   * to turn without a new exchange (server/voice/voice-call-session.ts). */
  keepWarm?(threadId: string): boolean;
  /** The thread's engine session is still warm (idle pool, running turn, or
   * a pooled ACP/Claude process): Perspicax MCP entries stay and are pinged
   * so Perspicax's 120 s idle close does not fire (#1955). */
  engineWarm?(threadId: string): boolean;
  /** One-shot timer for keep-alive (tests inject a fake clock). Default:
   * setTimeout, unref'd. `fn` may return a Promise; tests await it. */
  after?(ms: number, fn: () => void | Promise<void>): { cancel: () => void };
  /** Keep-alive base delay (default PERSPICAX_KEEPALIVE_MS). */
  keepaliveMs?: number;
  /** Keep-alive jitter (default PERSPICAX_KEEPALIVE_JITTER_MS). */
  keepaliveJitterMs?: number;
  /** Per-person pinged-entry cap (default PERSPICAX_KEEPALIVE_PER_PERSON). */
  maxPingedPerPerson?: number;
  /** Pulsa Bot's version, sent in `clientInfo`. */
  version: string;
  /** Permission check for tools/call frames (server/mcp/mcp-permissions.ts). Null
   * or absent: no check. The audit hook never carries arguments or results. */
  permissionGuard?(input: { botId: string; principalId: string }): GuardOptions | null;
  /** #4837: the layers outside the relay (confidential thread, misuse and
   * safety review) judge the tool a frame names; for a name the relay
   * resolved, they judge the resolved one. A refusal text stops the call. */
  judgeResolved?(input: { threadId: string; generation: string; botId: string; principalId: string; asked: string; resolved: string; frame: unknown }): Promise<string | null>;
  /** The scope a write of this turn is made once in (server/write-once.ts),
   * or null for no guard: two unattended runs (routine passes, coordinated
   * bots) of one person that send the same write with the same arguments
   * at the same time make one call, the other gets its answer. */
  writeOnceScope?(turn: { threadId: string; botId: string; principalId: string }): string | null;
  /** Every remote_support_* answer of a turn (server/remote-support/remote-session-register.ts):
   * a session the bot opened becomes a Sagax session row and chat card. It
   * never changes the answer and its failures are its own. */
  onRemoteSupport?(call: { threadId: string; botId: string; principalId?: string; name: string; args: unknown; result: unknown }): void;
  /** #4185: a product tool refused for the person's key of that product
   * (the error's details name the product and its key state): raise the
   * product key card and answer the sentence the bot reads after the error,
   * or null when no card was raised (a routine, another bot's turn, a server
   * without product keys). Its failures never change the answer. */
  onProductKeyState?(turn: { threadId: string; botId: string; principalId: string; routine: boolean }, state: ProductKeyState): Promise<string | null>;
  /** #4507: a tool result that names records (`_meta["pulsatrix/records"]`,
   * shared/record-cards.ts parseRecordsMeta): keep them for the conversation
   * and answer the one line the bot reads after the result (the ready-made
   * record link), or null. Its failures never change the answer. */
  onRecords?(turn: { threadId: string; generation: string; botId: string; principalId: string }, groups: RecordsMetaGroup[]): Promise<string | null>;
  /** #4359: the product ids this bot switched off (shared/bot-products.ts),
   * or null for none. Their tools leave the bot's tool list and search, and
   * a call of one is refused here (server/perspicax/bot-products-filter.ts). */
  botProductsOff?(botId: string): ReadonlySet<string> | null;
  /** 2026-10-28: a bot's own voice_call (direct, call_tool or use_tool)
   * goes to place_phone_call with its arguments: the same card, AI
   * disclosure, pilot and do-not-call list. Absent: refused. */
  placeCall?(turn: { threadId: string; generation: string; botId: string }, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean; refused?: CallRefusal }>;
  /** 2026-11-01: direct MCP remote_support_open. Sagax fills host_id from
   * the bot's attached owned hosts and generates nodekey/session itself;
   * model-supplied values are ignored or refused. Absent: the frame is
   * refused (never forwarded raw). */
  openRemoteSupport?(turn: {
    threadId: string;
    generation: string;
    botId: string;
    principalId: string;
    args: Record<string, unknown>;
  }): Promise<{ text: string; isError?: boolean }>;
  fetch?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** The waits between tries of a routine's transient Perspicax failure
   * (PERSPICAX_ROUTINE_RETRY_MS); replaced in tests. */
  routineRetryMs?: readonly number[];
  /** Waits that long (tests replace it). */
  sleep?: (ms: number) => Promise<void>;
}

/** One role fact of an engine tools/call (visible roles, 2026-11-05). */
export interface PerspicaxRoleEvent {
  threadId: string;
  botId: string;
  principalId: string;
  /** the turn runs on a routine delegation */
  routine: boolean;
  /** step: the call ran under `role`; read_refused / write_refused: a 403
   * Sagax did not get around; lapsed: the role lapsed and the call stopped. */
  kind: "step" | "read_refused" | "write_refused" | "lapsed";
  tool: string;
  role: ToolRole;
  /** refusals: the CW permission the call needed */
  permission?: CwPermission;
  /** refusals and fallbacks: the role that was refused */
  refusedRole?: { slug: string; name: string };
  /** cw_member:<identifier> behind the role, when Perspicax said */
  target?: string;
  /** the roles held, as this turn's listing said (names) */
  held?: HeldRole[];
}
