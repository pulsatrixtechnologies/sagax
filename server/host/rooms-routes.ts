// @ts-nocheck
import type { PerspicaxDeletion } from "../routes/account.ts";
import type { SandboxExecInput } from "../sandbox/sandboxd-core.ts";

export function registerAccountRoutes({ ROUTES, createAccountRoutes, IDENTITY, perspicaxDeletion, principals, ACCOUNT_REAUTH_PATH, deletePersonData }: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createAccountRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    // Perspicax erases the account first (POST /api/v1/pulsabot/people/me/erase
    // with the link token and the person's live sign-in access token); nothing
    // is deleted here unless it did.
    // 2026-10-18: with the access token of the sign-in the person just made
    // again for it (accountReauth, POST /api/me/reauth), never the session's
    // own token, which this server refreshes: Perspicax refuses a refreshed
    // one (`reauth_required`), so a server that only holds refresh tokens
    // erases nobody.
    perspicaxDeletion: (principalId, sessionId) => perspicaxDeletion({
      subjectOf: (id) => {
        const person = principals.byId(id.trim().toLowerCase());
        if (IDENTITY.kind !== "perspicax" || !liveDeps.perspicaxDirectory || !person?.subject || person.subject.iss !== IDENTITY.issuer) return null;
        return { id: person.id, sub: person.subject.sub };
      },
      reauth: liveDeps.accountReauth,
      erase: (token) => liveDeps.perspicaxDirectory ? liveDeps.perspicaxDirectory.eraseOwnAccount(token) : Promise.resolve({ ok: false, error: "link" }),
      revoke: (token, hint, why) => liveDeps.idpRevocations?.enqueue(token, hint, why),
      log: (line) => console.warn(line)
    })(principalId, sessionId) as Promise<PerspicaxDeletion>,
    reauthStart: ({ principalId, sessionId, client }) => {
      const person = principals.byId(principalId.trim().toLowerCase());
      if (IDENTITY.kind !== "perspicax" || !liveDeps.accountReauth || !person?.subject || person.subject.iss !== IDENTITY.issuer) return { error: "unavailable" };
      const opened = liveDeps.accountReauth.openTicket({ principalId: person.id, subject: { ...person.subject }, sessionId }, client);
      const url = `${IDENTITY.publicOrigin.replace(/\/+$/, "")}${ACCOUNT_REAUTH_PATH}?ticket=${encodeURIComponent(opened.ticket)}${client === "phone" ? "&client=phone" : ""}`;
      return { url, expiresAt: opened.expiresAt };
    },
    deletePersonData
  }));
}

export function registerCloudAgentRoutes({
  ROUTES, createCloudAgentRoutes, cloudAgentCredentials, cloudAgentProviders, store, listedBotVisible,
  channelFilterViewerId, cloudAgentPrincipal, cloudAgentRecordVisible,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createCloudAgentRoutes({
    manager: liveDeps.cloudAgentManager,
    credentials: cloudAgentCredentials,
    providerLabel: (id) => cloudAgentProviders.get(id)?.label ?? id,
    botVisible: (auth, botId) => {
      const bot = store.bot(botId);
      if (!bot) return false;
      return listedBotVisible(bot, channelFilterViewerId(auth));
    },
    principalId: (auth) => cloudAgentPrincipal(auth),
    botName: (botId) => store.bot(botId)?.name,
    recordVisible: (auth, record) => cloudAgentRecordVisible(record, channelFilterViewerId(auth))
  }));
}

