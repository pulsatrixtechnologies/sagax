// @ts-nocheck
import type { CustomRuleCall } from "../rules/custom-rules-review.ts";
import type { WorkingBotHold } from "../computer/computer-working-bots.ts";

export function registerComputerThumbnailRoutesGroup({
  ROUTES, createComputerThumbnailRoutes, computerThumbnails, store, channelFilterViewerId, IDENTITY,
  ownerOrAdminOf, createVmScreenshotRoute, inheritedTeamComputer, hostComputerRefusal, localVmTargetForStatus,
  localVmIdleFor, containerComputerFrame, createLocalComputerAutoRoutes, localVmAuto, localVmLifecycleBusy,
  localVmActiveThreads, localVmLeaseFor, localVmOwnerBusy, SHARED_LOCAL_VM_TARGET, containerRuntimeStatus,
  discoverExistingPerBotLocalVms, containerComputerStatus, containerComputerAction, localVmResources, cfg,
  localVmPayload,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createComputerThumbnailRoutes<BotRecord>({
    thumbnails: computerThumbnails,
    bot: (id) => store.bot(id) ?? undefined,
    viewerId: (auth) => channelFilterViewerId(auth) ?? "",
    mayViewShared: (auth, bot) => IDENTITY.kind !== "perspicax" || ownerOrAdminOf(auth, bot)
  }));
  // A Local VM bot's frame for the phone's viewer (cloud bots answer in the
  // computer route chain below).
  ROUTES.push(createVmScreenshotRoute<BotRecord>({
    bot: (id) => store.bot(id) ?? undefined,
    isLocalVm: (bot) => bot.computer === "vm" && !inheritedTeamComputer(bot),
    mayDrive: ownerOrAdminOf,
    refusal: () => hostComputerRefusal(),
    frame: async (bot) => {
      const target = localVmTargetForStatus(bot.id, bot.threadId);
      localVmIdleFor(target).touch();
      return containerComputerFrame(undefined, undefined, target);
    }
  }));
  ROUTES.push(createLocalComputerAutoRoutes({
    localVmAuto,
    hostRefusal: () => hostComputerRefusal(),
    setupBusy: () => liveDeps.localVmImageBusy || liveDeps.localVmModeChangeBusy || localVmLifecycleBusy.size > 0,
    botUsesLocalVm: () => localVmActiveThreads.size > 0,
    botHoldsLease: (targets) => targets.some((target) => localVmLeaseFor(target).current(localVmOwnerBusy)),
    listTargets: async () => {
      const targets: LocalVmTarget[] = [SHARED_LOCAL_VM_TARGET];
      const runtime = await containerRuntimeStatus();
      if (runtime.runtime && runtime.daemonUp) {
        const perBot = await discoverExistingPerBotLocalVms(store.bots, runtime.runtime).catch(() => []);
        targets.push(...perBot.map(({ target }) => target));
      }
      return targets;
    },
    withLifecycleBusy: async (targets, run) => {
      for (const target of targets) localVmLifecycleBusy.add(target.key);
      try {
        await run();
      } finally {
        for (const target of targets) localVmLifecycleBusy.delete(target.key);
      }
    },
    removeVm: async (target) => {
      const status = await containerComputerStatus(undefined, undefined, target);
      // A container Sagax did not create is left alone.
      if (status.container === "missing" || !status.managed) return;
      await containerComputerAction("remove", undefined, undefined, target, localVmResources(cfg));
      localVmIdleFor(target).cancel();
    },
    sharedPayload: (auth) => localVmPayload(SHARED_LOCAL_VM_TARGET, auth)
  }));
}

