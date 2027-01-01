// @ts-nocheck
// #1383: runGroupMemberTurn launch composer. Never imports server/index.ts.
// Awaits stay in this function so finally still runs on the original return paths.
import { LOCAL_VM_STARTING } from "../computer/auto-vm-claims.ts";
import type { GroupMemberTurnHost } from "./group-member-turn-types.ts";
import type { GroupMemberTurnCtx } from "./group-member-turn-ctx.ts";
import { enterGlobalTurn } from "./global-turn-limit.ts";
import { createFinishGroupMemberTurn } from "./group-member-turn-finish.ts";
import { createPrepareRoomMemberTools, createClaimRoomMemberTurn } from "./group-member-turn-launch-tools.ts";
import { createMountRoomMemberTurn } from "./group-member-turn-launch-mount.ts";
import { createBuildRoomMemberPrompt } from "./group-member-turn-launch-prompt.ts";
import { createGuardRoomMemberDispatch, createBeginRoomMemberOutcome } from "./group-member-turn-launch-dispatch.ts";
import { createSettleRoomMemberTurn } from "./group-member-turn-launch-after.ts";
import { finishedWithoutSummaryLine, ROOM_SUMMARY_REASK, roomTurnReply } from "../room-reply.ts";
import { DEFAULT_ROOM_AUTOMATIC_REPLIES } from "../../shared/room-reply-limit.ts";
import { noteGroupTurn, roomReplyBudget, turnsSince } from "../room-round-turns.ts";
import { START_WARM_MS, START_WARM_WAIT_PERSON_MS } from "../sandbox/sandbox-stdio-mcp.ts";
import { stdioMcpWarmUnattended } from "../sandbox/stdio-mcp-warm-unattended.ts";
import { chainedMentionResponders } from "./room-mention-chain.ts";

export { roomSubagentModel } from "./group-member-turn-room-model.ts";

/** `${threadId}:${botId}` of a member being re-asked for the result its
 * turn did not post (one re-ask per turn). */
const summaryReasks = new Set<string>();

