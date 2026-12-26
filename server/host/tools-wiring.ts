// @ts-nocheck
import type { BotActivityRouteDeps } from "../routes/bot-activity.ts";
import type { RunEngine } from "../cloud-agents/subscription-access.ts";
import type { OrgState } from "../org/org-routes.ts";
import type { OrgPersonConnectionsDeps } from "../org/org-person-connections.ts";

export function buildMyPhones({ tokensOfConnectedDevices, sseClients, pushDevices, deviceIdentity }: Record<string, any>) {
  // the person's iPhones (push registrations), online while a stream is open
  const myPhones = (person: string) => {
    const live = new Set(tokensOfConnectedDevices(sseClients, person));
    return pushDevices.list(person).map((phone) => {
      const identity = deviceIdentity(phone.deviceModel, phone.deviceName);
      return {
        name: identity.title || "iPhone",
        ...(identity.subtitle ? { subtitle: identity.subtitle } : {}),
        platform: phone.platform,
        lastSeenAt: phone.updatedAt,
        online: live.has(phone.token),
      };
    });
  };
  return myPhones;
}

export function buildBriefRoutines({ BriefRoutines, backgroundBriefs, briefLanguage, store, IDENTITY, effectiveBotOwner }: Record<string, any>, liveDeps: Record<string, any>) {
  const briefRoutines = new BriefRoutines({
    store: backgroundBriefs,
    routines: () => liveDeps.routines ? {
      list: () => liveDeps.routines!.listRoutines(),
      create: (input, runAs) => liveDeps.routines!.create(input, undefined, runAs ? { runAs } : undefined),
      update: (id, patch) => liveDeps.routines!.update(id, patch)
    } : null,
    language: briefLanguage,
    runAs: (botId) => {
      const bot = store.bot(botId);
      const owner = bot && IDENTITY.kind === "perspicax" ? (effectiveBotOwner(bot) || "").trim().toLowerCase() : "";
      return owner || undefined;
    }
  });
  return briefRoutines;
}

export function buildReviewRoutines({ ReviewRoutines, briefLanguage, store, IDENTITY, effectiveBotOwner }: Record<string, any>, liveDeps: Record<string, any>) {
  /** #4250 (S8): the end of day and weekly reviews, routines of a bot created
   * on the person's yes (server/proactive/review-routines.ts). */
  const reviewRoutines = new ReviewRoutines({
    routines: () => liveDeps.routines ? {
      list: () => liveDeps.routines!.listRoutines(),
      create: (input, runAs) => liveDeps.routines!.create(input, undefined, runAs ? { runAs } : undefined),
      update: (id, patch) => liveDeps.routines!.update(id, patch)
    } : null,
    language: briefLanguage,
    runAs: (botId) => {
      const bot = store.bot(botId);
      const owner = bot && IDENTITY.kind === "perspicax" ? (effectiveBotOwner(bot) || "").trim().toLowerCase() : "";
      return owner || undefined;
    }
  });
  return reviewRoutines;
}

export function buildScreenContext({ screenSampler, ScreenContextWatcher, backgroundBriefs, store, offerProactive, screenMomentKey }: Record<string, any>) {
  const screenContext: ScreenContextWatcher | null = screenSampler ? new ScreenContextWatcher({
    bots: () => backgroundBriefs.screenContextBots().filter((botId) => Boolean(store.bot(botId))),
    sample: screenSampler,
    dwell: (botId, moment) => {
      offerProactive({
        botId, source: "screen", key: screenMomentKey(moment, Date.now()),
        label: "Screen", detail: `${moment.app}${moment.title ? ` | ${moment.title}` : ""}`
      });
    }
  }) : null;
  return screenContext;
}

