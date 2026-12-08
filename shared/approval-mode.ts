/** The approval levels exposed by the app. Each one is a provider's own
 * permission mode, passed through: Sagax never decides a permission
 * itself (Full access aside, which answers residual prompts because that is
 * what the person granted). The order is the order the selector shows. */
export const APPROVAL_MODES = ["ask", "edits", "auto", "full", "custom"] as const;

export type ApprovalMode = (typeof APPROVAL_MODES)[number];
export const PERSON_APPROVAL_MODES = ["ask", "auto", "full"] as const;
export type PersonApprovalMode = (typeof PERSON_APPROVAL_MODES)[number];

/** #4200 (one approval level per bot): a conversation never holds a level
 * of its own. The only conversation-level record left is a Primary Bot's
 * hand-off ("delegated"), and it only ever widens the receiving bot's own
 * level: whatever the person sets on the bot applies at once to every one of
 * its conversations. The older exceptions ("thread", "engine", "safety")
 * are dropped at start (store load). */
export const APPROVAL_EXCEPTIONS = ["delegated"] as const;
export type ApprovalException = (typeof APPROVAL_EXCEPTIONS)[number];
export function isApprovalException(value: unknown): value is ApprovalException {
  return typeof value === "string" && (APPROVAL_EXCEPTIONS as readonly string[]).includes(value);
}

/** Whether a Primary Bot's hand-off still lifts this conversation above its
 * bot's own level. Custom is a separate grant and is never compared. */
export function delegatedLevelWidens(botLevel: ApprovalMode, delegated: ApprovalMode): boolean {
  if (botLevel === "custom" || delegated === "custom") return false;
  return approvalModeWidens(botLevel, delegated);
}

/** The level a thread runs at as stored: its bot's, live (#4200). A
 * Primary Bot's hand-off (approvalOwn "delegated") counts only while it is
 * wider than the bot's own level. Standing approvals: the bot's and those
 * saved in the thread. Server (projectBotForTask) and clients share it. */
export function threadApprovalFields<B extends { approvalMode?: unknown; autoApprove?: boolean; alwaysAllow?: string[] }>(
  bot: B,
  task: { approvalOwn?: unknown; approvalMode?: unknown; autoApprove?: boolean; alwaysAllow?: string[] },
): Pick<B, "approvalMode" | "autoApprove" | "alwaysAllow"> {
  const alwaysAllow = [...new Set([...(bot.alwaysAllow ?? []), ...(task.alwaysAllow ?? [])])];
  if (isApprovalException(task.approvalOwn) && isApprovalMode(task.approvalMode)
    && delegatedLevelWidens(approvalModeFor(bot), task.approvalMode)) {
    return { approvalMode: task.approvalMode as B["approvalMode"], autoApprove: task.approvalMode === "auto", alwaysAllow };
  }
  if (bot.approvalMode === undefined && personApprovalDefault) {
    const approvalMode = approvalModeFor(bot);
    return { approvalMode: approvalMode as B["approvalMode"], autoApprove: approvalMode === "auto", alwaysAllow };
  }
  return { approvalMode: bot.approvalMode as B["approvalMode"], autoApprove: bot.autoApprove, alwaysAllow };
}

/** Only providers with an implemented permission mapping may expose a level.
 * `edits` (auto-accept edits) exists where the engine has such a mode:
 * Claude and Grok `acceptEdits`, Antigravity `auto_edit`, Qwen `auto-edit`,
 * Gemini `auto_edit`. Codex's Ask already runs `workspace-write`, so an edits
 * level would change nothing there. Full access, the default level (omb #2808),
 * runs on every engine: in the engine's own most permissive mode, or, where
 * it has none, with the harness answering the permission requests it leaves. */
export function supportsApprovalMode(driverKind: string | undefined, mode: ApprovalMode): boolean {
  if (mode === "custom") return driverKind === "codex";
  if (mode === "edits") return ["claudeAgent", "grokAgent", "antigravityAgent", "qwenAgent", "geminiAgent"].includes(driverKind ?? "");
  // Full access runs on every engine (omb #2808), including the
  // chat-completions family where the harness answers its own tool gate.
  return true;
}