export function createLaunchGroupMemberTurn(host: GroupMemberTurnHost) {
  const tools = createPrepareRoomMemberTools(host);
  const claimRoomMemberTurn = createClaimRoomMemberTurn(host);
  const mount = createMountRoomMemberTurn(host);
  const buildRoomMemberPrompt = createBuildRoomMemberPrompt(host);
  const guardRoomMemberDispatch = createGuardRoomMemberDispatch(host);
  const beginRoomMemberOutcome = createBeginRoomMemberOutcome(host);
  const settleRoomMemberTurn = createSettleRoomMemberTurn(host);
  const { finishCatch, finishFinally, bindRoomLease } = createFinishGroupMemberTurn(host);

  return async function launchGroupMemberTurn(ctx: GroupMemberTurnCtx): Promise<boolean> {
    const budget = roomReplyBudget(ctx.spoken, host.cfg.rooms?.automaticReplies ?? DEFAULT_ROOM_AUTOMATIC_REPLIES);
    ctx.retainRoomVmLease = false;
    ctx.roomSpeaker = undefined;
    ctx.providerDispatched = false;
    ctx.setupStallCause = undefined;
    ctx.unregisterSetupStall = () => {};
    ctx.roomComputerKind = null;
    ctx.roomVpsBotId = null;
    ctx.roomScreenBotId = null;
    ctx.roomHandoffSourceSucceeded = false;
    ctx.roomHandoffSourceStalled = false;
    ctx.roomClaimFailure = undefined;
    let release: (() => void) | undefined;
    bindRoomLease(ctx);
    try {
      tools.prepareRoomImages(ctx);
      if (ctx.roomAttachmentsHold) await ctx.roomAttachmentsHold;
      // Frames after the hold so ffmpeg reads the plain clip (content-at-rest).
      if (ctx.usesNativeImageInput && !ctx.cardContinuation) {
        for (const video of ctx.burstVideos ?? []) {
          ctx.burstImages.push(...await host.videoFramesWithin(ctx.burstImages.length, [video]));
        }
        ctx.latestVideoFrames = await host.videoFramesWithin(
          ctx.burstImages.length + (ctx.resolvedLatestImages?.images?.length ?? 0),
          ctx.resolvedLatestImages?.videos ?? [],
        );
      }
      tools.placeAndSkills(ctx);
      if (ctx.instance.adapter.capabilities.customMcp === true) {
        await host.refreshMcpOAuth(ctx.bot);
        await host.prepareMcpServers(ctx.bot);
        tools.mountCustomMcp(ctx);
      }
      const perspicaxArgs = tools.perspicaxArgs(ctx);
      if (perspicaxArgs) tools.applyPerspicax(ctx, await host.perspicaxTurnIntegration(perspicaxArgs));
      const claimed = claimRoomMemberTurn(ctx);
      if (claimed !== undefined) return claimed;
      if (host.getLeafHost) {
        const current = () => !ctx.isCancelled?.() && host.groupSpeakers.get(ctx.threadId) === ctx.roomSpeaker &&
          host.activeInternalGenerationByThread.get(ctx.threadId) === ctx.internalGeneration;
        const slot = enterGlobalTurn(host.getLeafHost(), ctx.threadId, ctx.internalGeneration, current);
        release = typeof slot === "function" ? slot : await slot;
        if (!release || !current()) return false;
      }
      if (ctx.roomNeedsBrowser) {
        const browser = await host.browserIntegration(ctx.readyBot.id, ctx.readyBot.browserProfile, { threadId: ctx.threadId, generation: ctx.internalGeneration });
        if (browser) ctx.integrations.browser = browser.integration;
      }
      const browserGate = mount.afterBrowser(ctx);
      if (browserGate !== undefined) return browserGate;
      if (ctx.roomTeamComputer) {
        const attached = await host.attachTeamBoat(ctx.roomTeamComputer, ctx.readyBot.id, ctx.resourceOwner, host.canWorkOnCloud(host.cloudEngine(ctx.instance)));
        const teamGate = mount.afterTeamBoat(ctx, attached);
        if (teamGate !== undefined) return teamGate;
      }
      mount.beginDesktop(ctx);
      // #6000: a room routine has no ctx.opts; derive unattended from the
      // room's routine speaker (ctx.roomRoutine).
      const unattended = stdioMcpWarmUnattended({
        automationSource: ctx.opts?.automationSource,
        unattended: ctx.opts?.unattended,
        peerAsk: ctx.opts?.peerAsk,
        roomRoutine: ctx.roomRoutine,
      });
      // #6000: one warm deadline for personal and plugin mounts together.
      const deadlineAt = Date.now() + (unattended ? START_WARM_MS : START_WARM_WAIT_PERSON_MS);
      const personalMcp = await host.mountPersonalMcp(ctx.integrations, {
        botId: ctx.readyBot.id, threadId: ctx.threadId, generation: ctx.internalGeneration,
        customMcp: ctx.instance.adapter.capabilities.customMcp === true, principal: ctx.roomPlace.principal,
        // a personal MCP server on the person's own computer is mounted only in
        // a turn whose network leaves from that computer (the egress proxy of
        // group-member-turn-launch-dispatch.ts)
        onComputer: ctx.roomPlace.target === "user-desktop",
        ownComputerMcp: ctx.instance.adapter.capabilities.ownComputerMcp === true,
        unattended, deadlineAt,
      });
      if (personalMcp?.githubWithheld?.length) ctx.roomGithubWithheld = [...(ctx.roomGithubWithheld ?? []), ...personalMcp.githubWithheld];
      if (personalMcp?.starting?.length) ctx.roomMcpStarting = [...(ctx.roomMcpStarting ?? []), ...personalMcp.starting];
      // the person's own servers the address check left out, each with its reason
      if (personalMcp?.leftOut?.length) ctx.roomMcpLeftOut = [...(ctx.roomMcpLeftOut ?? []), ...personalMcp.leftOut];
      const plugins = await host.mountPluginMcp(ctx.integrations, {
        botId: ctx.readyBot.id, threadId: ctx.threadId, generation: ctx.internalGeneration,
        customMcp: ctx.instance.adapter.capabilities.customMcp === true, principal: ctx.roomPlace.principal,
        unattended, deadlineAt,
      });
      if (plugins?.githubWithheld?.length) ctx.roomGithubWithheld = [...(ctx.roomGithubWithheld ?? []), ...plugins.githubWithheld];
      if (plugins?.starting?.length) ctx.roomMcpStarting = [...(ctx.roomMcpStarting ?? []), ...plugins.starting];
      const pluginGate = mount.afterPlugins(ctx);
      if (pluginGate !== undefined) return pluginGate;
      mount.defineScreens(ctx);
      {
        const {
          roomTeamComputer, roomPlan, resourceOwner, readyBot, instance, threadId, roomRemote, integrations,
          internalGeneration, readyGroup, isCancelled, roomSpeaker, failRoomClaim, roomSetupIsCurrent, showClaimedScreen,
        } = ctx;
        const {
          mountHostComputer, turnProvider, vpsThreadStarted, mountBotVps, boat, boatNotConfigured, mountBotBoat,
          cloudEngine, placeUnavailable, localVmTargetForThread, bindTurnComputer, localVmImageBusy, localVmModeChangeBusy,
          localVmLifecycleBusy, localVmLeaseFor, localVmOwnerBusy, localVmMode, cfg, localVmSeatPool, localVmThreadTargets,
          localVmActiveThreads, localVmIdleFor, readyLocalVmForTurn, containerComputerMcp, controlIntegration, asPlaceFailure,
          store, groupSpeakers, activeInternalGenerationByThread,
        } = host;
  try {
    if (!roomTeamComputer && roomPlan.computer === "local") {
      integrations.localComputer = await mountHostComputer(
        resourceOwner, readyBot.id, instance.adapter.capabilities.localComputerMcp === true, failRoomClaim);
      if (!roomSetupIsCurrent()) return false;
      ctx.roomComputerKind = "local";
    }
    if (!roomTeamComputer && !roomRemote.skipRemote && roomPlan.computer === "cloud") {
      if (turnProvider(readyBot) === "vps") {
        vpsThreadStarted(readyBot.id, threadId);
        ctx.roomVpsBotId = readyBot.id;
        const mounted = await mountBotVps(readyBot, resourceOwner, { start: true, onClaimed: showClaimedScreen });
        if (!roomSetupIsCurrent()) return false;
        if (!("integration" in mounted)) throw new Error(mounted.problem ?? "the VPS computer could not be created or reached");
        integrations.localComputer = mounted.integration;
        ctx.roomComputerKind = "vps";
      } else {
        if (!boat.boatConfigured(cfg)) throw boatNotConfigured(readyBot, "room");
        // As in a bot thread: created or woken by the member's first
        // computer call, never by the room message itself.
        integrations.localComputer = mountBotBoat(readyBot, resourceOwner, { source: "room", onClaimed: showClaimedScreen, onRejected: failRoomClaim });
        ctx.roomComputerKind = "box";
      }
    }

    // Room and Goal turns use the speaker's desktop, never the coordinator's.
    // Claim the same lease as direct turns before asynchronous VM setup.
    if (readyBot.computer === "vm") {
      if (instance.adapter.capabilities.computerMcp !== true) {
        throw placeUnavailable("vm", { state: "vm-cannot", params: { bot: readyBot.name, model: cloudEngine(instance, readyBot.modelSelection.model).name }, source: "room" }, false);
      }
      // A distinct identity fences cleanup even in shared mode on the same room thread.
      const target = { ...localVmTargetForThread(readyBot.id, threadId) };
      await bindTurnComputer(resourceOwner, `computer:vm:${target.key}`, true);
      if (localVmImageBusy || localVmModeChangeBusy || localVmLifecycleBusy.has(target.key)) {
        throw new Error("this Local VM is being started, stopped, or replaced");
      }
      if (!localVmLeaseFor(target).claim(threadId, readyBot.id, localVmOwnerBusy)) {
        throw new Error("this Local VM is already being used by another turn");
      }
      if (localVmMode(cfg) === "pool") localVmSeatPool.touch(threadId);
      ctx.roomVmTarget = target;
      localVmThreadTargets.set(threadId, target);
      localVmActiveThreads.set(target.key, threadId);
      localVmIdleFor(target).touch();
      const setupIsCurrent = () => !isCancelled?.() &&
        groupSpeakers.get(threadId) === roomSpeaker &&
        activeInternalGenerationByThread.get(threadId) === internalGeneration &&
        store.group(readyGroup.id)?.memberIds.includes(readyBot.id) === true &&
        store.bot(readyBot.id)?.busy === true;
      const prepare = async () => {
        const vm = await readyLocalVmForTurn(readyBot.id, target, setupIsCurrent);
        if (!setupIsCurrent()) {
          return null;
        }
        if (!vm.ready || !vm.runtime) throw new Error(vm.problem ?? "the Local VM is not ready");
        const owner = localVmLeaseFor(target).current(localVmOwnerBusy);
        if (owner?.threadId !== threadId || owner.botId !== readyBot.id) {
          throw new Error("the Local VM lease expired while preparing the turn");
        }
        return vm;
      };
      const control = () => controlIntegration(readyBot.id, threadId, internalGeneration, { localVmTarget: target });
      if (unattended) {
        const seen = await host.containerComputerStatus(undefined, undefined, target, { sameBootDesktop: true });
        if (!setupIsCurrent()) return false;
        if (!seen.runtime) throw new Error(seen.problem ?? "The Local VM runtime is unavailable");
        host.autoVmClaims.set(threadId, {
          owner: resourceOwner, lazy: true, localVm: true, label: "the Local VM", onRejected: failRoomClaim,
          pendingReason: LOCAL_VM_STARTING,
          claim: async () => {
            if (!setupIsCurrent()) throw new Error("The room turn has ended");
            const vm = await prepare().catch(async error => {
              throw await asPlaceFailure(error, "vm", "room", readyBot);
            });
            if (!vm) throw new Error("The room turn has ended");
          },
        });
        integrations.localComputer = containerComputerMcp(seen.runtime, control(), target, undefined, !seen.ready);
      } else {
        const vm = await prepare();
        if (!vm) return false;
        integrations.localComputer = containerComputerMcp(vm.runtime, control(), target);
      }
    }
  } catch (error) {
    const place = roomPlan.computer;
    if (place !== "cloud" && place !== "vm" && place !== "local") throw error;
    throw await asPlaceFailure(error, place, "room", readyBot, turnProvider(readyBot) === "vps" ? "vps" : "box");
  }
      }
      await buildRoomMemberPrompt(ctx);
      // The start-up probe of this engine is part of setup: wait for it before the claim below.
      const ownEngineRead = typeof host.engineRead === "function" ? host.engineRead(ctx.instance.instanceId) : host.enginesRead;
      if (ownEngineRead) await ownEngineRead;
      if (!ctx.cardContinuation && ctx.bot.memoryEnabled !== false && host.autoRecallEnabled(host.cfg) && host.semanticEmbeddingEndpoint(host.cfg)) {
        await host.prepareSemanticRecall(ctx.bot.id, host.recallQuery(ctx.resolvedLatestImages.text));
      }
      if (ctx.skillAuthoring) ctx.skillAuthoringClaim.claimed = true;
      await host.pendingCancelledProviderHandshakes.waitForClear(ctx.threadId);
      const preDispatch = guardRoomMemberDispatch(ctx);
      if (preDispatch !== undefined) return preDispatch;
      const outcome = await beginRoomMemberOutcome(ctx);
      // Let the next speaker (even a re-ask on this thread) take the slot.
      release?.();
      release = undefined;
      const settled = settleRoomMemberTurn(ctx, outcome);
      if (settled !== undefined) return settled;
      {
        const {
          orchestration, internalGeneration, isCancelled, hop, group, bot, threadId, spoken, operation,
          groupId, onProviderHandshakeStarted, onProviderHandshakeSettled, skillAuthoringClaim, runGroupMemberTurn, onDispatchError,
        } = ctx;
        // The room hears the turn's final message, never its working notes:
        // chained mentions are read from it alone. An orchestrated turn keeps
        // its whole text in orchestration.result (a decision envelope may
        // span several messages).
        const replyText = roomTurnReply(ctx.turnTexts ?? []);
        const { coordinator, MAX_GROUP_HOPS, store, mentionedBots, reachablePeers, roomResponders, waitForChatRoomMember } = host;
  // A chat turn that settled without a final message leaves the room with
  // nothing to read. Say so, and ask once for a short result: the re-ask is
  // the member's own next turn, so it answers with what it just did.
  if (!orchestration && outcome === "settled" && ctx.turnCompletedOk && !replyText && !isCancelled?.()) {
    const current = store.group(group.id);
    if (!(current && !current.dm && current.holds?.[bot.id])) {
      const reaskKey = `${threadId}:${bot.id}`;
      const reasking = !summaryReasks.has(reaskKey);
      store.appendMessage(threadId, {
        role: "bot",
        kind: "activity",
        from: { botId: bot.id, name: bot.name, color: bot.color },
        tool: { name: finishedWithoutSummaryLine(bot.name, reasking), ok: false },
      });
      if (!reasking) return true;
      summaryReasks.add(reaskKey);
      try {
        return await runGroupMemberTurn(
          groupId,
          threadId,
          bot.id,
          hop,
          spoken,
          ROOM_SUMMARY_REASK,
          onDispatchError,
          isCancelled,
          onProviderHandshakeStarted,
          onProviderHandshakeSettled,
          skillAuthoringClaim,
          undefined,
          operation,
          0,
          undefined,
          ctx.roomWork,
        );
      } finally {
        summaryReasks.delete(reaskKey);
      }
    }
  }
  // chained mentions: a member's reply can summon teammates, up to MAX_GROUP_HOPS.
  // A bot that already spoke answers a direct @mention again unless it took a
  // turn since this reply. A turn that handed work out this execution is waiting
  // on its teammates' results, which resume it: a name in its reply is context,
  // not a new participant (upstream c418456019, room-coordination "incidental mentions").
  const roomRootId = orchestration?.coordination?.id ?? internalGeneration;
  const roomRoot = coordinator.node(roomRootId);
  const handedOut = roomRoot !== undefined
    && coordinator.children(roomRootId).some((child: { createdAt: number }) => child.createdAt >= (roomRoot.startedAt ?? 0));
  if (
    (orchestration?.followMentions ?? true) &&
    !handedOut &&
    !orchestration?.roomHandoffId &&
    // Since #2390 every room turn opens its own runtime root under this id:
    // only a node the runtime dispatched skips the mention hop, not that root.
    (!coordinator.has(internalGeneration) || (ctx.roomRootOpened && !orchestration?.coordination)) &&
    !isCancelled?.() &&
    hop < MAX_GROUP_HOPS &&
    replyText.trim()
  ) {
    const members = group.memberIds
      .map((id) => store.bot(id))
      .filter((b): b is NonNullable<typeof b> => Boolean(b) && b!.id !== bot.id);
    // A mention of a section peer who is NOT in the room reaches nobody:
    // no turn, no error, just a name in the reply that looks like it did
    // something. Say so in the room, where the person who can fix it  -  by
    // adding them  -  is the one reading. Only reachable peers are checked,
    // so the chip never names a bot this one could not contact anyway.
    const missed = mentionedBots(
      replyText,
      reachablePeers(store.bots, bot).filter((peer) => !group.memberIds.includes(peer.id)),
    );
    for (const peer of missed) {
      store.appendMessage(threadId, {
        role: "bot",
        kind: "activity",
        tool: {
          name: `${peer.name} isn't in this room, so that mention didn't reach them. Add them to the room to bring them in.`,
          ok: false
        }
      });
    }
    // A bot that spoke earlier answers a mention by its own name (not @everyone)
    // again, unless it took a turn since this reply.
    const spokeBeforeReply = new Set(spoken);
    const answeredSince = turnsSince(spoken);
    const named = new Set(mentionedBots(replyText, members).map((member: { id: string }) => member.id));
    // A bot's mention never starts a turn of another person's bot (#3263).
    for (const next of chainedMentionResponders(replyText, members, bot, roomResponders)) {
      if (isCancelled?.()) return false;
      if (spokeBeforeReply.has(next.id) ? answeredSince(next.id) > 0 || !named.has(next.id) : spoken.has(next.id)) continue;
      // A person already called this bot. Leave its first turn to the direct
      // responder loop, even if another bot also names it before it speaks.
      if (!spoken.has(next.id) && operation?.botIds.has(next.id)) continue;
      const reply = await budget.beforeTurn(operation ? () => waitForChatRoomMember(operation, threadId, next) : undefined);
      if (reply === "cancel") return false;
      if (reply === "skip") {
        noteGroupTurn(spoken, next.id);
        continue;
      }
      if (reply !== "allow") {
        if (reply === "report") {
          store.appendMessage(threadId, {
            role: "bot",
            kind: "activity",
            tool: { name: "Automatic replies stopped.", roomReplyLimit: budget.limit },
          });
        }
        break;
      }
      if (!(await runGroupMemberTurn(
        groupId,
        threadId,
        next.id,
        hop + 1,
        spoken,
        undefined,
        undefined,
        isCancelled,
        onProviderHandshakeStarted,
        onProviderHandshakeSettled,
        skillAuthoringClaim,
        undefined,
        operation,
        0,
        undefined,
        ctx.roomWork,
      ))) {
        return false;
      }
    }
  }
  return true;
      }
    } catch (error) {
      return finishCatch(ctx, error);
    } finally {
      release?.();
      finishFinally(ctx);
    }
    return true;
  };
}