export function buildFlowWatches({
  FlowWatches, proactiveChoices, store, watchCarrierOf, IDENTITY, registry, scopedPluginFolders, heldSkillNames,
  scopedSkillInventory, effectiveBotOwner, flowHelperIn, apiNamesOf, isPrincipalId, botSettings,
  routineWatchEvaluator, routineWatchStates, proactiveEventsLine, personMainBot, briefLanguage, watchChatLine,
  watchPauseLine, domainLabel, flowWatchMemory,
}: Record<string, any>, liveDeps: Record<string, any>) {
  /** 2026-11-09, walked from the person's choices since #3423: the Pulsatrix
   * Flow watches of the domains a person turned on
   * (server/proactive/flow-watches.ts). #4250 (S5): each is a routine of the
   * carrying bot whose code check reads it as the person through the one
   * probe engine (routineWatchEvaluator); `when` true and new starts the run.
   * No timer of its own; the routines follow the person's choices. No
   * choice: no routine, no session, no helper call, no read. */
  const flowWatches = new FlowWatches({
    choices: () => proactiveChoices.chosen(),
    carrier: (botId, person) => {
      if (!store.bot(botId)) return { ok: false, cause: "bot-gone" };
      // the bot's turns mount the person's account connection (organization server)
      return watchCarrierOf(person, botId) && IDENTITY.kind === "perspicax" && liveDeps.perspicaxMcp ? { ok: true } : { ok: false, cause: "bot-not-eligible" };
    },
    // the same resolution as the Skills index of a turn; #3470: one inventory per bot of a walk;
    // #3513: plus the library skills of the plugins it carries (the Flow plugin's product skills)
    skills: (botId, person) => {
      const bot = store.bot(botId);
      if (!bot) return new Set();
      const instance = bot.modelSelection ? registry.get(bot.modelSelection.instanceId) : null;
      try {
        const plugins = scopedPluginFolders(bot, person) as Array<{ dir: string }>;
        return heldSkillNames(scopedSkillInventory(bot, instance, person).rows, plugins.map((plugin) => plugin.dir));
      } catch {
        return new Set();
      }
    },
    owner: (botId) => {
      const bot = store.bot(botId);
      return bot ? (effectiveBotOwner(bot) || "").trim().toLowerCase() || undefined : undefined;
    },
    // the organization's Flow plugin only: no person's or bot's plugin code
    // runs on the shared server (a local server runs its own)
    helper: (botId, owner) => {
      const bot = store.bot(botId);
      if (!bot) return null;
      const plugins = scopedPluginFolders(bot, owner) as Array<{ dir: string; scope: string }>;
      return flowHelperIn(plugins.filter((plugin) => IDENTITY.kind !== "perspicax" || plugin.scope === "organization").map((plugin) => plugin.dir));
    },
    session: (owner, botId, fn) => {
      const mcp = liveDeps.perspicaxMcp;
      if (!mcp || !owner) return Promise.resolve(null);
      const control = new AbortController();
      const timer = setTimeout(() => control.abort(), 120_000);
      timer.unref?.();
      return mcp.withRoutineSession(owner, botId, control.signal, (session) => fn({
        tools: session.tools,
        readOnly: session.readOnly,
        call: session.call,
        holdsProfile: async () => session.tools.has("api_list"),
        apis: async () => {
          const listed = await session.call("api_list", {});
          return listed.ok && !listed.isError ? [...apiNamesOf(listed.value)].map(([id, name]) => ({ id, name })) : [];
        }
      })).finally(() => clearTimeout(timer));
    },
    timeZone: (owner) => (owner && isPrincipalId(owner) ? botSettings.person(owner).timeZone ?? undefined : undefined),
    hostTimeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    routines: () => liveDeps.routines ? {
      list: () => liveDeps.routines!.listRoutines(),
      create: (input, runAs) => liveDeps.routines!.create(input, undefined, runAs ? { runAs } : undefined),
      update: (id, patch) => liveDeps.routines!.update(id, patch)
    } : null,
    evaluate: (routine, precheck) => routineWatchEvaluator(routine, precheck),
    forgetState: (routineId) => routineWatchStates.forget(routineId),
    log: (botId, line) => proactiveEventsLine(botId, line),
    pause: (botId, person, domain, cause, listing) => {
      // a gone carrier has no chat: the line goes to the person's main bot
      const target = store.bot(botId) ? botId : personMainBot(person);
      if (!target) return;
      const language = briefLanguage(target);
      watchChatLine(target, watchPauseLine(domainLabel(listing, domain, language), cause, language));
    },
    // per person; the per-bot file of before (proactive-watches.json) is not read
    memory: flowWatchMemory
  });
  return flowWatches;
}