export function registerInboxRoute({
  ROUTES, createInboxRoute, DATA_DIR, store, personSettings, IDENTITY, sharedMembership, inboxOwnsActivity,
  openCardsRecheck, waitingKeyedCards, signalGate, reachMePerson, routineNeedsWatch, inboxViewer, inboxPending,
  inboxHistory, inboxLostAccess, inboxJournal, inboxTestRule, inboxRequestSettled, managedTeamIds, principals,
  answerInboxCard,
  roomInbox, messageSender, groupVisible, channelFilterViewerId, projectMessages, viewerForApproval,
}: Record<string, any>) {
  /** "Tester cette règle": the draft among the person's rules (it replaces
   * the saved rule it edits), each past action read by the real matcher. */

  ROUTES.push(createInboxRoute({
    dataDir: DATA_DIR, store, personSettings,
    shared: () => IDENTITY.kind === "perspicax" || sharedMembership(),
    ownsActivity: inboxOwnsActivity,
    openCardsRecheck, waitingKeyedCards, signalGate, reachMePerson,
    recheckRoutineCards: () => routineNeedsWatch.pass(),
    viewer: inboxViewer, pending: inboxPending, history: inboxHistory,
    messages: (auth, viewer, open) => roomInbox({
      store, reader: viewer.principalId, senderId: messageSender(auth)?.id,
      visible: room => groupVisible(room, channelFilterViewerId(auth)),
      project: (threadId, lines) => projectMessages(threadId, lines, viewerForApproval(auth)),
    }, open),
    lostAccess: (_auth, viewer) => inboxLostAccess(viewer),
    journal: inboxJournal, testRule: inboxTestRule, settle: inboxRequestSettled,
    scopes: (_auth, viewer) => ({
      org: IDENTITY.kind === "perspicax",
      team: managedTeamIds(viewer.principalId).size > 0 || Boolean(principals.byId(viewer.principalId)?.teams?.length),
    }),
    answer: (auth, item, decision, rule) => answerInboxCard(auth, item.threadId, item.requestId, decision, rule),
  }));
}

export function registerCodeRoutes({
  ROUTES, createCodeRoutes, perspicaxAgentsClient, subscriptionDepositor, codeFixture, perspicaxBase,
  cloudAgentPrincipal, perspicaxAccessToken, perspicaxAgentsAccess, store, listedBotVisible,
  channelFilterViewerId, botThreadReadable,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createCodeRoutes({
    client: perspicaxAgentsClient,
    personal: () => subscriptionDepositor,
    manager: liveDeps.cloudAgentManager,
    fixture: codeFixture !== null,
    reachable: (auth) => {
      if (!perspicaxBase()) return { ok: false, reason: "solo" };
      return cloudAgentPrincipal(auth) ? { ok: true } : { ok: false, reason: "no_session" };
    },
    access: async (auth) => {
      const base = perspicaxBase();
      if (!base) return { ok: false, reason: "solo" };
      const principalId = cloudAgentPrincipal(auth);
      if (!principalId) return { ok: false, reason: "no_session" };
      const token = await perspicaxAccessToken(principalId);
      return token ? { ok: true, principalId, access: perspicaxAgentsAccess(base, token) } : { ok: false, reason: "no_session" };
    },
    consoleUrl: () => {
      const base = perspicaxBase();
      return base ? new URL("/console/agents", base).toString() : undefined;
    },
    botVisible: (auth, botId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && listedBotVisible(bot!, channelFilterViewerId(auth));
    },
    threadReadable: (auth, botId, threadId) => {
      const viewerId = channelFilterViewerId(auth);
      const bot = store.bot(botId);
      return Boolean(bot) && (!viewerId || botThreadReadable(bot!, threadId, viewerId, "thread.read"));
    }
  }));
}

export function registerBotTeamWorkRoutes({
  ROUTES, createBotTeamWorkRoutes, store, visibleTo, viewerFor, channelFilterViewerId, teamWorkReader,
  teamWorkClearSteps, coordinator,
}: Record<string, any>) {
  ROUTES.push(createBotTeamWorkRoutes({
    bot: (id, auth) => {
      const bot = store.bot(id);
      return bot && !bot.hidden && visibleTo(viewerFor(auth)).bot(bot.id) ? bot : null;
    },
    viewerId: (auth) => channelFilterViewerId(auth),
    read: (botId, viewerId, since) => teamWorkReader.read(botId, viewerId, since),
    // #4421: the person clears their own rows; the hand-overs they read carry the end
    clear: (botId, viewerId, since, clear) => {
      const ids = teamWorkClearSteps(teamWorkReader.read(botId, viewerId, since), clear);
      return ids.length ? coordinator.endWork(ids, { at: Date.now(), outcome: "cleared" }) : 0;
    },
  }));
}

