// @ts-nocheck
// #1388 wave 4 step 3: runGroupMemberTurn phase. Never imports server/index.ts.
import type { GroupMemberTurnHost } from "./group-member-turn-types.ts";
import { UNPROVEN_ENGINE_REFUSAL } from "../mail/bot-inbound-mail.ts";
import { confinedEngineTurn } from "./unproven-turn.ts";
import { NO_ENGINE_PERSON } from "../bots/bot-engine.ts";
import { followHostModel } from "../machine-turn-model.ts";
import { noteGroupTurn } from "../room-round-turns.ts";
import { machineTurnActivity } from "../workers.ts";
import { ROUTE_REFUSAL } from "../../shared/route-refusals.ts";
import { routineLineage } from "../engines/engine-access.ts";
import type { GroupMemberTurnCtx, GroupPrepareResult } from "./group-member-turn-ctx.ts";

/** The words Auto reads for a room turn: a goal run's goal and the work
 * handed to this member. An ordinary round has none. */
export function roomAutoText(ctx: Pick<GroupMemberTurnCtx, "operation" | "orchestration">): string {
  return [ctx.operation?.goalRun?.goal, ctx.orchestration?.turnInstructions].filter(Boolean).join("\n");
}

export function createPrepareGroupMemberTurn(host: GroupMemberTurnHost) {
  const {
    BOTMAIL_ENGINE_REFUSAL,
    accessCardFor,
    autoPickForTurn,
    enqueueOfflineTurn,
    beginInternalCapabilityGeneration,
    botmailConfined,
    cfg,
    cloudGuestDriven,
    cloudGuestDrivenHandoff,
    deliverableNotification,
    effectiveBotOwner,
    engineAccessNotice,
    engineDisplayName,
    failedTurnTool,
    groupSpeakers,
    guestDrivenTurns,
    guestEngineRefusal,
    localPrincipalId,
    localVmTargetForBot,
    modelSwitchRefusal,
    namesEngine,
    notifyAccess,
    orgEngineRefusal,
    ownerModelOfflineRefusal,
    policyModelRefusal,
    providerInstancesChanging,
    registry,
    replaceQueuedWorkerTurns,
    revokeEarlierTurnCapabilities,
    roomTurnAsker,
    roomTurnApprovalMode,
    roomTurnWork,
    roomTurnRuns,
    sandboxPrincipalForTurn,
    speakerTurnSelection,
    store,
    turnModelSwitches,
    turnResourceOwners,
    turnRoutineLineage,
    turnRoutinePayers,
    turnRoutineTriggers,
    turnRunFor,
    turnSpeakerPrincipals,
    turnSpeakers,
    turnTriggers,
    warmPayerAccountModels,
    workspaceMaintenance,
    destinationForBot,
  } = host;

  return async function prepareGroupMemberTurn(ctx: GroupMemberTurnCtx): Promise<GroupPrepareResult> {
    const groupId = ctx.groupId;
    const threadId = ctx.threadId;
    const botId = ctx.botId;
    const spoken = ctx.spoken;
    const cardContinuation = ctx.cardContinuation;
    const onDispatchError = ctx.onDispatchError;
    const isCancelled = ctx.isCancelled;
    const orchestration = ctx.orchestration;
    const operation = ctx.operation;
    const heldTurnId = ctx.heldTurnId;
  let card: any;
  let message: any;
  let next: any;
  let owner: any;
  let engine: any;

  if (workspaceMaintenance.active) {
    onDispatchError?.("A workspace backup or restore is in progress.");
    return { kind: "return", value: false };
  }
  if (isCancelled?.()) return { kind: "return", value: false };
  const group = store.group(groupId);
  const bot = store.bot(botId);
  const ownsThread = group?.dm
    ? group.threadId === threadId
    : Boolean(group && store.groupTaskByThread(group.id, threadId));
  if (!group || !bot || !ownsThread) return { kind: "return", value: false };
  const destination = destinationForBot({ host: bot.host, workers: host.registeredWorkers });
  if (destination.kind !== "fleet") {
    // The live queue: a copy taken when the server started would drop every other held turn (#5968).
    const queuedWorkerTurns = host.queuedWorkerTurns;
    // Never `host` here: it would shadow the factory's host, read one line above.
    const botHost = bot.host;
    const deviceId = destination.kind === "worker" ? destination.deviceId : botHost?.kind === "machine" ? botHost.deviceId : null;
    const deviceUserId = botHost?.kind === "machine" ? botHost.userId : "";
    // Which line this hold answers. An ordinary room round passes none of
    // the three ids above: it is the round's own line, and the operation
    // carries it. Falling back to the last thing a person wrote keeps the hold
    // real whatever called this turn; without it the round was reported as
    // "held", queued nothing, and said nothing at all (#6019).
    const lastSpokenLine = store.messagesFor(threadId).filter((item) => item.role === "user").at(-1)?.id;
    const heldMessageId = heldTurnId ?? orchestration?.roomHandoffId ?? operation?.goalRun?.cardMessageId
      ?? operation?.humanRequestMessageId ?? (ctx.work?.askedIn || lastSpokenLine);
    const canHold = Boolean(deviceId && deviceUserId && heldMessageId);
    if (canHold) {
      const heldMessage = store.messagesFor(threadId).find((item) => item.id === heldMessageId);
      followHostModel({ store, bot, threadId, workers: host.registeredWorkers, host: bot.host, ...(host.hostedModels ? { hostedModels: host.hostedModels } : {}) });
      next = enqueueOfflineTurn({
        queued: queuedWorkerTurns,
        messageId: heldMessageId,
        deviceId,
        userId: deviceUserId,
        authorId: heldMessage?.sender?.id ?? localPrincipalId(),
        botId: bot.id
      });
      // The waiting line itself is the shared hold surface (see
      // replaceQueuedWorkerTurns): it names the computer, on both hold paths.
      if (next !== queuedWorkerTurns) replaceQueuedWorkerTurns(next);
    } else {
      // Never silent: a turn this server cannot hand to the computer is said.
      store.appendMessage(threadId, {
        role: "bot",
        kind: "activity",
        from: { botId: bot.id, name: bot.name, color: bot.color },
        tool: machineTurnActivity("cannotHold", undefined, false, { botName: bot.name }),
      });
    }
    if (orchestration) {
      orchestration.result.outcome = "held";
      orchestration.result.replyText = "";
      orchestration.result.stopReason = null;
    }
    noteGroupTurn(spoken, botId);
    return { kind: "return", value: true };
  }
  if (bot.approvalGrant) {
    onDispatchError?.(`${bot.name}'s approval level is still being confirmed — skipped this round`);
    return { kind: "return", value: true };
  }
  revokeEarlierTurnCapabilities(threadId);
  noteGroupTurn(spoken, botId);
  // Must be the SAME resolver the readiness re-check uses below, or a Primary Bot's
  // delegated Full elevation makes the two disagree by construction: every
  // such room turn then reads as "settings changed", retries once, and
  // settles as busy without ever dispatching.
  const preparedApprovalMode = roomTurnApprovalMode(bot, threadId, orchestration);
  const preparedSelection = { ...bot.modelSelection };
  // Auto (docs/plans/2026-10-08-auto-model.md): a goal run's step or a room
  // hand-off is work handed out (worker pick on its text); an ordinary
  // round runs on the orchestration model. The bot keeps its base model.
  // Organization server (slice 3, D13): a room turn needs engine access for
  // the person whose message it answers, as a Direct turn does; work handed
  // on, for the person who asked for it (server/turns/room-work-asker.ts).
  const asker = roomTurnAsker({ threadId, groupId, nodeId: orchestration?.roomHandoffId, askedIn: orchestration?.askedIn ?? operation?.askedIn, work: ctx.work, cardId: cardContinuation ? heldTurnId : undefined });
  if (asker.gone) {
    if (orchestration) orchestration.result.outcome = "cancelled";
    return { kind: "return", value: true };
  }
  if (asker.unknown) {
    if (orchestration) orchestration.result.outcome = "cancelled";
    onDispatchError?.(ROUTE_REFUSAL.sourceGone);
    return { kind: "return", value: true };
  }
  const roomAccessSpeaker: TurnSpeaker = asker.speaker;
  const roomSpeakerId = roomAccessSpeaker.origin === "person" ? roomAccessSpeaker.principalId : undefined;
  const roomAuto = bot.modelSelection.auto === true ? autoPickForTurn({
    bot, threadId,
    speaker: roomAccessSpeaker,
    role: orchestration ? "worker" : "orchestration",
    text: roomAutoText(ctx),
    // #8129: read by the decision model before this phase (group-member-turn.ts)
    ...(ctx.autoTaskClass ? { taskClass: ctx.autoTaskClass } : {})
  }) : null;
  // #1137, #1154: the bot's model cannot run for the person who wrote (no
  // credentials of theirs for its engine, or their session does not offer
  // it), so the bot answers with a model they can run, for this turn only.
  if (!roomAuto && roomSpeakerId && !cardContinuation) {
    warmPayerAccountModels(bot, roomAccessSpeaker);
  }
  const roomSwitch = !roomAuto && roomSpeakerId
    ? speakerTurnSelection(bot, roomAccessSpeaker)
    : null;
  const roomOwnDefault = roomSwitch?.selection ?? null;
  if (roomSwitch) {
    turnModelSwitches.set(threadId, { botId: bot.id, requested: roomSwitch.requested, actual: roomSwitch.selection, principalId: roomSpeakerId!.trim().toLowerCase() });
    roomTurnRuns.set(threadId, { botId: bot.id, run: turnRunFor(roomSwitch.selection, roomSwitch.requested) });
  } else {
    turnModelSwitches.delete(threadId);
    roomTurnRuns.delete(threadId);
  }
  const roomSelection = roomAuto?.pick.selection ?? roomOwnDefault ?? bot.modelSelection;
  /** The selection this room turn runs: the Auto pick while the bot is still
   * on Auto, or the person's own default model (#1137). */
  const roomTurnSelection = (ready: BotRecord): ModelSelection => roomOwnDefault ?? (roomAuto && ready.modelSelection.auto === true ? roomSelection : ready.modelSelection);
  const instance = registry.get(roomSelection.instanceId);
  const userName = cfg.profile?.name?.trim() || "User";
  if (providerInstancesChanging.has(roomSelection.instanceId)) {
    onDispatchError?.(`${bot.name}'s provider account is being updated — try again shortly`);
    return { kind: "return", value: true };
  }
  const roomPolicyRefusal = instance ? policyModelRefusal(instance) : undefined;
  const roomModelRefusal = modelSwitchRefusal(roomSelection.instanceId, roomSelection.model, effectiveBotOwner(bot));
  // A room turn a guest drives on a Cloud home is confined like a guest's
  // own conversation, or refused on an engine that cannot be.
  if (!groupSpeakers.has(threadId)) { guestDrivenTurns.delete(threadId); host.unprovenTurns?.delete(threadId); }
  // work a text's turn handed to this room asks before each action, as that turn does (index-leaves/botmailConfined.ts)
  const roomUnprovenBy: string | null = botmailConfined.handedOn?.(orchestration?.roomHandoffId) ?? botmailConfined.unprovenBy?.(threadId) ?? null;
  const roomGuestConfined = cloudGuestDriven(threadId) || cloudGuestDrivenHandoff(orchestration?.roomHandoffId) || roomUnprovenBy !== null || botmailConfined(threadId);
  const roomEngineConfinement = instance ? confinedEngineTurn(instance, roomGuestConfined, roomUnprovenBy !== null && !cloudGuestDriven(threadId) && (!botmailConfined(threadId) || botmailConfined.cards(threadId))) : "none";
  const roomGuestRefusal = roomEngineConfinement !== "refused" ? undefined
    : roomUnprovenBy !== null ? UNPROVEN_ENGINE_REFUSAL
    : cloudGuestDriven(threadId) || !botmailConfined(threadId) ? guestEngineRefusal(threadId) : BOTMAIL_ENGINE_REFUSAL;
  if (!instance || roomPolicyRefusal || roomModelRefusal || roomGuestRefusal) {
    message = roomPolicyRefusal ?? roomModelRefusal ?? roomGuestRefusal ?? (namesEngine(roomSelection) ? `${bot.name}'s model is unavailable` : NO_ENGINE_PERSON);
    store.appendMessage(threadId, {
      role: "bot",
      kind: "activity",
      from: { botId: bot.id, name: bot.name, color: bot.color },
      tool: failedTurnTool(message)
    });
    onDispatchError?.(message);
    return { kind: "return", value: true };
  }
  // A room turn no person asked for (a goal routine, other automation)
  // marks its thread, so a bot hop it starts carries the routine lineage.
  // One that goes on sets them again too: another person's turn may have run since.
  if (roomAccessSpeaker.origin === "person") {
    turnRoutineLineage.delete(threadId);
    turnRoutinePayers.delete(threadId);
    turnRoutineTriggers.delete(threadId);
  } else {
    turnRoutineLineage.add(threadId);
    // a room routine runs on this bot's owner's credentials; a routine's
    // hand-off keeps the routine's own payer and trigger
    const hop = roomAccessSpeaker.origin === "peer" ? roomAccessSpeaker : undefined;
    owner = hop?.routinePayer ?? effectiveBotOwner(bot);
    if (owner) turnRoutinePayers.set(threadId, owner);
    if (hop?.routineTrigger) turnRoutineTriggers.set(threadId, hop.routineTrigger);
    else turnRoutineTriggers.delete(threadId);
  }
  const roomAccessRefusal = cardContinuation ? null
    : orgEngineRefusal(bot, instance, roomAccessSpeaker, roomTurnSelection(bot).model) ?? ownerModelOfflineRefusal(bot, instance, roomAccessSpeaker, roomTurnSelection(bot).model);
  if (roomAccessRefusal) {
    engine = engineDisplayName(instance);
    card = accessCardFor(bot, roomAccessRefusal, engine);
    store.appendMessage(threadId, {
      role: "bot",
      kind: "access",
      from: { botId: bot.id, name: bot.name, color: bot.color },
      access: card
    });
    const notice = engineAccessNotice(roomAccessRefusal.reason, engine, roomAccessRefusal);
    notifyAccess(deliverableNotification("turn-failed", bot, threadId, notice, { avatarUrl: bot.avatarUrl }), card);
    if (orchestration) {
      orchestration.result.outcome = "dispatch_failed";
      orchestration.result.replyText = "";
    }
    onDispatchError?.(notice);
    return { kind: "return", value: true };
  }
  // One turn per bot at a time, across BOTH engines. Without this a bot
  // could run its 1:1 turn and a room turn concurrently — two provider
  // processes, interleaved token spend, and an interrupt that only ever
  // reached one of them. Callers wait for a busy member before getting here
  // (waitForChatRoomMember / the goal wait), so this is the last-line guard
  // for the narrow window in which a 1:1 re-claims the bot between that wait
  // settling and this turn starting. #2382: the same test as that wait, so a
  // conversation only waiting on a person's answer never skips the member.
  if (store.busyForRoom(bot.id)) {
    if (orchestration) {
      orchestration.result.outcome = "busy";
      return { kind: "return", value: true };
    }
    message = `${bot.name} is busy in another conversation — skipped this round`;
    store.appendMessage(threadId, {
      role: "bot",
      kind: "activity",
      from: { botId: bot.id, name: bot.name, color: bot.color },
      tool: { name: message, ok: false }
    });
    onDispatchError?.(message);
    return { kind: "return", value: true };
  }
  const internalGeneration = beginInternalCapabilityGeneration(threadId);
  const roomRoutine = routineLineage(roomAccessSpeaker);
  const roomPrincipal = sandboxPrincipalForTurn({
    botOwnerPrincipalId: effectiveBotOwner(bot),
    routine: roomRoutine,
    speakerPrincipalId: roomSpeakerId,
    roomCreatorPrincipalId: group.createdBy ?? group.humanIds?.[0]
  });
  // work a routine without the saved secrets handed to this room (index-leaves/botmailConfined.ts)
  turnSpeakers.set(threadId, !roomSpeakerId && botmailConfined.withheldHandoff?.(orchestration?.roomHandoffId) ? { ...roomAccessSpeaker, withoutSecrets: true } : roomAccessSpeaker);
  // the usage ledger books work that goes on to whoever asked for it too
  if ((orchestration?.roomHandoffId || cardContinuation) && roomSpeakerId && host.IDENTITY.kind === "perspicax" && turnTriggers.get(threadId)?.principalId !== roomSpeakerId) {
    turnTriggers.set(threadId, { kind: "user", principalId: roomSpeakerId });
  }
  turnSpeakerPrincipals.set(threadId, (roomAccessSpeaker.origin === "peer" ? roomAccessSpeaker.principalId : undefined) ?? roomPrincipal ?? "");
  if (roomGuestConfined) guestDrivenTurns.set(threadId, internalGeneration);
  if (roomUnprovenBy) host.unprovenTurns?.set(threadId, { generation: internalGeneration, source: roomUnprovenBy });
  // A room turn is never provably the owner's alone (server/lending-memory.ts).
  const resourceOwner: TurnOwner = { threadId, generation: internalGeneration };
  turnResourceOwners.set(threadId, resourceOwner);
  let roomVmTarget: ReturnType<typeof localVmTargetForBot> | null = null;
        ctx.bot = bot;
    ctx.card = card;
    ctx.destination = destination;
    ctx.engine = engine;
    ctx.group = group;
    ctx.instance = instance;
    ctx.internalGeneration = internalGeneration;
    ctx.message = message;
    ctx.next = next;
    ctx.owner = owner;
    ctx.preparedApprovalMode = preparedApprovalMode;
    ctx.preparedSelection = preparedSelection;
    ctx.resourceOwner = resourceOwner;
    ctx.roomAccessSpeaker = roomAccessSpeaker;
    ctx.roomWork = asker.work;
    roomTurnWork.set(threadId, asker.work);
    ctx.roomGuestConfined = roomGuestConfined;
    ctx.roomEngineConfinement = roomEngineConfinement;
    ctx.roomPrincipal = roomPrincipal;
    ctx.roomRoutine = roomRoutine;
    ctx.roomSpeakerId = roomSpeakerId;
    ctx.roomTurnSelection = roomTurnSelection;
    ctx.roomVmTarget = roomVmTarget;
    ctx.userName = userName;
    return { kind: "continue", ctx };
  };
}