export function buildProactiveAsk({
  ProactiveAsk, proactiveChoices, proactiveAskBots, flowWatches, personAboutMe, store, effectiveBotOwner,
  isPrincipalId, botSettings, personLanguageCode, languageOfPerson, reachMePerson, proactiveProposals,
  briefRoutines,
}: Record<string, any>) {
  const proactiveAsk = new ProactiveAsk({
    choices: proactiveChoices,
    bots: proactiveAskBots,
    offered: (person, botId) => flowWatches.offered(person, botId),
    aboutMe: (person) => {
      const owner = personAboutMe.ofBot(person);
      return owner ? personAboutMe.read(owner) : "";
    },
    // #3458: the people of the organization with a bot (one: nobody else follows)
    people: () => new Set(store.bots.flatMap((bot) => {
      const owner = bot.hidden || bot.temporary ? "" : (effectiveBotOwner(bot) || "").trim().toLowerCase();
      return owner ? [owner] : [];
    })).size,
    timeZone: (person) => (isPrincipalId(person) ? botSettings.person(person).timeZone ?? undefined : undefined) ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    // #3512: the person's language, their app's included (never only the server's)
    language: (person) => personLanguageCode(languageOfPerson(reachMePerson(person) || null)),
    // the choice card: no wake, no push (the person is in that conversation)
    postCard: ({ botId, threadId, card, choice }) => {
      const proposal = proactiveProposals.add({ botId, threadId, messageId: "", events: [], more: 0, hops: 0, confined: true, choice });
      // a choice card, not a permission: its yes is the person's standing choice; full-access: exempt
      const message = store.appendMessage(threadId, { role: "bot", kind: "options", card: { title: card.title, subtitle: card.subtitle, options: [...card.options], proactiveProposal: { id: proposal.id }, ...(card.details ? { proactiveChoice: card.details } : {}) } });
      proactiveProposals.setMessage(proposal.id, message.id);
      return proposal.id;
    },
    // #3456: « Garder le brief du jour ? »: the yes creates the brief routine
    briefYes: (person, botId) => {
      briefRoutines.accept(botId, isPrincipalId(person) ? botSettings.person(person).timeZone ?? undefined : undefined);
    }
  });
  return proactiveAsk;
}

export function buildSkillUpdates({
  skillUpdateProvider, skillUpdateRecordsOf, updatePeople, installationSkillRecords, githubCredentialsFor,
  githubSkillLink, fetchSkillFromSource, githubSkillFetch, replaceImportedSkill, libraryInputFromFetched,
  personalSkills, replaceLibrarySkill, notePluginFolderChanged,
}: Record<string, any>) {
  const skillUpdates = skillUpdateProvider({
    records: (person) => skillUpdateRecordsOf(person.id, person.manager),
    allRecords: () => [...updatePeople().flatMap((person) => skillUpdateRecordsOf(person, false)), ...installationSkillRecords()],
    credentialsFor: (owner) => githubCredentialsFor(owner ?? null),
    reimport: async (person, record) => {
      const source = githubSkillLink(record.github!);
      const fetched = await fetchSkillFromSource(source, githubSkillFetch(githubCredentialsFor(person.id)));
      if ("error" in fetched) throw new Error(fetched.error);
      const skill = fetched.skills.find((candidate) => candidate.files.some((file) => file.path === "SKILL.md")) ?? fetched.skills[0];
      if (!skill) throw new Error("The source no longer has this skill.");
      if (record.scope === "bot") {
        const done = replaceImportedSkill(record.target, record.name, skill.source, skill.files, skill.github);
        if ("error" in done) throw new Error(done.error);
        return skill.github ? { commit: skill.github.commit } : {};
      }
      const input = libraryInputFromFetched(skill);
      if ("error" in input) throw new Error(input.error);
      const root = record.scope === "me" ? personalSkills.root(person.id) : undefined;
      const { name: _name, ...rest } = input;
      const done = replaceLibrarySkill(record.name, rest, root);
      if ("error" in done) throw new Error(done.error);
      if (root) notePluginFolderChanged(root);
      return skill.github ? { commit: skill.github.commit } : {};
    },
  });
  return skillUpdates;
}

