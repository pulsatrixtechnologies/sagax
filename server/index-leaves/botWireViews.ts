import { antigravityOffer, antigravitySelected, effectiveAuto } from "../approvals/antigravity-auto.ts";
import { approvalModeFor, type AppliedApprovalLevel, type ApprovalMode } from "../../shared/approval-mode.ts";
import { instructionsLead } from "../../shared/instructions-lead.ts";
import { liveCardKind } from "../../shared/live-approval.ts";
import type { ModelSelection } from "../../shared/model-selection.ts";
import type { TurnPayerMode } from "../../shared/turn-payer.ts";
import type { WaitingOnCard, WireBot, WireTask, WireTeammateWait } from "../../shared/wire.ts";
import { projectTaskApproval } from "../approvals/store-approval-fields.ts";
import { interBotWaiting } from "../approvals/inter-bot-approvals.ts";
import { teammateWaits, waitingOnCard } from "../approvals/waiting-on.ts";
import type { KeepWarmStatus } from "../cache-keepwarm.ts";
import type { Coordinator } from "../coordinator.ts";
import { readLastAutoPlace } from "../messages/message-db.ts";
import { interBotConversations } from "../peers/inter-bot-conversations.ts";
import { toWireTask, type BotRecord, type Store, type TaskRecord } from "../store.ts";

/** A folder on the bot's connected computer (BotRecord.remoteCwd) reads as
 * the bot's working folder on every client, for display only. */
const shownFolder = (remoteCwd: string | undefined) => remoteCwd ? { cwd: remoteCwd } : {};

interface BotWireViewDeps {
  driverKind?(bot: BotRecord): string | undefined;
  externalRuntime?(botId: string): boolean;
  store: Pick<Store, "activityOf" | "bot" | "bots" | "botByThread" | "messagesFor" | "messagesTail" | "tasks">;
  threadsWithActiveCoordination(): ReadonlySet<string>;
  cacheKeepWarmStatus(threadId: string): KeepWarmStatus | undefined;
  turnContinuationPending: (threadId: string) => boolean;
  approvalLevelOf(botId: string, threadId: string): { setting: ApprovalMode; applied?: AppliedApprovalLevel } | null;
  threadBusy(botId: string, threadId: string): boolean;
  outstandingDirect: Coordinator["outstandingDirect"];
  botMainThread(botId: string): string | undefined;
  workFolderFor(bot: BotRecord): Pick<WireBot, "workFolder">;
  isOrganization(): boolean;
  defaultTurnPayerFor(bot: BotRecord): TurnPayerMode;
  /** The shared picture test for one conversation (botAcceptsPictures,
   * server/models/picture-engines.ts): the model it runs on, or the bot's
   * photo model. Absent: no answer is published. */
  picturesAccepted?(bot: Pick<BotRecord, "modelSelection" | "imageModelSelection" | "ownerUserId">): { picturesAccepted: boolean; autoPictures?: boolean };
}

export const HELD_ACTIVITY = { busy: true, activity: "working" } as const;

