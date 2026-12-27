// @ts-nocheck

export function buildTerminalFeature({
  installTerminalFeature, DATA_DIR, store, cfg, terminalPrincipalId, terminalAccessFor, terminalWorkPlace,
  effectiveBotOwner, connectorThread, cloudGuestDriven, botmailConfined, ownEnvironmentTurnOrigin, turnSpeakers,
  isInternalTurn, turnRoutineLineage, directRequestOwners, isUnattended, ownLineageFields, securityKeys,
  ownerApprovals, ruleCoversExactScope, appendDecision, answeredInApp, ownEnvironmentOrigin, approvalModeForTurn,
  IDENTITY, userSandbox, streamTerminalAttachment, terminalSize, sandboxBotFolder, desktopBridges,
  terminalDesktopAllowed, localVmTargetForStatus, containerComputerStatus, bridgeTerminal,
  containerRuntimeStatus, spawnScriptPty, VM_WORKSPACE_GUEST, augmentedPath, DESKTOP_MANAGED, hostname,
  loginShellArgv, homedir,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const terminalFeature = installTerminalFeature({
    dataDir: DATA_DIR,
    store,
    cfg: () => cfg,
    principalId: terminalPrincipalId,
    access: terminalAccessFor,
    workPlace: terminalWorkPlace,
    owner: (botId) => {
      const bot = store.bot(botId);
      return bot ? effectiveBotOwner(bot) : "";
    },
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    openRemoteShell: (args) => (0, liveDeps.openRemoteShell)(args),
    // 2026-10-19 ("Toujours permettre" on every card): a terminal is
    // destructive and irreversible; a key the person chose for those asks
    keptRule: (principalId, botId, candidate, threadId) => {
      // 2026-10-20 (security review): never on a guest's turn, nor on a turn
      // that is not the person's own (a routine, a webhook, another bot)
      const bot = store.bot(botId);
      if (!bot || cloudGuestDriven(threadId) || botmailConfined(threadId)) return null;
      const origin = ownEnvironmentTurnOrigin({
        speaker: turnSpeakers.get(threadId),
        ownerPrincipalId: principalId,
        internalTurn: isInternalTurn(threadId),
        routineLineage: turnRoutineLineage.has(threadId),
        automation: Boolean(directRequestOwners.get(threadId)?.automation),
        unattended: isUnattended(botId, threadId),
        ...ownLineageFields(bot, threadId)
      });
      if (origin !== "owner") return null;
      if (securityKeys.required(principalId, ["destructive", "irreversible"], principalId).length) return null;
      const rule = ownerApprovals.rulesOf(principalId, botId).find((row) => row.botId === botId && ruleCoversExactScope(row, candidate.tool, candidate.scope));
      return rule ? { id: rule.id } : null;
    },
    journalRule: ({ threadId, botId, requestId, summary, rule }) => {
      appendDecision(DATA_DIR, { threadId, requestId, botId, botName: store.bot(botId)?.name, tool: "shell_terminal", summary, decision: "auto-approved", source: "owner-rule", rule });
    },
    // 2026-10-26 (the person's own environment is theirs): at Approve for
    // me or Full access, a terminal on one of their own environments opens on
    // their own turn with no card. Never a guest's turn, a mail-woken run, a
    // webhook or someone else's routine (approvalModeForTurn, ownEnvironmentOrigin).
    ownLevel: (principalId, botId, threadId) => {
      const bot = store.bot(botId);
      if (bot && answeredInApp(threadId)) return "full";
      if (!bot || cloudGuestDriven(threadId) || botmailConfined(threadId)) return null;
      if (effectiveBotOwner(bot).trim().toLowerCase() !== principalId.trim().toLowerCase()) return null;
      if (ownEnvironmentOrigin(bot, threadId) !== "owner") return null;
      return approvalModeForTurn(store.projectBotForTask(botId, threadId) ?? bot, false, threadId);
    },
    journalLevel: ({ threadId, botId, requestId, summary, level }) => {
      appendDecision(DATA_DIR, { threadId, requestId, botId, botName: store.bot(botId)?.name, tool: "shell_terminal", summary, decision: "auto-approved", source: level === "full" ? "owner-bypass" : "owner-auto" });
    },
    personal: {
      // The person's server environment (the provisioner, Docker or
      // Kubernetes): the same sandbox, user and limits as their bots' commands.
      sandbox: {
        async available() {
          return IDENTITY.kind === "perspicax" && userSandbox ? { hostLabel: "Environnement serveur" } : null;
        },
        async open(ctx) {
          if (!userSandbox) throw new Error("The server environment is not enabled on this server.");
          return streamTerminalAttachment(await userSandbox.ttyStream(ctx.principalId, terminalSize(ctx), ctx.botId, (ctx.botId ? sandboxBotFolder(ctx.botId) : null) ?? undefined));
        }
      },
      // Organization: the Local VM on the person's computer, through their app
      // (electron/local-vm.mjs). Solo: this server's own Local VM of the bot.
      "local-vm": {
        async available(ctx) {
          if (IDENTITY.kind === "perspicax") {
            const desktop = desktopBridges.current(ctx.principalId);
            if (!desktop?.capabilities.localVm || !ctx.botId || !terminalDesktopAllowed(ctx.principalId, ctx.botId, ctx.threadId)) return null;
            return { hostLabel: `VM locale (${desktop.name})` };
          }
          if (!ctx.botId) return null;
          const target = localVmTargetForStatus(ctx.botId, ctx.threadId);
          const status = await containerComputerStatus(undefined, undefined, target, { probeDesktop: false }).catch(() => null);
          if (!status?.runtime || status.container === "missing") return null;
          return status.container === "running"
            ? { hostLabel: target.containerName, status: "online" }
            : { hostLabel: target.containerName, status: "offline", statusNote: "La VM locale est arrêtée; démarre-la avant d'ouvrir le terminal." };
        },
        async open(ctx) {
          if (IDENTITY.kind === "perspicax") return bridgeTerminal(ctx, "vm");
          const target = localVmTargetForStatus(ctx.botId ?? "", ctx.threadId);
          const runtime = (await containerRuntimeStatus()).runtime;
          if (!runtime) throw new Error("No container runtime is available for the Local VM.");
          // The same container, user and workspace as vm_exec, in a terminal.
          return spawnScriptPty([
            runtime, "exec", "-it", "-u", "cua", "-w", VM_WORKSPACE_GUEST, "-e", "HOME=/home/cua", "-e", "TERM=xterm-256color",
            target.containerName, "bash", "-l",
          ], { ...terminalSize(ctx), env: { ...process.env, PATH: augmentedPath() } });
        }
      },
      // Organization: the person's own computer through their app. Solo: this
      // computer, only when the server is the Sagax app running on it.
      desktop: {
        async available(ctx) {
          if (IDENTITY.kind === "perspicax") {
            const desktop = desktopBridges.current(ctx.principalId);
            if (!desktop?.capabilities.shell || !ctx.botId || !terminalDesktopAllowed(ctx.principalId, ctx.botId, ctx.threadId)) return null;
            return { hostLabel: desktop.name };
          }
          return DESKTOP_MANAGED ? { hostLabel: hostname(), status: "online" } : null;
        },
        async open(ctx) {
          if (IDENTITY.kind === "perspicax") return bridgeTerminal(ctx, "desktop");
          return spawnScriptPty(loginShellArgv(), { ...terminalSize(ctx), cwd: homedir(), env: { ...process.env, PATH: augmentedPath() } });
        }
      }
    }
  });
  return terminalFeature;
}

export function buildRemoteSessions({
  createRemoteSessionService, DATA_DIR, REMOTE_SUPPORT_DIR, store, terminalFeature, remoteSessionActionsAudit, sessions,
  terminalAccessFor, effectiveBotOwner, randomUUID, reportBackgroundError,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const remoteSessions = createRemoteSessionService({
    dataDir: DATA_DIR,
    supportDir: () => REMOTE_SUPPORT_DIR,
    store,
    registry: terminalFeature.registry,
    sessions: terminalFeature.sessions, onEnded: (id) => sessions.endRemoteSession(id),
    actionsAudit: remoteSessionActionsAudit,
    access: terminalAccessFor,
    owner: (botId, threadId) => {
      const taskOwner = store.taskByThread(botId, threadId)?.ownerPrincipalId?.trim().toLowerCase();
      if (taskOwner) return taskOwner;
      const bot = store.bot(botId);
      return bot ? effectiveBotOwner(bot).trim().toLowerCase() : "";
    },
    // Close from the panel: remote_support_close at Perspicax as the person
    // closing (their own session, the same relay as a turn), then the tokens end.
    closeRemote: async ({ principalId, botId, code }) => {
      const mcp = liveDeps.perspicaxMcp;
      const live = store.bot(botId);
      if (!mcp || !live) return;
      const threadId = `remote-close-${randomUUID()}`;
      const generation = randomUUID();
      try {
        const plan = await mcp.prepareTurn({
          threadId, generation, bot: { id: live.id },
          speakerPrincipalId: principalId, speakerOrigin: "person",
          ownerPrincipalId: effectiveBotOwner(live),
        });
        if (!plan.mounted.length) return;
        await mcp.callTool({ threadId, generation, botId: live.id, name: "remote_support_close", args: { code, outcome: "ended" } });
      } finally {
        await mcp.endGeneration(threadId, generation).catch(reportBackgroundError);
      }
    }
  });
  return remoteSessions;
}

export function buildRemoteSessionsAdmin({
  createRemoteSessionsAdmin, remoteSessions, store, personDisplayName, principals, unattendedConsent,
  readRemoteSessionLog, DATA_DIR, remoteSessionActionsAudit,
}: Record<string, any>) {
  const remoteSessionsAdmin = createRemoteSessionsAdmin({
    rows: () => remoteSessions.adminRows(),
    botLabel: (botId) => store.bot(botId)?.name ?? botId,
    // "Opened by" shows the person's name; the id stays in the tooltip (#2723).
    personLabel: (principalId) => personDisplayName(principals.byId(principalId)) || null,
    consent: unattendedConsent,
    log: (sessionId) => readRemoteSessionLog(DATA_DIR, sessionId),
    closeById: (id) => remoteSessions.adminClose(id),
    // Unattended access is always enabled (2026-11-01): not a server mode.
    // Safeguards stay: org consent at install, banner/tray on the host,
    // non-disableable audit, expiry, revoke.
    // Revoke propagates to the host service (the Pulsatrix Assist "Sagax Remote
    // Control" service uninstalls) and to Perspicax (the --allow binding drops);
    // the consent is already marked revoked and any live tunnel is cut here.
    // The audit names the person who revoked (M4: the installer themselves or
    // an admin), as remote_host.revoked, the host in its own field, the reason
    // and the UTC time: never a fake exec line.
    onRevoke: async (consent, actor, reason) => {
      const at = Date.now();
      remoteSessionActionsAudit.write({ at, atUtc: new Date(at).toISOString(), sessionId: "", principalId: actor, botId: "", kind: "remote_host.revoked", hostKey: consent.hostKey, ok: true, reason });
    }
  });
  return remoteSessionsAdmin;
}

export function buildUnattendedHosts({
  createUnattendedHosts, store, effectiveBotOwner, randomUUID, reportBackgroundError, perspicaxUnavailableWhy,
  reviewedSeatCall, confidentialPerspicaxRefusal, REMOTE_SUPPORT_DIR, personDisplayName, principals, cfg,
  remoteSessions, IDENTITY, remoteHostSharing, teamIdsOf, remoteSessionActionsAudit,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // the usual remote_support_* registrar.
  const unattendedHosts = createUnattendedHosts({
    watching: (code) => liveDeps.remoteSupportWatcher.active().includes(code),
    resumeTarget: (botId) => {
      const threadId = store.bot(botId)?.threadId;
      return threadId ? { botId, threadId } : undefined;
    },
    seat: async (principalId, target) => {
      const mcp = liveDeps.perspicaxMcp;
      if (!mcp) return { error: "This server is not linked to Perspicax." };
      const mine = store.bots.filter((bot) => !bot.temporary && effectiveBotOwner(bot).trim().toLowerCase() === principalId);
      // a bot computer's session opens on that bot's own link (#2726)
      const bot = target ? mine.find((candidate) => candidate.id === target.botId) : (mine.find((candidate) => candidate.chiefOfStaff) ?? mine[0]);
      if (!bot) return { error: "None of your bots can host this Perspicax connection." };
      const threadId = target?.threadId ?? bot.threadId;
      const generation = randomUUID();
      const plan = await mcp.prepareTurn({
        threadId, generation, bot: { id: bot.id },
        speakerPrincipalId: principalId, speakerOrigin: "person",
        ownerPrincipalId: effectiveBotOwner(bot),
      });
      if (!plan.mounted.length) {
        await mcp.endGeneration(threadId, generation).catch(reportBackgroundError);
        const first = plan.unavailable[0];
        return { error: first ? `Perspicax: ${perspicaxUnavailableWhy(first.reason, first.detail)}` : "The Perspicax connection could not be used." };
      }
      const owner = { principalId, botId: bot.id };
      const capability = { botId: bot.id, threadId, generation, sandboxPrincipalId: principalId };
      return {
        botId: bot.id,
        threadId,
        call: reviewedSeatCall(async (tool, args) => {
          const answer = await mcp.callTool({ threadId, generation, botId: bot.id, name: tool, args: args as never });
          if (!answer.ok) return { status: answer.code === "profile_not_mounted" ? 409 : 502, body: { error: answer.error, code: answer.code } };
          const text = typeof answer.value === "string" ? answer.value : JSON.stringify(answer.value);
          return { status: 200, body: { text, isError: answer.isError, owner } };
        }, (tool, args) => confidentialPerspicaxRefusal(capability, tool, args),
        (payload) => (0, liveDeps.perspicaxNativeReview)(payload, capability)),
        end: () => mcp.endGeneration(threadId, generation)
      };
    },
    local: (principalId) => ({
      dir: REMOTE_SUPPORT_DIR,
      technicianName: (personDisplayName(principals.byId(principalId)) || cfg.profile?.name?.trim() || "").slice(0, 80),
      orgName: (process.env.SAGAX_ORG_NAME?.trim() || "Pulsatrix").slice(0, 80)
    }),
    closeById: (id) => remoteSessions.adminClose(id),
    ownerSub: (principalId) => {
      const person = principals.byId(principalId);
      return person?.subject && IDENTITY.kind === "perspicax" && person.subject.iss === IDENTITY.issuer
        ? person.subject.sub
        : null;
    },
    defaultOrg: () => process.env.SAGAX_ORG_ID?.trim() || process.env.SAGAX_ORG_NAME?.trim() || undefined,
    // Shares and bot scopes (#2957): a shared host lists and opens through its owner's seat.
    sharing: {
      sharedWith: (principalId) => remoteHostSharing.sharedWith(principalId, teamIdsOf(principalId)),
      ownerName: (principalId) => personDisplayName(principals.byId(principalId)) || "a colleague",
      botAllowed: (principalId, hostId, botId) => remoteHostSharing.botAllowed(principalId, hostId, botId),
      botName: (_principalId, botId) => store.bot(botId)?.name?.trim() || "This bot",
    },
    audit: (event) => remoteSessionActionsAudit.write({
      at: event.at,
      sessionId: "",
      principalId: event.actor,
      botId: event.botId ?? "",
      kind: event.kind,
      hostKey: event.hostId,
      ok: event.ok,
      ...(event.kind === "unattended.open" ? {
        ...(event.scope ? { scope: event.scope } : {}),
        ...(event.rights ? { rights: event.rights } : {})
      } : {}),
      ...(event.kind === "remote_host.revoked" ? { reason: event.reason ?? "", atUtc: new Date(event.at).toISOString() } : {})
    })
  });
  return unattendedHosts;
}

export function buildRemoteBotHosts({
  createRemoteBotHosts, store, effectiveBotOwner, remoteHostTeams, sectionKey, IDENTITY, broadcast, publicBot,
  unattendedHosts, principals,
}: Record<string, any>) {
  // (2026-11-01). Person isolation: only that person's hosts, on bots they edit.
  const remoteBotHosts = createRemoteBotHosts({
    bot: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      return { id: bot.id, remoteHosts: bot.remoteHosts, ownerPrincipalId: effectiveBotOwner(bot) };
    },
    inherited: (botId) => {
      const bot = store.bot(botId);
      return bot ? remoteHostTeams.forBot(bot, effectiveBotOwner(bot), sectionKey) : [];
    },
    canEdit: (principalId, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      // Solo: the person edits every bot. Organization: only their own bots
      // (person isolation). Org-wide listing stays on the admin page.
      if (IDENTITY.kind !== "perspicax") return true;
      return effectiveBotOwner(bot).trim().toLowerCase() === principalId.trim().toLowerCase();
    },
    save: (botId, remoteHosts) => {
      const bot = store.bot(botId);
      if (!bot) return;
      if (remoteHosts.length) store.patchBot(botId, { remoteHosts });
      else {
        delete bot.remoteHosts;
        store.patchBot(botId, {});
      }
      const current = store.bot(botId);
      if (current) broadcast({ kind: "bot", bot: publicBot(current) });
    },
    hosts: unattendedHosts,
    ownerSub: (principalId) => {
      const person = principals.byId(principalId);
      return person?.subject && IDENTITY.kind === "perspicax" && person.subject.iss === IDENTITY.issuer
        ? person.subject.sub
        : null;
    }
  });
  return remoteBotHosts;
}

export function buildHostComputers({
  createHostComputerRouter, hostComputerStore, unattendedHosts, remoteSessions, store, principals, IDENTITY,
  remoteHostSharing, turnWorkplaces, turnComputersOf, desktopBridges, effectiveBotOwner,
  consumeRemoteExecApproval, raiseHarnessQuestion,
}: Record<string, any>) {
  const hostComputers = createHostComputerRouter({
    store: hostComputerStore,
    hosts: unattendedHosts,
    sessions: remoteSessions,
    botThread: (botId) => store.bot(botId)?.threadId ?? null,
    botName: (botId) => store.bot(botId)?.name ?? "bot",
    ownerSub: (principalId) => {
      const person = principals.byId(principalId);
      return person?.subject && IDENTITY.kind === "perspicax" && person.subject.iss === IDENTITY.issuer
        ? person.subject.sub
        : null;
    },
    // "Which bots" on the host row: All bots (no scope) is every bot the
    // person owns; a named list is those bots. Either makes the host usable by
    // the bot without a Computer menu pick (host_computer, select_computer).
    botScope: (principalId, hostId) => remoteHostSharing.botScope(principalId, hostId),
    // A host_computer name that is one of their own computers (#8613) routes to the computer tools.
    personComputerNames: (threadId) => {
      const person = turnWorkplaces.get(threadId)?.decision?.principal;
      const live = person ? turnComputersOf(desktopBridges.devices(person)) : [];
      return (live.length ? live : turnWorkplaces.get(threadId)?.computers ?? []).map((entry) => entry.name);
    },
    ownsBot: (principalId, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      if (IDENTITY.kind !== "perspicax") return true;
      return effectiveBotOwner(bot).trim().toLowerCase() === principalId.trim().toLowerCase();
    },
    consumeApproval: (threadId, command) => consumeRemoteExecApproval(threadId, command),
    raiseQuestion: (threadId, question) => raiseHarnessQuestion(threadId, {
      title: question.title,
      question: question.question,
      options: question.options.map((option) => option.label),
      questionOptions: question.options.map((option) => ({ id: option.id, label: option.label, description: option.description })),
    })?.requestId ?? null,
    log: (line) => console.warn(line),
  });
  return hostComputers;
}

export function buildResourceUsage({
  installResourceUsage, DATA_DIR, cfg, IDENTITY, DESKTOP_MANAGED, terminalAccessFor, terminalPrincipalId,
  remoteSessions, REMOTE_SUPPORT_DIR, remoteSessionSpeaker, connectorThread, directRequestOwners, store,
  localVmTargetForStatus, containerComputerStatus, containerRuntimeStatus,
}: Record<string, any>) {
  // the person already reaches, under the same rules as its terminal.
  const resourceUsage = installResourceUsage({
    dataDir: DATA_DIR,
    cfg: () => cfg,
    organization: () => IDENTITY.kind === "perspicax",
    desktopManaged: DESKTOP_MANAGED,
    access: terminalAccessFor,
    principalId: terminalPrincipalId,
    remoteSessions,
    supportDir: REMOTE_SUPPORT_DIR,
    speaker: remoteSessionSpeaker,
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    // the direct request of this turn only: never the last line of the thread
    personText: (threadId, generation) => {
      const owner = directRequestOwners.get(threadId);
      if (!owner?.messageId || owner.automation || owner.stopped || !owner.generations.has(generation)) return undefined;
      const row = store.messagesFor(threadId).find((message) => message.id === owner.messageId);
      return row?.role === "user" && typeof row.text === "string" ? row.text : undefined;
    },
    post: ({ botId, threadId, view }) => {
      const bot = store.bot(botId);
      store.appendMessage(threadId, { role: "bot", kind: "text", text: "", ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}), resourceUsage: view });
    },
    localVm: async (botId, threadId) => {
      if (IDENTITY.kind === "perspicax") return null;
      const target = localVmTargetForStatus(botId, threadId);
      const status = await containerComputerStatus(undefined, undefined, target, { probeDesktop: false }).catch(() => null);
      const runtime = status?.container === "running" ? (await containerRuntimeStatus()).runtime : null;
      return runtime ? { runtime, container: target.containerName } : null;
    }
  });
  return resourceUsage;
}

