// @ts-nocheck
import type { BackgroundRelayDeps } from "../turns/background-relay.ts";

export function buildOriginApprovals({
  createOriginApprovals, store, humanApprovalRoot, coordinator, workOrigin, botForApproval, backgroundCardHome,
  earlierThreadCardHome, relayViaOf, backgroundRelayAllowed, privateThreads, groupVisible, botThreadReadable,
  privateThreadOwner, effectiveBotOwner, withdrawApprovalNotice,
}: Record<string, any>, liveDeps: Record<string, any>) {
  const originApprovals = createOriginApprovals({
    store,
    rootFor: (threadId, message) => humanApprovalRoot(coordinator, threadId, root => Boolean(root.request
      && workOrigin(store.messagesFor(root.threadId).find(row => row.id === root.request)).kind === "user"), botForApproval(threadId, message)?.id)
      ?? backgroundCardHome(threadId, message)
      ?? earlierThreadCardHome(liveDeps.backgroundRelayDeps, botForApproval(threadId, message), threadId, message.card),
    via: (threadId, message) => {
      const bot = botForApproval(threadId, message);
      return bot ? relayViaOf(bot.id, threadId) : undefined;
    },
    mayRelay: (source, destination, message) => {
      const sourceBot = botForApproval(source, message);
      const sourceRoom = store.groupByThread(source);
      if (!sourceBot || sourceBot.hidden || (!sourceRoom && !store.taskByThread(sourceBot.id, source))) return false;
      // #2915: a background thread's card is also its own person's (a member's
      // MCP conversation on a shared bot), not only its answerer's; the same
      // person reads the source and owns the destination
      return backgroundRelayAllowed(liveDeps.backgroundRelayDeps, sourceBot, source, message.card, {
        readsSource: (person) => sourceRoom ? !privateThreads() || groupVisible(sourceRoom, person) : botThreadReadable(sourceBot, source, person),
        ownsDestination: (person) => {
          const room = store.groupByThread(destination);
          if (room) return (!privateThreads() || groupVisible(room, person))
            && (room.dm ? room.threadId === destination : Boolean(store.groupTaskByThread(room.id, destination)));
          const destinationBot = store.botByThread(destination);
          if (!destinationBot || destinationBot.hidden) return false;
          const destinationTask = store.taskByThread(destinationBot.id, destination);
          if (!destinationTask || destinationTask.archivedAt) return false;
          return privateThreadOwner(destinationTask, effectiveBotOwner(destinationBot)) === person
            && botThreadReadable(destinationBot, destination, person);
        },
      });
    },
    speaker: (threadId, message) => {
      const bot = botForApproval(threadId, message);
      return bot ? { botId: bot.id, name: bot.name, color: bot.color } : undefined;
    },
    withdraw: (threadId, requestId) => withdrawApprovalNotice(threadId, requestId)
  });
  return originApprovals;
}

export function buildBackgroundRelayDeps({ store, privateThreads, confidentialThreadsByDefault, attentionPerson, cardAnswererId, botThreadReadable }: Record<string, any>, liveDeps: Record<string, any>) {
  /** #2901 / #2915 (2026-11-08, « rien d'invisible »): why a background
   * thread is out of the person's sight, and where its cards are answered
   * (server/turns/background-relay.ts). */
  const backgroundRelayDeps: BackgroundRelayDeps<BotRecord> = {
    inRoom: (threadId) => Boolean(store.groupByThread(threadId)),
    task: (botId, threadId) => store.taskByThread(botId, threadId) ?? undefined,
    run: (threadId) => liveDeps.routines?.runForThread(threadId),
    privateThreads: () => privateThreads(),
    confidentialByDefault: () => confidentialThreadsByDefault(),
    threadPerson: (bot, threadId) => attentionPerson(bot, threadId),
    answerer: (bot, threadId, card) => cardAnswererId(bot, threadId, card),
    readable: (bot, threadId, person) => botThreadReadable(bot, threadId, person),
    conversationFor: (bot, person) => (0, liveDeps.conversationThreadFor)(bot, person),
    conversationOrStart: (bot, person) => (0, liveDeps.conversationOrStart)(bot, person),
  };
  return backgroundRelayDeps;
}

export function buildGroupWithThread({ publicGroupState, messagePage, transcriptPage, store }: Record<string, any>, liveDeps: Record<string, any>) {
  /** A room with its open thread's newest page, for HTTP replies and a
   * member stream's first frame of it. */
  const groupWithThread = (group: GroupRecord, viewer?: ApprovalViewer) => {
    const state = publicGroupState(group);
    return {
      ...state,
      ...(viewer ? messagePage(group.threadId, liveDeps.DEFAULT_PAGE, null, viewer) : transcriptPage(group.threadId, liveDeps.DEFAULT_PAGE)),
      ...(group.dm ? {} : { tasks: state.tasks ?? store.groupTasks(group.id) })
    };
  };
  return groupWithThread;
}