export function registerBotCodeBranchRoutesGroup({
  ROUTES, createBotCodeBranchRoutes, store, channelFilterViewerId, botThreadReadable, repositoryInfo, IDENTITY,
  codeBranchCredentials, codeBranchArchive, branchRemoteDeps, userSandbox, sandboxBotFolders, inBotFolder,
  botFolderPath, desktopBridges, containerComputerStatus, localVmTargetForStatus, containerExec, remoteSessions,
  usablePersonGithub, appendAdminAction, DATA_DIR, orgAuditActor, decisionActorFor, createDevPullRoutes,
  connectorThread, createGroupMemoryRoutes, groupVisible, groupOwnerCaller, broadcast, publicGroupState,
  createPeopleDmRoutes, resolveOrgGrantee, principals, personDisplayName, peopleDmForViewer, groupReaderId,
  createPersonLibraryRoutes, personLibraryGroups, localPrincipalId, libraryThreadFiles, threadFilePins,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createBotCodeBranchRoutes({
    bot: (id) => store.bot(id),
    tasks: (botId) => store.tasks(botId),
    viewerId: (auth) => channelFilterViewerId(auth),
    threadWritable: (botId, threadId, viewerId) => {
      const bot = store.bot(botId);
      return Boolean(bot) && botThreadReadable(bot!, threadId, viewerId, "thread.post");
    },
    messages: (threadId, limit) => ({ messages: store.messagesTail(threadId, limit).messages }),
    repository: (cwd) => repositoryInfo(cwd),
    organization: () => IDENTITY.kind === "perspicax",
    credentials: codeBranchCredentials,
    archive: codeBranchArchive,
    // A branch the thread's git made on one of the bot's computers runs its
    // actions there, through the channel the bot's own commands used
    // (server/remote-support/branch-channels.ts): the viewer's own cloud
    // computer (in the bot's folder there), their own computer or its Local
    // VM through their desktop app, a solo server's Local VM, or this bot's
    // remote session (the same Tailcat transport as its remote_session
    // shell). Never another person's computer.
    remote: branchRemoteDeps({
      organization: IDENTITY.kind === "perspicax",
      ...(userSandbox ? {
        sandbox: {
          status: (principalId: string, botId: string) => userSandbox.status(principalId, botId),
          exec: (principalId: string, input: SandboxExecInput, botId: string) => {
            const known = sandboxBotFolders.known(botId);
            return userSandbox.exec(principalId, known ? inBotFolder(input, botFolderPath(known)) : input, botId);
          }
        }
      } : {}),
      desktop: {
        current: (principalId) => desktopBridges.current(principalId),
        // the desktop the panel's request named (its row says which)
        request: (principalId, operation, desktopId) => desktopBridges.request(principalId, operation, () => true, undefined, desktopId),
        // connected, and running a job: a panel command that ran out of time
        // there reads busy, not "not connected"
        state: (principalId, desktopId) => {
          const desktop = desktopBridges.status(principalId).find((entry) => entry.id === desktopId);
          return desktop ? { online: desktop.online, busy: desktop.busy } : null;
        }
      },
      hostVm: {
        running: async (botId, threadId) => (await containerComputerStatus(undefined, undefined, localVmTargetForStatus(botId, threadId), { probeDesktop: false })).container === "running",
        exec: (botId, threadId, command, timeoutSeconds) => containerExec(localVmTargetForStatus(botId, threadId), command, { timeoutSeconds })
      },
      remoteSessions: {
        principalFor: (botId, threadId) => remoteSessions.principalFor(botId, threadId),
        reachFor: (input) => remoteSessions.reachFor(input),
        list: (principalId, botId) => remoteSessions.list(principalId, botId),
        exec: (input) => remoteSessions.exec(input)
      }
    }),
    sandboxFolder: (botId) => {
      const known = sandboxBotFolders.known(botId);
      return known ? botFolderPath(known) : null;
    },
    // the viewer's own GitHub connection, for their cloud computer only
    githubToken: (viewerId) => (viewerId ? usablePersonGithub(viewerId)?.token : undefined),
    audit: (auth, action, target, after) => appendAdminAction(DATA_DIR, {
      category: "bot",
      action,
      target: { kind: "bot", id: target.botId, name: `${target.repo ? `${target.repo} ` : ""}${target.branch}`.slice(0, 200) },
      ...(after ? { after } : {}),
      actor: IDENTITY.kind === "perspicax" ? orgAuditActor(auth) : decisionActorFor(auth)
    })
  }));
  // A pull request the conversation already opened: counts from gh, and draft
  // or close through the same verbs and the same person's connection.
  ROUTES.push(createDevPullRoutes({
    viewerId: (auth) => channelFilterViewerId(auth),
    threadWritable: (botId, threadId, viewerId) => {
      const bot = store.bot(botId);
      return Boolean(bot && connectorThread(botId, threadId)) && botThreadReadable(bot!, threadId, viewerId, "thread.post");
    },
    messages: (threadId, limit) => ({ messages: store.messagesTail(threadId, limit).messages }),
    credentials: codeBranchCredentials,
    organization: () => IDENTITY.kind === "perspicax",
    audit: (auth, action, target) => appendAdminAction(DATA_DIR, {
      category: "bot",
      action,
      target: { kind: "bot", id: target.botId, name: `${target.repo ? `${target.repo} ` : ""}${target.branch}`.slice(0, 200) },
      actor: IDENTITY.kind === "perspicax" ? orgAuditActor(auth) : decisionActorFor(auth)
    })
  }));
  /** The access card a failed routine run left (refused for lack of
   * credentials, or paused), as this viewer may see it: on an organization
   * server only when they are in the card's audience (accessCardVisibleTo),
   * the provider words per accessCardForViewer. Read from the run's own
   * threads, between the run's creation and its end; nothing else of those
   * threads leaves (the bot's owner reads the card of a run that ran as
   * another person, never that person's thread). */
  /** The sub-agents a direct thread started: coordinate_bots work (room
   * handoffs whose parent is this thread) and legacy delegations in flight.
   * Reads only that parent's children through an indexed store join (never
   * coordinator.all() + zod over every assignment). */
  // A group's shared memory (server/routes/group-memory.ts): its people read
  // it, its owner edits it or switches it off.
  ROUTES.push(createGroupMemoryRoutes({
    group: (id) => store.group(id),
    // The same filter as GET /api/groups: a personal server's paired phone
    // (a session without a principal) sees the operator's rooms.
    canRead: (auth, group) => groupVisible(group as GroupRecord, channelFilterViewerId(auth)),
    isOwner: (auth, group) => groupOwnerCaller(auth, group as GroupRecord),
    setEnabled: (groupId, enabled) => {
      const group = store.patchGroup(groupId, { memoryEnabled: enabled ? undefined : false });
      if (group) broadcast({ kind: "group", group: publicGroupState(group) });
    }
  }));
  // Direct conversations between two people (server/people/people-dms.ts).
  ROUTES.push(createPeopleDmRoutes<GroupRecord>({
    organization: () => IDENTITY.kind === "perspicax",
    viewerId: (auth) => (auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() || undefined : undefined),
    person: (ref) => {
      const resolved = resolveOrgGrantee(ref);
      if (!resolved.ok) return { ok: false, code: "unknown_person" };
      const principal = principals.byId(resolved.id);
      const listed = principal?.subject ? liveDeps.perspicaxDirectory?.directory()?.people.find((entry) => entry.sub === principal.subject!.sub) : undefined;
      if (listed && (listed.kind === "service" || listed.type === "service")) return { ok: false, code: "service_account" };
      return { ok: true, id: resolved.id, name: personDisplayName(principal) || listed?.login || "" };
    },
    displayName: (principalId) => personDisplayName(principals.byId(principalId)) || "",
    groups: () => store.groups,
    create: ({ a, b, name }) => store.createGroup(name, [], false, undefined, { defaultResponder: { kind: "mentions" } }, [a, b], { peopleDm: true, createdBy: a }),
    // Opening the conversation answers its default thread, as before threads,
    // each person's own unread state and never the other's.
    project: (group, auth) => peopleDmForViewer({ ...publicGroupState(group), messages: store.messagesFor(group.threadId) }, auth ? groupReaderId(auth) : undefined)
  }));
  // A person's panel, Library tab (#2117), and the caller's own Library (lot 12):
  // a colleague sees shared rooms; the caller sees their bots and their rooms.
  ROUTES.push(createPersonLibraryRoutes({
    viewerId: (auth) => groupReaderId(auth),
    groups: () => personLibraryGroups(store.groups, store.bots, localPrincipalId()),
    visible: (group, viewerId) => groupVisible(group, viewerId),
    threadsOf: (group) => [group.threadId, ...store.groupTasks(group.id).map((task) => task.threadId)],
    files: async (threadId, auth) => {
      const files = await libraryThreadFiles(threadId, auth);
      const pinned = threadFilePins.ids(threadId);
      return files.map((file) => (pinned.has(file.id) ? { ...file, pinned: true } : file));
    }
  }));
}

