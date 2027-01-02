// Shared types for internal session routes (#1383).
// Handlers import these; createInternalSessionsRoutes re-exports them.
import type { BotActivity } from "../../shared/wire.ts";
import type { MemoryDestination } from "../memory/memory-audience.ts";
import type { DirectApply } from "../direct-apply.ts";
import type { RosterMember } from "../peers/peer-roster.ts";
import type { skillDiscoveryPage } from "../skills/skill-discovery.ts";
import type { applySkillWriteWithReceipt, listStagedSkillWrites, stageSkillWrite } from "../skills/skills.ts";
import type { InternalCapabilityView } from "./internal-route.ts";
import type { SummarySession } from "../recall/session-summary.ts";

export interface InternalSessionsBot extends RosterMember {
  color: string;
  modelSelection: { model?: string };
  threadId?: string;
  tasks?: Array<{ threadId: string }>;
  memoryEnabled?: boolean;
  skillEditors?: "self" | "primary" | "peers";
  activity?: BotActivity;
  /** #5366: Full access may list every person-facing thread of reachable peers. */
  approvalMode?: string;
}

export interface InternalSessionsTask {
  threadId: string;
  title: string;
  activity?: string;
  unread?: boolean;
  openedBy?: { botId?: string; kind?: string; at: number; delegationId?: string };
  createdAt: number;
  closedBy?: { botId: string; name: string; at: number };
  hidden?: boolean;
  routineRunId?: string;
  routineResults?: boolean;
  askedAt?: number;
}

export interface InternalSessionsGroup {
  id: string;
  name: string;
  memberIds: string[];
  dm?: boolean;
  threadId: string;
  tasks?: Array<{ threadId: string; title?: string }>;
}

/** Opaque Local VM handle for attach/exec; index wires the real target. */
export type InternalSessionsVm = { workspaceDir: string };