export function registerComputerTeachRoutesGroup({
  ROUTES, createComputerTeachRoutes, store, ownerOrAdminOf, computerControl, botComputerControlKey,
  botComputerShell, computerTeach, createComputerInputRoutes, adminActorFor, computerInputAudited,
  adminActivityRecording, appendAdminAction, DATA_DIR, createBotSettingsRoutes, botSettings, IDENTITY,
  effectiveRunAs, createOwnerApprovalRoutes, ownerApprovals, ruleManager, botsOwnedBy, ownerApprovalChanges,
  effectiveBotOwner, samePerson, settingsStepUpGate, runningTurnLevels, stopTurnForStricterApproval,
  applyStricterApprovalLive, wireBot, broadcast, orgAudit, auditBotTarget, orgAuditActor,
  workspaceAdminPrincipal, strictRuleQualifies, principals, describeAllowRule, serverApprovalWords,
  languageOfPerson, revokeLegacyKey, createSecurityKeyRoutes, securityKeys, recentPersonSignIn, DESKTOP_MANAGED,
  isApprovalMode, refreshWidens, everyThreadMode, approvalModeFor, memberAutoRefused, MEMBER_AUTO_NOT_ALLOWED,
  approvalModeLoosens, approvalModeStepUpGate, approvalModeAllowanceKey, cfg, originApprovals,
  adminApprovalCheck, ADMIN_APPROVAL_REQUIRED, approvalAnswerRefusal, cardAnswerRefusal, botActStepUpContent,
  approvalGrantsFor, redactSecretsInText, createEmailDraftRoutes, requestEmailDraftSend, emailDraftStatus,
  createScheduledSendRoutes, getLeafHost, createScheduledRoomMessageRoutes, applyRoomHoldsFromMessage,
  assertWithinBudget, createXPostRoutes, xPostCard, createThreadWarmRoutes, threadWarmRequest,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createComputerTeachRoutes<BotRecord>({
    bot: (id) => store.bot(id) ?? undefined,
    mayDrive: ownerOrAdminOf,
    control: (bot, controlLeaseId) => computerControl.leaseState(botComputerControlKey(bot), controlLeaseId),
    shell: botComputerShell,
    recordings: computerTeach
  }));
  ROUTES.push(createComputerInputRoutes<BotRecord>({
    bot: (id) => store.bot(id) ?? undefined,
    mayDrive: ownerOrAdminOf,
    control: (bot, controlLeaseId) => computerControl.leaseState(botComputerControlKey(bot), controlLeaseId),
    shell: botComputerShell,
    audit: (auth, req, bot, action, detail) => {
      // Input arrives many times a second: one row per person and bot a minute.
      const actor = adminActorFor(auth, req);
      if (action === "input") {
        const key = `${bot.id}\n${JSON.stringify(actor)}`;
        const last = computerInputAudited.get(key) ?? 0;
        if (Date.now() - last < 60_000) return;
        computerInputAudited.set(key, Date.now());
        if (computerInputAudited.size > 1_000) computerInputAudited.delete(computerInputAudited.keys().next().value!);
      }
      console.log(`computer: ${action} on bot ${bot.id} (${String(detail.computer)})`);
      if (adminActivityRecording()) {
        appendAdminAction(DATA_DIR, { category: "computer", action: `computer.${action}`, target: { kind: "bot", id: bot.id, name: bot.name }, after: detail, actor });
      }
    }
  }));
  // Settings > Bot: auto-review default and time zone (server/bots/bot-settings.ts).
  ROUTES.push(createBotSettingsRoutes({
    store: botSettings,
    organization: () => IDENTITY.kind === "perspicax",
    changed: (scope) => {
      liveDeps.routines?.rescheduleWallClock(scope.kind === "server"
        ? () => true
        : (routine) => Boolean(routine.botId) && effectiveRunAs({ botId: routine.botId!, ...(routine.runAs ? { runAs: routine.runAs } : {}) }) === scope.principalId);
      // Calendar calls keep a stored nextRunAt; recompute it in the new zone (#1714).
      liveDeps.calendarCalls?.rescheduleWallClock(scope.kind === "server"
        ? () => true
        : (call) => Boolean(call.botIds[0]) && effectiveRunAs({ botId: call.botIds[0]! }) === scope.principalId);
    }
  }));
  // 2026-10-14: a person's own approval rules (server/routes/owner-approvals.ts).
  ROUTES.push(createOwnerApprovalRoutes({
    store: ownerApprovals,
    manager: ruleManager,
    ownedBots: botsOwnedBy,
    ...ownerApprovalChanges({
      store, ownerApprovals, botsOwnedBy, effectiveBotOwner, samePerson, settingsStepUpGate,
      runningTurnLevels, stopTurnForStricterApproval, applyStricterApprovalLive, wireBot,
      broadcastBot: (bot) => broadcast({ kind: "bot", bot }),
      auditInheritance: (auth, botId, before, mode) => orgAudit({ category: "approval", action: "approval.mode.inherit", target: auditBotTarget(botId), before: { mode: before }, after: { mode }, actor: orgAuditActor(auth) }),
    }),
    botName: (botId) => store.bot(botId)?.name,
    // 2026-10-21 an Always allow kept on an admin's card of a member's
    // bot is the bot's: its owner and a workspace admin see everyone's and may
    // remove them. Review of #938: a holder of host.shell who is neither
    // answers and saves such cards (strictRuleQualifies) and sees and removes
    // their own rules for the bot (managesBot below), never someone else's.
    sharedBotRules: (personId, botId) => {
      const bot = store.bot(botId);
      if (!bot) return [];
      const me = personId.trim().toLowerCase();
      const owner = effectiveBotOwner(bot).trim().toLowerCase() === me;
      return owner || workspaceAdminPrincipal(me) ? ownerApprovals.adminRulesForBot(botId) : [];
    },
    managesBot: (personId, botId) => {
      const bot = store.bot(botId);
      return Boolean(bot && IDENTITY.kind === "perspicax" && strictRuleQualifies(personId.trim().toLowerCase(), bot, "admin"));
    },
    personName: (personId) => {
      const person = principals.byId(personId.trim().toLowerCase());
      return person?.name?.trim() || person?.email?.trim() || undefined;
    },
    ownerOf: (botId) => {
      const bot = store.bot(botId);
      return bot ? effectiveBotOwner(bot) : null;
    },
    describeLegacy: (key, personId) => describeAllowRule(key, serverApprovalWords(languageOfPerson(personId)), (id) => store.bot(id)?.name ?? store.groups.find((group) => group.id === id)?.name),
    revokeLegacy: (botId, key) => {
      const bot = store.bot(botId);
      if (bot) revokeLegacyKey(bot, key);
    },
    audit: (row, auth) => orgAudit({
      category: "approval", action: row.action,
      target: row.botId ? auditBotTarget(row.botId) : { kind: "person", id: row.personId },
      ...(row.before ? { before: row.before } : {}),
      ...(row.after ? { after: row.after } : {}),
      actor: orgAuditActor(auth)
    }),
    stepUp: (_auth, personId, action, detail, stepUp) => settingsStepUpGate(personId, action, detail, stepUp)
  }));
  // 2026-10-16 (wave 2, package E): security keys and passkeys for sensitive
  // approvals (server/auth/security-keys.ts, server/routes/security-keys.ts,
  // shared/step-up.ts). The Allow of a card in a class the answering person
  // chose needs a step-up signed by their key for that very card, its
  // content and that answer (`stepUpGate`, called by every answer path).
  ROUTES.push(createSecurityKeyRoutes({
    keys: securityKeys,
    person: ruleManager,
    // The first key needs a fresh interactive sign-in (15 minutes), or this
    // computer's own person at the desktop: a stolen old session cannot enroll
    // one, nor can a session a bot redeemed from a pairing code, nor a
    // headless server's loopback (a bot's shell there). server/auth/recent-sign-in.ts
    recentSignIn: (auth) => recentPersonSignIn(auth, { desktopManaged: DESKTOP_MANAGED }),
    authorizeApprovalMode: (_auth, person, input) => {
      const bot = store.bot(input.botId);
      if (!bot) return { status: 404, body: { error: "no such bot" } };
      if (!isApprovalMode(input.mode)) return { status: 400, body: { error: "mode must be an approval level" } };
      if (!["bot", "thread", "refresh", "all-threads"].includes(input.op)) return { status: 400, body: { error: "op must be bot, thread, refresh or all-threads" } };
      if ((input.op === "thread" || input.op === "refresh") === (input.thread === "*")) return { status: 400, body: { error: "a thread operation names its thread" } };
      const refresh = input.op === "refresh" ? refreshWidens(bot.id, input.thread) : null;
      const froms = input.op === "all-threads" ? everyThreadMode(bot)
        : refresh ? [refresh.from]
          : [input.thread === "*" ? approvalModeFor(bot) : approvalModeFor(store.projectBotForTask(bot.id, input.thread) ?? bot)];
      const gate = { person, botId: bot.id, op: input.op, thread: input.thread, froms, to: input.mode, widensAllow: refresh?.widensAllow === true };
      // never a key ceremony for a level the organization refuses
      if (memberAutoRefused(bot, froms, input.mode)) return { status: 403, body: { ...MEMBER_AUTO_NOT_ALLOWED } };
      // nothing looser: nothing to sign, no allowance
      if (!froms.some((from) => approvalModeLoosens(from, input.mode)) && !gate.widensAllow) return { status: 200, body: { ok: true } };
      const refused = approvalModeStepUpGate({ ...gate, stepUp: input.stepUp });
      if (refused) return refused;
      return { status: 200, body: { ok: true, allowance: securityKeys.allow(person, approvalModeAllowanceKey(input.op, bot.id, input.thread, input.mode)) } };
    },
    userName: (auth) => auth.kind === "session"
      ? (auth.session.email ?? auth.session.label ?? "Sagax").trim() || "Sagax"
      : (cfg.profile?.email ?? "Sagax"),
    approvalGrants: (auth, _person, target) => {
      const source = originApprovals.sourceFor(target.threadId, target.requestId);
      if (source === false) return { status: 409, error: "This approval is no longer available in this conversation." };
      if (source) {
        const view = store.messagesFor(target.threadId).find(row => row.card?.requestId === target.requestId)?.card;
        if (target.answer?.alwaysAllowKey && target.answer.alwaysAllowKey !== view?.allowKey) return { status: 409, error: "That grant is not on this approval." };
        target = { ...target, ...source, ...(target.answer?.alwaysAllowKey ? { answer: { ...target.answer, alwaysAllowKey: view?.approvalOrigin?.allowKey } } : {}) };
      }
      const message = store.messagesFor(target.threadId).find((row) => row.card?.requestId === target.requestId);
      const card = message?.card;
      if (!message || !card || card.answered || card.dismissed || card.expired) return { status: 404, error: "This approval is no longer waiting." };
      // only who may answer the card may ask a step-up for it
      const adminCheck = adminApprovalCheck(auth, target.threadId, target.requestId);
      if (adminCheck === "refused") return { status: 403, error: ADMIN_APPROVAL_REQUIRED.error };
      const ownerRefusal = adminCheck ? null : approvalAnswerRefusal(auth, target.threadId, target.requestId);
      if (ownerRefusal) return { status: 403, error: ownerRefusal };
      const refusal = cardAnswerRefusal(auth, target.threadId, target.requestId, "allow");
      if (refusal) return { status: 403, error: refusal };
      const act = card.botActRequest ? botActStepUpContent(target.requestId) : undefined;
      const found = approvalGrantsFor({ threadId: target.threadId, requestId: target.requestId, card, botId: message.from?.botId ?? store.botByThread(target.threadId)?.id, answer: target.answer, ...(act ? { extraContent: act.content } : {}) });
      if ("error" in found) return found;
      const grants = found.grants;
      const answer = target.answer;
      const widening = answer?.alwaysAllowKey || answer?.always || answer?.rule === "allow" ? " (always)" : answer?.rememberCommand ? " (remember this command)" : "";
      return {
        grants,
        label: redactSecretsInText(card.plain?.title ?? card.title ?? "").slice(0, 200),
        summary: redactSecretsInText(`${card.plain?.line ?? card.subtitle ?? ""}${widening}`).slice(0, 300)
      };
    },
    audit: (row, auth) => orgAudit({
      category: "approval", action: row.action, target: { kind: "person", id: row.personId },
      ...(row.before ? { before: row.before } : {}),
      ...(row.after ? { after: row.after } : {}),
      actor: orgAuditActor(auth)
    })
  }));
  // 2026-10-16: an email draft's Send: an approval card, then the send on Allow (server/routes/email-drafts.ts, server/mail/email-draft-send.ts).
  ROUTES.push(createEmailDraftRoutes({ ask: requestEmailDraftSend, status: emailDraftStatus })); ROUTES.push(createScheduledSendRoutes(getLeafHost)); ROUTES.push(createScheduledRoomMessageRoutes(getLeafHost, { applyRoomHolds: applyRoomHoldsFromMessage, assertSpendCap: () => { assertWithinBudget(cfg, DATA_DIR); }, desktopManaged: DESKTOP_MANAGED })); // D-20261213-034 lot 2, #9810
  // #4638: the X draft card's Post, Discard and state
  ROUTES.push(createXPostRoutes({ post: (...args) => xPostCard().post(...args), discard: (...args) => xPostCard().discard(...args), status: (...args) => xPostCard().status(...args), account: (...args) => xPostCard().account(...args) }));
  ROUTES.push(createThreadWarmRoutes({ warm: threadWarmRequest }));
}