export function registerModerationRoutesGroup({
  ROUTES, createModerationRoutes, moderationStore, moderationViewer, IDENTITY, orgAdminCaller, store,
  personDisplayName, principals, localPrincipalId, cfg, broadcast, moderationAdminAudience,
  createGroupFolderRoutes, peopleDmProjection, groupReaderId,
}: Record<string, any>) {
  ROUTES.push(createModerationRoutes({
    store: moderationStore,
    viewer: moderationViewer,
    isAdmin: (auth) => IDENTITY.kind === "perspicax"
      ? orgAdminCaller(auth)
      : auth.kind === "loopback" ? auth.trust !== "service" : auth.scopes.includes("admin"),
    message: (threadId, messageId) => {
      const group = store.groupByThread(threadId);
      const bot = group ? null : store.botByThread(threadId);
      if (!group && !bot) return null;
      const message = store.messagesFor(threadId).find((entry) => entry.id === messageId);
      if (!message) return null;
      let author: { id: string; name: string; kind: "person" | "bot" } | null = null;
      if (message.role === "user") {
        // A person's line names its sender; one without is the operator's.
        const senderId = message.sender?.id?.trim();
        author = senderId
          ? { id: senderId.toLowerCase(), name: message.sender?.name?.trim() || personDisplayName(principals.byId(senderId)) || "", kind: "person" }
          : { id: localPrincipalId().toLowerCase(), name: message.sender?.name?.trim() || cfg.profile?.name?.trim() || "", kind: "person" };
      } else if (message.from?.botId) {
        author = { id: message.from.botId, name: message.from.name, kind: "bot" };
      } else if (bot) {
        author = { id: bot.id, name: bot.name, kind: "bot" };
      }
      return {
        author,
        text: typeof message.text === "string" ? message.text : "",
        ...(group ? { group: { id: group.id, name: group.name, peopleDm: group.peopleDm === true } } : {})
      };
    },
    notifyAdmins: (report) => {
      const where = report.peopleDm ? "a direct conversation" : report.groupName ? report.groupName : "a conversation";
      broadcast({
        kind: "notify",
        notification: {
          kind: "report",
          botId: "",
          botName: "",
          threadId: "",
          title: "Message reported",
          body: `${report.reporterName || "Someone"} reported a message from ${report.reportedName || "someone"} in ${where}.`,
          audience: moderationAdminAudience()
        }
      });
    }
  }));
  // The folders of a person conversation's threads (server/routes/group-folders.ts).
  ROUTES.push(createGroupFolderRoutes({
    group: (groupId) => store.group(groupId),
    folder: (groupId, projectId) => store.groupProject(groupId, projectId),
    create: (groupId, name, emoji) => store.createGroupProject(groupId, name, emoji),
    patch: (groupId, projectId, patch) => store.patchGroupProject(groupId, projectId, patch),
    reorder: (groupId, projectIds) => store.reorderGroupProjects(groupId, projectIds),
    remove: (groupId, projectId) => store.deleteGroupProject(groupId, projectId) !== null,
    project: (groupId, auth) => {
      const group = store.group(groupId);
      return group ? peopleDmProjection(group, groupReaderId(auth), true) : null;
    }
  }));
}