export function createBotWireViews({
  store,
  threadsWithActiveCoordination,
  cacheKeepWarmStatus,
  turnContinuationPending,
  approvalLevelOf,
  threadBusy,
  outstandingDirect,
  botMainThread,
  workFolderFor,
  isOrganization,
  defaultTurnPayerFor,
  driverKind, externalRuntime,
  picturesAccepted,
}: BotWireViewDeps) {
  function wireApprovalFields(bot: BotRecord, pending = false) {
    const kind = driverKind?.(bot);
    const approvalMode = pending ? "ask" : effectiveAuto(bot, kind, approvalModeFor({ ...bot, approvalGrant: undefined }));
    const offered = kind === "antigravityAgent" && antigravityOffer(bot);
    return { approvalMode, autoApprove: approvalMode === "auto",
      ...(offered ? { antigravityAuto: approvalMode === "auto" && antigravitySelected(bot) ? "selected" as const : "offered" as const } : {}) };
  }

  /** WireBot.picturesAccepted and WireTask.picturesAccepted: a thread is
   * judged on the model it runs on, with its bot's photo model. */
  const pictures = (modelSelection: ModelSelection, owner: BotRecord | null | undefined, task?: TaskRecord) => {
    if (!picturesAccepted) return {};
    if (!modelSelection.auto || !owner) return picturesAccepted({ modelSelection, imageModelSelection: owner?.imageModelSelection, ownerUserId: owner?.ownerUserId });
    // Moving to another engine depends on the approval level of this thread.
    return picturesAccepted({ ...owner, ...(task ? { threadId: task.threadId, ...projectTaskApproval(owner, task, task.threadId) } : {}), modelSelection });
  };
  /** One thread as a client sees it. `botModel` is its bot's model: a thread
   * without a model of its own runs on it (toWireTask). */
  const wireTask = (task: TaskRecord, botModel: ModelSelection, coordinated: ReadonlySet<string> = threadsWithActiveCoordination(), owner: BotRecord | null | undefined = picturesAccepted ? store.botByThread(task.threadId) : undefined): WireTask => {
    // Time-based snoozes heal on read against the server clock. The client
    // needs no timer and avoids device skew. The 0 sentinel ("until new activity") is not a
    // time and survives reads; only a wake event in the store clears it.
    const { snoozedUntil, ...base } = toWireTask(task, botModel);
    const keepWarm = cacheKeepWarmStatus(task.threadId);
    const closed = Boolean(task.closedBy);
    const lastAutoPlace = readLastAutoPlace(task.threadId);
    const autoStartPreference = task.autoWorkspace ?? owner?.temporary?.workspace;
    const wired = { ...base,
      ...(lastAutoPlace ? { lastAutoPlace } : autoStartPreference ? { autoStartPreference } : {}),
      ...pictures(task.modelSelection ?? botModel, owner, task), ...(closed ? { activity: "idle" as const, busy: false } : {}), waitingForTeammates: !closed && coordinated.has(task.threadId) && !task.busy, ...(keepWarm ? { cacheKeepWarm: keepWarm } : {}),
      ...(!closed && !task.busy && turnContinuationPending(task.threadId) ? HELD_ACTIVITY : {}) };
    const asleep = snoozedUntil === 0 || (snoozedUntil !== undefined && snoozedUntil > Date.now());
    return asleep ? { ...wired, snoozedUntil } : wired;
  };

  /** The threads a client lists for a bot. An AI client's hidden
   * conversation (#291) is left out unless it is the selected thread (someone
   * opened it from the Activity panel or a link): no sidebar row, no preview,
   * no dot, on every client including the ones built before `hidden`. */
  function listedTasks<T extends { threadId: string; hidden?: true }>(selectedThreadId: string | undefined, tasks: readonly T[]): T[] {
    return tasks.filter((task) => task.hidden !== true || task.threadId === selectedThreadId);
  }
  /** The bot-wide activity a client shows (the sidebar's "Waiting for you…",
   * "Working…" and typing dots): an AI client's hidden conversation does not
   * count, unless it is the selected thread. Null when nothing is hidden. */
  function shownBotActivity(bot: BotRecord, include: (task: TaskRecord) => boolean = () => true): ReturnType<typeof store.activityOf> | null {
    const tasks = store.tasks(bot.id);
    if (!tasks.some((task) => task.hidden === true)) return null;
    return store.activityOf(bot.id, (task) => include(task) && (task.hidden !== true || task.threadId === bot.threadId));
  }

  /** A bot's public view omits provider session bookkeeping. */
  const wireBot = (bot: BotRecord): WireBot => {
    const { resumeCursors: _resumeCursors, tasks: allTasks, approvalModeFallback: _approvalModeFallback, antigravityAutoGrant: _grant, antigravityAuto: _offer, approvalGrant, lastProfileRequestId: _lastProfileRequestId, lastTeamSetupReceipt: _lastTeamSetupReceipt, packageBase: _packageBase, perspicax: _perspicax, perspicaxActAs: _perspicaxActAs, assignedSkills: _assignedSkills, temporary: _temporary, createdByBot: _createdByBot, remoteCwd, ...stored } = bot;
    const rest = { ...stored, ...shownFolder(remoteCwd) };
    const tasks = allTasks ? listedTasks(bot.threadId, allTasks) : undefined;
    // The aggregate only: a record projected onto one thread already carries
    // that thread's own activity.
    // Fold on the way out, so a closed thread's leftover activity does not
    // keep the bot working or waiting until the next task write.
    const folded = store.activityOf(bot.id, (task) => task.hidden !== true || task.threadId === bot.threadId);
    rest.activity = folded.activity;
    rest.busy = folded.busy;
    // As the aggregate itself (store.activityOf): a routine run's own task
    // never makes the bot read busy (2026-11-03).
    if (!rest.busy && allTasks?.some((task) => turnContinuationPending(task.threadId) && !task.routineRunId && (task.hidden !== true || task.threadId === bot.threadId))) {
      Object.assign(rest, HELD_ACTIVITY);
    }
    // An elevated selection is inert until the desktop confirms its exact
    // private reply. Every ordinary client sees the level the bot runs at: Ask
    // during that two-phase window, never a grant that may still roll back.
    // Otherwise the resolved default (Full on solo, Ask on shared/org) so a
    // record with no stored level still shows the approval level the turn will use.
    const visible = { ...rest, ...wireApprovalFields(bot, Boolean(approvalGrant && !approvalGrant.threadOnly)) };
    const lead = instructionsLead(visible.soul);
    // 2026-10-19: a bot-to-bot conversation's cards wait on the person, who
    // never sees that conversation (server/approvals/inter-bot-approvals.ts).
    const waitingApprovals = allTasks ? interBotWaiting(bot.id, allTasks) : [];
    // Both ends of a bot-to-bot conversation show it (inter-bot-conversations.ts);
    // an organization viewer gets the readable ones only (botForViewer).
    const botConversations = interBotConversations(bot.id, store.bots, undefined, (ownerId, threadId) => threadBusy(ownerId, threadId), threadHasMessages);
    const coordinated = threadsWithActiveCoordination();
    const level = approvalLevelOf(bot.id, bot.threadId);
    const waitingForTeammates = coordinated.has(bot.threadId) && !threadBusy(bot.id, bot.threadId);
    // 2026-11-09: what the bot waits on, named (server/approvals/waiting-on.ts)
    const waitingOn = botWaitingOn(bot, visible.activity, tasks);
    const waitingOnTeammates = botWaitingOnTeammates(bot, waitingForTeammates, tasks, coordinated);
    return { ...visible, waitingForTeammates,
      ...(waitingOn ? { waitingOn } : {}),
      ...(waitingOnTeammates.length ? { waitingOnTeammates } : {}),
      ...(level ? { approvalSetting: level.setting, ...(level.applied ? { approvalApplied: level.applied } : {}) } : {}),
      ...(waitingApprovals.length ? { waitingApprovals } : {}),
      ...(botConversations.length ? { botConversations } : {}),
      mainThreadId: botMainThread(bot.id),
      // #2092: the folder the settings show when the bot has none of its own
      ...workFolderFor(bot),
      ...(isOrganization() ? { turnPayerDefault: defaultTurnPayerFor(bot) } : {}),
      ...pictures(bot.modelSelection, bot),
      ...(externalRuntime?.(bot.id) ? { researchUnavailable: true as const } : {}),
      avatarUrl: visible.avatarUrl ?? null, ...(lead ? { instructionsLead: lead } : {}), ...(tasks ? { tasks: tasks.map((task) => wireTask(task, bot.modelSelection, coordinated, bot)) } : {}) };
  };

  /** The open card a waiting bot waits on: its selected thread first, then
   * every listed thread that waits on the person (a routine run's own
   * question is shown with the run). */
  function botWaitingOn(bot: BotRecord, activity: BotRecord["activity"], tasks: readonly TaskRecord[] | undefined): WaitingOnCard | undefined {
    const waiting = (tasks ?? []).filter((task) => task.activity === "waiting-on-you" && task.hidden !== true && !task.routineRunId);
    if (activity !== "waiting-on-you" && !waiting.length) return undefined;
    const threads = [...(activity === "waiting-on-you" ? [bot.threadId] : []), ...waiting.map((task) => task.threadId)];
    return waitingOnCard(threads, (threadId) => store.messagesFor(threadId), liveCardKind);
  }
  /** The teammates a bot's idle conversations wait on: each named, with the work it still owes and the conversation that holds it (#6031). */
  function botWaitingOnTeammates(bot: BotRecord, selectedWaits: boolean, tasks: readonly TaskRecord[] | undefined, coordinated: ReadonlySet<string>): WireTeammateWait[] {
    const threads = [...(selectedWaits ? [bot.threadId] : []),
      ...(tasks ?? []).filter((task) => coordinated.has(task.threadId) && !task.busy && task.hidden !== true).map((task) => task.threadId)];
    if (!threads.length) return [];
    const handoffs = [...new Set(threads)].flatMap((threadId) => outstandingDirect(threadId)).filter((handoff) => handoff.botId !== bot.id);
    return teammateWaits(handoffs, (id) => store.bot(id)?.name);
  }

  /** A bot-to-bot conversation is listed once its thread holds a message
   * (inter-bot-conversations.ts, #1502). One row read at most. */
  function threadHasMessages(_ownerId: string, threadId: string): boolean {
    try {
      return store.messagesTail(threadId, 1).messages.length > 0;
    } catch {
      return true;
    }
  }

  /** The correlated private response carries the requested value so Electron
   * can validate it before sending the confirmation that makes it effective. */
  const wireTrustedApprovalBot = (bot: NonNullable<ReturnType<typeof store.bot>>) => {
    const { resumeCursors: _resumeCursors, tasks: allTasks, approvalModeFallback: _approvalModeFallback, antigravityAutoGrant: _grant, antigravityAuto: _offer, approvalGrant: _approvalGrant, lastProfileRequestId: _lastProfileRequestId, lastTeamSetupReceipt: _lastTeamSetupReceipt, packageBase: _packageBase, perspicax: _perspicax, assignedSkills: _assignedSkills, temporary: _temporary, createdByBot: _createdByBot, remoteCwd, ...stored } = bot;
    const rest = { ...stored, ...shownFolder(remoteCwd) };
    const tasks = allTasks ? listedTasks(bot.threadId, allTasks) : undefined;
    const coordinated = threadsWithActiveCoordination();
    return { ...rest, ...wireApprovalFields(bot), mainThreadId: botMainThread(bot.id), avatarUrl: rest.avatarUrl ?? null, ...(tasks ? { tasks: tasks.map((task) => wireTask(task, bot.modelSelection, coordinated)) } : {}) };
  };

  return { wireTask, listedTasks, shownBotActivity, wireBot, wireTrustedApprovalBot, botWaitingOn, botWaitingOnTeammates, threadHasMessages };
}
