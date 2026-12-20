// @ts-nocheck
// #1388 wave 4 step 3: startTurn computer mount half (host/VPS/Boat/browser/agents).
// Never imports server/index.ts.
import { customMcpServers } from "../config.ts";
import { appsTheBotMayUse, taggedAllowedApps } from "../../shared/app-mentions.ts";
import type { StartTurnHost } from "./start-turn-types.ts";
import type { TurnState } from "./start-turn-state.ts";
import { turnTeamPrompts } from "./turn-team-prompt.ts";

export function createComputerMountStartTurn(host: StartTurnHost) {
  const {
    CREDENTIAL_PROMPT,
    DirectTurnSetupCancelled,
    HOST_COMPUTER_RESOURCE,
    LEARN_PROMPT,
    ROUTINE_PROMPT,
    SESSION_SEARCH_SYSTEM_PROMPT,
    THREADS_PROMPT,
    WIDGET_APPROVAL_PROMPT,
    WIDGET_PROMPT,
    agentsIntegration,
    asPlaceFailure,
    attachTeamBoat,
    autoVmClaims,
    bindTurnComputer,
    boat,
    boatNotConfigured,
    botCreationOffered,
    botProfilePrompt,
    canWorkOnCloud,
    cfg,
    checkpoints,
    chiefOfStaffSystemPrompt,
    cloudEngine,
    computerPlaceRefusal,
    computerSelectionTurns,
    recordTurnPlace,
    controlIntegration,
    dataIntegration,
    directRequestOwners,
    directTurnClaimIsCurrent,
    engineHasNativeWebSearch,
    forgetTurnCheckpoint,
    gatedLocalComputer,
    hooksEnabled,
    hooksIntegration,
    managedPolicy,
    markDirectTurnDispatching,
    mentionedBots,
    mountBotBoat,
    mountBotVps,
    mountHostComputer,
    namedTeammates,
    ownerBotsReadOnly,
    peerRosterSystemPrompt,
    pendingCancelledProviderHandshakes,
    prewarmNamedTeammates,
    reachablePeers,
    readCuaConnection,
    runLifecycleEvent,
    sameOwnerRosterMember,
    savedSteps,
    shouldMountLocalComputer,
    store,
    turnCheckpoints,
    turnTrace,
    vps,
    vpsThreadEnded,
    vpsThreadStarted,
    withholdHostToolsFor,
  } = host;

  return async function(state: TurnState): Promise<void> {
    // An explicit place that cannot be attached fails the turn with its
    // cause and the next action; it never quietly moves the work elsewhere.
    try {
      if (state.wants === "vm") {
        if (await state.attachLocalVm(true)) state.computerKind = "vm";
      } else if (state.wants === "local") {
        state.integrations.localComputer = await mountHostComputer(
          state.resourceOwner, state.bot.id, state.mountsLocalComputer, state.surfaceLazyClaimRejection("this computer"),
          savedSteps.journals(directRequestOwners.get(state.threadId)),
        );
        state.computerKind = "local";
      }

      // A VPS is a local-agent computer mount, never a remote agent runner.
      // Explicit Cloud may prepare/start it. Auto remains read-only unless
      // the person explicitly opted this bot into remote lifecycle actions.
      // On Auto an engine that cannot use a computer simply skips it.
      if ((state.wants === "cloud" || (state.wants === undefined && managedPolicy.computerAllowed("vps"))) && state.cloudBackend === "vps" &&
          canWorkOnCloud(cloudEngine(state.instance))) {
        // The VPS "computer" is the desktop inside this bot's managed
        // container, and only screen work needs that desktop to itself.
        // So the lease is claimed on the first computer call, through the
        // computer-control gate (the Local VM's seam, #1361), never at
        // mount: a bot's turns that never touch the computer tools run
        // side by side, and its 3-hourly routine no longer queues behind
        // — or fails after 30 minutes behind — its own long-running task.
        // Container lifecycle (provision, start) is serialized by the
        // runner's per-container lock, not by this turn.
        vpsThreadStarted(state.bot.id, state.threadId);
        const mounted = await mountBotVps(state.bot, state.resourceOwner, {
          start: vps.vpsStartsForTurn({ wants: state.wants, autoStartVps: state.bot.autoStartVps, automationSource: state.opts?.automationSource }),
          // The claim restarts the poller with the capture, the way the
          // Local VM's lazy claim does.
          onClaimed: (vpsCapture: any) => {
            state.adoptClaimedCapture(vpsCapture);
          },
          onRejected: state.surfaceLazyClaimRejection("the VPS computer")
        }).catch((error: unknown) => {
          // Explicit Cloud is strict. On Auto a start the person allowed
          // that could not finish is one more reason the VPS is
          // unavailable, read below like any other.
          if (state.wants === "cloud") throw error;
          return { problem: error instanceof Error ? error.message : String(error), reachable: undefined };
        });
        if ("integration" in mounted) {
          state.integrations.localComputer = mounted.integration;
          state.computerKind = "vps";
        } else {
          vpsThreadEnded(state.bot.id, state.threadId);
          if (state.wants === "cloud") {
            throw new Error(mounted.problem ?? "the VPS computer could not be created or reached");
          }
          state.autoVpsProblem = mounted.problem ?? "the VPS computer could not be reached";
          state.autoVpsReachable = mounted.reachable;
        }
      }

      if (state.teamComputer) {
        const attached = await attachTeamBoat(state.teamComputer, state.bot.id, state.resourceOwner, canWorkOnCloud(cloudEngine(state.instance)));
        Object.assign(state.integrations, attached.mount);
        state.previewCapture = attached.capture;
        state.computerKind = "box";
      }
      // Cloud is strict when selected. A turn reaches the Boat only when
      // this conversation is on it (Works on, a pin, a cloud routine, or
      // select_computer): an Auto turn never reads the Boat account, so it
      // adds no Boat call, cannot be stopped by a Boat being deleted, and
      // never records a place nobody chose. Even then the Boat is created
      // or woken only by the bot's first computer call (mountBotBoat): a
      // chat that never touches the screen uses no plan hours.
      if (!state.teamComputer && state.cloudBackend === "box" && boat.boatConfigured(cfg) && state.wants === "cloud") {
        state.integrations.localComputer = mountBotBoat(state.bot, state.resourceOwner, {
          // The row a failed attach always wrote: the place's one line and
          // its one way on, read where the place came from (an
          // Auto-recorded pin is cleared, as dispatch clears it).
          source: state.placeSource,
          onClaimed: state.adoptClaimedCapture,
          onRejected: state.surfaceLazyClaimRejection("the cloud computer")
        });
        state.computerKind = "box";
      }
      if (state.wants === "cloud" && state.cloudBackend === "box" && !boat.boatConfigured(cfg)) {
        throw boatNotConfigured(state.bot, state.placeSource ?? "works-on");
      }
      if (state.wants === "cloud" && state.cloudBackend === "box" && state.computerKind !== "box") {
        throw new Error("the cloud computer could not be created or reached");
      }
    } catch (error) {
      // Auto, Off and a team's shared computer name no place; they fail as
      // they are.
      state.skipComputer(!state.namedPlace || !state.placeSource ? error : await asPlaceFailure(error, state.namedPlace, state.placeSource, state.bot, state.cloudBackend));
    }

    // Auto-only host fallback. Electron owns cua-driver/TCC attribution;
    // the harness only reads its already-running connection descriptor.
    // Auto reaches a Local VM this bot already has before it ever touches the
    // host's own desktop: on a headless server that VM is the only desktop
    // there is, and a person who prepared one meant it to be used.
    if (state.wants === undefined && !state.integrations.localComputer && !computerPlaceRefusal("localVm") && await state.attachLocalVm(false)) state.computerKind = "vm";
    // An unattended run on a bot with a VPS configured never lands on the
    // host's own desktop instead: a scheduled job clicking on someone's
    // laptop is worse than a scheduled job that fails and says why.
    const unattendedVps = state.cloudBackend === "vps" && Boolean(state.opts?.automationSource);
    if (
      !state.integrations.localComputer &&
      state.wants === undefined &&
      !unattendedVps &&
      !computerPlaceRefusal("thisComputer") &&
      shouldMountLocalComputer({
        requested: undefined,
        hostPlatform: process.platform,
        providerSupportsLocal: state.mountsLocalComputer
      })
    ) {
      const cua = readCuaConnection();
      if (cua) {
        // Lazy host claim (issue #1650): the gated integration mounts
        // now, but the exclusive computer:host seat is taken only by the
        // first screen tools/call, through the computer-control gate —
        // the same seam as the Local VM (#1361) and the VPS. An Auto
        // turn that never touches the screen holds no desktop seat and
        // records no pin; a claim that finds the seat held waits behind
        // the holder like every other seat instead of failing on the
        // spot.
        autoVmClaims.set(state.threadId, {
          owner: state.resourceOwner,
          lazy: true,
          label: "this computer",
          onRejected: state.surfaceLazyClaimRejection("this computer"),
          claim: async () => {
            await bindTurnComputer(state.resourceOwner, HOST_COMPUTER_RESOURCE, true);
            recordTurnPlace(state.bot.id, state.threadId, "local");
          }
        });
        state.integrations.localComputer = gatedLocalComputer(
          cua, controlIntegration(state.bot.id, state.threadId, state.dispatchClaimId, "this computer"),
          savedSteps.journals(directRequestOwners.get(state.threadId)),
        );
        state.computerKind = "local";
      }
    }
    // Auto found this bot's VPS unavailable and no other computer took its
    // place. A scheduled run fails and says why: its work is the screen,
    // and nobody is there to read a reply. Every other turn runs — a
    // Chief's assignment or a card's resume that never touches the screen
    // must not fail on a VPS it never uses — and its model is told the
    // true reason and the one way on, so work that does need the screen
    // says so instead of claiming it. A turn with select_computer can
    // start the VPS itself.
    state.vpsUnavailableNote = "";
    if (
      state.wants === undefined &&
      state.cloudBackend === "vps" &&
      !state.integrations.localComputer &&
      state.autoVpsProblem &&
      !computerSelectionTurns.has(state.threadId)
    ) {
      const hint = vps.vpsUnavailableHint({ automationSource: state.opts?.automationSource, autoStartVps: state.bot.autoStartVps, reachable: state.autoVpsReachable });
      if (state.opts?.automationSource) state.skipComputer(new Error(`${state.autoVpsProblem}. ${hint}`));
      else state.vpsUnavailableNote = ` This bot's VPS computer is unavailable this turn (${state.autoVpsProblem}), so no computer is mounted. Work that needs no screen can go ahead. If the request needs the VPS desktop, do not claim to have used it: say it is unavailable${hint ? ` and what the person can do: ${hint}` : "."}`;
    }
    // Agent control tools include peer comms and the secure credential
    // request card. A comms-invoked turn (depth ≥ cap) gets none — hard recursion
    // stop, so the user's tokens can't be burned by a bot-to-bot loop.
    // Only drivers that mount the tools get the integration (and, via the
    // integrations.agents gate below, the prompt hint) — a bot on a driver
    // without it must not be told about tools it cannot call. Any bot can
    // still be the TARGET of ask_bot regardless of its driver.
    // One reachability rule for the roster, list_bots and @mention
    // resolution: a bot is never told about — or nudged toward — a peer
    // that ask_bot and delegate_bot would then refuse.
    state.sectionPeers = reachablePeers(store.bots, state.bot);
    if (state.agentsMounted) {
      // Only a direct human request can create separate self-owned jobs.
      // Coordinated children and self-opened jobs stay inside their scope;
      // a later real user message on the same task is a fresh request.
      state.origin = state.opts?.cardContinuation
        ? store.activePath(state.threadId).findLast((message: any) => message.role === "user" && message.kind === "text")
        : state.userMessage;
      const ownThreadCreation = state.boundedCoordination && !state.coordinated && Boolean(state.origin && !state.origin.peerAsk);
      // #3431: the Proactive alerts section and propose_proactive, read
      // before the tools are listed (an owner's one-to-one turn only).
      // #4456: started at setup, beside the rest (start-turn-setup.ts)
      state.proactiveAskPrompt = await (state.proactiveAskPrepared ?? host.proactiveAskForTurn(state.bot, state.threadId, state.commsDepth, { warm: Boolean(state.warmOnly) }));
      state.integrations.agents = agentsIntegration(state.bot.id, state.threadId, state.commsDepth, state.skillAuthoring, state.dispatchClaimId, state.opts?.coordination?.id, state.boundedCoordination, ownThreadCreation, state.worksInWorkspace,
        !engineHasNativeWebSearch(state.instance.driverKind, withholdHostToolsFor(state.instance), state.model),
        computerSelectionTurns.has(state.threadId) || (state.warmOnly && state.maySelectComputer));
    }
    if (state.instance.adapter.capabilities.hooks === true && hooksEnabled()) {
      state.integrations.hooks = hooksIntegration(state.bot.id, state.threadId, state.dispatchClaimId);
      // M-20261207-063: a warm has no prompt to submit and must not start a
      // computer (a hook whose place is the person's environment would).
      if (!state.warmOnly) void runLifecycleEvent(state.bot.id, state.threadId, "before_submit_prompt", {}).catch(() => {});
    }
    // @mentions in the user's message (the composer's tagging UI) become
    // an explicit coordination nudge. The agent still chooses the matching
    // peer tool, so the harness stays the single owner of turns/permissions.
    state.tagged = state.integrations.agents && !state.peerHop
      ? mentionedBots(
          state.providerText,
          state.sectionPeers,
        )
      : [];
    // [M-20261211-005] Prefer apps named in this bot's own chat. The mention
    // does not change state.bot.mcpServers or any grant.
    const appOnly = Array.isArray(state.bot?.mcpServers) ? state.bot.mcpServers : undefined;
    const connectedApps = Object.keys(customMcpServers(cfg, appOnly, state.bot?.id, { read: host.vaultKeyRead })).map((slug) => ({ slug, label: slug }));
    const takenAppNames = [
      ...(state.sectionPeers ?? []).map((peer: { name?: string }) => peer?.name).filter(Boolean),
      state.bot?.name,
    ];
    state.preferredApps = store.groupByThread(state.threadId)
      ? []
      : taggedAllowedApps(String(state.providerText ?? ""), appsTheBotMayUse(connectedApps, appOnly ?? null, takenAppNames)).map((app) => app.slug);
    // A person's request that names a teammate: its engine starts now, in
    // the work thread coordinate_bots would use, so the delegation does not
    // wait for a cold start (perf round 3).
    if (!state.warmOnly && state.integrations.agents && state.boundedCoordination && !state.commsDepth && !state.opts?.coordination && !store.groupByThread(state.threadId)) {
      prewarmNamedTeammates(state.bot, state.threadId, namedTeammates(state.providerText, state.sectionPeers, state.tagged));
    }
    // D-20261210-015: a teammate's turn one hop away gets the same team and
    // skill-authoring words as the person's turns (turn-team-prompt.ts)
    const team = turnTeamPrompts({
      agents: Boolean(state.integrations.agents), chief: Boolean(state.bot.chiefOfStaff), peers: state.sectionPeers.length,
      boundedCoordination: Boolean(state.boundedCoordination), peerHop: Boolean(state.peerHop), automation: state.opts?.automationSource !== undefined,
      skillAuthoring: Boolean(state.skillAuthoring), skillAuthoringOffered: Boolean(state.skillAuthoringOffered),
    }, {
      chief: (canDelegate, bounded) => chiefOfStaffSystemPrompt(state.bot.id, store.bots, canDelegate, bounded),
      // Ordinary bots could always CALL the peer tools; until now the one
      // generic sentence they got never named a teammate, so the first move
      // of any collaboration was a list_bots round trip the model mostly did
      // not think to make.
      roster: (bounded) => peerRosterSystemPrompt(state.sectionPeers, bounded, botCreationOffered(state.bot, ownerBotsReadOnly(state.bot)), sameOwnerRosterMember(state.bot)),
      learn: LEARN_PROMPT,
    });
    state.coordinationPrompt = team.coordination;
    state.credentialPrompt = state.integrations.agents ? CREDENTIAL_PROMPT + (state.boundedCoordination || state.peerHop ? "" : THREADS_PROMPT) + WIDGET_PROMPT + WIDGET_APPROVAL_PROMPT : "";
    state.routinePrompt = state.integrations.agents ? ROUTINE_PROMPT : "";
    state.profilePrompt = state.integrations.agents ? botProfilePrompt(state.bot) : "";
    state.recallPrompt = state.integrations.agents && state.bot.memoryEnabled !== false ? SESSION_SEARCH_SYSTEM_PROMPT : "";
    state.learnPrompt = team.learn;

    // Wait immediately before dispatch: resources are already claimed, but
    // the engine cannot edit the project until the snapshot has settled.
    // snapshot() absorbs failures, so checkpointing may delay but never fail
    // a turn.
    if (state.checkpointCwd) {
      // #3619: the parts of the turn's `place` wait ([turn-latency] queueBy)
      if (!state.warmOnly) turnTrace(state.threadId, "place-computer");
      // Pinned by this dispatch: a sibling thread's snapshot in the same
      // folder must not reclaim this turn's "before" state while it runs.
      const before = await checkpoints.snapshot(state.bot.id, state.checkpointCwd, `turn ${state.threadId.slice(0, 8)}`, undefined, { pin: state.dispatchClaimId });
      if (!state.warmOnly) turnTrace(state.threadId, "checkpoint-taken");
      if (!directTurnClaimIsCurrent(state.bot.id, state.dispatchClaimId, state.threadId)) {
        if (before) void checkpoints.release(state.bot.id, state.checkpointCwd, state.dispatchClaimId);
        throw new DirectTurnSetupCancelled("turn stopped during checkpoint");
      }
      forgetTurnCheckpoint(state.threadId);
      if (before) turnCheckpoints.set(state.threadId, { botId: state.bot.id, cwd: state.checkpointCwd, hash: before, pin: state.dispatchClaimId });
    }
    if (!directTurnClaimIsCurrent(state.bot.id, state.dispatchClaimId, state.threadId)) {
      throw new DirectTurnSetupCancelled("turn stopped before dispatch");
    }
    // Mint the browser bearer at the last possible moment. The desktop
    // registration is asynchronous, so validate this exact setup claim
    // again inside browserIntegration before the capability is published.
    state.liveBot = store.bot(state.bot.id);
    if (state.liveBot && state.instance.adapter.capabilities.dataMcp === true) {
      const data = dataIntegration(state.bot.id, { threadId: state.threadId, generation: state.dispatchClaimId });
      if (data) state.integrations.data = data;
    }
    await mountTurnBuiltinBrowser(state, host);
    // Auto remembers no place (2026-10-16): where this turn works, the
    // built-in browser or a computer it claims, is never written to the
    // conversation. The next message decides again; only the person's own
    // pin holds a place (honouredPin).
    // Where this turn works, for a request_sign_in it makes (signInPlace):
    // the built-in browser, else the computer it mounted.
    recordTurnPlace(state.bot.id, state.threadId, state.plan.computer === undefined && state.mountedComputer === "local" && state.integrations.browser
      ? "browser" : state.mountedComputer ?? (state.integrations.browser ? "browser" : null));
    const computerSelection = computerSelectionTurns.get(state.threadId);
    if (computerSelection) computerSelection.mounted = state.mountedComputer ?? (state.integrations.browser ? "browser" : undefined);
    // A cancelled adapter can be between accepting sendTurn and revealing
    // its provider turn id. Never overlap a replacement with that ambiguous
    // pre-id window: wait for the old handshake to settle or for its bounded
    // quarantine to expire, then revalidate this exact claim before launch.
    // An embedding endpoint the person runs reads this turn's recall query
    // (bounded, server/recall/semantic-recall.ts), before the claim below is
    // revalidated. #4456: started at setup, beside the rest; what is left of
    // it is awaited here. Without one nothing is awaited.
    if (state.semanticRecallPrepared) await state.semanticRecallPrepared;
    await pendingCancelledProviderHandshakes.waitForClear(state.threadId);
    if (!markDirectTurnDispatching(state.bot.id, state.dispatchClaimId, state.threadId)) {
      throw new DirectTurnSetupCancelled("turn stopped before dispatch");
    }
  };
}