export function buildAdminApprovalViews({
  createAdminApprovalViews, store, IDENTITY, adminApprovalEntries, openRequestCardRows, orgAdminPrincipals,
  primaryBotPlace, botForApproval, withdrawApprovalNotice, principals,
}: Record<string, any>) {
  /** #4451: each waiting organization approval as a card in every admin's
   * conversation with their Primary Bot (server/approvals/admin-approval-views.ts),
   * reconciled with the Settings > Organization list on each of its changes. */
  const adminApprovalViews = createAdminApprovalViews({
    store,
    enabled: () => IDENTITY.kind === "perspicax",
    sources: () => (adminApprovalEntries() as Array<{ message: Message; row: { threadId: string; botId: string; botName: string; ownerName?: string; requestedBy?: string } }>)
      .map(({ message, row }) => ({ threadId: row.threadId, message, botId: row.botId, botName: row.botName, personName: row.requestedBy ?? row.ownerName })),
    openRows: () => openRequestCardRows(),
    message: (threadId, messageId) => store.messagesFor(threadId).find((row) => row.id === messageId),
    admins: () => orgAdminPrincipals(),
    home: (principalId, start) => primaryBotPlace(principalId, start)?.threadId ?? null,
    speaker: (threadId, message) => {
      const bot = botForApproval(threadId, message);
      return bot ? { botId: bot.id, name: bot.name, color: bot.color } : undefined;
    },
    withdraw: (threadId, requestId) => withdrawApprovalNotice(threadId, requestId),
    // a role change, a person marked out or back in, an admin from their first sign-in
    onAdminsChanged: (listener) => {
      principals.onRoleChanged(() => listener());
      principals.onDisabledChanged(() => listener());
      principals.onAdded((person) => { if (person.orgRole === "admin") listener(); });
    },
  });
  return adminApprovalViews;
}

export function buildDesktopViewer({
  createDesktopViewer, isVoiceSocketPath, isTerminalSessionWsPath, isRemoteControlPath, isPageSessionPath,
  SANDBOX_VIEWER_TARGET, IDENTITY, userSandbox, sandboxDesktopTarget, sandboxControlHolds, store,
  actorPrincipalId, effectiveBotOwner, callerCan, vps, SHARED_LOCAL_VM_TARGET, perBotLocalVmTarget,
  localVmMaxInstances, cfg, poolLocalVmTarget, viewerTargetId, localDesktopTarget, perBotLocalVmScreenAllows,
  localVmMode, callerOwnsBot, containerComputerStatus, localVmIdleFor, sessions, localVmTargetForStatus,
  botComputerControlKey, computerControl,
}: Record<string, any>) {
  // viewer manager before installing any revocation callbacks.
  const desktopViewer = createDesktopViewer({
    // voice mode's live call; in-chat terminal WebSocket (server/routes/terminal.ts)
    acceptsUpgrade: (path) =>
      isVoiceSocketPath(path)
      || isTerminalSessionWsPath(path)
      || isRemoteControlPath(path) || isPageSessionPath(path),
    target: (id, auth) => {
      if (id === SANDBOX_VIEWER_TARGET) {
        // The caller's own server environment desktop, never anyone else's.
        const principalId = auth.kind === "session" ? auth.session.principalId?.trim() : "";
        if (IDENTITY.kind !== "perspicax" || !userSandbox || !principalId) return;
        return sandboxDesktopTarget(userSandbox, principalId, (person) => sandboxControlHolds.hold(person));
      }
      if (id.startsWith("vps/")) {
        const botId = id.slice(4);
        if (store.bot(botId)?.cloudBackend !== "vps") return;
        // 2026-10-26: an admin, or the bot's own owner who may run its
        // computer (bots.computer): the VPS is that bot's. Anyone else, no.
        return { key: id, allows: (who: RequestAuth) => {
          if (who.scopes.includes("admin")) return true;
          const current = store.bot(botId);
          const actor = actorPrincipalId(who).trim().toLowerCase();
          return Boolean(current && actor && effectiveBotOwner(current).trim().toLowerCase() === actor && callerCan(who, "bots.computer"));
        }, resolve: async () => {
          const connection = vps.vpsDesktopConnection(botId);
          if (!connection) throw Object.assign(new Error("VPS viewer is not open"), { status: 409 });
          return connection;
        } };
      }
      const targets = [SHARED_LOCAL_VM_TARGET, ...store.bots.map(bot => perBotLocalVmTarget(bot.id)), ...Array.from({ length: localVmMaxInstances(cfg) }, (_, seat) => poolLocalVmTarget(seat))];
      const target = targets.find(target => viewerTargetId(target) === id);
      return target && localDesktopTarget(target, {
        allows: perBotLocalVmScreenAllows(target, () => localVmMode(cfg), store.bots, callerOwnsBot),
        status: target => containerComputerStatus(undefined, undefined, target, { probeDesktop: false }),
        touch: target => localVmIdleFor(target).touch()
      });
    },
    live: auth => auth.kind === "loopback" || sessions.isLive(auth.session.id),
    // A phone paired with this server directly drives a bot's Local VM through
    // this proxy under its control lease (see the local-computer join route).
    // The lease must hold the bot's computer, and that computer must be the
    // desktop being viewed: a lease on one bot opens no other bot's VM.
    lease: (id, botId, controlLeaseId, threadId) => {
      const bot = store.bot(botId);
      if (!bot || (id.startsWith("vps/") ? id !== `vps/${bot.id}` || bot.cloudBackend !== "vps" : viewerTargetId(localVmTargetForStatus(bot.id, threadId)) !== id)) return;
      const key = id.startsWith("vps/") ? bot.id : botComputerControlKey(bot);
      const holds = () => computerControl.ownsLease(key, controlLeaseId);
      return holds() ? holds : undefined;
    }
  });
  return desktopViewer;
}