export function registerNudgeRoutes({
  ROUTES, createNudgeRoutes, IDENTITY, resolveOrgGrantee, principals, personDisplayName, store, groupPostAllowed,
  roomSectionAccess, nudges, broadcast, recordNudgeLine, findPeopleDm, peopleDmThreadUnreadPatch,
}: Record<string, any>, liveDeps: Record<string, any>) {
  ROUTES.push(createNudgeRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    viewerId: (auth) => (auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() || undefined : undefined),
    person: (ref) => {
      const resolved = resolveOrgGrantee(ref);
      if (!resolved.ok) return { ok: false, code: "unknown_person" };
      const principal = principals.byId(resolved.id);
      const listed = principal?.subject ? liveDeps.perspicaxDirectory?.directory()?.people.find((entry) => entry.sub === principal.subject!.sub) : undefined;
      if (listed && (listed.kind === "service" || listed.type === "service")) return { ok: false, code: "service_account" };
      return { ok: true, id: resolved.id, name: personDisplayName(principal) || listed?.login || "" };
    },
    group: (groupId, senderId) => {
      const group = store.group(groupId);
      if (!group) return { ok: false, code: "unknown_group" };
      if (group.peopleDm || group.dm) return { ok: false, code: "not_a_room" };
      if (!groupPostAllowed(group, senderId)) return { ok: false, code: "forbidden" };
      const section = roomSectionAccess(group);
      return {
        ok: true,
        room: {
          id: group.id,
          name: group.name,
          humanIds: group.humanIds ?? [],
          section: section ? { ownerPrincipalId: section.ownerPrincipalId, members: section.members } : null
        }
      };
    },
    people: () => {
      const serviceSubs = new Set<string>();
      for (const entry of liveDeps.perspicaxDirectory?.directory()?.people ?? []) {
        if (entry.kind === "service" || entry.type === "service") serviceSubs.add(entry.sub);
      }
      return principals.list().map((principal) => ({
        id: principal.id,
        teams: principal.teams ?? [],
        service: Boolean(principal.subject && serviceSubs.has(principal.subject.sub)),
        disabled: principal.disabledAt != null || Boolean(principal.mergedInto)
      }));
    },
    displayName: (principalId) => personDisplayName(principals.byId(principalId)) || "",
    now: () => Date.now(),
    cooldown: nudges,
    deliver: (frame) => broadcast({ kind: "nudge", ...frame }),
    // The sender's own windows shake and ring too (a kind older apps ignore).
    echo: (frame) => broadcast({ kind: "nudge.sent", ...frame }),
    record: (line) => recordNudgeLine({
      find: (a, b) => {
        const group = findPeopleDm(store.groups, a, b);
        return group ? { id: group.id, threadId: group.threadId } : undefined;
      },
      create: ({ a, b, name }) => {
        const group = store.createGroup(name, [], false, undefined, { defaultResponder: { kind: "mentions" } }, [a, b], { peopleDm: true, createdBy: a });
        return { id: group.id, threadId: group.threadId };
      },
      findGroup: (groupId) => {
        const group = store.group(groupId);
        return group ? { id: group.id, threadId: group.threadId } : undefined;
      },
      append: (threadId, message) => { store.appendMessage(threadId, message); },
      markUnread: (groupId, personId, threadId) => {
        const group = store.group(groupId);
        store.patchGroup(groupId, group?.peopleDm && personId ? peopleDmThreadUnreadPatch(group, personId, true, threadId) : { unread: true });
      },
      hasThread: (groupId, threadId) => Boolean(store.groupTaskByThread(groupId, threadId))
    }, line)
  }));
}