export function buildRemoteSupportWatcher({
  createRemoteSupportWatcher, remoteSupportSeat, handleRemoteSupportCall, REMOTE_SUPPORT_DIR, personDisplayName,
  principals, cfg, dropRemoteSupportSeat, parseSupportCheck,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const remoteSupportWatcher = createRemoteSupportWatcher({
    check: async (target) => {
      const mcp = liveDeps.perspicaxMcp;
      const generation = await remoteSupportSeat(target);
      if (!mcp || !generation) return { error: true };
      const owner = { principalId: target.principalId, botId: target.botId };
      const answer = await handleRemoteSupportCall({
        name: "remote_support_status",
        args: { code: target.code },
        local: {
          dir: REMOTE_SUPPORT_DIR,
          technicianName: (personDisplayName(principals.byId(target.principalId)) || cfg.profile?.name?.trim() || "").slice(0, 80),
          orgName: (process.env.SAGAX_ORG_NAME?.trim() || "Pulsatrix").slice(0, 80)
        },
        post: async (tool, args) => {
          const called = await mcp.callTool({ threadId: target.threadId, generation, botId: target.botId, name: tool, args: args as never });
          if (!called.ok) {
            // the turn's tokens ended (a new turn on this thread, a restart): a new seat next time
            dropRemoteSupportSeat(target);
            return { status: called.code === "profile_not_mounted" ? 409 : 502, body: { error: called.error, code: called.code } };
          }
          const text = typeof called.value === "string" ? called.value : JSON.stringify(called.value);
          return { status: 200, body: { text, isError: called.isError, owner } };
        }
      });
      return parseSupportCheck(answer.text, answer.isError);
    },
    release: (target) => dropRemoteSupportSeat(target),
    log: (line) => console.warn(line)
  });
  return remoteSupportWatcher;
}

export function buildRemoteSessionRegistrar({
  createRemoteSessionRegistrar, remoteSessions, remoteSupportWatcher, recallSupportSession, REMOTE_SUPPORT_DIR,
  supportOwnersOfId,
}: Record<string, any>) {
  const remoteSessionRegistrar = createRemoteSessionRegistrar({
    // principalId: the speaker whose token made the call (PerspicaxMcp.relay)
    publish: async ({ principalId, botId, threadId, open }) => {
      await remoteSessions.publish({ ...open, botId, threadId, principalId });
    },
    opened: ({ principalId, botId, threadId, open }) => {
      remoteSupportWatcher.watch({ principalId, botId, threadId, code: open.code, endAt: open.endAt });
    },
    end: async ({ principalId, botId, code }) => {
      remoteSupportWatcher.stop(code);
      await remoteSessions.endByCode(principalId, botId, code);
    },
    recall: (code) => recallSupportSession(REMOTE_SUPPORT_DIR, code),
    idOwners: (id) => supportOwnersOfId(REMOTE_SUPPORT_DIR, id)
  });
  return remoteSessionRegistrar;
}
