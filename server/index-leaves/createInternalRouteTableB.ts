// @ts-nocheck
/** InternalRouteTable B. Pure move from server/index.ts (#5799). */
export type Host = Record<string, any>;

export function createInternalRouteTableB(getHost: () => Host): any {
  const host = getHost();
  return [
    ...internalRouteTableB0(host),
  ];
}

function internalRouteTableB0(host: Host): any[] {
  return [
host.internalBotChatRoute = host.createInternalBotChatRoutes({
    store: host.store as unknown as Parameters<typeof createInternalBotChatRoutes>[0]["store"],
    startTurn: (botId, text, opts) => host.startTurn(botId, text, opts as Parameters<typeof startTurn>[2]),
    coordinator: host.coordinator as unknown as Parameters<typeof createInternalBotChatRoutes>[0]["coordinator"],
    approvalBus: host.approvalBus,
    delegationWatch: host.delegationWatch as unknown as Parameters<typeof createInternalBotChatRoutes>[0]["delegationWatch"],
    phoneToolTaintedThreads: host.phoneToolTaintedThreads,
    incidentLedger: host.incidentLedger,
    threadStarters: host.threadStarters as unknown as Map<string, string | undefined>,
    directRequestOwners: host.directRequestOwners as unknown as Map<string, { messageId?: string } | undefined>,
    coordinationRequestId: host.coordinationRequestId,
    engineEligibility: (bot) => host.engineEligibility(bot as unknown as BotRecord),
    connectorThread: (botId, threadId) => {
      const owner = host.connectorThread(botId, threadId);
      if (!owner) return null;
      return { group: owner.group as never };
    },
    pollOnlyCaller: (capability) => host.pollOnlyCaller(capability as InternalCapability),
    delegateOnRuntime: (from, target, message, capability, delegatedThisTurn, pollRoot, kind, idempotencyKey) =>
      host.delegateOnRuntime(from as unknown as BotRecord, target as unknown as BotRecord, message, capability as InternalCapability, delegatedThisTurn, pollRoot, kind, idempotencyKey),
    peerThreadFor: (bot) => host.peerThreadFor(bot as unknown as BotRecord),
    threadBusy: host.threadBusy,
    runningTurnInstance: (bot, threadId) => host.runningTurnInstance(bot as unknown as BotRecord, threadId) as ReturnType<Parameters<typeof createInternalBotChatRoutes>[0]["runningTurnInstance"]>,
    orgJoinsRunningTurn: (bot, threadId, speaker) => host.orgJoinsRunningTurn(bot as never, threadId, speaker as TurnSpeaker),
    peerSpeaker: (fromBotId, fromThreadId) => host.peerSpeaker(fromBotId, fromThreadId),
    isUnattended: host.isUnattended,
    peerReviewRequired: (bot, threadId) => host.peerReviewRequired(bot as unknown as BotRecord, threadId),
    cloudGuestDriven: host.cloudGuestDriven,
    idempotencyKeyOf: host.idempotencyKeyOf,
    runtimeDelegationStatus: (taskId, from, fromThreadId, deadline) =>
      host.runtimeDelegationStatus(taskId, from as unknown as BotRecord, fromThreadId, deadline),
    openPersonCard: host.openPersonCard,
    roomHandoffProblem: (node, parent) => host.roomHandoffProblem(node as never, parent as never),
    turnOrigin: (capability) => host.turnOrigin(capability as InternalCapability),
    joinPerson: host.joinPerson,
    applyDelegatedLevel: (from, fromThreadId, target, threadId, fromNodeId) =>
      host.applyDelegatedLevel(from as unknown as BotRecord, fromThreadId, target as unknown as BotRecord, threadId, fromNodeId),
    adoptReservedWorkThread: host.adoptReservedWorkThread,
    openerFrom: host.openerFrom,
    latestFailedTurnCause: host.latestFailedTurnCause,
    requireActive: (capability) => {
      if (!host.internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    beginExternalRoot: (capability, id, address, brief) => {
      const opener = host.handoffOpener(capability as InternalCapability, address.threadId);
      const sender = host.store.bot(address.botId);
      const running = sender ? host.store.projectBotForTask(sender.id, address.threadId) ?? sender : undefined;
      host.coordinator.beginTurn({ id, address, brief,
        level: running ? host.approvalModeForTurn(running, true, address.threadId) : "ask",
        ...(opener ? { opener } : {}) });
    },
  }),
  host.createInternalRoomsRoutes({
    coordinateTeammateThread: (ctx, body) => host.internalBotChatRoute!({ ...ctx, method: "POST", path: "/api/internal/coordinate-bots", readBody: async () => body }),
    store: host.store as unknown as Parameters<typeof createInternalRoomsRoutes>[0]["store"],
    coordinator: host.coordinator as unknown as Parameters<typeof createInternalRoomsRoutes>[0]["coordinator"],
    approvalBus: host.approvalBus,
    delegationWatch: host.delegationWatch as unknown as Map<string, Record<string, unknown>>,
    threadStarters: host.threadStarters as unknown as Map<string, string | undefined>,
    directRequestOwners: host.directRequestOwners as unknown as Map<string, { messageId?: string } | undefined>,
    coordinationRequestId: host.coordinationRequestId,
    roomPostBudgets: host.roomPostBudgets,
    personAskAt: host.personAskAt,
    turnAttachmentsByTurn: host.turnAttachmentsByTurn as unknown as Parameters<typeof createInternalRoomsRoutes>[0]["turnAttachmentsByTurn"],
    liveTurnByThread: host.liveTurnByThread,
    connectorThread: (botId, threadId) => {
      const owner = host.connectorThread(botId, threadId);
      if (!owner) return null;
      return { group: owner.group as never };
    },
    roomPostEligibility: (bot, group) => host.roomPostEligibility(bot as unknown as BotRecord, group as unknown as GroupRecord),
    lastHumanRoomMessageAt: (group) => host.lastHumanRoomMessageAt(group as unknown as GroupRecord),
    peerReviewRequired: (bot, threadId) => host.peerReviewRequired(bot as unknown as BotRecord, threadId),
    isUnattended: host.isUnattended,
    turnAttachmentKey: host.turnAttachmentKey,
    offerRoomPostToBots: (room, poster, text, messageId, hops) =>
      host.offerRoomPostToBots(room as unknown as GroupRecord, poster as unknown as BotRecord, text, messageId, hops),
    notePeerNotice: host.notePeerNotice,
    notifyRoomPost: (room, poster, text, alert) => host.notify(host.withBotNotify({
      kind: "message", botId: poster.id, botName: poster.name, threadId: room.threadId, groupId: room.id,
      title: `${poster.name} in ${room.name}`, body: host.summarize(text),
      ...(typeof poster.avatarUrl === "string" && poster.avatarUrl ? { avatarUrl: poster.avatarUrl } : {}),
    } satisfies Notification, alert)),
    setReplyNotify: (threadId, alert, fyi) => { if (alert) host.silentReplyThreads.delete(threadId); else host.silentReplyThreads.add(threadId); if (fyi) host.fyiReplyThreads.add(threadId); else host.fyiReplyThreads.delete(threadId); },
    proactiveHopsFromThread: host.proactiveHopsFromThread,
    pollOnlyCaller: (capability) => host.pollOnlyCaller(capability as InternalCapability),
    peerSpeaker: (fromBotId, fromThreadId) => host.peerSpeaker(fromBotId, fromThreadId),
    cloudGuestDriven: host.cloudGuestDriven,
    botmailConfined: (threadId: string) => host.botmailConfined(threadId),
    relayEnginesFor: (bot, speaker, confined) => host.relayEnginesFor(bot as unknown as BotRecord, speaker as TurnSpeaker, confined) as never,
    approvalModeForBot: (bot) => host.approvalModeFor(bot as never),
    effectiveBotOwner: (bot) => host.effectiveBotOwner(bot as never),
    cliDriverKind: (instanceId) => host.registry.cliTarget(instanceId ?? "")?.driverKind,
    openedThreadOwner: (from, fromThreadId, target) =>
      host.openedThreadOwner(from as unknown as BotRecord, fromThreadId, target as unknown as BotRecord),
    openerFrom: host.openerFrom,
    noteRelayParent: host.noteRelayParent,
    isRelayPart: host.isRelayPart,
    askBotAndWait: (targetBotId, message, depth, fromBotId, fromThreadId, targetThreadId, opts) =>
      host.askBotAndWait(targetBotId, message, depth, fromBotId, fromThreadId, targetThreadId, opts) as Promise<{ status: string; text?: string }>,
    mcpCallTimeoutMinutes: () => host.mcpCallTimeoutMinutes(host.cfg),
    externalCompletion: (capability) => host.externalCompletion(capability as InternalCapability),
    activeRoutineRunForThread: (threadId) => {
      const run = host.activeRoutineRunForThread(threadId);
      return run ? { id: run.id } : null;
    },
    delegatedThisTurn: () => undefined,
    parentThreadModel: host.parentThreadModel,
    privateThreads: () => host.privateThreads(),
    startOrQueueOpenedThread: (botId, threadId, opening, unattended, origin, fromThreadId) =>
      host.startOrQueueOpenedThread(botId, threadId, opening, unattended, origin as never, fromThreadId) as Promise<Record<string, unknown>>,
    startParallelTask: (input) => host.startParallelTask(input as never) as Promise<{ parallel: { threadId: string; title: string; state: string } }>,
    globalRuntimeSettings: () => host.cfg as never,
    turnOrigin: (capability) => host.turnOrigin(capability as InternalCapability),
    applyDelegatedLevel: (from, fromThreadId, target, threadId, fromNodeId) =>
      host.applyDelegatedLevel(from as unknown as BotRecord, fromThreadId, target as unknown as BotRecord, threadId, fromNodeId),
    threadBusy: host.threadBusy,
    botAtThreadCapacity: (botId: string) => host.botAtThreadCapacity(botId),
    activeGroupTurnForBot: (botId: string) => host.activeGroupTurnForBot(botId),
    idempotencyKeyOf: host.idempotencyKeyOf,
    joinPerson: host.joinPerson,
    threadRefUrl: host.threadRefUrl,
    agentApiSecret: host.agentApiSecret,
    nonPrimaryCreationRefusal: (bot, threadId, body) =>
      host.nonPrimaryCreationRefusal(bot as unknown as BotRecord, threadId, body),
    ownerBotsReadOnly: (bot) => host.ownerBotsReadOnly(bot),
    personDirectTurn: (bot, threadId) => host.personDirectTurn(bot as unknown as BotRecord, threadId),
    defaultSelection: () => host.defaultSelection(),
    newBotSelection: (owner, selection) => host.newBotSelection(owner, selection),
    checkedModelSelection: (value, fallback, requireComplete, ownerId) =>
      host.checkedModelSelection(value, fallback, requireComplete, ownerId) as never,
    hostedModelsAllows: (selection) => !host.hostedModels || host.hostedModels.allows(selection),
    hostedModelsError: () => host.hostedModels ? host.hostedModels.error() : "hosted models unavailable",
    memberOwnedInOrg: (bot) => host.memberOwnedInOrg(bot),
    memberFolderRefusal: (ownerId, folder) => host.memberFolderRefusal(ownerId ?? null, folder),
    settleMemberAutoLevels: (botIds) => { host.settleMemberAutoLevels(botIds); },
    isPerspicax: () => host.IDENTITY.kind === "perspicax",
    internalCapabilityIsActive: (capability) => host.internalCapabilityIsActive(capability as InternalCapability),
    teamSetupSuggest: (setup) => host.teamSetupRequests.suggest(setup as never) as never,
    teamSetupSubmit: (setup) => host.teamSetupRequests.submit(setup as never) as never,
    dataDir: () => host.DATA_DIR,
    fullAccessForSource: host.fullAccessForSource,
    createChannel: (value) => host.createChannel(value) as never,
    updateChannel: (groupId, value) => host.updateChannel(groupId, value) as never,
    deciderReadyRoomRouting: () => host.deciderReady(host.cfg, "roomRouting"),
    requireActive: (capability) => {
      if (!host.internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    }
  }),
  // #2118: a bot writes to another person via owner + person + bot group chat
  host.createInternalMessagePersonRoutes({
    organization: () => host.IDENTITY.kind === "perspicax",
    store: host.store as never,
    approvalBus: host.approvalBus,
    connectorThread: (botId, threadId) => {
      const owner = host.connectorThread(botId, threadId);
      return owner ? { group: owner.group } : null;
    },
    effectiveBotOwner: (bot) => host.effectiveBotOwner(bot as never),
    resolvePerson: (ref) => {
      const resolved = host.resolveOrgGrantee(ref);
      if (!resolved.ok) return { ok: false, code: "unknown_person" };
      const principal = host.principals.byId(resolved.id);
      const listed = principal?.subject ? host.perspicaxDirectory?.directory()?.people.find((entry) => entry.sub === principal.subject!.sub) : undefined;
      if (listed && (listed.kind === "service" || listed.type === "service")) return { ok: false, code: "service_account" };
      return { ok: true, id: resolved.id, name: host.personDisplayName(principal) || listed?.login || "" };
    },
    displayName: (principalId) => host.personDisplayName(host.principals.byId(principalId)) || "",
    createChannel: (value) => host.createChannel(value) as never,
    markCreatedBy: (groupId, ownerId) => { host.store.patchGroup(groupId, { createdBy: ownerId }); },
    notify: (notification) => host.notify(notification),
    isUnattended: host.isUnattended,
    requireActive: (capability) => {
      if (!host.internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    peerReviewRequired: (bot, threadId) => host.peerReviewRequired(bot as never, threadId),
  }),
  host.createInternalIntegrationsRoutes({
    bot: (id) => host.store.bot(id) ?? undefined,
    isPerspicax: () => host.IDENTITY.kind === "perspicax",
    ownerProduct: (botId, productId) => host.productKeyCardDeps.ownerProduct(botId, productId),
    ownsThread: (botId, threadId) => {
      const owner = host.connectorThread(botId, threadId);
      return owner ? { group: Boolean(owner.group) } : null;
    },
    vaultPrincipalForThread: host.vaultPrincipalForThread,
    principalIsOrgAdmin: host.principalIsOrgAdmin,
    principalCan: (principalId, key) => host.principalCan(principalId, key as Parameters<typeof principalCan>[1]),
    permissionRefusal: (key) => host.permissionRefusal(key as Parameters<typeof permissionRefusal>[0]),
    addPersonalMcpServer: host.addPersonalMcpServer,
    sourceApprovalMode: host.sourceApprovalMode,
    ...host.personalRoutes.integrations,
    tryBeginMcpConfigUpdate: () => {
      if (host.mcpConfigBusy) return false;
      host.mcpConfigBusy = true;
      return true;
    },
    endMcpConfigUpdate: () => { host.mcpConfigBusy = false; },
    mcpServers: () => host.cfg.mcpServers ?? {},
    addDisabledMcpServer: host.addDisabledMcpServer,
    botAddMcpServer: (current, body, botId) => host.mcpServersHost.botAdd(current, body, botId),
    redeemMcpBody: (body, botId, threadId) => host.customSecretVault.redeemMcpServer(body, botId, threadId) as never,
    refSavedForLabel: (botId, label) => host.customSecretVault.hasLiveRef(botId, label),
    sharedMcpPersonalRefusal: host.sharedMcpPersonalRefusal,
    mcpPolicyRefusal: host.mcpPolicyRefusal,
    persistMcpServers: host.persistMcpServers,
    healthChanged: (name) => host.mcpServersHost.health.changed(name),
    restartMcpServer: (name, botId) => host.mcpServersHost.restart(name, botId),
    turnSpeaker: (threadId) => host.turnSpeakers.get(threadId),
    turnIsRoutine: (threadId) => host.turnRoutineLineage.has(threadId),
    turnIsInternal: (threadId) => host.isInternalTurn(threadId),
    turnIsAutomation: (threadId) => Boolean(host.directRequestOwners.get(threadId)?.automation),
    turnIsUnattended: (botId, threadId) => host.isUnattended(botId, threadId),
    localPrincipalId: host.localPrincipalId,
    personGithub: host.personGithub,
    githubProbeStatus: (principalId, current) => host.githubConnect.probeStatus(principalId, current as Parameters<typeof githubConnect.probeStatus>[1]),
    githubDeviceFlowAvailable: () => host.githubConnect.deviceFlowAvailable(),
    githubStartDeviceFlow: (principalId) => host.githubConnect.startDeviceFlow(principalId),
    githubPostCard: (principalId, threadId, start, from) => host.githubConnectCards.post(principalId, threadId, start, from).messageId,
    githubTokenKind: host.githubTokenKind,
    credentialConfigured: (credentialId) => host.credentialIsConfigured(host.cfg, credentialId),
    appendMessage: (threadId, message) => host.store.appendMessage(threadId, message as never),
    activePath: (threadId) => host.store.activePath(threadId) as ReturnType<Parameters<typeof createInternalIntegrationsRoutes>[0]["activePath"]>,
    patchMessage: (threadId, messageId, patch) => host.store.patchMessage(threadId, messageId, patch as never),
    botForThread: host.botForThread,
    orgXaiMediaGiven: host.orgXaiMediaGiven,
    turnMediaPrincipal: host.turnMediaPrincipal,
    botOwner: (bot) => host.effectiveBotOwner(bot),
    speakVoiceNote: async ({ text, voice, principalId, organizationXaiGiven }) => {
      try {
        const resolved = await host.voiceFor(host.cfg, principalId, organizationXaiGiven);
        const audio = await host.tts.speak(resolved.cfg, text, voice, undefined, resolved.access);
        return { bytes: Buffer.from(audio.bytes), mime: audio.mime };
      } catch (error) {
        if (error instanceof host.tts.NoVoiceConfigured) return { error: { status: 409, message: error.message } };
        if (error instanceof host.tts.XaiVoiceNotGiven) return { error: { status: 403, message: error.message, cause: error.code } };
        const status = (error as { status?: number }).status;
        if (typeof status === "number" && status >= 400 && status < 500) {
          return { error: { status, message: error instanceof Error ? error.message : "voice note failed" } };
        }
        throw error;
      }
    },
    requireActive: (capability) => {
      const live = [...host.internalCapabilities.values()].find((current) =>
        current.botId === capability.botId && current.threadId === capability.threadId && current.generation === capability.generation);
      if (!live || !host.internalCapabilityIsActive(live)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    liveTurnId: (threadId) => host.liveTurnByThread.get(threadId),
    saveAudio: host.saveAudio,
    pushTurnAttachment: (threadId, turnId, attachment) => {
      const key = host.turnAttachmentKey(threadId, turnId);
      const current = host.turnAttachmentsByTurn.get(key) ?? [];
      current.push(attachment);
      host.turnAttachmentsByTurn.set(key, current);
    },
    isConfidentialThread: (threadId) => host.store.isConfidentialThread(threadId),
    confidentialPerspicaxRefusal: host.confidentialPerspicaxRefusal,
    misuseToolFrameText: host.misuseToolFrameText,
    misuseTextRefusal: host.misuseTextRefusal,
    safetyPrincipal: host.safetyPrincipal,
    misuseActor: host.misuseActor,
    safetyReviewer: host.safetyReviewer,
    safetyToolHold: host.safetyToolHold,
    perspicaxMounted: (capability) => Boolean(host.perspicaxMcp?.hasMounted(capability.threadId, capability.generation, capability.botId)),
    perspicaxRelay: (input) => host.perspicaxMcp!.relay(input),
    // #5138: a file a connector returns lands in the person's own place
    connectorFilePlaces: (capability) => host.personPlaces.placesForTurn(capability)
  }),
  // message_user (#2118): a bot writes to one person in the group of its
  // owner, that person and the bot, created when missing.
  host.createInternalMessageUserRoutes({
    store: host.store as unknown as Parameters<typeof createInternalMessageUserRoutes>[0]["store"],
    connectorThread: host.connectorThread,
    ownerOf: (bot) => { const record = host.store.bot(bot.id); return record ? host.effectiveBotOwner(record) : ""; },
    reachablePeople: (ownerId) => host.messageUserReachablePeople(ownerId),
    personName: (id) => host.personDisplayName(host.principals.byId(id)) || "",
    broadcastGroup: (group) => host.broadcast({ kind: "group", group: host.publicGroupState(group as unknown as GroupRecord) }),
    notifyMessage: ({ bot, group, text, audience, notify: alert }) => host.notify(host.withBotNotify({
      kind: "message", botId: bot.id, botName: bot.name, threadId: group.threadId, groupId: group.id,
      title: group.name, body: host.summarize(text), audience,
    } satisfies Notification, alert !== false))
  })
  ];
}