/** Whether switching engines must first drop this level to Ask. A Custom
 * grant's rules belong to one provider's tool semantics, so it never crosses
 * engines. Full carries silently to any engine: the person gave this bot Full
 * access, and changing its engine must not take it back or ask again (owner
 * decision, Oct 12). Auto-accept edits stops at an engine without it.
 * Adapted from tahodev's provider-switch guard (#1120). */
export function modelSwitchNeedsAsk(
  mode: ApprovalMode,
  fromDriver: string | undefined,
  toDriver: string | undefined,
): boolean {
  return !supportsApprovalMode(toDriver, mode) ||
    (mode === "custom" && fromDriver !== toDriver);
}

export function hasNativeAutoReview(driverKind: string | undefined): boolean {
  // Qwen Code's `--approval-mode auto` is an LLM classifier that approves
  // safe actions and blocks risky ones — a reviewer, not a rubber stamp.
  return ["codex", "claudeAgent", "cursorAgent", "grokAgent", "qwenAgent"].includes(driverKind ?? "");
}

const APPROVAL_RANK: Record<ApprovalMode, number> = { ask: 0, edits: 1, auto: 2, full: 3, custom: 4 };

export function approvalModeWidens(from: ApprovalMode, to: ApprovalMode): boolean {
  return APPROVAL_RANK[to] > APPROVAL_RANK[from];
}

export function isApprovalMode(value: unknown): value is ApprovalMode {
  return typeof value === "string" && (APPROVAL_MODES as readonly string[]).includes(value);
}

/** The level a bot or conversation runs at until a person picks one: Full
 * access, as in t3code (omb #2808 / PRO-RÈGLE). Each provider maps it to
 * its own most permissive mode; a real question or a missing credential
 * still reaches a person. */
export const DEFAULT_APPROVAL_MODE: ApprovalMode = "full";

let defaultApprovalMode: ApprovalMode = DEFAULT_APPROVAL_MODE;

/** On a shared company / organization workspace Full access comes only from
 * the owner's own grant, so those servers make Ask (or the org New-bot
 * policy) the default once, at startup. */
export function setDefaultApprovalMode(mode: ApprovalMode): void {
  defaultApprovalMode = mode;
}

type ApprovalModeRecord = {
  id?: string;
  ownerUserId?: unknown;
  computer?: unknown;
  approvalModeFallback?: PersonApprovalMode;
  approvalMode?: unknown;
  autoApprove?: unknown;
  /** Server-only two-phase grant marker. Until Electron confirms it, the
   * stored elevated selection is deliberately executable only as Ask. */
  approvalGrant?: unknown;
  threadId?: string;
};

let personApprovalDefault: ((bot: ApprovalModeRecord) => PersonApprovalMode | undefined) | undefined;

/** The server supplies the current owner's preference. Clients use the resolved wire level. */
export function setPersonApprovalDefault(resolve: typeof personApprovalDefault): void {
  personApprovalDefault = resolve;
}

export function followsPersonApprovalDefault(bot: ApprovalModeRecord): boolean {
  return bot.approvalMode === undefined && bot.autoApprove !== true;
}

/** Resolve the durable level after checking pending grants and legacy Auto. */
export function approvalModeFor(bot: ApprovalModeRecord): ApprovalMode {
  const grant = bot.approvalGrant;
  const otherThread = grant && typeof grant === "object" && "threadOnly" in grant && grant.threadOnly === true &&
    "threadId" in grant && typeof grant.threadId === "string" && typeof bot.threadId === "string" && grant.threadId !== bot.threadId;
  if (grant && !otherThread) return "ask";
  if (isApprovalMode(bot.approvalMode)) return bot.approvalMode;
  if (bot.autoApprove === true) return "auto";
  return followsPersonApprovalDefault(bot) ? (bot.id ? personApprovalDefault?.(bot) : undefined) ?? bot.approvalModeFallback ?? defaultApprovalMode : "ask";
}

/** Any saved level may change while the bot is working (omb #3627). The next
 * Sagax decision (request.opened, API tool gate) reads it. A stricter Ask /
 * Edits / Auto change also reaches the running engine, or stops the turn when
 * the engine cannot take it (#1373, applyStricterApprovalLive). Engine-native
 * Full (bypass, sandbox) still applies from the next turn. */
const LIVE_ENGINE_LEVELS = new Set<ApprovalMode>(["ask", "edits", "auto"]);

export function liveApprovalChange(_current: ApprovalMode, _next: ApprovalMode): boolean {
  return true;
}