export function registerProactiveChoicesRoutes({
  ROUTES, createProactiveChoicesRoutes, proactiveChoices, actorPrincipalId, watchCarrierOf, personMainBot, store,
  REVIEW_KINDS, reviewHolder, backgroundBriefs, heartbeat, briefRoutines, SCREEN_CONTEXT_AVAILABLE,
  reviewRoutines,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createProactiveChoicesRoutes({
    store: proactiveChoices,
    person: (auth) => actorPrincipalId(auth),
    ownBot: (person, botId) => Boolean(watchCarrierOf(person, botId)),
    mainBot: personMainBot,
    offered: (person, botId) => liveDeps.flowWatches.offered(person, botId),
    // #3432: the person's bots, main bot first, with the ambient rows each
    // can draw (screen context on the desktop app only, the checklist only
    // when HEARTBEAT.md has items)
    bots: (person) => {
      const mine = store.bots
        .filter((bot) => watchCarrierOf(person, bot.id))
        .sort((a, b) => Number(b.chiefOfStaff === true) - Number(a.chiefOfStaff === true));
      const ids = mine.map((bot) => bot.id);
      const holders = Object.fromEntries(REVIEW_KINDS.map((kind) => [kind, reviewHolder(ids, kind)])) as Record<ReviewKind, string | undefined>;
      return mine.map((bot) => {
        const settings = backgroundBriefs.view(bot.id).settings;
        let checklist: boolean | undefined;
        try {
          // #4250: the checklist routine's own on and off (one switch)
          checklist = heartbeat.on(bot.id);
        } catch {
          checklist = undefined;
        }
        return {
          id: bot.id, brief: briefRoutines.on(bot.id),
          ...(SCREEN_CONTEXT_AVAILABLE ? { screen: settings.screenContext === true } : {}),
          ...(checklist === undefined ? {} : { checklist }),
          // #4250 (S8): the person's two reviews, on the bot that holds them
          ...(holders.end_of_day === bot.id ? { endOfDay: reviewRoutines.on(bot.id, "end_of_day") } : {}),
          ...(holders.weekly === bot.id ? { weekly: reviewRoutines.on(bot.id, "weekly") } : {}),
        };
      });
    },
    lastAlert: (person, watchId) => liveDeps.flowWatches.lastAlert(person, watchId)
  }));
}

