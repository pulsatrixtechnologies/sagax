// @ts-nocheck
import type { AttentionRelayDeps } from "../turns/person-attention-relay.ts";
import type { PeerOutcomeDeps } from "../turns/peer-outcome-relay.ts";
import type { GraphTokenSource } from "../graph-subscriptions.ts";
import type { MaintenanceQueue } from "../backup/workspace-backup-maintenance.ts";
import type { ArtifactRouteDeps } from "../routes/artifacts.ts";
import { meetingParticipants } from "../meetings/meeting-invitation.ts";
import type { MeetingService } from "../meetings/meeting-requests.ts";
import type { InternalRouteHandler } from "../routes/internal-route.ts";
import { readDepartmentPlans, recordDepartmentPlan } from "../rooms/section-context.ts";
import { createDepartmentAdapter, setupTeamNames } from "../team/department-adapter.ts";
import { TeamSetupError, TeamSetupRequestService } from "../team/team-setup-requests.ts";

export function buildPersonAttentionDeps({
  store, attentionPerson, aiClientConversation, personItemCards, syncItemCardsIn, PEER_ITEM_SCOPE,
  attentionTicketUrl, tellPerson, effectiveBotOwner, signalKeys, deliverableNotification,
  createRoutineRunLateRow, getLeafHost, relayViaOf, sameBotOwner,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** A ConnectWise ticket's deep link: the site the server is told
   * (SAGAX_CW_SITE), else the one the thread's own ConnectWise cards link to. */
  const personAttentionDeps: AttentionRelayDeps<BotRecord> = {
    task: (botId, threadId) => store.taskByThread(botId, threadId) ?? undefined,
    messages: (threadId) => store.activePath(threadId),
    append: (threadId, message) => store.appendMessage(threadId, message),
    patch: (threadId, messageId, patch) => { store.patchMessage(threadId, messageId, patch); },
    markUnread: (botId, threadId) => store.patchTask(botId, threadId, { unread: true }),
    conversation: (bot, threadId) => (0, liveDeps.conversationOrStart)(bot, attentionPerson(bot, threadId)),
    agentConversation: (botId, threadId) => aiClientConversation(botId, threadId),
    routineRun: (threadId) => {
      const run = liveDeps.routines?.runForThread(threadId);
      return run && run.target === "bot" ? { id: run.id, routineName: run.routineName, status: run.status } : null;
    },
    // #4233: a run's or a wake's items as keyed cards
    itemCards: (runThreadId, target, items, options) => {
      const run = liveDeps.routines?.runForThread(runThreadId);
      return run ? personItemCards(run, target, items, options) : undefined;
    },
    // #4238: a teammate's exchange's items as keyed cards, under the peer scope
    peerItemCards: (bot, target, items) => syncItemCardsIn(bot, target, { routineId: PEER_ITEM_SCOPE, routineName: bot.name }, items, attentionPerson(bot, target), { retire: false }),
    ticketUrl: attentionTicketUrl,
    // #4250: told once per bot message it is about, in the ledger of the
    // person of the conversation it was said in (a shared bot's member keeps
    // their own)
    notify: (bot, threadId, title, body, source) => tellPerson(attentionPerson(bot, source.threadId) || effectiveBotOwner(bot) || "", {
      key: signalKeys.needsYou(source), kind: "needs-you", bot: bot.id, label: title,
      notification: { notification: deliverableNotification("needs-you", bot, threadId, body, { avatarUrl: bot.avatarUrl, title }) },
    }),
    feedback: (botId, topic) => liveDeps.backgroundBriefs.wakeLevel(botId, topic),
    // #3581, #4051: a run's late answer goes onto the run's own card (the card
    // write of syncRoutineRunToSource, with that answer as its report), through
    // the same row gate and facts
    runRow: createRoutineRunLateRow(getLeafHost),
    rowLog: (line) => console.info(line),
    relayVia: (botId, threadId) => relayViaOf(botId, threadId),
    // #2915: the mirror reads the chat's newest rows, never its whole path
    recent: (threadId, limit) => store.messagesTail(threadId, limit).messages,
    // #3503: a thread another bot of the same person opened stays theirs
    sameOwner: sameBotOwner,
  };
  return personAttentionDeps;
}

export function buildPeerOutcomeDeps({
  personAttentionDeps, peerOutcomeLedger, personLanguageCode, languageOfPerson, attentionPerson, askKeyIndex,
  samePersonThreads, answeredItemCard,
}: Record<string, any>) {
  const peerOutcomeDeps: PeerOutcomeDeps<BotRecord> = {
    ...personAttentionDeps,
    takeRecorded: (threadId) => peerOutcomeLedger.take(threadId),
    language: (bot, target) => personLanguageCode(languageOfPerson(attentionPerson(bot, target))),
    itemState: (bot, target, key) => {
      if (askKeyIndex.find(key, samePersonThreads(bot, target), (message) => !message.from || message.from.botId === bot.id)) return "pending";
      return answeredItemCard(bot, target, key) ? "answered" : null;
    },
    log: (line) => console.info(line),
  };
  return peerOutcomeDeps;
}

export function buildHandoffs({ Handoffs, store, isContextMessage }: Record<string, any>) {
  const handoffs = new Handoffs({
    withdrawn: threadId => {
      const owner = store.botByThread(threadId);
      return owner && store.taskByThread(owner.id, threadId)?.withdrawnIds;
    },
    saveWithdrawn: (threadId, ids) => store.setWithdrawnIds(threadId, ids),
    personInput: (threadId, id) => {
      const message = store.messageById(threadId, id);
      return message?.role === "user" && !message.peerAsk && !message.teamNote && !message.from?.botId && !message.roomRequest;
    },
    order: (threadId) => store.activePath(threadId).filter(isContextMessage).map((m) => m.id),
    read: (botId, threadId, instanceId) => store.taskByThread(botId, threadId)?.handedMessages?.[instanceId],
    write: (botId, threadId, instanceId, state) => store.setHandedMessages(botId, threadId, instanceId, state),
    replies: (threadId, turnId) => store.activePath(threadId)
      .filter((m) => m.role === "bot" && m.kind === "text" && !m.from && m.turnId === turnId).map((m) => m.id),
    // a new session's first record goes to disk like its cursor (#5402)
    persist: () => store.persistEngineSessions(),
  });
  return handoffs;
}

export function buildCustomRulesModel({ createCustomRulesModelReviewer, safetyReviewer, store, registry, runningTurnEngines, appendDecision, DATA_DIR }: Record<string, any>) {
  /** 2026-10-21 (the reference design parity A1): the model reviewer of custom rules
   * (server/rules/custom-rules-model.ts). It answers a card like the person would,
   * through the engine that asked, and says so on the card and in the
   * decision log (`source: auto-review`, the rule, the reason). */
  const customRulesModel = createCustomRulesModelReviewer({
    reviewer: (botId) => safetyReviewer(botId),
    stillOpen: (threadId, requestId) => {
      const card = store.messagesFor(threadId).find((row) => row.card?.requestId === requestId)?.card;
      return Boolean(card && !card.answered && !card.dismissed && !card.expired);
    },
    deliver: async (card, behavior, message) => {
      // the engine that asked, like every other answer given at request.opened
      const instance = registry.get(card.instanceId) ?? runningTurnEngines.get(card.threadId);
      if (!instance) return false;
      try {
        const outcome = await instance.adapter.respondToRequest(card.threadId, card.requestId, { behavior, ...(message ? { message } : {}), ...(behavior === "deny" ? { source: "auto" as const } : {}) });
        if (behavior === "allow" && outcome === "rejected") {
          store.appendMessage(card.threadId, { role: "bot", kind: "activity", tool: { name: "The provider rejected this action despite your rule (automatic review).", ok: false } });
        }
        return behavior === "allow" ? outcome === "allowed-once" : outcome === "rejected" || outcome === "allowed-once";
      } catch {
        return false;
      }
    },
    settle: (card, verdict, notice) => {
      const row = store.messagesFor(card.threadId).find((candidate) => candidate.card?.requestId === card.requestId);
      if (row?.card) {
        const { reviewing: _reviewing, ...kept } = row.card;
        store.patchMessage(card.threadId, row.id, {
          card: {
            ...kept,
            customRule: notice,
            ...(verdict.kind === "ask" ? {} : { answeredBy: { kind: "worker" as const, via: "auto-review" as const } })
          }
        });
      }
      if (verdict.kind === "ask") return;
      const bot = store.bot(card.botId);
      appendDecision(DATA_DIR, {
        threadId: card.threadId, requestId: card.requestId, botId: card.botId, ...(bot ? { botName: bot.name } : {}),
        tool: card.call.tool, ...(card.call.summary ? { summary: card.call.summary } : {}),
        decision: verdict.kind === "allow" ? "auto-approved" : "auto-denied", source: "auto-review",
        ...(verdict.rule ? { rule: verdict.rule.id } : {}), ...(verdict.reason ? { reason: verdict.reason } : {})
      });
    }
  });
  return customRulesModel;
}

export function buildRoutineCoverageRoute({
  routineRoleCoverageRoute, channelFilterViewerId, routineVisible, visibleTo, viewerFor, routineSeenBy,
  routineNeedsRun, mayRunRoutineNow, effectiveRunAs, routineFlowInput, IDENTITY, roleJournal,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // 2026-11-05 (batch 4): the routine editor's "Au nom de" coverage preview.
  const routineCoverageRoute = routineRoleCoverageRoute({
    routine: (auth, id) => {
      const routine = liveDeps.routines?.getRoutine(id);
      if (!routine) return undefined;
      const viewerId = channelFilterViewerId(auth);
      if (!routineVisible(routine, visibleTo(viewerFor(auth, "/api/routines"))) || (viewerId && !routineSeenBy(routine, viewerId))) return undefined;
      return routine;
    },
    mayCheck: (auth, routine) => !routineNeedsRun(auth, routine.botId) && mayRunRoutineNow(auth, routine as Routine),
    runAsOf: (routine) => effectiveRunAs(routine),
    recipeOf: (prompt) => routineFlowInput(prompt).routine,
    probe: async (principalId, botId, recipe, signal) => {
      if (IDENTITY.kind !== "perspicax" || !liveDeps.perspicaxMcp) throw new Error("Perspicax roles are unavailable on this server.");
      return liveDeps.perspicaxMcp.probeRoutineRoles(principalId, botId, recipe, signal);
    },
    refusals: (principalId, botId) => roleJournal.refusalsFor(principalId, botId).map((entry) => ({ role: entry.role.slug, path: entry.permission.path, operation: entry.permission.operation })),
  });
  return routineCoverageRoute;
}

export function buildHeldRolesRoute({ createHeldRolesRoute, store, IDENTITY, orgSpeakerPrincipal, speakerFor, connectorThread, registry }: Record<string, any>, liveDeps: Record<string, any>) {
  const heldRolesRoute = createHeldRolesRoute({
    principal: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot || IDENTITY.kind !== "perspicax") return undefined;
      return orgSpeakerPrincipal(bot, speakerFor(auth)) || undefined;
    },
    thread: (_auth, botId, threadId) => connectorThread(botId, threadId) ? threadId : undefined,
    mounts: (botId, threadId) => {
      if (IDENTITY.kind !== "perspicax" || !liveDeps.perspicaxMcp) return false;
      const bot = store.projectBotForTask(botId, threadId) ?? store.bot(botId);
      const instance = bot ? registry.get(bot.modelSelection.instanceId) : undefined;
      return instance?.adapter.capabilities.customMcp === true;
    },
    heldRolesFor: (principal, botId, threadId, signal) => liveDeps.perspicaxMcp ? liveDeps.perspicaxMcp.heldRolesFor(principal, botId, threadId, signal) : Promise.resolve(null),
  });
  return heldRolesRoute;
}