/** #1373: Auto to Edits or Ask, or Edits to Ask, while a turn runs. */
export function liveApprovalTightens(current: ApprovalMode, next: ApprovalMode): boolean {
  return LIVE_ENGINE_LEVELS.has(current) && LIVE_ENGINE_LEVELS.has(next) && APPROVAL_RANK[next] < APPROVAL_RANK[current];
}

/** A private late-grant recovery may revoke an elevated mode even after a
 * turn began. It can only move to the fail-closed Ask mode, and it also stops
 * the running turn, which a native engine would otherwise finish elevated. */
export function isEmergencyApprovalDowngrade(
  current: ApprovalMode,
  next: ApprovalMode,
): boolean {
  return next === "ask" && (current === "full" || current === "custom");
}

/** 2026-10-26 (one approval level): the level an engine runs natively
 * for one turn. Full access with an Ask or Deny rule in force (the
 * person's own, the bot's or the organization's) runs the engine at Ask, so
 * every call it would have made unasked reaches Sagax: the rule decides
 * the calls it covers and Sagax answers the rest as Full access
 * (auto-approve.ts autoVerdict "full-access"). The server keeps judging
 * with the bot's own level; only the engine's native mode changes. */
export function engineApprovalMode(level: ApprovalMode, rulesHold: boolean): ApprovalMode {
  return level === "full" && rulesHold ? "ask" : level;
}

/** Why the level a conversation runs at is not the bot's own setting
 * (2026-10-28, one source of truth: what the selector shows is what the
 * server applies). The server works it out where it judges a turn
 * (approvalModeForTurn); every client reads it, never guesses it.
 * - delegated: a Primary Bot's hand-off lifts it above the bot's level
 *   (WireTask.approvalOwn, #4200: never below it);
 * - pending: a Full or Custom choice still waits for its confirmation;
 * - consent: Full needs the bot's current owner to confirm it;
 * - member-policy: the organization keeps this level off for members' bots;
 * - engine-unsupported: the conversation's engine cannot run this level;
 * - guest: someone else drives this turn on a Cloud home;
 * - mail: a routine woken by an email runs at Ask (never on Full, #4200). */
export const APPLIED_LEVEL_REASONS = [
  "delegated", "pending", "consent", "member-policy", "engine-unsupported", "guest", "mail",
] as const;
export type AppliedLevelReason = (typeof APPLIED_LEVEL_REASONS)[number];

/** The level a conversation really runs at, when it is not the bot's own
 * setting; absent when both are the same. */
export interface AppliedApprovalLevel {
  mode: ApprovalMode;
  reason: AppliedLevelReason;
}

export function isAppliedLevelReason(value: unknown): value is AppliedLevelReason {
  return typeof value === "string" && (APPLIED_LEVEL_REASONS as readonly string[]).includes(value);
}

/** The first reason, in the order the server applies them, that keeps a
 * conversation off its bot's setting. `applied` is the level the server
 * computed for the turn; `checks` are the facts the server read. */
export function appliedLevelReason(setting: ApprovalMode, applied: ApprovalMode, checks: {
  /** the conversation's own exception (WireTask.approvalOwn), if any */
  threadException?: unknown;
  /** the level that exception holds */
  threadLevel?: ApprovalMode;
  pending?: boolean;
  consentMissing?: boolean;
  memberPolicy?: boolean;
  guest?: boolean;
  mail?: boolean;
}): AppliedLevelReason | undefined {
  if (applied === setting) return undefined;
  if (checks.pending) return "pending";
  if (isApprovalException(checks.threadException) && checks.threadLevel !== undefined && checks.threadLevel !== setting) return checks.threadException;
  if (checks.guest) return "guest";
  if (checks.mail) return "mail";
  if (setting === "full" && checks.consentMissing) return "consent";
  if (checks.memberPolicy) return "member-policy";
  return "engine-unsupported";
}

/** The bot's own setting as a client reads it: `approvalSetting` from a
 * server that sends it (never a conversation's level), else the record's
 * level as before. */
export function botApprovalSetting(bot: { approvalSetting?: unknown; approvalMode?: unknown; autoApprove?: unknown; approvalGrant?: unknown }): ApprovalMode {
  return isApprovalMode(bot.approvalSetting) ? bot.approvalSetting : approvalModeFor(bot);
}