export function buildCapabilityUpdates({
  CapabilityUpdates, pluginUpdateProvider, pluginUpdateRecords, botPlugins, personalPlugins,
  updateInstallationPlugin, CHECK_INTERVAL_MS, skillUpdates, connectorUpdates, updatePeople, IDENTITY,
  principalIsOrgAdmin, createPluginActionRaiser, updateOwnBots, conversationOrStart, syncItemCardsIn,
  capabilityUpdateHistory, broadcast, CAPABILITY_UPDATES_FRAME,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const capabilityUpdates = new CapabilityUpdates({
    providers: [
      pluginUpdateProvider({
        records: pluginUpdateRecords,
        // the existing background pull of the marketplaces (#3612)
        pull: async () => { await liveDeps.marketplaceBackgroundRefresh?.runNow(); return true; },
        install: async (person, record) => {
          const [plugin, marketplace] = record.id.split("@") as [string, string];
          if (record.scope === "bot") return { version: (await botPlugins.install(record.target, { marketplace, plugin }, person.id)).version };
          if (record.scope === "me") return { version: (await personalPlugins.install(person.id, { marketplace, plugin }, person.id)).version };
          if (record.scope !== "installation" || !person.context) throw new Error("This plugin cannot be updated here.");
          const done = await updateInstallationPlugin(marketplace, plugin, { auth: person.context as RequestAuth });
          if (done.status >= 400) throw new Error(String((done.body as { error?: unknown }).error ?? "The update failed."));
          return {};
        },
        checkEvery: CHECK_INTERVAL_MS,
      }),
      skillUpdates,
      connectorUpdates,
    ],
    // the bots' owners, as their own GET sees them (an admin manages this
    // installation's items); the people who read their list are known too
    people: () => updatePeople().map((person) => ({ id: person, manager: IDENTITY.kind !== "perspicax" || principalIsOrgAdmin(person) })),
    // #6409 (D-20261206-008): a plugin update that needs a gesture raises the
    // one action card in the person's conversation (#4233 keyed item card path)
    actionCards: createPluginActionRaiser({ records: pluginUpdateRecords, ownBots: updateOwnBots, threadFor: conversationOrStart, syncCards: syncItemCardsIn }),
    // a plugin the catalog moved on is updated by itself (#475 side of the host); no banner, the item page keeps the history
    autoUpdate: { kinds: ["plugin"] },
    history: capabilityUpdateHistory,
    notify: (person, view) => broadcast({
      kind: CAPABILITY_UPDATES_FRAME, audience: person, count: view.count, checkedAt: view.checkedAt,
    }),
  });
  return capabilityUpdates;
}

export function buildSubscriptionDepositor({
  IDENTITY, engineLogins, codeFixture, SubscriptionDepositor, principals, perspicaxAccessToken, perspicaxBase,
  perspicaxAgentsClient, perspicaxAgentsAccess, readSubscriptionAccess, ENGINE_DRIVER, subscriptionCli,
  ensureClaudeSubscriptionFresh, renewWithCli,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // server only; never with the code fixture.
  const subscriptionDepositor = IDENTITY.kind === "perspicax" && engineLogins && !codeFixture
    ? new SubscriptionDepositor({
      people: () => principals.list()
        .filter((person) => person.subject && person.disabledAt === undefined
          && (engineLogins!.signedInAny(person.id, "claudeAgent") || engineLogins!.signedInAny(person.id, "codex")))
        .map((person) => person.id),
      subjectOf: (principalId) => {
        const person = principals.byId(principalId);
        return person?.subject && IDENTITY.kind === "perspicax" && person.subject.iss === IDENTITY.issuer ? person.subject.sub : null;
      },
      subjectToken: (principalId) => perspicaxAccessToken(principalId),
      runs: async (subjectToken) => {
        const base = perspicaxBase();
        return base ? perspicaxAgentsClient.runs(perspicaxAgentsAccess(base, subjectToken), { mine: true }) : [];
      },
      // #2384: a personal run takes the person's first working account
      signedIn: (principalId, driver) => engineLogins!.signedInAny(principalId, driver),
      vaultKey: (principalId, provider) => {
        const person = principals.byId(principalId);
        return Boolean(person?.subject && liveDeps.perspicaxDirectory?.providerKeys(person.subject.sub).includes(provider));
      },
      read: (principalId, engine) => readSubscriptionAccess(engine, engineLogins!.loginDir(principalId, ENGINE_DRIVER[engine], "primary", engineLogins!.preferredAccount(principalId, ENGINE_DRIVER[engine]))),
      renew: async (principalId, engine) => {
        const cli = subscriptionCli(engine);
        if (!cli) return;
        const account = engineLogins!.preferredAccount(principalId, ENGINE_DRIVER[engine]);
        const loginDir = engineLogins!.loginDir(principalId, ENGINE_DRIVER[engine], "primary", account);
        // #1768: Claude shares one rotating refresh token across every process
        // of this person. Renew through the same single flight bot turns use.
        if (engine === "claude-code") {
          await ensureClaudeSubscriptionFresh({
            loginDir,
            cli: cli.cli,
            environment: cli.environment,
            force: true,
            onRenewed: () => {
              engineLogins?.clearExpired(principalId, "claudeAgent", "primary", account);
              (0, liveDeps.resumeEngineReconnectForPerson)(principalId, "Claude");
            }
          });
          return;
        }
        await renewWithCli({ engine, cli: cli.cli, environment: cli.environment, loginDir });
      },
      deposit: async (subjectToken, runId, body) => liveDeps.perspicaxDirectory
        ? liveDeps.perspicaxDirectory.depositSubscriptionToken(subjectToken, runId, body)
        : { ok: false, error: "link" },
      log: (line) => console.log(line)
    })
    : null;
  return subscriptionDepositor;
}

export function buildSignInRecheck({
  engineLogins, createSignInRecheck, subscriptionCli, ENGINE_DRIVER, ensureClaudeSubscriptionFresh, renewWithCli,
  reportBackgroundError, readSubscriptionAccess, LOGIN_ENGINE_LABEL, signInCards,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // start (a server update) heals everyone already marked.
  const signInRecheck = engineLogins
    ? createSignInRecheck({
      renew: async (principalId, driver, instanceId) => {
        // #4192: a Grok sign-in renews through the person's own CLI
        if (driver === "grokAgent") return instanceId ? engineLogins.renewGrokAccount(principalId, instanceId) : false;
        const engine: RunEngine | null = driver === "claudeAgent" ? "claude-code" : driver === "codex" ? "codex" : null;
        const cli = engine ? subscriptionCli(engine) : null;
        if (!engine || !cli || !engineLogins) return false;
        // #2384: the refused account's own folder
        const loginDir = engineLogins.loginDir(principalId, ENGINE_DRIVER[engine], "primary", instanceId);
        if (engine === "claude-code") {
          return (await ensureClaudeSubscriptionFresh({ loginDir, cli: cli.cli, environment: cli.environment, force: true })).ok;
        }
        await renewWithCli({ engine, cli: cli.cli, environment: cli.environment, loginDir }).catch(reportBackgroundError);
        const access = await readSubscriptionAccess(engine, loginDir);
        return Boolean(access && (access.expiresAt === null || access.expiresAt > Date.now() + 60_000));
      },
      markExpired: (principalId, driver, slot, instanceId) => engineLogins.markExpired(principalId, driver, slot, instanceId),
      clearExpired: (principalId, driver, slot, instanceId) => engineLogins.clearExpired(principalId, driver, slot, instanceId),
      expired: (principalId, driver, slot, instanceId) => engineLogins.expired(principalId, driver, slot, instanceId),
      accounts: (principalId, driver) => engineLogins.accountInstances(principalId, driver),
      onRestored: (principalId, driver, instanceId) => {
        (0, liveDeps.resumeEngineReconnectForPerson)(principalId, LOGIN_ENGINE_LABEL[driver as LoginDriver] ?? driver);
        // #3551: the sign-in works again: its open cards close on every bot
        signInCards.signedIn(principalId, instanceId ? { instanceId } : { driverKind: driver });
      }
    })
    : null;
  return signInRecheck;
}

export function buildBotActivityDeps({
  store, channelFilterViewerId, botThreadReadable, routineSeenBy, activityChildren, personDisplayName,
  principals, IDENTITY, routineRunAccessCard, inGitRepository, repositoryInfo, launchedAgentsForBot, threadBusy,
  queuedThreadPosition,
}: Record<string, any>, liveDeps: Record<string, any>) {
  // work it handed other bots and its routine runs, as the viewer may read them.
  const botActivityDeps: BotActivityRouteDeps = {
    bot: (id) => store.bot(id),
    tasks: (botId) => store.tasks(botId),
    viewerId: (auth) => channelFilterViewerId(auth),
    threadReadable: (botId, threadId, viewerId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && botThreadReadable(bot!, threadId, viewerId, "thread.read");
    },
    threadWritable: (botId, threadId, viewerId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && botThreadReadable(bot!, threadId, viewerId, "thread.post");
    },
    runs: (botId) => (liveDeps.routines?.listRunsForBot(botId) ?? []).filter((run) => run.target !== "room-goal"),
    runSeen: (run, viewerId) => !viewerId || routineSeenBy(run, viewerId),
    messages: (threadId, limit) => {
      const page = store.messagesTail(threadId, limit);
      return { messages: page.messages, hasMore: page.hasMore };
    },
    children: (botId, threadId) => activityChildren(botId, threadId),
    personName: (principalId) => personDisplayName(principals.byId(principalId)) || "",
    organization: () => IDENTITY.kind === "perspicax",
    runAccessCard: (run, viewerId) => routineRunAccessCard(run, viewerId),
    inRepository: (cwd) => inGitRepository(cwd),
    repository: (cwd) => repositoryInfo(cwd),
    cloudAgents: liveDeps.cloudAgentManager,
    launchedAgents: (botId, viewerId) => launchedAgentsForBot({
      launcherBotId: botId,
      bots: () => store.bots,
      tasks: (peerId) => store.tasks(peerId),
      messages: (threadId, limit) => store.messagesTail(threadId, limit).messages,
      threadReadable: (peerId, threadId, who) => {
        const peer = store.bot(peerId);
        return Boolean(peer) && botThreadReadable(peer!, threadId, who, "thread.read");
      },
      threadBusy: (peerId, threadId) => threadBusy(peerId, threadId),
      queued: (threadId) => {
        const owner = store.botByThread(threadId);
        return owner ? queuedThreadPosition(owner.id, threadId) !== null : false;
      },
      inRepository: (cwd) => inGitRepository(cwd),
      repository: (cwd) => repositoryInfo(cwd)
    }, viewerId)
  };
  return botActivityDeps;
}

export function buildTeamBoardDeps({
  actorPrincipalId, channelFilterViewerId, teamBoardBots, sectionChannels, orgVisibleSections, orgSectionNames,
  store, sectionKey, teamBoardActivity, TEAM_BOARD_ENTRIES_PER_BOT, TEAM_BOARD_WORK_WINDOW_MS,
  teamBoardWaitingCard, coordinator, teamBoardGithub,
}: Record<string, any>) {
  const teamBoardDeps = {
    person: (auth: RequestAuth) => actorPrincipalId(auth) || undefined,
    viewerId: (auth: RequestAuth) => channelFilterViewerId(auth),
    teams: (auth: RequestAuth) => {
      const person = actorPrincipalId(auth);
      const bots = teamBoardBots(auth);
      const names = sectionChannels ? orgVisibleSections(orgSectionNames(), person || undefined) : store.sections;
      return (names as string[]).map((name) => ({
        sectionId: (sectionChannels && person ? sectionChannels.byNameForOwner(name, person)?.id : undefined) ?? name,
        name,
        bots: bots.filter((bot) => sectionKey(bot.section) === sectionKey(name)).map((bot) => ({ id: bot.id, name: bot.name })),
      })).filter((team) => team.bots.length > 0);
    },
    bots: (auth: RequestAuth) => teamBoardBots(auth).map((bot) => ({ id: bot.id, name: bot.name, ...(bot.managedSections ? { managedSections: bot.managedSections } : {}) })),
    entries: (board: { id: string }, viewerId: string | undefined) => {
      const bot = store.bot(board.id);
      if (!bot) return [];
      return teamBoardActivity.list(bot, viewerId, TEAM_BOARD_ENTRIES_PER_BOT, TEAM_BOARD_WORK_WINDOW_MS, { archived: true })
        .filter((item) => item.code)
        .map((item) => {
          const failure = (item.status === "failed" || item.status === "blocked") && item.threadId ? teamBoardActivity.failureCause(item.threadId) : undefined;
          // the card a waiting conversation waits on, only when this reader may read it (threadId)
          const waitingOn = item.status === "waiting" && item.threadId ? teamBoardWaitingCard(item.threadId) : undefined;
          return { botId: bot.id, item, ...(failure ? { failure } : {}), ...(waitingOn ? { waitingOn } : {}) };
        });
    },
    queued: () => coordinator.liveEdges().filter((edge) => edge.state === "queued").map((edge) => edge.threadId),
    github: teamBoardGithub
  };
  return teamBoardDeps;
}

export function buildTeamWorkReader({
  createTeamWorkReader, coordinator, store, botThreadReadable, teamWorkActivity, inGitRepository, watchdog,
  canReachPeer,
}: Record<string, any>) {
  const teamWorkReader = createTeamWorkReader({
    handedOutBy: (botId, since) => coordinator.handedOutBy(botId, since),
    thread: (botId, threadId) => store.taskByThread(botId, threadId) ?? undefined,
    threadReadable: (botId, threadId, viewerId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && botThreadReadable(bot!, threadId, viewerId, "thread.read");
    },
    messages: (threadId, limit) => store.messagesTail(threadId, limit).messages,
    activity: (botId, threadId, viewerId) => {
      const bot = store.bot(botId);
      return bot ? teamWorkActivity.thread(bot, threadId, viewerId) : undefined;
    },
    failureCause: (threadId) => teamWorkActivity.failureCause(threadId),
    inRepository: (cwd) => inGitRepository(cwd),
    peek: (threadId) => watchdog.peek(threadId),
    openTurns: (botId) => watchdog.openTurns(botId),
    name: (orchestratorId, botId) => {
      const from = store.bot(orchestratorId);
      const target = store.bot(botId);
      if (!from || !target || !canReachPeer(from, target)) return undefined;
      return { name: target.name, ...(target.title?.trim() ? { title: target.title.trim() } : {}) };
    },
  });
  return teamWorkReader;
}

export function buildOrgState({ IDENTITY, soloServerRecord, cfg }: Record<string, any>) {
  const orgState: OrgState = {
    get org() {
      return IDENTITY.kind === "perspicax" ? null : soloServerRecord();
    },
    set org(_value) {
      // Read-only: a solo server's record is derived, never stored.
    },
    get invites() {
      if (!cfg.invites) cfg.invites = [];
      return cfg.invites;
    },
    get signIn() {
      if (!cfg.signIn) cfg.signIn = { admins: [], members: [] };
      if (!cfg.signIn.admins) cfg.signIn.admins = [];
      if (!cfg.signIn.members) cfg.signIn.members = [];
      return cfg.signIn as { admins: string[]; members: string[] };
    }
  };
  return orgState;
}

export function buildProviderAccounts({ ProviderAccounts, DATA_DIR, SOLO_PROVIDER_CONFIG, cfg, saveConfig, loadConfig }: Record<string, any>, liveDeps: Record<string, any>) {
  const providerAccounts = new ProviderAccounts({
    dataDir: DATA_DIR,
    get directory() { return liveDeps.perspicaxDirectory ?? undefined; },
    soloKeys: () => Object.fromEntries(Object.entries(SOLO_PROVIDER_CONFIG).flatMap(([provider, { section, field }]) => {
      const key = (cfg[section] as Record<string, unknown> | undefined)?.[field];
      return typeof key === "string" && key ? [[provider, key]] : [];
    })),
    saveSoloKey: (provider, value) => {
      const target = SOLO_PROVIDER_CONFIG[provider];
      if (!target) return false;
      saveConfig({ [target.section]: { [target.field]: value ?? "" } });
      Object.assign(cfg, loadConfig());
      return true;
    }
  });
  return providerAccounts;
}

export function buildOrgPersonConnectionDeps({
  IDENTITY, orgAdminCaller, callerCan, mayActOnPerson, principals, personGithubStatus, personConnections,
  stdioRelay, store, effectiveBotOwner, botPlugins, personOAuth, personGithub, githubConnect,
  syncGithubToSandbox, BotPluginError, orgAudit, orgAuditActor,
}: Record<string, any>) {
  // An organization admin lists and revokes one person's own connections.
  const orgPersonConnectionDeps: OrgPersonConnectionsDeps = {
    organization: IDENTITY.kind === "perspicax",
    isAdmin: (auth) => orgAdminCaller(auth) || callerCan(auth, "people.manage"),
    mayActOn: mayActOnPerson,
    person: (id) => {
      const found = principals.byId(id);
      return found ? { id: found.id } : null;
    },
    githubStatus: (id) => personGithubStatus(id),
    servers: (id) => personConnections.servers(id),
    lastUsed: (id, server) => stdioRelay.lastUsed(id, server),
    plugins: (id) => store.bots.flatMap((bot) => {
      if (effectiveBotOwner(bot) !== id) return [];
      const installed = botPlugins.listPlugins(bot.id);
      return installed.length ? [{ botId: bot.id, botName: bot.name, plugins: installed }] : [];
    }),
    stopMcp: (id, server) => stdioRelay.closePerson(id, server),
    removeMcp: async (id, name) => {
      if (!personConnections.remove(id, name)) return false;
      stdioRelay.closePerson(id, name);
      await personOAuth(id).forget(name).catch(() => undefined);
      return true;
    },
    disconnectGithub: async (id) => {
      const previous = personGithub(id);
      const status = githubConnect.status(id, previous);
      if (!previous && status.state !== "pending") return { removed: false };
      const login = previous?.login
        ?? (status.state === "connected" ? status.login : undefined)
        ?? (status.state === "error" ? status.login : undefined);
      githubConnect.disconnect(id);
      await syncGithubToSandbox(id, null, undefined, previous);
      return { removed: true, ...(login ? { login } : {}) };
    },
    removePlugin: async (id, botId, key) => {
      const bot = store.bot(botId);
      if (!bot || effectiveBotOwner(bot) !== id) return false;
      try {
        await botPlugins.uninstall(botId, key);
        return true;
      } catch (error) {
        if (error instanceof BotPluginError && error.code === "not_found") return false;
        throw error;
      }
    },
    audit: (auth, principalId, removed) => orgAudit({
      category: "people", action: "connections.revoke", target: { kind: "person", id: principalId },
      after: { removed }, actor: orgAuditActor(auth)
    })
  };
  return orgPersonConnectionDeps;
}

export function buildDeviceSettings({ createDeviceSettingsBroker, broadcast, DEVICE_SETTINGS_FRAME, sseClients, localPrincipalId }: Record<string, any>) {
  // changed by a bot through their open Sagax app (server/device-settings.ts)
  const deviceSettings = createDeviceSettingsBroker({
    notify: (person) => broadcast({ kind: DEVICE_SETTINGS_FRAME, audience: person }),
    openApps: (person) => {
      let count = 0;
      for (const client of sseClients) {
        if ((client.viewerId ?? localPrincipalId()) !== person) continue;
        // a person's own page or app, never a service loopback
        if (client.approvalUserId === undefined && client.viewerId === undefined && !client.identity) continue;
        count += 1;
      }
      return count;
    }
  });
  return deviceSettings;
}