export function buildConsoleMemoryMirror({ installConsoleMemoryMirror, memoryNotesClient, IDENTITY, store, effectiveBotOwner }: Record<string, any>, liveDeps: Record<string, any>) {
  /** #4461: every memory a bot keeps is visible in the organization console's
   * Memory. Solo installs leave this disabled. */
  const consoleMemoryMirror = installConsoleMemoryMirror({
    client: memoryNotesClient,
    enabled: () => IDENTITY.kind === "perspicax" && Boolean(liveDeps.perspicaxDirectory?.linkBearer()),
    ownerOf: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      const owner = effectiveBotOwner(bot).trim();
      return owner || null;
    },
    botName: (botId) => store.bot(botId)?.name?.trim() || botId,
    log: (line) => console.warn(line),
  });
  return consoleMemoryMirror;
}

export function buildRoutineRequests({
  RoutineRequestService, checkRoutineReadiness, routineReadinessDeps, normalizeWatchForSave, store,
  createRoutineAsker, turnPersonDeps, principalMayRunRoutine, speakerMayRunRoutineNow, languageOfPerson,
  recordedBotOwner, appliesDirectly, turnStartFor, cloudRoutineReadiness, proposalPersistence, newRoutinesPaused,
  cfg, IDENTITY, botmailConfined, effectiveBotOwner, canReachPeer, primaryBotSameOwner, surfaceRoutineHolders,
  bindOwnedTrigger, routineAudit, effectiveRunAs,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // makes the card resolvable after an app restart without involving the model.
  const routineRequests = new RoutineRequestService({
    connections: routine => checkRoutineReadiness(routine, routine, routineReadinessDeps, "check"),
    normalizeWatch: normalizeWatchForSave,
    store,
    routines: liveDeps.routines,
    asker: createRoutineAsker({ organization: turnPersonDeps.organization, mayRunRoutinesOf: principalMayRunRoutine, mayRunNow: speakerMayRunRoutineNow }),
    // The details panel reads in the language of the person who answers the
    // card: the bot owner's saved choice, else the language their app asks in (#2805).
    language: (botId) => {
      const bot = store.bot(botId);
      return languageOfPerson(bot ? recordedBotOwner(bot) ?? undefined : undefined);
    },
    autoApply: appliesDirectly,
    // #4201: a run_now applied on its own in a turn the person did not start
    // (a teammate's hop, the bot's own routine, a wake) is no person's run
    personTurn: (threadId) => turnStartFor(threadId) === "person",
    cloudReady: cloudRoutineReadiness,
    canPersist: proposalPersistence,
    newPaused: () => newRoutinesPaused(cfg), recordsCreator: () => IDENTITY.kind === "perspicax", withheld: (threadId) => botmailConfined.withheld(threadId), botOwner: (botId) => { const bot = store.bot(botId); return bot ? effectiveBotOwner(bot) : undefined; },
    // Cross-bot routines: the confirmation card can sit open indefinitely, so
    // the target is re-authorized when the user confirms, not just at proposal.
    validateTarget: (proposerBotId, target) => {
      const proposer = store.bot(proposerBotId);
      const targetBot = store.bot(target.botId);
      if (!targetBot) return `@${target.name} no longer exists, so this routine request cannot be confirmed for it`;
      if (!proposer || (!canReachPeer(proposer, targetBot) && !(proposer.chiefOfStaff && primaryBotSameOwner(proposer, targetBot))
        && !surfaceRoutineHolders(proposer)?.some((bot) => bot.id === targetBot.id))) {
        return `@${target.name} belongs to another person or is unavailable, so this routine request cannot be confirmed for it`;
      }
      return null;
    },
    bindTrigger: (routine) => bindOwnedTrigger(routine),
    rotateTrigger: (routine) => {
      if (!liveDeps.webhooks.rotateOwned(routine.id)) throw new Error("That routine has no trigger");
    },
    onAudit: (action, routine) => {
      routineAudit(action, effectiveRunAs(routine), { routine });
    }
  });
  return routineRequests;
}

export function buildChiefPeerTargetRule({ store, primaryBotSameOwner }: Record<string, any>) {
  /** A Primary Bot may target one section peer; anyone else only itself. Shared by
   * profile and default-model proposals, and re-checked at confirm. */
  const chiefPeerTargetRule = (noun: string) => (proposerBotId: string, targetBotId: string): string | null => {
    const proposer = store.bot(proposerBotId);
    const target = store.bot(targetBotId);
    if (!target) return "that bot no longer exists";
    if (!proposer?.chiefOfStaff) return "only a Primary Bot can change another bot's " + noun;
    // 2026-10-20 every bot the person owns is their Primary Bot's to
    // change; managed teams only widen what it coordinates
    if (!primaryBotSameOwner(proposer, target)) return "that bot belongs to someone else; a Primary Bot changes only its own person's bots";
    return null;
  };
  return chiefPeerTargetRule;
}

export function buildValidateModelProposal({ checkedModelSelection, effectiveBotOwner, approvalModeFor, supportsApprovalMode, engineSwitchNeedsAsk }: Record<string, any>) {
  /** Shared model validation for team-setup cards and propose_model: the
   * selection must resolve, and the destination driver must still support the
   * bot's existing approval setup. */
  const validateModelProposal = (selection: ModelSelection, current?: BotRecord): string | null => {
    // the bot's own selection, as every model switch: its engine is no new choice (D-20261126-018)
    const checked = checkedModelSelection(selection, current ? { selection: current.modelSelection, busy: false } : undefined, true, current ? effectiveBotOwner(current) : undefined);
    if (!checked.ok) return checked.error;
    if (current?.approvalGrant) return "Wait for the approval-level confirmation before changing this bot's model";
    if (current) {
      const mode = approvalModeFor(current);
      // The same rule as every other model switch: Full carries, Custom never crosses engines.
      if (!supportsApprovalMode(selection, mode) || engineSwitchNeedsAsk(mode, current.modelSelection, selection)) {
        return `@${current.name}'s existing permissions are incompatible with that provider. Change its permissions in bot settings, then propose the model change again.`;
      }
    }
    return null;
  };
  return validateModelProposal;
}

export function buildProfileRequests({ ProfileRequestService, store, appliesDirectly, proposalPersistence, chiefPeerTargetRule, workingFolder }: Record<string, any>) {
  /** The team-memory page settled an entry (Accept, an edit, Delete): every
   * open card that proposed it closes with that outcome and its answerer, in
   * the conversation and so in every inbox, and the change goes out on the
   * live stream (message.patch, under each viewer's usual filter). */


  const profileRequests = new ProfileRequestService({
    store,
    autoApply: appliesDirectly,
    canPersist: proposalPersistence,
    // A Primary Bot may change a section peer; anyone else only itself. Re-checked at confirm.
    validateTarget: chiefPeerTargetRule("profile"),
    checkFolder: workingFolder.forBot
  });
  return profileRequests;
}

export function buildModelRequests({
  ModelRequestService, store, appliesDirectly, proposalPersistence, chiefPeerTargetRule, validateModelProposal,
  driverCapabilitiesFor,
}: Record<string, any>) {
  const modelRequests = new ModelRequestService({
    store,
    autoApply: appliesDirectly,
    canPersist: proposalPersistence,
    // Same authority rule as profile proposals: a Primary Bot may name one section peer.
    validateTarget: chiefPeerTargetRule("default model"),
    validateModel: validateModelProposal,
    driverCapabilities: driverCapabilitiesFor
  });
  return modelRequests;
}

export function buildRuleRequests({ RuleRequestService, store, customRules, effectiveBotOwner, appliesDirectly, proposalPersistence }: Record<string, any>) {
  // Auto-review rule on a Confirm card. Writes custom-approval-rules.json.
  const ruleRequests = new RuleRequestService({
    store,
    rules: customRules,
    ownerOf: (botId) => {
      const bot = store.bot(botId);
      return bot ? effectiveBotOwner(bot) : undefined;
    },
    // Allow rules never auto-apply here (service blocks widens); ask/deny may.
    autoApply: appliesDirectly,
    canPersist: proposalPersistence
  });
  return ruleRequests;
}

export function buildTeamSetupTeams({ sectionChannels, store }: Record<string, any>) {
  return (owner: string) => setupTeamNames(store, sectionChannels, owner);
}

export function buildTeamSetupRequests({
  store, teamSetupTeams, effectiveBotOwner, sectionChannels, canAccessTeam,
  primaryCovers, primaryBotSameOwner, proposalPersistence, MAX_WORKSPACE_BOTS, workingFolder, botCreationOffered,
  ownerBotsReadOnly, teamSetupDirectSource, keptCardRule, assertTeamComputerChangeIdle, connectorThread,
  hasDirectDispatch, activeGroupTurnForBot, threadBusy, directTurnDispatchClaims, activeInternalGenerationByThread, validateModelProposal,
  driverCapabilitiesFor, deleteBotWithLifecycle, importPluginTeamForBot,
  languageOfPerson, teamComputers, syncedPreferenceStore, broadcast, remoteHostTeams, renamePublishedTeam,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const teamSetupRequests = new TeamSetupRequestService({
    store, teams: teamSetupTeams,
    french: chief => languageOfPerson(effectiveBotOwner(chief)).startsWith("fr"),
    departments: createDepartmentAdapter({
      store, computers: teamComputers, channels: sectionChannels, preferences: sectionChannels ? syncedPreferenceStore : undefined,
      owner: effectiveBotOwner, teams: teamSetupTeams, remoteHostTeams, renamePublishedTeam,
      settled(plan) {
        recordDepartmentPlan(plan);
        broadcast({ kind: "sections", sections: store.sections, departmentPlans: readDepartmentPlans() });
        for (const { from, to } of plan.renameTeams) {
          remoteHostTeams.renameSection(from, to);
          renamePublishedTeam(from, to);
        }
      },
    }),
    canAccessTeam: (bot, name, sectionId) => {
      const owner = effectiveBotOwner(bot);
      const resolve = (label: string) => sectionChannels?.byNameForOwner(label, owner)?.id ?? null;
      const targetId = sectionId ?? (name ? resolve(name) ?? undefined : undefined);
      return canAccessTeam(bot, name, targetId, resolve);
    },
    covers: primaryCovers, sameOwner: primaryBotSameOwner, canPersist: proposalPersistence, maxBots: MAX_WORKSPACE_BOTS, checkFolder: workingFolder.forBot,
    // create_bot from a bot that is not a Primary Bot (server/bots/bot-creation.ts)
    mayCreateBots: (bot) => botCreationOffered(bot, ownerBotsReadOnly(bot)),
    autoApply: (botId, threadId, request) => teamSetupDirectSource(botId, threadId, request) !== null,
    // #2091: a team-setup rule the person kept applies the request at once
    keptRule: (botId, threadId, candidate) => {
      const bot = store.bot(botId);
      return bot ? keptCardRule(bot, threadId, candidate, candidate.tool === "sagax:delete_bot" ? ["destructive"] : []) : undefined;
    },
    validateChange: (before, fields) => assertTeamComputerChangeIdle(before, { ...before, ...fields }),
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    liveTurn: threadId => activeInternalGenerationByThread.get(threadId),
    targetBusy: (botId, sourceThreadId) => {
      if (!sourceThreadId) return Boolean(store.bot(botId)?.busy || hasDirectDispatch(botId) || activeGroupTurnForBot(botId) || liveDeps.routines?.activeRunForBot(botId));
      const group = activeGroupTurnForBot(botId);
      const run = liveDeps.routines?.activeRunForBot(botId);
      return store.tasks(botId).some(task => task.threadId !== sourceThreadId && threadBusy(botId, task.threadId)) ||
        [...directTurnDispatchClaims].some(([threadId, claim]) => threadId !== sourceThreadId && claim.botId === botId && claim.warm !== true) ||
        Boolean(group && group.threadId !== sourceThreadId) || Boolean(run && run.threadId !== sourceThreadId);
    },
    validateModel: validateModelProposal,
    // Engine-switch capability warnings come from the live registry, so a
    // card built while an instance was down never guesses.
    driverCapabilities: driverCapabilitiesFor,
    deleteBot: async (botId, revalidate, request) => {
      const result = await deleteBotWithLifecycle(botId, revalidate, request);
      if (result.status >= 400) throw new TeamSetupError(result.body.error ?? "The bot could not be deleted", result.status);
    },
    // #2669 import_plugin_team: the same import as POST /api/teams/import-plugin,
    // run as the requesting bot's person.
    importPlugin: (request) => importPluginTeamForBot(request)
  });
  return teamSetupRequests;
}

export function buildGraphTokens({ mcpOAuth, remoteMcpServers, managedPolicy, resolveMcpServerKeys, vaultKeyRead }: Record<string, any>) {
  /** Microsoft sign-ins of the server's remote MCP servers (an organisation's
   * unapproved server is never used). */
  const graphTokens: GraphTokenSource = {
    signIns: () => {
      const out: ReturnType<GraphTokenSource["signIns"]> = [];
      if (mcpOAuth.vault.unavailableReason()) return out;
      for (const [name, server] of Object.entries(remoteMcpServers())) {
        if (!managedPolicy.mcpAllowed(name, server.url)) continue;
        for (const account of mcpOAuth.vault.accounts(name)) {
          const record = mcpOAuth.vault.get(name, account);
          if (!record || record.serverUrl !== server.url || record.expired || !(record.tokens?.access || record.tokens?.refresh)) continue;
          out.push({ connector: name, account, ...(record.label ? { label: record.label } : {}), issuer: record.issuer, scopes: (record.tokens?.scope ?? record.scope ?? "").split(/\s+/).filter(Boolean) });
        }
      }
      return out;
    },
    accessToken: async (name, account) => {
      const server = remoteMcpServers([name])[name];
      if (!server || !managedPolicy.mcpAllowed(name, server.url)) return null;
      if (!await mcpOAuth.refresh(name, resolveMcpServerKeys(name, server, vaultKeyRead), false, undefined, account).catch(() => false)) return null;
      return mcpOAuth.vault.get(name, account)?.tokens?.access ?? null;
    }
  };
  return graphTokens;
}

export function buildWebhooks({
  WebhookManager, broadcast, triggerPollerCredentials, unattendedDispatchState, store, offerProactive,
  proactiveHopsFromThread, proactiveWakeForThread, conversationOrStart,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const webhooks = new WebhookManager({
    emit: broadcast, foldersOf: (botId) => liveDeps.routines?.foldersOf(botId) ?? [],
    pollerCredentialsSet: (id) => {
      const poller = webhooks.automationTargetFor(id)?.source.poller;
      return poller ? triggerPollerCredentials.has(id, poller.kind === "ics" ? "url" : "password") : false;
    },
    onChanged: (id) => {
      void liveDeps.graphSubscriptions?.reconcile(id);
      const target = webhooks.automationTargetFor(id);
      if (target?.source.poller && target.enabled) void liveDeps.triggerPollers?.poll(id);
    },
    onRemoved: (target) => {
      void liveDeps.graphSubscriptions?.removed(target);
      triggerPollerCredentials.remove(target.id);
      liveDeps.triggerPollers?.forget(target.id);
    },
    botState: unattendedDispatchState,
    enqueue: (input) => liveDeps.routines!.enqueueWebhook(input),
    ownedRoutine: (id) => {
      const routine = liveDeps.routines!.routineById(id);
      if (!routine) return null;
      return {
        id: routine.id,
        name: routine.name,
        prompt: routine.prompt,
        botId: routine.botId,
        runOn: routine.runOn,
        enabled: routine.enabled
      };
    },
    onOwnedRoutineRemoved: (routineId) => { liveDeps.routines!.remove(routineId); },
    findRun: (webhookId, deliveryId) => liveDeps.routines!.webhookRunReceipt(webhookId, deliveryId),
    cancelQueued: (webhookId, message) => liveDeps.routines!.cancelQueuedWebhook(webhookId, message),
    pendingRuns: (webhookId) => liveDeps.routines!.activeWebhookRunCount(webhookId),
    // delivery:"post" webhooks land in a dedicated "Updates" task, never
    // bot.threadId (the bot's currently-selected task) -- see resolvePostThread below.
    // Post to the thread named by the routine. The bot's selected thread may
    // have changed while the routine was running.
    post: (botId, threadId, text, webhookName) => {
      if (!store.bot(botId)) return;
      // The chat says the message came from that webhook; the turn it wakes stays an ordinary one [D-20261226-007].
      const posted = store.appendMessage(threadId, { role: "bot", kind: "text", text, webhookPost: true, relayVia: "webhook", relayAsk: { text: "", by: webhookName } });
      // News in its own thread like any reply: unread, so an activity row
      // reaches it while threads are hidden.
      store.patchTask(botId, threadId, { unread: true });
      // 2026-10-30: no run of its own, so the bot may act on the news.
      // Hops: if this post was caused by a wake's side effect on this thread,
      // continue the chain; otherwise hop 0 (outside world).
      offerProactive({
        botId, source: "webhook", key: `webhook-post:${posted.id}`, label: "Webhook post", detail: text,
        hops: proactiveHopsFromThread(threadId),
        ...(proactiveWakeForThread(threadId)?.botId === botId ? { ownWake: true } : {})
      });
    },
    // Create-on-first-use, never activated (so it never steals the bot's
    // live selection the way POST /api/bots/:id/tasks does), reused forever
    // after via trigger.resultsThreadId.
    resolvePostThread: (trigger, forceNew) => {
      // 2026-10-28: news lands in the bot's one conversation
      // (conversationThreadFor), like a routine's report, never in an
      // "Updates" thread the person is not looking at; one of its own only
      // when the bot has no conversation to post into.
      const bot = store.bot(trigger.botId);
      const conversation = bot ? conversationOrStart(bot) : undefined;
      if (conversation) return conversation;
      if (!forceNew && trigger.resultsThreadId && store.taskByThread(trigger.botId, trigger.resultsThreadId)) return trigger.resultsThreadId;
      return store.createTask(trigger.botId, "Updates", false)?.threadId;
    }
  });
  return webhooks;
}

export function buildSaveCustomSecret({
  createSaveCustomSecret, secretMessage, phoneSecretSubmissionKey, vaultPrincipalForThread,
  credentialVaultPrincipal, credentialVault, onePasswordReaderFor, workspaceDir, customSecretVault, store,
  resumeSecretCard, currentSecretState,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // keeps the value there for the asking bot, else keeps only the card's delivery.
  const saveCustomSecret = createSaveCustomSecret({
    secretMessage,
    phoneSubmissionInFlight: (threadId, messageId, requestKey) => liveDeps.phoneSecretSubmissions.has(phoneSecretSubmissionKey(threadId, messageId, requestKey)),
    turnPrincipal: (threadId) => vaultPrincipalForThread(threadId),
    answeringPrincipal: (auth) => credentialVaultPrincipal(auth),
    // #8620: the read carries the item's source, so a file card can refuse a
    // password-manager pick before anything is kept.
    savedValue: async ({ principal, itemId, botId, threadId }) => { const read = await credentialVault.grantedSecretValue(principal, itemId, botId, threadId, onePasswordReaderFor(threadId)); return read.ok ? { source: read.source, value: read.value } : null; },
    // 2026-12-16 (D-20261216-006): a card save is granted to the bot for good.
    keepInVault: ({ principal, botId, threadId, label, value }) => {
      credentialVault.saveFromCard(principal, { botId, threadId, label, value, grant: { mode: "always" } });
    },
    keepCardSecret: ({ botId, threadId, messageId, secret, value }) => {
      const home = { host: workspaceDir(botId), shown: workspaceDir(botId) };
      customSecretVault.storeCustom({ botId, threadId }, messageId, secret, value, home);
      store.patchMessage(threadId, messageId, { secret: { ...secret, savedAt: Date.now() } });
    },
    resumeSecretCard,
    currentSecretState,
    warn: (message) => console.warn(message),
  });
  return saveCustomSecret;
}

export function buildWorkspaceBackupAccess({
  resolveRequestAuth, sessions, SESSION_COOKIE, PORT, LOOPBACK, WORKER_RELAY_TOKEN, IDENTITY, sessionPermits,
  isWorkspaceRestoreRoute, workspaceMaintenance, teamComputers, workspaceIdle, botWaits, watchdog, memoryUpkeep,
  headlessTasks, flushAllProfileHistory, flushAllMemoryJournals, flushUsageLedger, DATA_DIR, flushDecisionLog,
  flushAdminActivity, closeMessageSearch, closeMessageDb,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const workspaceBackupAccess = {
    authorized: (req: IncomingMessage, original: RequestAuth) => {
      const current = resolveRequestAuth(req, {
        sessions, cookieName: SESSION_COOKIE, streamPath: "/api/events",
        url: new URL(req.url ?? "/", `http://localhost:${PORT}`),
        loopbackMutationToken: liveDeps.desktopMutationToken, companionMutationToken: liveDeps.companionMutationToken, loopbackTrust: LOOPBACK.trust, cliOwnerToken: liveDeps.cliOwnerToken, trustLocalBrowser: LOOPBACK.localBrowsers,
        workerRelayToken: WORKER_RELAY_TOKEN,
        features: { orgDirectory: IDENTITY.kind === "perspicax" },
        permits: sessionPermits
      }).auth;
      // 2026-10-19: a person an admin gave backup.workspace exports, never
      // restores (upload, preview, restore stay an admin's).
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      const restoring = isWorkspaceRestoreRoute(path);
      const delegate = !restoring && current?.kind === "session" && !current.scopes.includes("admin")
        && IDENTITY.kind === "perspicax" && sessionPermits(current.session, "backup.workspace");
      return Boolean(current && (current.scopes.includes("admin") || delegate) && current.kind === original.kind &&
        (current.kind !== "session" || (original.kind === "session" && current.session.id === original.session.id)));
    },
    exclusive: <T>(work: () => Promise<T>, keepLocked?: boolean, queue?: MaintenanceQueue) => workspaceMaintenance.runWhenQuiet(async () => {
      // Recheck inside the exclusive gate: the restore body can arrive slowly
      // while another client assigns a computer after the initial route check.
      if (keepLocked && teamComputers.list().some(computer => computer.section !== null)) {
        throw Object.assign(new Error("Unassign team computers before restoring this workspace"), { status: 409 });
      }
      return work();
    }, {
      idle: workspaceIdle,
      pause: () => { botWaits.stop(); liveDeps.routines?.stop(); liveDeps.calendarCalls?.stop(); watchdog.stop(); memoryUpkeep.pause(); headlessTasks.pause(); },
      resume: () => { liveDeps.routines?.start(); botWaits.start(); liveDeps.calendarCalls?.start(); watchdog.start(); memoryUpkeep.resume(); headlessTasks.resume(); },
      flush: async () => {
        await Promise.all([flushAllProfileHistory(), flushAllMemoryJournals(), flushUsageLedger(DATA_DIR), flushDecisionLog(DATA_DIR), flushAdminActivity(DATA_DIR)]);
        // With writers gated and work idle, release our WAL connection for the
        // consistent snapshot. Store reopens it lazily after maintenance.
        await closeMessageSearch();
        closeMessageDb();
      }
    }, keepLocked, queue),
    status: () => ({ busy: workspaceMaintenance.active, pendingRestore: workspaceMaintenance.pendingRestore })
  };
  return workspaceBackupAccess;
}

export function buildPerspicaxNativeReview({ misuseTextRefusal, safetyPrincipal, safetyToolHold, misuseActor, safetyReviewer }: Record<string, any>) {
  /** The misuse and safety review of a Perspicax MCP call, for the native
   * Perspicax tools (claims, gateway tools): the refusal, or null. */
  const perspicaxNativeReview = async (text: string, capability: InternalCapabilityView): Promise<string | null> => {
    const speakerId = capability.sandboxPrincipalId ?? capability.desktopPrincipalId;
    const misuse = misuseTextRefusal(text, speakerId, "mcp", { botId: capability.botId, threadId: capability.threadId, tool: "perspicax" });
    if (misuse) return misuse;
    const who = safetyPrincipal(capability.threadId);
    // full-access: safety-review
    return (await safetyToolHold({
      text,
      surface: "mcp",
      tool: "perspicax",
      known: true,
      triage: who.triage || misuseActor(speakerId).triage,
      ...(who.principalId || speakerId ? { principalId: who.principalId ?? speakerId } : {}),
      threadId: capability.threadId,
      botId: capability.botId,
      review: safetyReviewer(capability.botId)
    })) ?? null;
  };
  return perspicaxNativeReview;
}

export function buildMeetingService({
  createMeetingService, store, DATA_DIR, meetingNotetakerEnabled, cfg, keptCardRule, meetingBrowserRefusal,
  openMeetingBrowser, meetingVoiceTranscriber, personLanguageCode, languageOfPerson, startMeetingSummary,
  summarizeMeeting, outsideVoice, webhooks, triggerPollers, graphTokens, effectiveBotOwner,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // (same path as dictation: server/voice/voice-mode.ts resolveMeetingTranscriber).
  const meetingService: MeetingService = createMeetingService({
    store,
    dataDir: DATA_DIR,
    enabled: () => meetingNotetakerEnabled(cfg),
    // #2091: a meeting rule the person kept joins at once, as that person
    keptRule: (botId, threadId, candidate) => {
      const bot = store.bot(botId);
      return bot ? keptCardRule(bot, threadId, candidate) : undefined;
    },
    browserRefusal: meetingBrowserRefusal,
    openBrowser: openMeetingBrowser,
    transcriber: (request) => meetingVoiceTranscriber(request, store.bot(request.botId), liveDeps.voiceModeDeps, liveDeps.deviceSettings, personLanguageCode(languageOfPerson(request.principalId))),
    summarize: summarizeMeeting(startMeetingSummary, outsideVoice, meetingParticipants({
      sources: () => webhooks.list(),
      owner: (id) => { const bot = store.bot(id); return bot && effectiveBotOwner(bot); },
      pollers: triggerPollers,
      graph: graphTokens,
    })),
    audit: (event) => console.log(`[meeting] ${event.kind} bot=${event.botId} request=${event.requestId}${event.detail ? ` ${event.detail.slice(0, 120)}` : ""}`)
  });
  return meetingService;
}

export function buildDispatchKpi({ createDispatchKpiService, perspicaxSessionAlone, readWorkspaceText, updateDoc, DISPATCH_KPI_TOOL }: Record<string, any>) {
  // bot's docs/dispatch-kpi.md when its numbers change.
  const dispatchKpi = createDispatchKpiService({
    session: ({ botId, principalId, key }, work) => perspicaxSessionAlone({ botId, principalId, threadId: key, clientName: "Sagax dispatch KPI" }, work),
    readDoc: (botId, path) => readWorkspaceText(botId, path).text,
    writeDoc: (botId, path, text) => {
      const written = updateDoc(botId, { action: "write", path, text }, { actor: "upkeep", via: DISPATCH_KPI_TOOL });
      if (!written.ok) throw new Error(written.error);
    },
    log: (line) => console.warn(line),
  });
  return dispatchKpi;
}

export function buildArtifactRefresher({
  createArtifactRefresher, artifactStore, pageDataRefresh, isDispatchKpi, createArtifactSourceRunner, store,
  effectiveBotOwner, sourceApprovalMode, connectorThread, fullAccessForSource, refreshMcpOAuth,
  mcpServersAsPerson, mcpDisabledTools, cfg, readWorkspaceText, conversationPeople, IDENTITY,
  runDispatchKpiSource, botComputerControlSnapshot, containerComputerStatus, localVmTargetForBot, containerExec,
  perspicaxReadAlone,
  pageSync,
}: Record<string, any>) {
  // when it needs no approval (server/artifacts/artifact-sources.ts).
  const artifactRefresher = createArtifactRefresher({
    store: artifactStore,
    alsoTick: async () => { await Promise.all([pageDataRefresh.tick(), pageSync.tick()]); },
    log: (line) => console.warn(line),
    // dispatch_kpi keeps its own cache: run it as soon as the dashboard opens
    refreshOnOpen: (artifact) => artifact.source?.kind === "tool" && isDispatchKpi(artifact.source.tool),
    run: createArtifactSourceRunner({
      bot: (botId) => {
        const bot = store.bot(botId);
        const owner = bot ? effectiveBotOwner(bot).trim().toLowerCase() : "";
        return bot ? { id: bot.id, computer: bot.computer, ...(owner ? { ownerPrincipalId: owner } : {}) } : null;
      },
      // 2026-10-26: Approve for me refreshes the owner's own command
      // source on the bot's own Local VM (artifact-sources.ts commandMayRun)
      approvalLevel: (botId, threadId) => sourceApprovalMode(botId, threadId),
      threadFor: (artifact) => artifact.threadId && connectorThread(artifact.botId, artifact.threadId) ? artifact.threadId : store.bot(artifact.botId)?.threadId ?? "",
      fullAccess: (botId, threadId) => fullAccessForSource(botId, threadId),
      alwaysAllowed: (botId, threadId, key) => Boolean((store.projectBotForTask(botId, threadId) ?? store.bot(botId))?.alwaysAllow?.includes(key)),
      mcpServer: async (botId, _threadId, name) => {
        const bot = store.bot(botId);
        if (!bot) return undefined;
        await refreshMcpOAuth(bot);
        return mcpServersAsPerson(bot, effectiveBotOwner(bot).trim().toLowerCase()).servers[name];
      },
      toolDisabled: (server, tool) => Boolean(mcpDisabledTools(cfg)[server]?.includes(tool)),
      workspaceRead: (botId, path) => readWorkspaceText(botId, path).text,
      threadPeople: (_botId, threadId) => conversationPeople(threadId),
      ...(IDENTITY.kind === "perspicax" ? { dispatchKpi: ({ artifact, args }) => runDispatchKpiSource(artifact, args) } : {}),
      vm: {
        state: async (botId) => {
          if (botComputerControlSnapshot(botId).held) return "held";
          const status = await containerComputerStatus(undefined, undefined, localVmTargetForBot(botId)).catch(() => null);
          return status?.runtime && status.container === "running" ? "running" : "stopped";
        },
        exec: (botId, command) => containerExec(localVmTargetForBot(botId), command, { timeoutSeconds: 25 })
      },
      ...(IDENTITY.kind === "perspicax" ? {
        perspicax: {
          // In the name of the person the artifact belongs to (else the bot's
          // owner), through their routine delegation, like a routine's run.
          // The relay applies the MCP permission guard; the tokens end with
          // the run.
          call: async ({ artifact, tool, args }) => {
            const live = store.bot(artifact.botId);
            if (!live) return { error: "Perspicax is not available to this bot." };
            return perspicaxReadAlone({
              botId: live.id, principalId: artifact.ownerPrincipalId ?? effectiveBotOwner(live),
              threadId: `artifact-${artifact.id}`, tool, args, clientName: "Sagax artifacts"
            });
          }
        }
      } : {})
    })
  });
  return artifactRefresher;
}

export function buildArtifactRouteDeps({
  artifactStore, artifactThumbnails, artifactRefresher, store, channelFilterViewerId, authzViewerFromId,
  canOnBot, botFacts, privateThreads,
}: Record<string, any>) {
  const artifactRouteDeps: ArtifactRouteDeps = {
    artifacts: () => artifactStore,
    thumbnail: (artifact, look) => artifactThumbnails.get(artifact, look),
    refreshNow: (artifact) => artifactRefresher.refreshNow(artifact.id),
    watch: (ids) => artifactRefresher.watch(ids),
    mayUseBot: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      const viewerId = channelFilterViewerId(auth);
      if (!viewerId) return true;
      const viewer = authzViewerFromId(viewerId);
      return Boolean(viewer && canOnBot(viewer, "bot.use", botFacts(bot)));
    },
    mayView: (auth, artifact) => {
      const viewerId = channelFilterViewerId(auth);
      if (!viewerId || !privateThreads() || auth.scopes.includes("admin")) return true;
      return !artifact.ownerPrincipalId || artifact.ownerPrincipalId === viewerId;
    }
  };
  return artifactRouteDeps;
}

export function buildINTERNAL_ROUTES({
  createInternalRoutesHost, IDENTITY, REMOTE_SUPPORT_DIR, achievementThreadPerson, activeGroupTurnForBot,
  activeRoutineRunForThread, addPersonalMcpServer, adoptReservedWorkThread, agentApiSecret, agentSessionEndpoint,
  answeredItemCard, appendSkillRequestCard, appliesDirectly, applyDelegatedLevel, applyOwnStagedSkill,
  approvalBus, approvalModeForTurn, artifactStore, askBotAndWait, askKeysFor, attachmentVmForTurn,
  auditBotTarget, auditRoutineRunNowBy, autoAnswerStepUp, autoComputerSelectionFor, autoVmClaims,
  botAtThreadCapacity, botComputerControlSnapshot, botEventDestinationCheck, botEventSubscriptions, botForThread,
  botPlugins, botReaction, botTaskStore, botTextEngine, botUserName, botmailConfined, bridgeAudit, broadcast,
  browserIntegration, browserRuntime, cardTurnHandoffDeps, cfg, checkedModelSelection, claimTurnResource,
  claimedBoatId, claudeAccountForPrincipal, claudeArtifactWorkspaceFile, closedProjectsForThread,
  cloudGuestDriven, codeChangeScopeForTurn, commandVariablesFor, computerCallGate, computerControl,
  computerPreviewSurface, computerSelectionMoves, computerSelectionTurns, confidentialPerspicaxRefusal,
  confinedSecretUses, confinedWrites, confirmHeldCard, connectorCallRan, connectorSetupContext,
  connectorSetupSpeaker, connectorSetupStore, connectorThread, connectorsTurnPrincipal, consoleEngineAllowed, icloudForTurn,
  consoleMemoryMirror, conversationPeople, coordinationRequestId, coordinator, createChannel, credentialVault,
  currentBrowserSession, customRules, customSecretVault, defaultSelection, delegateOnRuntime, delegationWatch,
  desktopBridges, directRequestOwners, effectiveBotOwner, effectiveBrowserProfile, engineDisplayName,
  engineEligibility, engineInstalled, engineLogins, externalCompletion, folderInstance, fullAccessForSource,
  fyiReplyThreads, getLeafHost, githubConnect, githubConnectCards, groupMemoryWritable, handoffOpener, handoffs,
  harnessQuestionThread, heartbeat, holdConnectorCall, hostComputerStore, hostComputers, hostedModels,
  imageRoute, incidentLedger, ingestEngineHook, internalCapabilities, internalCapabilityIsActive,
  investigationTurns, isInternalTurn, isRelayPart, isUnattended, joinPerson, journalRefusedQuote, keptCardRule,
  keyOnlyInstance, languageOfPerson, lastHumanRoomMessageAt, latestFailedTurnCause, lendingEnabled,
  liveTurnByThread, localPrincipalId, localVmIdleFor, managedPolicy, mcpPolicyRefusal, mcpServersHost,
  meetingService, memberOwnedInOrg, memberRulesChange, memeScopeForThread, memeStore, messageFileRootsForThread,
  messageUserReachablePeople, misuseActor, misuseTextRefusal, modelRequests, myChrome, myChromeHeldLevel,
  myChromeLevelAnswered, myChromeNavigationRefusal, newBotSelection, nonPrimaryCreationRefusal, noteAskReplaced,
  notePeerNotice, noteRelayParent, notify, notifyRoomAskAddressee, offerRoomPostToBots, onePasswordReaderFor,
  openPersonCard, openedThreadOwner, openerFrom, orderFollowUps, orgEngineHidden, orgJoinsRunningTurn,
  orgOfferedEngines, orgOwnAccountsOutsideList, orgXaiMediaGiven, outbound, ownerBotsReadOnly, pageLive,
  pageStore, pageThreadName, parentThreadModel, peerOutcomeLedger, peerReviewRequired, peerSpeaker,
  peerThreadFor, persistMcpServers, personAboutMe, personAskAt, personAttentionDeps, personBrowserSession,
  personClaudeArtifactCall, personConnections, personDirectTurn, personGithub, personPaysEngine, personPlaces,
  personSearchRoutes, personalFeatureOn, personalRoutes, personalSkillInputs, personalSkills,
  perspicaxNativeReview, phoneLineContacts, phoneToolTaintedThreads, phoneTools, placedBotReactions,
  pollOnlyCaller, primaryApprovals, primaryAskedProposal, primaryBotSameOwner, primaryTurnGate, principalCan,
  principalIsOrgAdmin, principals, privateRecallFilter, turnAudience, privateThreads, proactiveAskTurnFacts,
  proactiveHopsFromThread, profileRequests, proposalPersistence, publicGroupState, publishedPageOrigin,
  publishedPages, raiseHarnessQuestion, recordLinksInReply, recordMastery, registry, relayEnginesFor, relayViaOf,
  remoteHostBotGate, remoteSessionSpeaker, remoteSessions, resolveOrgGrantee, resourceUsage, roomFeedsBot,
  roomHandoffProblem, roomPeopleOf, roomPostBudgets, roomPostEligibility, routeSteeredMessage,
  routineAnswerLearning, routineInFlightRun, routineRequests, routineRunInFlight, routineRunReceiptFacts,
  routineRunRoom, routineScheduleForChat, routineTimeZone, ruleRequests, runningTurnInstance,
  runtimeDelegationStatus, safetyPrincipal, safetyReviewer, samePerson, sandboxBotFolder, sandboxBridgeTurnEnv,
  sandboxControlHolds, sandboxTidier, savedSteps, scopedPluginFolders, scopedPluginMcp, scopedSkillInventory,
  sectionChannels, securityKeys, segmentHistory, segmentStamp, selectableComputers, serverBotRoots,
  serverCommandPaths, settingsActions, settleMemberAutoLevels, settleProposalByRule, shapeAvatarGenerator,
  sharedComputerPrincipal, sharedComputers, sharedMcpPersonalRefusal, silentReplyThreads,
  skillProposalPersistence, smallTalkTurns, soloMacAppEnabled, soulSorter, sourceApprovalMode,
  speakerMayRunRoutineNow, speakerOwnWordsTurn, stagePendingAttachments, stagedSkillListing,
  startOrQueueOpenedThread, startParallelTask, startTurn, stdioRelay, store, streamCandidates,
  submitPluginTeamImport, subscriptionRoutine, surfaceRoutineHolders, syncGithubForTurn, syncPluginsForTurn,
  teamMemory, teamMemoryKeyFor, teamMemoryPersonScoped, teamSetupRequests, teamSetupTeams, temporaryAgentSetting,
  terminalFeature, threadBusy, threadStarters, turnAttachmentKey, turnAttachmentsByTurn, turnMediaPrincipal,
  turnOrigin, turnPerson, turnPersonAt, turnPersonDeps, turnPluginFolders, turnRoutineLineage,
  turnSpeakerPrincipals, turnSpeakers, turnStartFor, turnWorkplaces, updateChannel, userComputerSpeaking,
  userComputers, userSandbox, vaultPrincipalForThread, videoInputMessage, voiceCalls, voiceFor, watchCarrierOf,
  webhooks, wireBot, withPrimaryAsked, workingFolder,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const INTERNAL_ROUTES: InternalRouteHandler[] = createInternalRoutesHost({
    IDENTITY, REMOTE_SUPPORT_DIR, achievementThreadPerson, activeGroupTurnForBot,
    activeRoutineRunForThread, addPersonalMcpServer, adoptReservedWorkThread, agentApiSecret,
    agentSessionEndpoint, answeredItemCard, appendSkillRequestCard, appliesDirectly,
    applyDelegatedLevel, applyOwnStagedSkill, approvalBus, approvalModeForTurn, artifactStore,
    askBotAndWait, askKeysFor, attachmentVmForTurn, auditBotTarget, auditRoutineRunNowBy,
    autoAnswerStepUp, autoComputerSelectionFor, autoVmClaims, botAtThreadCapacity,
    botComputerControlSnapshot, botEventDestinationCheck, botEventSubscriptions, botForThread,
    botPlugins, botReaction, botTaskStore, botTextEngine, botUserName, botmailConfined,
    bridgeAudit, broadcast, browserIntegration, browserRuntime, cardTurnHandoffDeps, cfg,
    checkedModelSelection, claimTurnResource, claimedBoatId, claudeAccountForPrincipal,
    claudeArtifactWorkspaceFile, closedProjectsForThread, cloudGuestDriven,
    codeChangeScopeForTurn, commandVariablesFor, computerCallGate, computerControl,
    computerPreviewSurface, computerSelectionMoves, computerSelectionTurns,
    confidentialPerspicaxRefusal, confinedSecretUses, confinedWrites, confirmHeldCard, connectorCallRan,
    connectorSetupContext, connectorSetupSpeaker, connectorSetupStore, connectorThread,
    connectorsTurnPrincipal, consoleEngineAllowed, icloudForTurn, consoleMemoryMirror, conversationPeople,
    coordinationRequestId, coordinator, createChannel, credentialVault, currentBrowserSession,
    customRules, customSecretVault, defaultSelection, delegateOnRuntime, delegationWatch,
    desktopBridges, directRequestOwners, effectiveBotOwner, effectiveBrowserProfile,
    engineDisplayName, engineEligibility, engineInstalled, engineLogins, externalCompletion,
    folderInstance, fullAccessForSource, fyiReplyThreads, getLeafHost, githubConnect,
    githubConnectCards, groupMemoryWritable, handoffOpener, handoffs, harnessQuestionThread,
    heartbeat, holdConnectorCall, hostComputerStore, hostComputers, hostedModels, imageRoute,
    incidentLedger, ingestEngineHook, internalCapabilities, internalCapabilityIsActive,
    investigationTurns, isInternalTurn, isRelayPart, isUnattended, joinPerson,
    journalRefusedQuote, keptCardRule, keyOnlyInstance, languageOfPerson, lastHumanRoomMessageAt,
    latestFailedTurnCause, lendingEnabled, liveTurnByThread, localPrincipalId, localVmIdleFor,
    managedPolicy, mcpPolicyRefusal, mcpServersHost, meetingService, memberOwnedInOrg, memberRulesChange,
    memeScopeForThread, memeStore, messageFileRootsForThread, messageUserReachablePeople,
    misuseActor, misuseTextRefusal, modelRequests, myChrome, myChromeHeldLevel,
    myChromeLevelAnswered, myChromeNavigationRefusal, newBotSelection, nonPrimaryCreationRefusal,
    noteAskReplaced, notePeerNotice, noteRelayParent, notify, notifyRoomAskAddressee,
    offerRoomPostToBots, onePasswordReaderFor, openPersonCard, openedThreadOwner, openerFrom,
    orderFollowUps, orgEngineHidden, orgJoinsRunningTurn, orgOfferedEngines,
    orgOwnAccountsOutsideList, orgXaiMediaGiven, outbound, ownerBotsReadOnly, pageLive,
    pageStore, pageThreadName, parentThreadModel, peerOutcomeLedger, peerReviewRequired,
    peerSpeaker, peerThreadFor, persistMcpServers, personAboutMe, personAskAt,
    personAttentionDeps, personBrowserSession, personClaudeArtifactCall, personConnections,
    personDirectTurn, personGithub, personPaysEngine, personPlaces, personSearchRoutes,
    personalFeatureOn, personalRoutes, personalSkillInputs, personalSkills,
    perspicaxNativeReview, phoneLineContacts, phoneToolTaintedThreads, phoneTools,
    placedBotReactions, pollOnlyCaller, primaryApprovals, primaryAskedProposal,
    primaryBotSameOwner, primaryTurnGate, principalCan, principalIsOrgAdmin, principals,
    privateRecallFilter, turnAudience, privateThreads, proactiveAskTurnFacts, proactiveHopsFromThread,
    profileRequests, proposalPersistence, publicGroupState, publishedPageOrigin, publishedPages,
    raiseHarnessQuestion, recordLinksInReply, recordMastery, registry, relayEnginesFor,
    relayViaOf, remoteHostBotGate, remoteSessionSpeaker, remoteSessions, resolveOrgGrantee,
    resourceUsage, roomFeedsBot, roomHandoffProblem, roomPeopleOf, roomPostBudgets,
    roomPostEligibility, routeSteeredMessage, routineAnswerLearning, routineInFlightRun,
    routineRequests, routineRunInFlight, routineRunReceiptFacts, routineRunRoom,
    routineScheduleForChat, routineTimeZone, ruleRequests, runningTurnInstance,
    runtimeDelegationStatus, safetyPrincipal, safetyReviewer, samePerson, sandboxBotFolder,
    sandboxBridgeTurnEnv, sandboxControlHolds, sandboxTidier, savedSteps, scopedPluginFolders,
    scopedPluginMcp, scopedSkillInventory, sectionChannels, securityKeys, segmentHistory,
    segmentStamp, selectableComputers, serverBotRoots, serverCommandPaths, settingsActions,
    settleMemberAutoLevels, settleProposalByRule, shapeAvatarGenerator, sharedComputerPrincipal,
    sharedComputers, sharedMcpPersonalRefusal, silentReplyThreads, skillProposalPersistence,
    smallTalkTurns, soloMacAppEnabled, soulSorter, sourceApprovalMode, speakerMayRunRoutineNow,
    speakerOwnWordsTurn, stagePendingAttachments, stagedSkillListing, startOrQueueOpenedThread,
    startParallelTask, startTurn, stdioRelay, store, streamCandidates, submitPluginTeamImport,
    subscriptionRoutine, surfaceRoutineHolders, syncGithubForTurn, syncPluginsForTurn,
    teamMemory, teamMemoryKeyFor, teamMemoryPersonScoped, teamSetupRequests, teamSetupTeams,
    temporaryAgentSetting, terminalFeature, threadBusy, threadStarters, turnAttachmentKey,
    turnAttachmentsByTurn, turnMediaPrincipal, turnOrigin, turnPerson, turnPersonAt,
    turnPersonDeps, turnPluginFolders, turnRoutineLineage, turnSpeakerPrincipals, turnSpeakers,
    turnStartFor, turnWorkplaces, updateChannel, userComputerSpeaking, userComputers,
    userSandbox, vaultPrincipalForThread, videoInputMessage, voiceCalls, voiceFor,
    watchCarrierOf, webhooks, wireBot, withPrimaryAsked, workingFolder,
    connectorHub: () => liveDeps.connectorHub,
    connectorRegistry: () => liveDeps.connectorRegistry,
    perspicaxDirectory: () => liveDeps.perspicaxDirectory,
    perspicaxMcp: () => liveDeps.perspicaxMcp,
    proactiveAsk: () => liveDeps.proactiveAsk,
    productKeyCardDeps: () => liveDeps.productKeyCardDeps,
    publicReception: () => liveDeps.publicReception,
    routines: () => liveDeps.routines,
    toolResults: () => liveDeps.toolResults,
    videoGenerations: () => liveDeps.videoGenerations,
    widgetCheckAttempts: () => liveDeps.widgetCheckAttempts,
    widgetRenderer: () => liveDeps.widgetRenderer,
  });
  return INTERNAL_ROUTES;
}

export function buildProductFixCards({
  ProductFixCards, primaryBotPlace, store, askKeyIndex, askKeyScope, createAgentCard, languageOfPerson,
  raiseHarnessQuestion, askKeysFor, serverApprovalWords, signalLedger, productFixStateFile, join, DATA_DIR,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const productFixCards = new ProductFixCards({
    place: (principalId, start) => primaryBotPlace(principalId, start),
    pending: (place, key) => {
      const bot = store.bot(place.botId);
      return Boolean(bot && askKeyIndex.find(key, askKeyScope(bot, place.threadId, place.threadId)));
    },
    ask: (place, principalId, input) => {
      const bot = store.bot(place.botId);
      if (!bot) return false;
      const posted = createAgentCard({
        store,
        bot,
        threadId: place.threadId,
        input: input as unknown as Record<string, unknown>,
        personLanguage: languageOfPerson(principalId),
        raiseQuestion: (choice: HarnessChoice) => raiseHarnessQuestion(place.threadId, choice),
        askKeys: askKeysFor(bot, place.threadId, place.threadId),
      });
      if (!posted.ok) console.warn(`[perspicax-events] fix card ${input.key}: ${posted.error}`);
      return posted.ok;
    },
    words: (principalId) => serverApprovalWords(languageOfPerson(principalId)),
    productName: (place, api) => liveDeps.perspicaxMcp?.apiName(place.botId, api),
    signals: signalLedger,
    // #4303: each key's latest state, so a repeated or late event changes
    // nothing after a restart either
    storage: productFixStateFile(join(DATA_DIR, "perspicax-product-health.json")),
  });
  return productFixCards;
}

export function buildPerspicaxEvents({
  createPerspicaxEventsRoute, IDENTITY, PERSPICAX_EVENTS_ACTORS, principals, personActive, productFixCards,
  webhooks, productTriggerPerson,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const perspicaxEvents = createPerspicaxEventsRoute({
    identity: () => IDENTITY.kind,
    publicOrigin: () => (IDENTITY.kind === "perspicax" ? IDENTITY.publicOrigin.replace(/\/+$/, "") : null),
    linkServerId: () => liveDeps.perspicaxDirectory?.serverId() ?? null,
    verify: (token, audience, serverId) => {
      if (!liveDeps.oidcRp) throw new Error("This server has no identity provider configured.");
      return liveDeps.oidcRp.verifyConsoleAssertion(token, audience, serverId, PERSPICAX_EVENTS_ACTORS);
    },
    person: (sub) => {
      if (IDENTITY.kind !== "perspicax") return null;
      const person = principals.bySubject(IDENTITY.issuer, sub);
      return person ? { principalId: person.id, active: personActive(liveDeps.perspicaxDirectory?.directory(), person, sub) } : null;
    },
    health: (change) => productFixCards.apply(change),
    triggers: (principalId) => {
      const person = principalId.trim().toLowerCase();
      return webhooks.list()
        .filter((hook) => hook.enabled && hook.source?.type === "perspicax" && productTriggerPerson(hook) === person)
        .map((hook) => hook.id);
    },
    ingest: (id, event, key) => webhooks.ingest(id, event, key),
  });
  return perspicaxEvents;
}
