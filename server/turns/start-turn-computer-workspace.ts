// @ts-nocheck
// #1388 wave 4 step 3: startTurn computer workspace half (cwd, sandbox, local VM helpers).
// Never imports server/index.ts.
import { START_WARM_MS, START_WARM_WAIT_PERSON_MS } from "../sandbox/sandbox-stdio-mcp.ts";
import { stdioMcpWarmUnattended } from "../sandbox/stdio-mcp-warm-unattended.ts";
import { projectStartFolder, turnProject } from "../projects/project-turn.ts";
import type { StartTurnHost } from "./start-turn-types.ts";
import type { TurnState } from "./start-turn-state.ts";

export function createComputerWorkspaceStartTurn(host: StartTurnHost) {
  const {
    DirectTurnSetupCancelled,
    IDENTITY,
    beginMemoryTurn,
    cloudGuestOpened,
    directTurnClaimIsCurrent,
    effectiveBotOwner,
    ensureTaskWorkspace,
    ensureWorkspace,
    inheritedTeamComputer,
    installedPlaybookInstructions,
    mountPersonalMcp,
    mountPluginMcp,
    mountUserSandbox,
    remoteComputerForTurn,
    renderSkillInstructions,
    store,
    supportsWorkspaceFiles,
    turnTrace,
  } = host;

  return async function(state: TurnState): Promise<void> {
    // #3300: a setup that resumes after a Stop freed its conversation must not
    // start memory tracking over the turn that replaced it.
    if (!directTurnClaimIsCurrent(state.bot.id, state.dispatchClaimId, state.threadId)) {
      throw new DirectTurnSetupCancelled("turn stopped while its tools were prepared");
    }
    state.worksInWorkspace = supportsWorkspaceFiles(state.instance.driverKind);
    if (state.worksInWorkspace) {
      ensureWorkspace(state.bot.id);
      // memory sealed at rest opens back to plain in place for the engine's
      // file tools (started above, off the turn's path), until the turn ends
      // baseline for the journal's turn-boundary diff (see the bus hook)
      // A warm has no turn to journal. endMemoryTurn would close the previous one.
      if (!state.warmOnly && state.bot.memoryEnabled !== false) beginMemoryTurn(state.bot.id, state.threadId);
    }
    state.privateWorkspace = state.worksInWorkspace ? ensureTaskWorkspace(state.bot.id, state.threadId) : undefined;
    state.skillInstructions = renderSkillInstructions(state.selectedSkills, {
      includeRoot: state.worksInWorkspace
    });
    state.packagePlaybooks = installedPlaybookInstructions(state.providerText, state.bot.playbooks);
    // An explicit working folder wins for new tasks; otherwise they use
    // the private bot workspace. A legacy task with an existing provider
    // session deliberately pins to null (the old home-folder behavior),
    // because moving a live session would break resume.
    // A cloud run keeps the bot's own engine on this host, with the cloud
    // computer as one more tool, so it works in the same folder as any
    // other turn.
    // On a Cloud home a conversation a guest opened is pinned to its own
    // folder when it first runs, not the bot's project folder the owner's
    // conversations share (what it leaves there reaches none of them). One
    // that ran before keeps its pin, unless the session that opened it was
    // revoked: then it was unpinned at boot (server/cloud-owner.ts).
    const pinnedCwd =
      state.privateWorkspace
        // A confidential thread works in its own folder, never the bot's
        // project folder other threads share (server/threads/confidential-threads.ts).
        // A project's conversation starts in the project's folder when it
        // lives on this server (server/projects/project-turn.ts).
        ? store.pinTaskCwd(state.bot.id, state.threadId, state.privateWorkspace, { privateOnly: cloudGuestOpened(state.threadId) || store.isConfidentialThread(state.threadId), projectFolder: projectStartFolder(turnProject(state.bot, state.threadId, () => effectiveBotOwner(state.bot))) })
        : null;
    // A bot's threads run side by side in one project folder, like several
    // Claude Code or Codex sessions open in one repo: the folder is never a
    // turn-long claim. What truly needs one writer queues on its own — the
    // per-turn snapshot per folder (server/checkpoints.ts), memory through
    // memory_update — and the engines key their sessions by id, not folder.
    state.cwd = pinnedCwd ?? undefined;
    // Checkpoint explicit project folders, where a bot can overwrite the
    // user's work. Its private Sagax workspace is app-owned and changes
    // on nearly every ordinary chat; snapshotting it would add hidden disk
    // and process overhead without a user project to list changes for.
    state.checkpointCwd = state.cwd && state.cwd !== state.privateWorkspace ? state.cwd : undefined;
    // dweb is opt-in: without an explicit daemon URL, do not advertise
    // tools that would fail on every call or spawn an unnecessary proxy.
    const dwebUrl = process.env.DWEB_URL?.trim();
    if (dwebUrl) state.integrations.dweb = { url: dwebUrl };
    // Cloud routines on a solo server use the bot's Boat. The per-bot
    // backend applies only to ordinary turns. An organization server
    // never attaches that Boat, a VPS, or a shared team computer: Cloud,
    // including a cloud routine, is the person's one server environment.
    state.inheritedComputer = state.computerSkipped ? undefined : inheritedTeamComputer(state.bot);
    state.remote = remoteComputerForTurn({
      organization: IDENTITY.kind === "perspicax",
      runOnCloud: state.opts?.runOn === "cloud",
      hasTeamComputer: Boolean(state.inheritedComputer)
    });
    state.teamComputer = state.remote.skipRemote ? undefined : state.inheritedComputer;
    state.cloudBackend = state.teamComputer || state.opts?.runOn === "cloud" || state.bot.cloudBackend !== "vps" ? "box" : "vps";
    state.mountsComputerMcp = state.instance.adapter.capabilities.computerMcp === true;
    state.mountsLocalComputer = state.instance.adapter.capabilities.localComputerMcp === true;
    // Where this turn's hands may land. The bot's "Works on" choice is
    // strict; a browser-only bot gets no computer at all, and a bot whose
    // browser is withheld (workspace flag, its own switch, or an engine
    // without browser tools) gets told so instead of silently falling back
    // to a desktop it was never meant to touch.
    // The conversation's own place wins over the bot default: the person
    // pinned it from the composer, or its first Auto turn recorded where it
    // landed. A team computer or a cloud routine is not this conversation's
    // choice, so those ignore the pin.
    state.dispatchTask = store.taskByThread(state.bot.id, state.threadId);
    // Organization server: the person's computers are reached through
    // turnPlace (their server environment, or their own computer through
    // the desktop app). Auto, Cloud, a cloud routine, Local VM and This
    // computer claim nothing here, and a team computer does not either.
    state.wants = state.computerSkipped ? "off" : state.remote.skipRemote && state.plan.computer !== "off" ? "off" : state.plan.computer;
    mountUserSandbox(state.integrations, {
      botId: state.bot.id, threadId: state.threadId, generation: state.dispatchClaimId,
      customMcp: state.instance.adapter.capabilities.customMcp === true,
      decision: state.turnPlace, staging: state.placedText.staging, auto: state.turnAuto
    });
    // #3619: the parts of the turn's `place` wait ([turn-latency] queueBy)
    const mark = (step: string) => { if (!state.warmOnly) turnTrace(state.threadId, step); };
    mark("place-workspace");
    // #6000: a bot-to-bot ask may carry unattended while a person waits;
    // only a true unattended source (routine / webhook / startup) gets the
    // full warm budget.
    const unattended = stdioMcpWarmUnattended({
      automationSource: state.opts?.automationSource,
      unattended: state.opts?.unattended,
      peerAsk: state.opts?.peerAsk ?? state.userMessage?.peerAsk,
    });
    // #6000: one warm deadline for personal and plugin mounts together.
    const deadlineAt = Date.now() + (unattended ? START_WARM_MS : START_WARM_WAIT_PERSON_MS);
    const personalMcp = await mountPersonalMcp(state.integrations, {
      botId: state.bot.id, threadId: state.threadId, generation: state.dispatchClaimId,
      customMcp: state.instance.adapter.capabilities.customMcp === true, principal: state.turnPlace.principal,
      // a personal MCP address on the person's own computer is dialled only by
      // a turn whose network leaves from that computer: its Workspace fixed
      // there, where it gets the egress proxy (an Auto turn gets none, since it
      // may leave that computer mid-turn; start-turn-dispatch.ts)
      onComputer: state.turnPlace.target === "user-desktop" && !state.turnAuto?.auto,
      // and only by an engine that gets that proxy (server/drivers/network-proxy.ts)
      ownComputerMcp: state.instance.adapter.capabilities.ownComputerMcp === true,
      unattended, deadlineAt, warmOnly: Boolean(state.warmOnly),
    });
    if (personalMcp?.githubWithheld?.length) state.githubWithheld = [...(state.githubWithheld ?? []), ...personalMcp.githubWithheld];
    if (personalMcp?.starting?.length) state.mcpStarting = [...(state.mcpStarting ?? []), ...personalMcp.starting];
    // the person's own servers the address check left out, each with its reason
    if (personalMcp?.leftOut?.length) state.mcpLeftOut = [...(state.mcpLeftOut ?? []), ...personalMcp.leftOut];
    const plugins = await mountPluginMcp(state.integrations, {
      botId: state.bot.id, threadId: state.threadId, generation: state.dispatchClaimId,
      customMcp: state.instance.adapter.capabilities.customMcp === true, principal: state.turnPlace.principal,
      unattended, deadlineAt, warmOnly: Boolean(state.warmOnly),
    });
    if (plugins?.githubWithheld?.length) state.githubWithheld = [...(state.githubWithheld ?? []), ...plugins.githubWithheld];
    if (plugins?.starting?.length) state.mcpStarting = [...(state.mcpStarting ?? []), ...plugins.starting];
    mark("mounts-ready");
    // M-20261207-063: the turn's start copies no plugin into the person's
    // server environment, which would start it for a turn that may never use
    // it: its first tool call there, and a plugin's own server when it starts,
    // copy first (syncPluginsForTurn, routes/internal-environments-handlers.ts).
  };
}