// One place per turn. On Auto the computer branches may already have reached
// a computer; then the built-in browser stays unmounted and web work happens
// in that computer's own browser. Not on this computer, the person's own
// screen (2026-10-28): the built-in browser stays beside it, so a lookup
// never opens a window in front of them (HOST_SCREEN_RULE in server/surface.ts).
async function mountTurnBuiltinBrowser(state: TurnState, host: StartTurnHost): Promise<void> {
  state.mountedComputer = host.surfaceOfComputerKind(state.computerKind);
  if (state.computerKind === "local") host.hostScreenTurns.set(state.threadId, { botId: state.bot.id, generation: state.dispatchClaimId });
  else host.hostScreenTurns.delete(state.threadId);
  if (
    state.liveBot &&
    state.plan.browser &&
    !(state.plan.computer === undefined && state.mountedComputer && state.mountedComputer !== "local") &&
    // On the person's computer, web pages open in their own browser
    // (sagax-desktop browse), on their network, not on this server.
    // Auto keeps the built-in browser: it is one of the places it picks.
    !(state.turnPlace.target === "user-desktop" && !state.turnAuto?.auto && state.integrations.custom?.[host.DESKTOP_BRIDGE_MCP_NAME]) &&
    host.builtInBrowserEnabled(host.cfg) &&
    state.liveBot.browser !== false &&
    state.instance.adapter.capabilities.browserMcp === true
  ) {
    const selectedProfile = state.liveBot.browserProfile;
    if (!state.warmOnly) host.turnTrace(state.threadId, "place-browser");
    state.browser = await host.browserIntegration(state.bot.id, selectedProfile, { threadId: state.threadId, generation: state.dispatchClaimId });
    if (!state.warmOnly) host.turnTrace(state.threadId, "browser-ready");
    if (state.browser) state.integrations.browser = state.browser.integration;
    // The browser lost its frame source when the Electron surface was
    // removed: previewCapture is set by the computer branches, and nothing
    // replaced it here. A bot with only a browser was pictured not at all;
    // a bot with both was pictured on its desktop even while the work was a
    // web page, because agent-browser runs its own headless Chrome on the
    // host rather than inside that desktop.
    if (state.browser) {
      const frame = { binaryPath: state.browser.spec.command, env: state.browser.spec.env };
      const session = state.browser.session;
      // The preview shares the profile with tool calls: claim the same
      // exclusive browser:<session> resource the tools/call path claims,
      // and skip the frame while another thread holds it.
      state.browserCapture = async () => {
        const owner = host.turnResourceOwners.get(state.threadId);
        if (!owner || !host.claimTurnResource(owner, `browser:${session}`)) throw new Error("another thread is using this browser");
        return host.browserRuntime.previewFrame(session, () => host.agentBrowserFrame(frame));
      };
    }
  }
}