export function registerBackgroundBriefRoutesGroup({
  ROUTES, createBackgroundBriefRoutes, backgroundBriefs, ruleManager, botsOwnedBy, store, updateMemory,
  briefLanguage, rememberBriefFeedback, feedbackOnWake, connectorThread, backgroundBriefConnected,
  backgroundBriefReads, SCREEN_CONTEXT_AVAILABLE, heartbeat, briefRoutines, reviewRoutines,
  createBotOfflineBriefRoutes, botFacts, botMemoryMayEdit, authzViewerFromId, botCapabilityStore, IDENTITY,
  createCustomRuleRoutes, customRules, settingsStepUpGate, serverHome, ruleProductsOfPerson, turnStartFor,
  cardAnswererId, ruleCoversCard, ruleProductsOf, orgAudit, auditBotTarget, orgAuditActor,
  createAutoReviewRuleRoutes, commandAllowlist, canManageCommandAllowlist, createComputerStatusRoutes,
  userSandbox, localComputerSummary, localComputerLifecycle, adminOrDelegate,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createBackgroundBriefRoutes({
    store: backgroundBriefs,
    owns: (auth, botId) => {
      const me = ruleManager(auth);
      return Boolean(me && botsOwnedBy(me).some((bot) => bot.id === botId));
    },
    fastModel: (botId) => store.bot(botId)?.modelSelection.fast?.model ?? null,
    // the route hands the line already in the person's language (#2879)
    keep: (botId, line) => {
      updateMemory(botId, { action: "append", text: line }, { source: "background brief", readers: { kind: "person" } });
    },
    language: briefLanguage,
    remember: rememberBriefFeedback,
    wakeFeedback: feedbackOnWake,
    itemShown: (botId, suggestionId, choice, where) => {
      const bot = store.bot(botId);
      if (!bot || !connectorThread(bot.id, where.threadId)) return;
      const message = store.messagesFor(where.threadId).find((row) => row.id === where.messageId);
      if (!message?.briefItems?.some((item) => item.id === suggestionId)) return;
      store.patchMessage(where.threadId, message.id, { briefItems: message.briefItems.map((item) => item.id === suggestionId ? { ...item, feedback: choice } : item) });
    },
    connected: backgroundBriefConnected,
    reads: backgroundBriefReads,
    screenContextAvailable: () => SCREEN_CONTEXT_AVAILABLE,
    checklist: (botId, on) => heartbeat.setOn(botId, on),
    routine: {
      view: (botId) => briefRoutines.view(botId),
      sync: (botId, patch, settings) => { briefRoutines.sync(botId, patch, settings); }
    },
    reviews: {
      set: (botId, kind, on, timeZone) => reviewRoutines.set(botId, kind, on, timeZone),
      on: (botId, kind) => reviewRoutines.on(botId, kind)
    }
  }));
  // The offline brief of one bot (#6579): the read Settings shows, and the watch that keeps it saved as the bot changes.
  ROUTES.push(createBotOfflineBriefRoutes({ store, facts: botFacts, mayEdit: botMemoryMayEdit, viewer: auth => authzViewerFromId(ruleManager(auth) || undefined),
    skills: id => store.bot(id)?.assignedSkills ?? botCapabilityStore.assignedSkills(id),
    personal: IDENTITY.kind !== "perspicax" }));
  ROUTES.push(createCustomRuleRoutes({
    store: customRules,
    manager: ruleManager,
    stepUp: (_auth, personId, action, detail, stepUp) => settingsStepUpGate(personId, action, detail, stepUp),
    ownedBots: botsOwnedBy,
    home: serverHome(),
    products: ruleProductsOfPerson,
    turnStart: turnStartFor,
    bindingFor: (personId, where) => {
      const message = store.messagesFor(where.threadId).find((row) => row.card?.requestId === where.requestId);
      const card = message?.card;
      if (!message || !card || card.requestType !== "permission" || card.answered || card.dismissed || card.expired || card.adminApproval) return null;
      const botId = message.from?.botId ?? store.botByThread(where.threadId)?.id;
      const bot = botId ? store.bot(botId) : undefined;
      if (!bot || cardAnswererId(bot, where.threadId, card).toLowerCase() !== personId.toLowerCase()) return null;
      const binding = card.customRuleCandidate?.binding;
      return binding ? { ...binding, botId: bot.id } : undefined;
    },
    fromCard: (personId, where, rule) => {
      const message = store.messagesFor(where.threadId).find((row) => row.card?.requestId === where.requestId);
      const card = message?.card;
      if (!message || !card || card.requestType !== "permission" || !card.tool || card.answered || card.dismissed || card.expired || card.adminApproval) return null;
      const botId = message.from?.botId ?? store.botByThread(where.threadId)?.id;
      const bot = botId ? store.bot(botId) : undefined;
      if (!bot || cardAnswererId(bot, where.threadId, card).toLowerCase() !== personId.toLowerCase()) return null;
      if (rule.botId !== bot.id && (rule.behavior === "allow" || rule.botId !== null)) return "not-covered";
      const binding = card.customRuleCandidate?.binding;
      const call: CustomRuleCall = {
        tool: card.tool, ...(card.mcpTool ? { mcpTool: card.mcpTool } : {}), ...(card.toolInput ? { input: card.toolInput } : {}), summary: card.subtitle,
        ...(binding ? { command: binding.command, ...(binding.cwd ? { cwd: binding.cwd } : {}), ...(binding.providerInstanceId ? { providerInstanceId: binding.providerInstanceId } : {}) } : {})
      };
      return ruleCoversCard(rule, call, bot.id, serverHome(), { ...ruleProductsOf(bot.id), startedBy: turnStartFor(where.threadId) }) ? "covered" : "not-covered";
    },
    markCard: (where, rule) => {
      const message = store.messagesFor(where.threadId).find((row) => row.card?.requestId === where.requestId);
      if (message?.card) store.patchMessage(where.threadId, message.id, { card: { ...message.card, customRuleSaved: { id: rule.id, when: rule.when } } });
    },
    audit: (row, auth) => orgAudit({
      category: "approval", action: row.action,
      target: row.botId ? auditBotTarget(row.botId) : { kind: "person", id: row.personId },
      ...(row.before ? { before: row.before } : {}),
      ...(row.after ? { after: row.after } : {}),
      actor: orgAuditActor(auth)
    })
  }));
  ROUTES.push(createAutoReviewRuleRoutes({
    bots: () => store.bots,
    rules: (botId) => commandAllowlist.list(botId),
    remove: (botId, ruleId) => commandAllowlist.remove(botId, ruleId),
    mayManage: canManageCommandAllowlist
  }));
  // The phone's Bot Computer screen (server/routes/computer-status.ts): the
  // person's server environment on an organization server, this computer's
  // Local VM container on a personal one, behind one set of routes.
  /** Pull or rebuild the shared Local VM with the same guards as its own
   * routes (/api/local-computer/pull, remove, run). */
  ROUTES.push(createComputerStatusRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    sandbox: () => userSandbox,
    local: { status: localComputerSummary, update: () => localComputerLifecycle("update"), reset: () => localComputerLifecycle("reset") },
    mayManageLocal: (auth) => auth.kind === "loopback" ? auth.trust !== "service" : auth.scopes.includes("admin") || adminOrDelegate(auth, "host.shell"),
    // never two updates at once, never under a working bot (parity R7)
    updateGuard: {
      claim: (key) => liveDeps.computerCareScheduler.claim(key),
      release: (key) => liveDeps.computerCareScheduler.release(key),
      busy: (key) => liveDeps.computerCareScheduler.busy(key)
    }
  }));
}

