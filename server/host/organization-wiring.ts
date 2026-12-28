// @ts-nocheck
import type { BotZipHost } from "../bots/bot-zip.ts";
import type { ComputersDeps } from "../org/org-admin-computers.ts";
import type { PeopleDeps } from "../org/org-admin-people.ts";
import type { BotsDeps } from "../org/org-admin-bots.ts";
import type { RoutinesDeps } from "../org/org-admin-routines.ts";
import type { RoutineRunsDeps } from "../org/org-admin-runs.ts";
import type { ConnectionsView, OpsDeps } from "../org/org-admin-ops.ts";
import type { EnginesDeps } from "../org/org-admin-engines.ts";

export function buildIdpSessions({ oidcRp, idpVault, IdpSessionManager, sessions, principals, refreshAfterMs, orgTeams, idpRevocations }: Record<string, any>, liveDeps: Record<string, any>) {
  const idpSessions = oidcRp && idpVault
    ? new IdpSessionManager({
      vault: idpVault,
      rp: oidcRp,
      sessions,
      principals,
      refreshAfterMs: refreshAfterMs(process.env.SAGAX_OIDC_REFRESH_AFTER_SECONDS),
      teamNames: (teams) => { orgTeams.mergeFromClaims(teams); },
      ...(idpRevocations ? { revocations: idpRevocations } : {}),
      // 2026-10-08: while the person keeps using Sagax, their routine
      // delegation is issued or slid with their session.
      onRenewed: (subject, access) => {
        const person = principals.bySubject(subject.iss, subject.sub);
        if (person && person.disabledAt === undefined) void liveDeps.routineConsents?.keepAlive(person.id, access);
      }
    })
    : null;
  return idpSessions;
}