export interface InternalSessionsDeps {
  /** session_search: a short model summary of the matching conversations
   * (#2610). Absent or null: the search answers with its hits alone. */
  summarizeRecall?(bot: InternalSessionsBot, query: string, sessions: readonly SummarySession[]): Promise<string | null>;
  bot(id: string): InternalSessionsBot | null | undefined;
  bots(): readonly InternalSessionsBot[];
  tasks(botId: string): readonly InternalSessionsTask[];
  taskByThread(botId: string, threadId: string): InternalSessionsTask | null | undefined;
  groups(): readonly InternalSessionsGroup[];
  groupByThread(threadId: string): InternalSessionsGroup | null | undefined;
  isConfidentialThread(threadId: string): boolean;
  /** #4407: other threads whose words a tool result just brought into this
   * conversation's engine session (TaskRecord.carriedThreads). */
  noteCarriedThreads(botId: string, threadId: string, carried: readonly string[]): void;
  ownsThread(botId: string, threadId: string): { group?: InternalSessionsGroup } | null;
  threadBusy(botId: string, threadId: string): boolean;
  awaitingAnswer(threadId: string): boolean;
  activeDirect(threadId: string): boolean;
  appendMessage(threadId: string, message: unknown): unknown;
  /** The app language of a thread's person, so a server-worded chip reads in
   * their language (#10231). Absent: the English default. */
  languageOfThread?(threadId: string): string | undefined;
  patchAttachment(threadId: string, messageId: string, patch: Partial<import("../store.ts").Message>): boolean;
  attachmentWords(principal: string, state: import("../../shared/attachment-delivery.ts").AttachmentDelivery): string;
  patchTask(botId: string, threadId: string, patch: { unread?: boolean }): void;
  setTaskClosedBy(botId: string, threadId: string, closedBy: { botId: string; name: string; at: number }): void;
  roomPostEligibility(bot: InternalSessionsBot, group: InternalSessionsGroup): { ok: true } | { ok: false; status: number; error: string };
  attachmentVm(capability: InternalCapabilityView): Promise<InternalSessionsVm | undefined>;
  personDirectTurn(bot: InternalSessionsBot, threadId: string): boolean;
  messageFileRoots(botId: string, threadId: string): string[];
  /** M-20261216-012: the bot workspaces whose projects/ attach_file leaves
   * out in this conversation, for these readers (closedProjectsForThread,
   * server/index-leaves/messageFileRootsForThread.ts). */
  closedProjectsForThread(botId: string, threadId: string, readers: ReadonlyArray<string | undefined>): string[];
  /** #5138: a file of the person's own place in this turn (their computer
   * or their server environment), read there for attach_file; null when no
   * place of theirs has it. Throws a 413 above `maxBytes` of its name. */
  personPlaceFile?(capability: InternalCapabilityView, path: string, maxBytes: (name: string) => number): Promise<{ name: string; bytes: Buffer } | null>;
  dataDir(): string;
  isActive(capability: InternalCapabilityView & { localVmTarget?: InternalSessionsVm }): boolean;
  requireActive(capability: InternalCapabilityView): void;
  computerHeld(botId: string): boolean;
  /** `turn`: the calling turn's own identifier (its capability's). */
  commandVariables(botId: string, threadId: string, turn: string): Record<string, string>;
  touchVmIdle(vm: InternalSessionsVm): void;
  containerRuntime(): Promise<string | undefined>;
  containerExec(
    vm: InternalSessionsVm,
    command: string,
    opts: { runtime: string; timeoutSeconds?: number; commandVariables: Record<string, string> },
  ): Promise<unknown>;
  roomFeedsBot(group: InternalSessionsGroup, bot: Pick<InternalSessionsBot, "visibility">): boolean;
  privateRecallFilter(bot: InternalSessionsBot, threadId: string): ((candidate: string) => boolean) | null;
  /** Where the notes a search finds would show (server/index-leaves/turnAudience.ts). */
  turnAudience?: {
    notes(bot: InternalSessionsBot, threadId: string): MemoryDestination | undefined;
    dailyLog(bot: InternalSessionsBot, threadId: string): boolean;
    /** Which titles of other conversations the turn may name; null: all. */
    titles?(bot: InternalSessionsBot, threadId: string): ((candidate: string) => boolean) | null;
    /** The bot's own words of this conversation up to then are not read back. */
    withheldUntil?(bot: InternalSessionsBot, threadId: string): number | undefined;
  };
  turnSpeaker(threadId: string): string | undefined;
  localPrincipalId(): string;
  isPerspicax(): boolean;
  runningTurnInstance(bot: InternalSessionsBot, threadId: string): { driverKind: string } | null | undefined;
  scopedSkillInventory(
    bot: InternalSessionsBot,
    instance: { driverKind: string } | null | undefined,
    person: string,
  ): { rows: Parameters<typeof skillDiscoveryPage>[0]; incomplete: boolean };
  stagedSkillListing(staged: ReturnType<typeof listStagedSkillWrites>[number]): unknown;
  skillAuthoringEnabled(): boolean;
  vaultPrincipal(threadId: string): string | null;
  personalFeatureOn(feature: "skillAuthoring", installation: boolean, principalId: string | null | undefined): boolean;
  appliesDirectly(botId: string, threadId: string, targetBotId: string): DirectApply | null;
  skillProposalPersistence(botId: string, threadId: string, opensCard: boolean):
    | { ok: true }
    | { ok: false; status: number; error: string };
  recordSkillLearned(threadId: string, skillName: string): void;
  keptCardRule(
    bot: InternalSessionsBot,
    threadId: string,
    candidate: { tool: string; scope: Record<string, string> },
    classes: readonly string[],
  ): { id: string } | undefined;
  appendSkillRequestCard(args: {
    botId: string;
    threadId: string;
    askedIn?: string;
    staged: {
      id: string;
      action: "create" | "update";
      name: string;
      gist: string;
      source: string;
      files: Array<{ path: string; content: string }>;
      sha256: string;
      warnings: string[];
    };
    applied?: boolean;
    previous?: { preview: string; source: string };
    ownerRule?: { tool: string; scope: Record<string, string>; description: string };
    batch?: Array<{
      stagedId: string;
      name: string;
      action: "create" | "update";
      gist: string;
      sha256: string;
      source?: string;
      preview?: string;
      warnings: string[];
    }>;
  }): { requestId: string; summary: string };
  /** Apply a skill the bot staged for itself (skill_manage and automatic review). */
  applyOwnStagedSkill(
    from: InternalSessionsBot,
    threadId: string,
    staged: Exclude<ReturnType<typeof stageSkillWrite>, { error: string }>,
    direct: DirectApply,
  ): ReturnType<typeof applySkillWriteWithReceipt>;
  appendDecision(row: Record<string, unknown>): void;
}