export function registerComputerWorkingBotsRoutesGroup({
  ROUTES, createComputerWorkingBotsRoutes, IDENTITY, computerManagementPrincipal, localComputerManagementRefusal,
  workingBots, store, threadsShownTo, threadBusy, localVmLeaseFor, SHARED_LOCAL_VM_TARGET, localVmOwnerBusy,
  turnResources, HOST_COMPUTER_RESOURCE, HOST_CONTROL_PATH,
}: Record<string, any>) {
  ROUTES.push(createComputerWorkingBotsRoutes({
    guard: (auth) => {
      if (IDENTITY.kind === "perspicax") {
        return computerManagementPrincipal(auth)
          ? null
          : { status: 403, body: { error: "Sign in with Pulsatrix to use a server environment.", code: "identity_perspicax" } };
      }
      return localComputerManagementRefusal(auth);
    },
    list: async (auth) => workingBots({
      holders: () => {
        if (IDENTITY.kind === "perspicax") {
          const principalId = computerManagementPrincipal(auth);
          if (!principalId) return [];
          const out: WorkingBotHold[] = [];
          for (const bot of store.bots) {
            if (bot.temporary) continue;
            for (const task of threadsShownTo(bot, store.tasks(bot.id), principalId)) {
              if (threadBusy(bot.id, task.threadId)) out.push({ botId: bot.id, threadId: task.threadId });
            }
          }
          return out;
        }
        const lease = localVmLeaseFor(SHARED_LOCAL_VM_TARGET).current(localVmOwnerBusy);
        return lease ? [{ botId: lease.botId, threadId: lease.threadId }] : [];
      },
      botName: (botId) => store.bot(botId)?.name ?? null
    })
  }));
  // The banner across the app while a bot controls this computer's own screen
  // (2026-10-28, shared/host-control.ts): the turn holding the computer:host
  // seat, with Stop through the ordinary task stop. Same gate as the list
  // above; an organization server never drives its own host, so it answers
  // 404 and the app stops asking.
  ROUTES.push(createComputerWorkingBotsRoutes({
    guard: (auth) => IDENTITY.kind === "perspicax"
      ? { status: 404, body: { error: "This server never controls its own screen.", code: "host_control_unavailable" } }
      : localComputerManagementRefusal(auth),
    list: async () => workingBots({
      holders: () => {
        const owner = turnResources.holder(HOST_COMPUTER_RESOURCE);
        const bot = owner ? store.botByThread(owner.threadId) : undefined;
        return owner && bot ? [{ botId: bot.id, threadId: owner.threadId }] : [];
      },
      botName: (botId) => store.bot(botId)?.name ?? null
    })
  }, HOST_CONTROL_PATH));
}

export function registerComputerCareRoutes({
  ROUTES, createComputerCareRoutes, IDENTITY, userSandbox, adminOrDelegate, computerCare, computerCareScheduler,
  diskSaverTarget, adminActivityRecording, appendAdminAction, DATA_DIR, orgAuditActor,
}: Record<string, any>) {
  ROUTES.push(createComputerCareRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    sandboxConfigured: () => userSandbox !== null,
    mayManageLocal: (auth) => auth.kind === "loopback" ? auth.trust !== "service" : auth.scopes.includes("admin") || adminOrDelegate(auth, "host.shell"),
    store: computerCare,
    scheduler: computerCareScheduler,
    diskTarget: diskSaverTarget,
    audit: (auth, action, detail) => {
      if (!adminActivityRecording()) return;
      appendAdminAction(DATA_DIR, { category: "computer", action, after: detail, actor: orgAuditActor(auth) });
    }
  }));
}