export function buildOidcLogin({
  IDENTITY, oidcRp, idpSessions, createOidcLoginRoutes, accountReauth, idpRevocations, SESSION_COOKIE, orgTeams,
  principals, sessions, stdioRelay, deletePersonData, orgFlowPlugins, defaultInstalls, reportBackgroundError,
  environmentDescriptor, ENVIRONMENT_ID, DESKTOP_MANAGED,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const oidcLogin = IDENTITY.kind === "perspicax" && oidcRp && idpSessions
    ? createOidcLoginRoutes({
      config: IDENTITY,
      rp: oidcRp,
      ...(accountReauth ? { reauth: accountReauth } : {}),
      ...(idpRevocations ? { revocations: idpRevocations } : {}),
      sessionCookie: SESSION_COOKIE,
      // A successful sign-in also refreshes the directory (fire and forget):
      // a person added in Perspicax a minute ago becomes pickable at once.
      forSubject: (input) => {
        if (input.teams?.length) orgTeams.mergeFromClaims(input.teams);
        const principal = principals.forSubject(input);
        void liveDeps.perspicaxDirectory?.refresh("sign-in");
        return principal;
      },
      issueSession: (input) => sessions.issue(input),
      // A back-channel logout also drops the person's cached owner keys (S4-14).
      grants: {
        unavailableReason: () => idpSessions.unavailableReason(),
        createGrant: (input) => idpSessions.createGrant(input),
        bindSession: (grantRef, sessionId) => idpSessions.bindSession(grantRef, sessionId),
        discard: (grantRef) => idpSessions.discard(grantRef),
        backchannelLogout: (input) => {
          liveDeps.perspicaxDirectory?.forgetSubject(input.sub);
          liveDeps.perspicaxMcp?.forgetSubject(input.iss, input.sub);
          // Slice 6: the delegation goes too; the person's routines pause.
          liveDeps.routineConsents?.endForSubject(input.iss, input.sub);
          // #3623: the tool lists kept for the person's servers go too.
          const signedOut = principals.bySubject(input.iss, input.sub);
          if (signedOut) stdioRelay.forgetKept(signedOut.id);
          return idpSessions.backchannelLogout(input);
        },
        createRoutineDelegation: (input) => {
          if (!liveDeps.routineConsents) throw new Error("routine delegations are unavailable");
          liveDeps.routineConsents.create(input);
        },
        sessionPrincipal: (sessionId) => sessions.byId(sessionId)?.principalId ?? null,
        // 2026-10-17: Perspicax erased the account (account purged event):
        // the same erasure as DELETE /api/me. A subject this server never knew
        // (or already erased and forgotten) is zeros.
        purgePerson: async ({ iss, sub }) => {
          const principal = principals.bySubject(iss, sub);
          if (!principal) return { bots: 0, threads: 0 };
          return deletePersonData(principal.id);
        },
        // 2026-10-08: the routine delegation comes with the sign-in.
        signedIn: ({ principalId, accessToken, accessExpiresAt }) => {
          void liveDeps.routineConsents?.keepAlive(principalId, accessToken ? { token: accessToken, ...(accessExpiresAt !== undefined ? { expiresAt: accessExpiresAt } : {}) } : undefined);
          // Pulsatrix Flow with this person's own token (installs what is
          // missing or older; silent when up to date).
          void orgFlowPlugins.sync("sign-in").catch(() => undefined);
          // #2220: a first sign-in makes the principal their list waited for
          void defaultInstalls.sync("sign-in").catch(reportBackgroundError);
        }
      },
      openPairing: (input) => sessions.openPairing(input),
      serverName: () => environmentDescriptor({ environmentId: ENVIRONMENT_ID, desktopManaged: DESKTOP_MANAGED }).label
    })
    : null;
  return oidcLogin;
}

export function buildOrgEnginesDeps({
  providerConfigs, orgAdminEngines, orgEngineRow, orgEngineDriver, orgHiddenEngines, cfg, saveConfig, broadcast,
  configStatus, hostedModels, HOSTED_PROVIDER_SETTINGS_ERROR, removeAccountMovingBots, accountMovesHost,
  saveOrgEngineKey, loadConfig, reloadProviders,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const orgEnginesDeps: EnginesDeps = {
    engines: () => {
      const configs = providerConfigs();
      return orgAdminEngines()
        .filter((engine: { voice?: boolean; image?: boolean }) => !engine.voice && !engine.image)
        .map((engine: Parameters<typeof orgEngineRow>[0]) => orgEngineRow(engine, orgEngineDriver(engine.id), configs[engine.id]?.access, orgHiddenEngines().includes(engine.id)));
    },
    setHidden: (instanceId, hidden) => {
      const others = orgHiddenEngines().filter((id) => id !== instanceId);
      const organization = { ...cfg.organization };
      const next = hidden ? [...others, instanceId] : others;
      if (next.length) organization.hiddenEngines = next;
      else delete organization.hiddenEngines;
      saveConfig({ organization });
      cfg.organization = organization;
      // D-20261126-018: the menus redraw; no bot moves, on hide or on restore
      broadcast({ kind: "config", ...configStatus() });
    },
    refusal: () => (hostedModels ? HOSTED_PROVIDER_SETTINGS_ERROR : null),
    remove: async (instanceId) => {
      const { removed, plan } = await removeAccountMovingBots({ ...liveDeps.addedAccountRemoval, accountMoves: accountMovesHost() }, instanceId);
      return removed.ok ? { ok: true, ...(plan ? { moved: plan.moves, noEngine: plan.noEngine } : {}) } : removed;
    },
    setKey: (instanceId, key) => saveOrgEngineKey({
      cfg, saveConfig, loadConfig, broadcast, configStatus, providerConfigs, reloadProviders,
      getProviderConfigBusy: liveDeps.addedAccountRemoval.getProviderConfigBusy,
      setProviderConfigBusy: liveDeps.addedAccountRemoval.setProviderConfigBusy,
    }, instanceId, orgEngineDriver(instanceId), key),
  };
  return orgEnginesDeps;
}

export function buildOrgOverviewDeps({
  releaseVersion, SERVER_STARTED_AT, deployFacts, hostFacts, DATA_DIR, selfCheckEngines, registry,
  engineDisplayName, engineInstalled, userSandbox, orgConsolePeople, publicPresence, presence, presenceHiddenFor,
  surfaceLedger, readUsage, store, effectiveBotOwner, readProblems, conversationTitleNow, readBackupStatus, join,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** The console's Overview (server/org/org-admin-overview.ts). */
  const orgOverviewDeps = {
    version: releaseVersion,
    startedAt: SERVER_STARTED_AT,
    deploy: () => deployFacts(),
    host: () => hostFacts(DATA_DIR),
    engines: () => selfCheckEngines(liveDeps.engineSelfCheck, liveDeps.engineSelfCheckAt, () => registry.entries().map((entry) => {
      const probe = liveDeps.engineProbes.get(entry.instanceId);
      return {
        id: entry.instanceId,
        name: engineDisplayName(entry.live ?? entry.shadow),
        installed: probe?.installed ?? engineInstalled(entry.instanceId),
        version: probe?.version ?? null
      };
    })),
    sandboxes: async () => {
      if (!userSandbox) return { enabled: false, running: 0, limit: null };
      const people = orgConsolePeople().filter((person) => !person.disabled).map((person) => person.principalId);
      return { enabled: true, ...(await userSandbox.overview(people)) };
    },
    presence: () => orgConsolePeople().filter((person) => !person.disabled).map((person) => ({
      principalId: person.principalId,
      state: publicPresence(presence.view(person.principalId), presenceHiddenFor(person.principalId)).state
    })),
    usageRows: (range: { from: Date; to: Date }) => surfaceLedger(readUsage(DATA_DIR, range), range, null, (months) => readUsage(DATA_DIR, months)),
    routineRuns: (from: number) => (liveDeps.routines?.listRuns(from) ?? []).map((run) => {
      const bot = store.bot(run.botId);
      return {
        routineId: run.routineId, botId: run.botId, status: run.status, at: run.startedAt ?? run.scheduledFor ?? run.createdAt,
        ownerPrincipalId: bot ? effectiveBotOwner(bot) || null : null, runAsPrincipalId: run.runAs ?? null
      };
    }),
    problems: (from: number) => readProblems(DATA_DIR, { from }, conversationTitleNow(store)),
    backup: () => readBackupStatus(process.env.SAGAX_BACKUP_STATUS_FILE?.trim() || join(DATA_DIR, "backup-status.json"))
  };
  return orgOverviewDeps;
}

export function buildOrgPeopleDeps({
  principalPermissions, permissionList, personalPlugins, skillsLibraryEnabled, cfg, personalSkills,
  defaultInstalls, IDENTITY, orgDirectoryEntries, principals, publicPresence, presence, presenceHiddenFor,
  personEngineAccess, adminPerson, orgAdminBots, effectiveRunAs, surfaceLedger, readUsage, DATA_DIR, store,
  botFacts, sectionKey, sectionChannels, personConnections, sessions, engineLogins, audienceChanged,
  revokeOrgConnections, orgPersonConnectionDeps, orgConnectionListing, personGithubStatus, stdioRelay,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** The console's People (server/org/org-admin-people.ts). */
  const orgPeopleDeps: PeopleDeps = {
    permissions: (principalId) => {
      const effective = principalPermissions(principalId);
      return { source: effective.source, effective: permissionList(effective), narrowedBy: [...effective.narrowedBy] };
    },
    // #2220: their own plugins and skills (Me), read by the console's sheet
    installed: (principalId) => ({
      plugins: personalPlugins.listPlugins(principalId).map((plugin) => ({
        key: plugin.key, name: plugin.name, marketplace: plugin.marketplace, enabled: plugin.enabled, ...(plugin.version ? { version: plugin.version } : {}),
      })),
      skills: skillsLibraryEnabled(cfg) ? personalSkills.list(principalId).map((skill) => ({ name: skill.name, enabled: skill.enabled })) : [],
      defaultInstalls: defaultInstalls.status(principalId),
    }),
    people: () => {
      if (IDENTITY.kind !== "perspicax" || !liveDeps.perspicaxDirectory) return [];
      return orgDirectoryEntries(IDENTITY.issuer, liveDeps.perspicaxDirectory.people(), (iss, sub) => principals.bySubject(iss, sub))
        .filter((entry) => !entry.service)
        .map((entry) => {
          const person = principals.byId(entry.principalId);
          const view = publicPresence(presence.view(entry.principalId), presenceHiddenFor(entry.principalId));
          return {
            principalId: entry.principalId,
            sub: person?.subject?.sub ?? null,
            name: entry.name,
            role: entry.role,
            perspicaxDisabled: entry.disabled || person?.disabledAt !== undefined,
            consoleDisabled: person?.consoleDisabled ?? null,
            presence: { state: view.state, lastSeenAt: view.lastSeenAt },
            engines: personEngineAccess(entry.principalId).map(({ id, via }) => ({ id, via }))
          };
        });
    },
    person: adminPerson,
    bots: () => orgAdminBots(),
    routines: () => (liveDeps.routines?.listRoutines() ?? []).map((routine) => ({ id: routine.id, name: routine.name, botId: routine.botId, runAs: effectiveRunAs(routine) ?? null, enabled: routine.enabled })),
    // 2026-10-11: pause or resume every routine that runs as a person
    setRoutineEnabled: (routineId, enabled) => {
      try {
        return Boolean(liveDeps.routines?.update(routineId, { enabled }));
      } catch {
        return false;
      }
    },
    usageRows: (range) => surfaceLedger(readUsage(DATA_DIR, range), range, null, (months) => readUsage(DATA_DIR, months)),
    shared: (principalId) => {
      const teams = new Set((principals.byId(principalId)?.teams ?? []).map((team) => team.id));
      return store.bots.flatMap((bot): Array<{ botId: string; botName: string; level: string; via: "user" | "team" | "section" }> => {
        const facts = botFacts(bot);
        if (facts.ownerPrincipalId === principalId) return [];
        const direct = facts.grants.find((grant) => grant.target === `user:${principalId}`);
        if (direct) return [{ botId: bot.id, botName: bot.name, level: direct.level, via: "user" as const }];
        const team = facts.grants.find((grant) => grant.target.startsWith("team:") && teams.has(grant.target.slice(5)));
        if (team) return [{ botId: bot.id, botName: bot.name, level: team.level, via: "team" as const }];
        const sectionName = sectionKey(bot.section);
        const record = sectionName && sectionChannels ? sectionChannels.byName(sectionName) : undefined;
        const member = record?.members.find((entry) => entry.target === `user:${principalId}` || (entry.target.startsWith("team:") && teams.has(entry.target.slice(5))));
        return record && member ? [{ botId: bot.id, botName: bot.name, level: record.defaultLevel, via: "section" as const }] : [];
      });
    },
    connections: (principalId) => {
      return {
        engines: personEngineAccess(principalId),
        mcpServers: Object.entries(personConnections.servers(principalId)).sort(([a], [b]) => a.localeCompare(b)).map(([name, server]) => ({
          id: name, name, transport: server.kind === "stdio" ? "stdio" as const : "remote" as const,
          state: server.enabled ? "enabled" as const : "disabled" as const
        }))
      };
    },
    setDisabled: (principalId, value) => {
      principals.setConsoleDisabled(principalId, value);
      if (value) {
        for (const sessionId of sessions.revokeWhere((session) => session.principalId === principalId)) engineLogins?.revokeOwner(sessionId);
        audienceChanged();
      }
    },
    resetAccess: async (principalId, scope) => {
      const engineLoginsCleared = scope === "sessions" ? 0 : engineLogins?.clearAll(principalId) ?? 0;
      const revoked = scope === "engine-logins" ? [] : sessions.revokeWhere((session) => session.principalId === principalId);
      for (const sessionId of revoked) engineLogins?.revokeOwner(sessionId);
      return { engineLogins: engineLoginsCleared, sessions: revoked.length };
    },
    revokeConnections: (principalId, body) => revokeOrgConnections(orgPersonConnectionDeps, principalId, body),
    connectionListing: (principalId) => orgConnectionListing({
      principalId, github: personGithubStatus(principalId),
      servers: personConnections.servers(principalId), lastUsed: (name) => stdioRelay.lastUsed(principalId, name), plugins: orgPersonConnectionDeps.plugins(principalId)
    })
  };
  return orgPeopleDeps;
}

export function buildOrgBotsDeps({
  orgAdminBots, consoleBotCapabilities, store, readBotAvatar, ATTACHMENTS_DIR, botThreadIds, approvalModeFor,
  instructionsLead, listBotSkills, routineScheduleLabel, voiceModeDeps, voiceModeRoutes, voiceSpeakerOf, botOwnVoice, cfg,
  consoleOwner, IDENTITY, principals, ConsoleRefusal, singleBotPackage, importPackageFor, memberAutoRefused,
  orgEngineHidden, storedTeamMemorySharing, listSkills, setSkillEnabled, broadcast, publicBot, consoleCreateAs,
  deleteBotWithLifecycle, botFacts, contentOwnerChanged, botMailResync, settleMemberAutoLevels, audienceChanged,
  orgAdminSetModel, setBotApprovalModeFromConsole, forceStopBot, personDisplayName, notify, planBotZip,
  botZipAccess, writeBotZip, join, DATA_DIR, randomUUID, stageBotZipUpload, inspectBotZip, previewBotZip,
  importBotZip, closeInspected, BotZipError, rmSync,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const orgBotsDeps: BotsDeps = {
    bots: () => orgAdminBots(),
    capabilities: (botId, viewer) => consoleBotCapabilities(botId, viewer),
    avatar: (botId) => {
      const bot = store.bot(botId);
      return bot ? readBotAvatar(bot, ATTACHMENTS_DIR) : null;
    },
    detail: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      const threads = botThreadIds(bot);
      const lastAt = store.tasks(bot.id).reduce<number | null>((latest, task) => typeof task.updatedAt === "number" && (latest === null || task.updatedAt > latest) ? task.updatedAt : latest, null);
      const mode = approvalModeFor(bot);
      return {
        threads: { count: threads.length, lastAt },
        soul: { chars: (bot.soul ?? "").length, summary: instructionsLead(bot.soul) ?? null },
        skills: listBotSkills(bot).map((skill) => ({ id: skill.name, name: skill.name, source: skill.source || null })),
        permissions: { approvalMode: mode, fullAccess: mode === "full" },
        routineList: (liveDeps.routines?.listRoutines() ?? []).filter((routine) => routine.botId === bot.id)
          .map((routine) => ({ id: routine.id, name: routine.name, enabled: routine.enabled, schedule: routineScheduleLabel(routine.schedule) }))
      };
    },
    // #4087: the owner's own voice preference, read the way voice mode reads it
    voice: {
      preference: (principalId) => voiceModeDeps.preference?.({ principalId }),
      language: (botId) => store.bot(botId)?.voiceLanguage,
      // #4231: the bot's speed and persona, and the provider its owner's Auto speaks with
      speed: (botId) => store.bot(botId)?.voiceSpeed,
      ownVoice: (botId) => botOwnVoice(store.bot(botId) ?? {}, cfg),
      persona: (botId) => store.bot(botId)?.soul,
      autoProvider: (principalId) => voiceModeRoutes.autoSpeakingProvider(voiceSpeakerOf(principalId)),
    },
    owner: consoleOwner,
    ownerBySub: (sub) => {
      if (IDENTITY.kind !== "perspicax") return null;
      const person = principals.bySubject(IDENTITY.issuer, sub);
      return person ? consoleOwner(person.id) : null;
    },
    clone: async (botId, input) => {
      const source = store.bot(botId);
      if (!source) throw new ConsoleRefusal(404, "not_found", "No such bot.");
      const exported = singleBotPackage(source, false);
      const { bots } = await importPackageFor(exported.document, input.ownerPrincipalId);
      const copy = bots[0];
      if (!copy) throw new ConsoleRefusal(500, "clone_failed", "The copy could not be made.");
      // The source's model and settings; a copy starts with no grants, no
      // memory, no threads and no routines, and never with full access.
      // a member's copy never starts on an automatic level the organization
      // refuses for members' bots (member-auto-approval.ts)
      const sourceMode = approvalModeFor(source);
      const mode = memberAutoRefused(copy, ["ask"], sourceMode) ? "ask" : sourceMode;
      store.patchBot(copy.id, {
        // D-20261126-018: a copy is a new bot, never started on a provider the
        // organization hid: it keeps the start the import gave it, as the app's
        // Duplicate does
        ...(orgEngineHidden(source.modelSelection.instanceId) ? {} : { modelSelection: structuredClone(source.modelSelection) }),
        ...(input.name ? { name: input.name } : {}),
        ...(mode !== "full" && mode !== "custom" ? { approvalMode: mode, autoApprove: mode === sourceMode ? source.autoApprove : false } : {}),
        ...(source.speakReplies !== undefined ? { speakReplies: source.speakReplies } : {}),
        ...(source.voice !== undefined ? { voice: source.voice } : {}),
        ...(source.voiceSpeed !== undefined ? { voiceSpeed: source.voiceSpeed } : {}),
        ...(source.voiceLanguage !== undefined ? { voiceLanguage: source.voiceLanguage } : {}),
        ...(source.voiceNotes !== undefined ? { voiceNotes: source.voiceNotes } : {}),
        ...(source.memoryEnabled !== undefined ? { memoryEnabled: source.memoryEnabled } : {}),
        ...(source.loopGuard !== undefined ? { loopGuard: source.loopGuard } : {}),
        ...(storedTeamMemorySharing(source) ? { teamMemorySharing: "private" as const } : {}),
        ...(source.memoryUpkeep !== undefined ? { memoryUpkeep: source.memoryUpkeep } : {}),
        ...(source.skillEditors !== undefined ? { skillEditors: source.skillEditors } : {}),
        ...(source.maxReplyActions !== undefined ? { maxReplyActions: source.maxReplyActions } : {}),
        ...(source.skillLearning !== undefined ? { skillLearning: source.skillLearning } : {}),
        ...(source.builtinPlugins !== undefined ? { builtinPlugins: { ...source.builtinPlugins } } : {}),
        ...(source.products !== undefined ? { products: { ...source.products } } : {}),
        ...(source.helperModel !== undefined ? { helperModel: source.helperModel } : {}),
        ...(source.browser !== undefined ? { browser: source.browser } : {}),
        ...(source.computer !== undefined ? { computer: source.computer } : {}),
        ...(source.toolScope !== undefined ? { toolScope: structuredClone(source.toolScope) } : {}),
        ...(source.mcpServers ? { mcpServers: [...source.mcpServers] } : {}),
        ...(source.assignedSkills ? { assignedSkills: [...source.assignedSkills] } : {}),
        ...(source.avatarUrl ? { avatarUrl: source.avatarUrl, ...(source.avatarCrop ? { avatarCrop: source.avatarCrop } : {}) } : {})
      });
      // The source's skills were on: so are the copy's.
      for (const skill of listSkills(source.id)) if (skill.enabled) setSkillEnabled(copy.id, skill.name, true);
      const current = store.bot(copy.id);
      if (current) broadcast({ kind: "bot", bot: publicBot(current) });
      return copy.id;
    },
    create: async (input) => {
      const answer = await consoleCreateAs(input.owner.principalId, "/api/bots", { name: input.name });
      const made = answer.bot as { id?: unknown } | undefined;
      const id = String(made?.id ?? answer.id ?? "");
      if (!store.bot(id)) throw new ConsoleRefusal(500, "create_failed", "The bot could not be made.");
      if (input.model) {
        // the model asked for, by the console's own rules; a refusal leaves no bot behind
        try {
          orgBotsDeps.setModel(id, input.model);
        } catch (error) {
          await deleteBotWithLifecycle(id);
          throw error;
        }
      }
      return id;
    },
    setArchived: (botId, archived) => {
      const bot = store.bot(botId);
      if (!bot) throw new ConsoleRefusal(404, "not_found", "No such bot.");
      if (archived && bot.chiefOfStaff) throw new ConsoleRefusal(409, "primary_bot", "This is its owner's Primary Bot: they choose another one before it can be archived.");
      store.patchBot(botId, { hidden: archived });
    },
    transfer: (botId, ownerPrincipalId) => {
      const bot = store.bot(botId);
      if (!bot) throw new ConsoleRefusal(404, "not_found", "No such bot.");
      const facts = botFacts(bot);
      const previous = facts.ownerPrincipalId;
      // Grants kept; the old owner keeps the bot at `manage`; a grant to the
      // new owner becomes ownership. A Primary Bot is its owner's own: it
      // stops being one.
      const grants = facts.grants.filter((grant) => grant.target !== `user:${ownerPrincipalId}` && grant.target !== `user:${previous}`);
      if (previous) grants.push({ target: `user:${previous}`, level: "manage", by: previous, at: Date.now() } as (typeof grants)[number]);
      if (bot.chiefOfStaff) store.clearPrimaryBot(botId);
      store.patchBot(botId, { ownerUserId: ownerPrincipalId });
      // its memory and the threads that follow its owner (no person of their
      // own) take the new owner's key now, whole (docs/content-encryption.md):
      // the previous owner's erasure never takes them
      const following = store.tasks(botId).filter((task) => !task.ownerPrincipalId).map((task) => task.threadId);
      contentOwnerChanged(following, [botId]);
      botMailResync();
      store.setBotGrants(botId, grants);
      settleMemberAutoLevels([botId]);
      audienceChanged();
    },
    setModel: (botId, input) => orgAdminSetModel(botId, input),
    setApprovalMode: (botId, mode, threads) => setBotApprovalModeFromConsole(botId, mode, threads),
    stop: forceStopBot,
    remove: (botId) => deleteBotWithLifecycle(botId),
    notifyOwner: (botId, action, adminPrincipalId) => {
      const bot = store.bot(botId);
      const owner = bot ? botFacts(bot).ownerPrincipalId : undefined;
      if (!owner) return;
      const admin = principals.byId(adminPrincipalId);
      const who = admin ? personDisplayName(admin) || "An admin" : "An admin";
      notify({
        kind: "admin-action", botId, botName: bot?.name ?? "", threadId: bot?.threadId ?? "",
        title: action === "stop" ? `${bot?.name} was stopped by an admin` : `${bot?.name} was deleted by an admin`,
        body: action === "stop" ? `${who} stopped all of its work.` : `${who} deleted this bot.`,
        audience: [owner]
      });
    },
    exportPackage: (botId) => {
      const bot = store.bot(botId);
      if (!bot) throw new ConsoleRefusal(404, "not_found", "No such bot.");
      const exported = singleBotPackage(bot, true);
      return { document: exported.document, filename: exported.filename, redacted: exported.redacted, skipped: exported.skipped };
    },
    // The canonical bot zip (server/bots/bot-zip.ts), for "Copy to another server".
    exportZip: (botId, options, viewerPrincipalId) => {
      const plan = planBotZip(liveDeps.botZipHost, botId, options, botZipAccess.readsAsPerson(botId, viewerPrincipalId), botZipAccess.projectsAsPerson(botId, viewerPrincipalId));
      return { filename: plan.filename, bytes: plan.bytes, write: (sink) => writeBotZip(plan, sink) };
    },
    importZip: async (request, input) => {
      const file = join(DATA_DIR, "tmp", "bot-imports", `console-${randomUUID()}.upload`);
      try {
        await stageBotZipUpload(request, file);
        const inspected = inspectBotZip(file);
        try {
          if (input.preview) return { preview: await previewBotZip(liveDeps.botZipHost, inspected, { asMember: false }, input.name) };
          const result = await importBotZip(liveDeps.botZipHost, inspected, { ownerPrincipalId: input.ownerPrincipalId, asMember: false, conversations: input.conversations, sharing: input.sharing, ...(input.name ? { name: input.name } : {}) });
          const bot = store.bot(result.botId);
          if (bot) broadcast({ kind: "bot", bot: publicBot(bot) });
          return { botId: result.botId, warnings: result.warnings };
        } finally {
          closeInspected(inspected);
        }
      } catch (error) {
        if (error instanceof BotZipError) throw new ConsoleRefusal(error.status, error.code, error.message);
        throw error;
      } finally {
        rmSync(file, { force: true });
      }
    },
    importPackage: async (document, input) => {
      const { bots, warnings } = await importPackageFor(document, input.ownerPrincipalId);
      const first = bots[0];
      if (!first) throw new ConsoleRefusal(400, "invalid_package", "The package has no bot.");
      if (input.name) store.patchBot(first.id, { name: input.name });
      return { botId: first.id, warnings };
    }
  };
  return orgBotsDeps;
}

export function buildBotZipHost({
  store, DATA_DIR, serverVersion, IDENTITY, webhooks, botPlugins, marketplaceCredentials, principals,
  mcpServerSummary, registry, engineInstalled, consoleEngineAllowed, orgEngineHidden, hostedModels,
  defaultSelection, newBotSelection, MAX_WORKSPACE_BOTS, cfg, lockedLookChange, achievementStore, workingFolder,
  desktopBridges, importPackageFor, ConsoleRefusal,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** A bot as one zip (server/bots/bot-zip.ts, server/routes/bot-zip.ts): the
   * persona editor's Export and Import, New bot, Browse Bots > Templates and
   * the admin console all read and write this one format. */
  const botZipHost: BotZipHost = {
    store,
    dataDir: DATA_DIR,
    get appVersion() { return serverVersion(); },
    get organization() { return IDENTITY.kind === "perspicax"; },
    routines: () => liveDeps.routines,
    webhooks: () => ({
      list: () => webhooks.list(),
      create: (input) => webhooks.create(input as Parameters<typeof webhooks.create>[0]),
      remove: (id) => webhooks.remove(id)
    }),
    plugins: botPlugins,
    marketplaceTokenSources: (botId) => marketplaceCredentials.sourcesFor(botId),
    emailOf: (principalId) => principals.byId(principalId)?.email ?? undefined,
    principalByEmail: (email) => principals.byEmail(email)?.id ?? undefined,
    mcpServer: mcpServerSummary,
    engineUsable: (selection) => Boolean(registry.get(selection.instanceId)) && engineInstalled(selection.instanceId)
      && consoleEngineAllowed(selection.instanceId) && !orgEngineHidden(selection.instanceId) && (!hostedModels || hostedModels.allows(selection)),
    defaultSelection: () => defaultSelection(),
    newBotSelection: (owner, selection, harness) => newBotSelection(owner, selection, harness),
    sectionExists: (name) => store.sections.includes(name),
    creationRefusal: () => store.bots.length >= MAX_WORKSPACE_BOTS ? `This workspace is limited to ${MAX_WORKSPACE_BOTS} bots.` : null,
    browserProfileExists: (id) => id === "guest" || (cfg.browserProfiles ?? []).some((profile) => profile.id === id),
    lookRefusal: (principalId, look) => {
      if (!principalId) return null;
      try {
        return lockedLookChange(undefined, look, new Set(achievementStore.snapshot(principalId).rewards))?.error ?? null;
      } catch {
        return null;
      }
    },
    cwdUsable: (path, owner) => workingFolder.forOwner({ ownerUserId: owner }, path).ok,
    ownedComputerKeys: (principalId) => new Set(desktopBridges.devices(principalId).map((device) => device.key)),
    importLegacy: async (document, owner, name) => {
      const { bots, warnings } = await importPackageFor(document, owner);
      const first = bots[0];
      if (!first) throw new ConsoleRefusal(400, "invalid_package", "The package has no bot.");
      if (name) store.patchBot(first.id, { name });
      return { botId: first.id, warnings };
    }
  };
  return botZipHost;
}

export function buildOrgRoutinesDeps({
  store, effectiveBotOwner, effectiveRunAs, adminPerson, routineScheduleLabel, surfaceLedger, readUsage,
  DATA_DIR, routineRunInFlight, consoleCreateAs, ConsoleRefusal, pendingApprovalsFor, readDecisionRange,
  surfaceRecord, isPrincipalId, principals,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** The console's Routines and Approvals (server/org/org-admin-routines.ts). */
  const orgRoutinesDeps: RoutinesDeps = {
    routines: () => liveDeps.routines?.listRoutines() ?? [],
    runs: (from) => liveDeps.routines?.listRuns(from) ?? [],
    bot: (botId) => {
      const bot = store.bot(botId);
      return bot ? { id: bot.id, name: bot.name, ownerPrincipalId: effectiveBotOwner(bot) } : null;
    },
    runAs: (routine) => effectiveRunAs(routine) ?? null,
    person: adminPerson,
    scheduleLabel: (routine) => routineScheduleLabel(routine.schedule),
    usageRows: (range) => surfaceLedger(readUsage(DATA_DIR, range), range, null, (months) => readUsage(DATA_DIR, months)),
    inFlight: routineRunInFlight,
    // #2939: an admin's Run now is a person's run (no duplicate check).
    runNow: (routineId) => liveDeps.routines?.runNow(routineId, undefined, "person") ?? null,
    // No writer meta: an admin pausing a routine does not make it run as them.
    setEnabled: (routineId, enabled) => liveDeps.routines?.update(routineId, { enabled }) ?? null,
    create: async (input) => {
      const answer = await consoleCreateAs(input.asPrincipalId, "/api/routines", { botId: input.botId, name: input.name, prompt: input.prompt, schedule: input.schedule });
      const id = String((answer.routine as { id?: unknown } | undefined)?.id ?? "");
      const routine = (liveDeps.routines?.listRoutines() ?? []).find((candidate) => candidate.id === id);
      if (!routine) throw new ConsoleRefusal(500, "create_failed", "The routine could not be made.");
      return routine;
    },
    orgApprovals: (viewer) => pendingApprovalsFor(viewer, "org"),
    // lot S1: a surface bot's decisions are its person's, never in the admin history
    decisions: (range) => readDecisionRange(DATA_DIR, range).filter((row) => !surfaceRecord(row)),
    decisionPerson: (actor) => {
      if (!actor) return null;
      if (actor.kind === "loopback") return { principalId: "", sub: null, name: "This computer" };
      if (actor.kind === "worker") return { principalId: "", sub: null, name: "A local worker" };
      if (actor.userId && isPrincipalId(actor.userId) && principals.byId(actor.userId)) return adminPerson(actor.userId);
      return { principalId: "", sub: null, name: actor.label.includes("@") ? "Signed-in user" : actor.label };
    }
  };
  return orgRoutinesDeps;
}

export function buildOrgRoutineRunsDeps({ orgRoutinesDeps, effectiveRunAs, adminPerson, routineScopeFacts, principalPermissions, can, nextOccurrence }: Record<string, any>, liveDeps: Record<string, any>) {
  /** The console's routines calendar (server/org/org-admin-runs.ts): every run
   * in a window, past and planned, with the Automations scope rules. */
  const orgRoutineRunsDeps: RoutineRunsDeps = {
    routines: () => liveDeps.routines?.listRoutines() ?? [],
    runs: (from, to) => liveDeps.routines?.listRuns(from, to) ?? [],
    bot: orgRoutinesDeps.bot,
    runAs: (value) => effectiveRunAs(value) ?? null,
    person: adminPerson,
    teams: (value) => routineScopeFacts(value).teamIds.slice(),
    permissions: (principalId) => {
      const effective = principalPermissions(principalId);
      return { viewTeam: can(effective, "routines.viewTeam"), viewAll: can(effective, "routines.viewAll") };
    },
    next: (schedule, after) => nextOccurrence(schedule, after)
  };
  return orgRoutineRunsDeps;
}

export function buildOrgComputersDeps({
  orgConsolePeople, adminPerson, userSandbox, userSandboxTurnRunning, IDENTITY, desktopBridges, principals,
  store, effectiveBotOwner, readOrgAuditPage, DATA_DIR, wireAuditRow,
}: Record<string, any>) {
  /** The console's Computers (server/org/org-admin-computers.ts): every
   * person's server environment, and every connected desktop, read only. */
  const orgComputersDeps: ComputersDeps = {
    people: () => orgConsolePeople(),
    person: adminPerson,
    environments: userSandbox ? {
      provisioner: () => userSandbox.provisioner(),
      inventory: (principalIds, timeoutMs) => userSandbox.inventory(principalIds, timeoutMs),
      power: (principalId, action) => userSandbox.power(principalId, action),
      update: (principalId) => userSandbox.update(principalId),
      reset: (principalId) => userSandbox.reset(principalId),
      remove: (principalId) => userSandbox.removeNow(principalId)
    } : null,
    turnRunning: userSandboxTurnRunning,
    desktops: () => IDENTITY.kind !== "perspicax" ? [] : desktopBridges.inventory().flatMap((desktop) => {
      const person = principals.byId(desktop.person);
      return person ? [{ principalId: person.id, desktopId: desktop.id, name: desktop.name, platform: desktop.platform, online: desktop.online, lastSeenAt: desktop.lastSeenAt, localVm: desktop.localVm, version: desktop.version }] : [];
    }),
    bots: () => store.bots.map((bot) => ({ id: bot.id, name: bot.name, ownerPrincipalId: effectiveBotOwner(bot), computer: bot.computer ?? null })),
    activity: ({ computerId, principalId, kind, limit }) => {
      // The console's own actions on it, and the bots' switches to and from
      // it on behalf of its person (`computer.switch`, Auto's computer).
      const surfaces = kind === "server-environment" ? ["cloud"] : ["this_computer", "local_vm"];
      const own = readOrgAuditPage(DATA_DIR, { categories: ["computer"], target: computerId, limit }).rows;
      const switches = readOrgAuditPage(DATA_DIR, { categories: ["computer"], limit: 500, from: Date.now() - 30 * 24 * 60 * 60_000 }).rows.filter((row) =>
        row.action === "computer.switch" && row.actor.kind === "person" && row.actor.principalId === principalId
        && (surfaces.includes(String(row.after?.computer)) || surfaces.includes(String(row.before?.computer))));
      return [...own, ...switches].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit).map((row) => wireAuditRow(row, adminPerson));
    }
  };
  return orgComputersDeps;
}

export function buildOrgOpsDeps({
  orgPeopleDeps, personalProviderInstances, registry, engineDisplayName, engineInstalled, driverKeyBacked, cfg,
  orgMcpServers, personConnections, adminPerson, pluginMarketplacePolicy, skillsLibraryEnabled,
  listLibrarySkills, pluginMarketplaces, marketplaceAllowed, parseGitSource, store, redactSecretsInText,
  personEngineAccess, reachable, userSandbox, testStdioMcpStream, parseStoredMcpServer, isRemoteMcpServer,
  testStoredMcpCommand, vaultKeyRead, serverLog, readProblems, DATA_DIR, conversationTitleNow, roomReadable,
  getLeafHost, effectiveBotOwner, readBackupStatus, join, orgSettings, orgDisabledModels, ConsoleRefusal,
  checkedModelSelection, saveOrgPluginMarketplaces, OrgSettingOwnedElsewhere, saveOrgAllowFullAccess,
  saveOrgMemberEnvironmentAutonomy, saveOrgMemberAutoApproval, saveOrgAllowVaultExport, saveOrgAllowGrokBridge,
  savePagesLinkSharing, publishedPages, orgAudit, saveOrgInterimAttachDays, saveOrgPendingApprovalExpireDays,
  saveConfig, applyOrgEngineAllowList, broadcast, configStatus, applyModelSwitches, newBotDefaultsSchema,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** The console's Connections, Logs, Incidents and Settings (server/org/org-admin-ops.ts). */
  const orgOpsDeps: OpsDeps = {
    connections: async (): Promise<ConnectionsView> => {
      const people = orgPeopleDeps.people().filter((person) => !person.perspicaxDisabled && !person.consoleDisabled);
      // #4435: an account a person added is theirs alone: not in the console either
      const personal = (id: string) => Boolean(personalProviderInstances.ownerOf(id));
      const engines = registry.entries().filter((entry) => !personal(entry.instanceId)).map((entry) => {
        const driver = entry.shadow?.driverKind ?? entry.live?.driverKind ?? "";
        return {
          id: entry.instanceId,
          name: engineDisplayName(entry.live ?? entry.shadow),
          installed: engineInstalled(entry.instanceId),
          version: liveDeps.engineProbes.get(entry.instanceId)?.version ?? null,
          orgKey: driverKeyBacked(cfg, driver, entry.instanceId),
          people: people.filter((person) => person.engines.some((engine) => engine.id === entry.instanceId && engine.via !== "none")).length
        };
      });
      const mcpServers: ConnectionsView["mcpServers"] = orgMcpServers().map((server) => ({
        id: server.name, name: server.name, scope: "org" as const, owner: null, transport: server.transport, state: server.enabled ? "enabled" : "disabled"
      }));
      for (const person of people) {
        for (const [name, server] of Object.entries(personConnections.servers(person.principalId))) {
          mcpServers.push({ id: name, name, scope: "person", owner: adminPerson(person.principalId), transport: server.kind === "stdio" ? "stdio" : "remote", state: server.enabled ? "enabled" : "disabled" });
        }
      }
      const policy = pluginMarketplacePolicy();
      const library = skillsLibraryEnabled(cfg) ? listLibrarySkills() : [];
      return {
        engines,
        people: people.map((person) => ({
          person: adminPerson(person.principalId),
          engines: person.engines.filter((engine) => !personal(engine.id)).map((engine) => ({ id: engine.id, via: engine.via, ok: null, checkedAt: null })),
          mcpServers: Object.keys(personConnections.servers(person.principalId)).length
        })),
        mcpServers,
        marketplaces: (await pluginMarketplaces.list()).map((market) => {
          let allowed = true;
          try {
            allowed = marketplaceAllowed(policy, parseGitSource(market.source, market.ref));
          } catch {
            allowed = false;
          }
          return {
            id: market.name, name: market.name, url: market.source, allowed, plugins: market.plugins.length, visibility: market.visibility,
            // #2220: the catalogue Perspicax's default installs pick from
            items: market.plugins.map((plugin) => ({ name: plugin.name, ...(plugin.description ? { description: plugin.description } : {}), ...(plugin.version ? { version: plugin.version } : {}) })),
          };
        }),
        skills: library.map((skill) => ({
          id: skill.name, name: skill.name, source: skill.source || null, version: skill.sha256 ? skill.sha256.slice(0, 12) : null,
          bots: store.bots.filter((bot) => bot.assignedSkills?.includes(skill.name)).length
        }))
      };
    },
    test: async (kind, id, principalId, viewer) => {
      if (kind === "engine") {
        // #4435: an account a person added is not the console's to test
        const live = personalProviderInstances.ownerOf(id) ? undefined : registry.get(id);
        if (!live) return { ok: false, reason: "engine_not_installed", label: `No engine ${id} on this server.` };
        const snapshot = await live.snapshot();
        if (snapshot.state !== "available") return { ok: false, reason: "engine_unavailable", label: redactSecretsInText(snapshot.reason ?? "The engine is not available.").slice(0, 300) };
        if (principalId) {
          const access = personEngineAccess(principalId).find((engine) => engine.id === id);
          if (!access || access.via === "none") return { ok: false, reason: "no_access", label: "This person has no access to this engine (no subscription, no key, no organization key)." };
        } else if (snapshot.authenticated === false && !driverKeyBacked(cfg, live.driverKind, id)) {
          return { ok: false, reason: "auth", label: "The engine is installed but not signed in, and the organization has no key for it." };
        }
        return { ok: true, reason: null, label: null };
      }
      if (kind === "mcp") {
        if (principalId) {
          const own = personConnections.runtimeServer(principalId, id);
          if (!own) return { ok: false, reason: "not_found", label: "No MCP server with that name." };
          if (own.kind !== "stdio") return reachable(own.url);
          // A person's command runs in their server environment, never here.
          if (!userSandbox) return { ok: false, reason: "no_environment", label: "This server has no server environments: a person's command cannot be started to test it." };
          const sandbox = userSandbox;
          return testStdioMcpStream(() => sandbox.stdioStream(principalId, { argv: [own.command, ...own.args], env: own.env, reportEnded: true }), own);
        }
        const server = orgMcpServers().find((candidate) => candidate.name === id);
        if (!server) return { ok: false, reason: "not_found", label: "No MCP server with that name." };
        if (server.url) return reachable(server.url);
        const parsed = parseStoredMcpServer(id, cfg.mcpServers?.[id]);
        if (!parsed.ok || isRemoteMcpServer(parsed.server)) return { ok: false, reason: "invalid", label: "This server's saved settings are not valid." };
        return testStoredMcpCommand(id, parsed.server, (item) => vaultKeyRead(item, viewer));
      }
      if (kind === "marketplace") {
        const market = (await pluginMarketplaces.list()).find((candidate) => candidate.name === id);
        if (!market) return { ok: false, reason: "not_found", label: "No marketplace with that name." };
        const source = market.source.trim();
        return reachable(/^[\w.-]+\/[\w.-]+$/.test(source) ? `https://github.com/${source}` : source);
      }
      return { ok: false, reason: "unknown_kind", label: null };
    },
    logs: (input) => serverLog.read(input),
    problems: (from) => readProblems(DATA_DIR, { from }, conversationTitleNow(store)),
    roomReadable: (threadId, person, probing) => roomReadable(getLeafHost(), threadId, person, probing),
    botsOwnedBy: (principalId) => store.bots.filter((bot) => effectiveBotOwner(bot) === principalId).map((bot) => bot.id),
    settings: () => {
      const selection = cfg.newBotDefaults?.profile.modelSelection ?? cfg.defaultModelSelection;
      const policy = pluginMarketplacePolicy();
      const backup = readBackupStatus(process.env.SAGAX_BACKUP_STATUS_FILE?.trim() || join(DATA_DIR, "backup-status.json"));
      return {
        org: orgSettings(),
        policies: {
          allowedMarketplaces: policy?.mode === "list" ? [...policy.allow] : null,
          allowedEngines: cfg.organization?.allowedEngines ? [...cfg.organization.allowedEngines] : null,
          ownAccountsOutsideList: cfg.organization?.ownAccountsOutsideList === true,
          personalKeys: cfg.organization?.personalKeys !== false,
          // 2026-10-30 (lot 2): per model, `<engine>/<model>`, and each engine's models to switch
          disabledModels: orgDisabledModels(),
          // #4435: never an account a person added
          engineModels: Object.fromEntries(registry.instances().filter((instance) => !personalProviderInstances.ownerOf(instance.instanceId)).map((instance) => [instance.instanceId,
            instance.models.options.filter((option) => !option.local).map((option) => ({ id: option.id, label: option.label || option.id }))])),
          defaults: { engine: selection?.instanceId ?? null, model: selection?.model ?? null, approvalMode: cfg.newBotDefaults?.profile.approvalMode ?? null }
        },
        backup
      };
    },
    saveSettings: (changes, adminPrincipalId) => {
      const actor: AdminActor = { kind: "person", principalId: adminPrincipalId, via: "console" };
      if (changes.allowedEngines !== undefined) {
        const unknown = (changes.allowedEngines ?? []).find((id) => personalProviderInstances.ownerOf(id) || !registry.entries().some((entry) => entry.instanceId === id));
        if (unknown) throw new ConsoleRefusal(400, "engine_not_installed", `No engine ${unknown} on this server.`);
      }
      if (changes.defaults && (changes.defaults.engine !== undefined || changes.defaults.model !== undefined)) {
        const current = cfg.newBotDefaults?.profile.modelSelection ?? cfg.defaultModelSelection;
        const instanceId = changes.defaults.engine ?? current?.instanceId;
        const model = changes.defaults.model ?? (instanceId === current?.instanceId ? current?.model : registry.get(instanceId ?? "")?.models.default);
        if (!instanceId || !model) throw new ConsoleRefusal(400, "bad_request", "Name the default engine and model.");
        const checked = checkedModelSelection({ instanceId, model }, undefined, true);
        if (!checked.ok) throw new ConsoleRefusal(checked.status, "bad_request", checked.error);
      }
      try {
        if (changes.pluginMarketplaces) saveOrgPluginMarketplaces(changes.pluginMarketplaces, actor);
      } catch (error) {
        if (error instanceof OrgSettingOwnedElsewhere) throw new ConsoleRefusal(409, error.code, error.message);
        throw new ConsoleRefusal(400, "invalid_policy", error instanceof Error ? error.message : "That marketplace list is not valid.");
      }
      if (changes.allowFullAccess !== undefined) saveOrgAllowFullAccess(changes.allowFullAccess, actor);
      if (changes.memberEnvironmentAutonomy !== undefined) saveOrgMemberEnvironmentAutonomy(changes.memberEnvironmentAutonomy, actor);
      if (changes.memberAutoApproval !== undefined) saveOrgMemberAutoApproval(changes.memberAutoApproval, actor);
      if (changes.allowVaultExport !== undefined) saveOrgAllowVaultExport(changes.allowVaultExport, actor);
      if (changes.allowGrokBridge !== undefined) saveOrgAllowGrokBridge(changes.allowGrokBridge, actor);
      // [M-20261210-018] the pages policy the Sagax admin switch writes too (server/pages/pages-policy.ts)
      if (changes.pagesLinkSharing !== undefined) savePagesLinkSharing(publishedPages, changes.pagesLinkSharing, (before, after) => orgAudit({ category: "org", action: "org.settings", target: { kind: "organization" }, changed: ["pagesLinkSharing"], before: { pagesLinkSharing: before }, after: { pagesLinkSharing: after }, actor }));
      if (changes.interimAttachDays !== undefined) saveOrgInterimAttachDays(changes.interimAttachDays, actor);
      if (changes.pendingApprovalExpireDays !== undefined) saveOrgPendingApprovalExpireDays(changes.pendingApprovalExpireDays, actor);
      if (changes.allowedEngines !== undefined) {
        const before = cfg.organization?.allowedEngines ?? null;
        const organization = { ...cfg.organization };
        if (changes.allowedEngines) organization.allowedEngines = changes.allowedEngines;
        else delete organization.allowedEngines;
        saveConfig({ organization });
        cfg.organization = organization;
        orgAudit({ category: "org", action: "org.settings", target: { kind: "organization" }, changed: ["allowedEngines"], before: { allowedEngines: before }, after: { allowedEngines: changes.allowedEngines }, actor });
        applyOrgEngineAllowList();
        // Every open picker lists the new set at once (config frame).
        broadcast({ kind: "config", ...configStatus() });
      }
      if (changes.disabledModels !== undefined) {
        // 2026-10-30 (lot 2): models off for everyone, admins included
        const before = orgDisabledModels();
        const organization = { ...cfg.organization };
        if (changes.disabledModels.length) organization.disabledModels = changes.disabledModels;
        else delete organization.disabledModels;
        saveConfig({ organization });
        cfg.organization = organization;
        orgAudit({ category: "org", action: "org.settings", target: { kind: "organization" }, changed: ["disabledModels"], before: { disabledModels: before }, after: { disabledModels: changes.disabledModels }, actor });
        applyModelSwitches();
        broadcast({ kind: "config", ...configStatus() });
      }
      if (changes.ownAccountsOutsideList !== undefined) {
        // 2026-10-30: own subscriptions and keys outside the list, off by default
        const before = cfg.organization?.ownAccountsOutsideList === true;
        const organization = { ...cfg.organization };
        if (changes.ownAccountsOutsideList) organization.ownAccountsOutsideList = true;
        else delete organization.ownAccountsOutsideList;
        saveConfig({ organization });
        cfg.organization = organization;
        orgAudit({ category: "org", action: "org.settings", target: { kind: "organization" }, changed: ["ownAccountsOutsideList"], before: { ownAccountsOutsideList: before }, after: { ownAccountsOutsideList: changes.ownAccountsOutsideList }, actor });
        // Turned off: a bot kept on its owner's own engine moves to Auto now.
        applyOrgEngineAllowList();
        broadcast({ kind: "config", ...configStatus() });
      }
      if (changes.personalKeys !== undefined) {
        // #5180: personal API keys are on unless an admin turns them off.
        const before = cfg.organization?.personalKeys !== false;
        const organization = { ...cfg.organization };
        if (changes.personalKeys) delete organization.personalKeys;
        else organization.personalKeys = false;
        saveConfig({ organization });
        cfg.organization = organization;
        orgAudit({ category: "org", action: "org.settings", target: { kind: "organization" }, changed: ["personalKeys"], before: { personalKeys: before }, after: { personalKeys: changes.personalKeys }, actor });
        broadcast({ kind: "config", ...configStatus() });
      }
      if (changes.defaults) {
        const current = cfg.newBotDefaults?.profile.modelSelection ?? cfg.defaultModelSelection;
        const instanceId = changes.defaults.engine ?? current?.instanceId;
        const model = changes.defaults.model ?? (instanceId === current?.instanceId ? current?.model : registry.get(instanceId ?? "")?.models.default);
        const profile = { ...cfg.newBotDefaults?.profile } as Record<string, unknown>;
        if (instanceId && model && (changes.defaults.engine !== undefined || changes.defaults.model !== undefined)) profile.modelSelection = { instanceId, model };
        if (changes.defaults.approvalMode !== undefined) {
          if (changes.defaults.approvalMode) profile.approvalMode = changes.defaults.approvalMode;
          else delete profile.approvalMode;
        }
        const next = newBotDefaultsSchema.parse({ ...cfg.newBotDefaults, profile });
        const before = { engine: current?.instanceId ?? null, model: current?.model ?? null, approvalMode: cfg.newBotDefaults?.profile.approvalMode ?? null };
        saveConfig({ newBotDefaults: next });
        cfg.newBotDefaults = next;
        const after = next.profile.modelSelection;
        orgAudit({
          category: "org", action: "org.settings", target: { kind: "organization" }, changed: ["defaults"], before,
          after: { engine: after?.instanceId ?? null, model: after?.model ?? null, approvalMode: next.profile.approvalMode ?? null }, actor
        });
      }
    },
    now: Date.now
  };
  return orgOpsDeps;
}