export function registerPersonLabelRoutes({
  ROUTES, createPersonLabelRoutes, localPrincipalId, IDENTITY, orgAdminCaller, callerCan, principals,
  labeledPerson, broadcast, adminActivityRecording, personDisplayName, appendAdminAction, DATA_DIR,
  orgAuditActor, decisionActorFor,
}: Record<string, any>) {
  ROUTES.push(createPersonLabelRoutes({
    caller: (auth) => {
      const principalId = auth.kind === "session" ? auth.session.principalId?.trim().toLowerCase() || null
        : auth.kind === "loopback" && auth.trust !== "service" ? localPrincipalId() : null;
      // 2026-10-09: people.labelAnyone lets a person change anyone's label.
      const admin = IDENTITY.kind === "perspicax" ? orgAdminCaller(auth) || callerCan(auth, "people.labelAnyone")
        : auth.kind === "loopback" ? auth.trust !== "service" : auth.scopes.includes("admin");
      const person = IDENTITY.kind === "perspicax" && principalId ? principals.byId(principalId) : null;
      return { principalId, admin, managedTeamIds: (person?.teams ?? []).filter((team) => team.manager).map((team) => team.id) };
    },
    person: (principalId) => {
      const principal = principals.byId(principalId);
      return principal && labeledPerson(principal) ? { id: principal.id, ...(principal.label ? { label: principal.label } : {}), teams: principal.teams ?? [] } : null;
    },
    labels: () => Object.fromEntries(principals.list().filter((principal) => labeledPerson(principal) && principal.label).map((principal) => [principal.id, principal.label!])),
    save: (principalId, label) => principals.setLabel(principalId, label) !== null,
    changed: ({ principalId, before, after, right, auth }) => {
      broadcast({ kind: "person.label", principalId, label: after });
      // A change made for someone else (an admin, a team manager) is an
      // admin action; a person's own label is not.
      if (right === "self" || !(IDENTITY.kind === "perspicax" || adminActivityRecording())) return;
      const name = personDisplayName(principals.byId(principalId));
      appendAdminAction(DATA_DIR, {
        category: "people",
        action: "people.label",
        target: { kind: "person", id: principalId, ...(name ? { name } : {}) },
        changed: ["label"],
        before: { label: before },
        after: { label: after, by: right },
        actor: IDENTITY.kind === "perspicax" ? orgAuditActor(auth) : decisionActorFor(auth)
      });
    }
  }));
}
