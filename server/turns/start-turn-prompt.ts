// @ts-nocheck
// #1388 wave 4 step 3: startTurn prompt build (sections through state.prompt).
// Never imports server/index.ts.
import { deferredContext } from "./context-command.ts";
import { notebook } from "../memory/notebook-wiring.ts";
import { RECALL_MAX_CHARS, recallQuery, renderRecall } from "../recall/recall.ts";
import { hideServerPathsInSections } from "../server-path-prompt.ts";
import { misuseTurnTriage } from "../safety/misuse-guardrails.ts";
import { turnTracePayloadHash } from "./turn-trace.ts";
import { agentsListingEnv } from "../drivers/agents-listing.ts";
import { toolPurposeLines } from "../drivers/agents-tool-cues.ts";
import { FEEDBACK_PROMPT, IMAGE_PROMPT, mcpPromptParts, routineExecutionPromptFor, securityTriagePart } from "../system-prompt.ts";
import { progressPrompt } from "../progress-registry.ts";
import { hasPerspicaxConventions } from "../perspicax/perspicax-conventions.ts";
import { localStandingRoutes, onDemandPromptParts, promptReferencesAvailable } from "../context/prompt-references.ts";
import { compactBotLast, compactBotLastWanted, isLocalTurnModel, localModelPrompt } from "../context/compact-prompt.ts";
import { compactListedSchemaBytes } from "../context/context-buckets.ts";
import { narrowCompactForWindow } from "../drivers/chat-size-limit.ts";
import { engineOnLocalModel } from "../pi-own-model-servers-access.ts";
import { memoryExcerptBytes, remoteFolderPrompt } from "../workspace/workspace.ts";
import { remoteFolderOf } from "../bots/bot-cwd.ts";
import { namedByToolScope, ruleTextsFor, toolKeepNamedText } from "../tools/tool-keep.ts";
import { keptConnectors, offerAgentsCatalog, offerConnectorCatalogs, withKeptAgentsListing } from "../tools/tool-keep-listing.ts";
import type { StartTurnHost } from "./start-turn-types.ts";
import { peerLimitRetryFor } from "./peer-limit-retry.ts";
import { followUpPromptPart, turnPromptMetadata } from "../messages/follow-up-suggestions.ts";
import { followUpCarrier } from "../../shared/summary-choice.ts";
import { appMentionPrompt } from "../../shared/app-mentions.ts";
import type { TurnState } from "./start-turn-state.ts";
import { projectFilesPrompt, projectSystemPrompt } from "../projects/project-prompt.ts";
import { turnProject } from "../projects/project-turn.ts";

function fitCompactPrompt(state: TurnState): void {
  // #6574: the window the model announces sizes the list before the tools are mounted. When the fixed part (this
  // prompt and the agents schemas the compact list would send) is past the fold, the list uses the chat-turn core.
  // The driver measures the mounted tools again, for the servers this estimate cannot see.
  if (state.compactPrompt) {
    const fixed = Buffer.byteLength(state.prompt.stable) + Buffer.byteLength(state.prompt.volatile)
      + compactListedSchemaBytes(state.integrations.agents?.env, state.compactPrompt.agents);
    state.compactPrompt = narrowCompactForWindow(state.compactPrompt, fixed, state.contextWindow);
  }
}

function fillToolPurposes(state: TurnState): void {
  const listingEnv = agentsListingEnv({
    env: state.integrations.agents.env ?? {},
    driverKind: state.instance.driverKind,
    compact: state.compactPrompt?.agents,
    knownUse: state.agentsKnownUse,
    guestConfined: state.engineConfinement === "confined",
    tools: state.instance.config?.tools,
  });
  const cues = toolPurposeLines(listingEnv);
  state.promptParts = state.promptParts.map((part: { id: string }) => part.id === "tool-cues" ? { ...part, text: cues } : part);
}

// What limit failover remembers of a dispatched turn: who pays, on which
// engine, and what a retry needs.
export function createNoteTurnDispatch(host: StartTurnHost) {
  const { autoPayerKey, isLocalModelId, limitFailover, limitScopeFor, ownerPaysForMember } = host;

  return function noteTurnDispatch(state: TurnState, localModel: boolean): void {
    const payer = autoPayerKey(state.bot, state.speaker);
    const scope = limitScopeFor(payer, state.instance.instanceId);
    // Successful turns release the limit dispatch before answer checks run.
    const local = isLocalModelId(state.bot.modelSelection.model) || state.instance.localModel === true;
    const request = host.directRequestOwners.get(state.threadId);
    if (request) request.localModel = isLocalTurnModel({ driverKind: state.instance.driverKind, model: state.model, localModel });
    limitFailover.noteDispatch(state.threadId, {
      botId: state.bot.id, engine: { instanceId: state.instance.instanceId, driverKind: state.instance.driverKind }, selection: state.bot.modelSelection,
      payer, ...(scope ? { scope } : {}), ...(ownerPaysForMember(state.bot, state.speaker, state.opts?.trigger?.kind === "user" ? state.opts.trigger.principalId : state.opts?.sender?.id) ? { owner: true } : {}), speaker: state.speaker, ...(state.opts?.trigger ? { trigger: state.opts.trigger } : {}), at: Date.now(),
      // A `host::model` row, or an engine pointed at a server on this network
      // ("Another server"): neither has a usage limit, so its 429 is a busy
      // queue and the failover must never put the person's message off (#5933).
      ...(local ? { local: true } : {}),
      ...(state.fastDetour ? { detour: true as const } : {}),
      ...(state.opts?.accountRetry ? { accountRetry: state.opts.accountRetry } : {}),
      ...(state.speaker?.origin === "peer" ? { peer: true as const, peerRetry: peerLimitRetryFor(state, host) } : {})
    });
  };
}

export function createPromptStartTurn(host: StartTurnHost) {
  const {
    AUTO_COMPUTER_RULES,
    BUILT_IN_BROWSER_SYSTEM_PROMPT,
    BUILT_IN_DATA_SYSTEM_PROMPT,
    CLAUDE_REUSE_VOLATILE_SECTIONS,
    COMPACT_VOLATILE_SECTIONS,
    DirectTurnSetupCancelled,
    HOSTED_WORKSPACE,
    IDENTITY,
    LOCAL_RECALL_BUDGET,
    LOCAL_RECENT_WORK_LINES,
    MEME_PROMPT,
    REACTION_PROMPT,
    WEBHOOK_PROMPT,
    WITHHELD_HOST_TOOLS_PROMPT,
    aiClientThreadPerson,
    approvalLevelPrompt,
    approvalModeForTurn,
    autoRecallPrompt,
    botUserName,
    botUserProfile,
    buildSystemPrompt,
    cfg,
    compactPromptFor,
    compactVolatileOrder,
    computerPrompt,
    computerSelectionTurns,
    computerSkippedNote,
    coordinationSystemInstructions,
    coordinator,
    mcpServersOff,
    devPodsPrompt,
    devPodsThreads,
    docsIndexPrompt,
    effectiveBotOwner,
    engineConnectorsPromptFor,
    engineDisplayName,
    finishUntilPrompt,
    githubWithheldPrompt,
    mcpStartingPrompt,
    idleEngines,
    lightenColdPrompt,
    localVmMode,
    longCommandsPrompt,
    markWorkspaceUse,
    measureContextBuckets,
    memoryPromptFor,
    mentionPrompt,
    modelFallbackByPayer,
    modelFallbackByThread,
    modelFallbackPayerKey,
    modelPrompt,
    myChromePromptFor,
    orgSpeakerPrincipal,
    piTurnPerson,
    outstandingAssignmentsPrompt,
    parseLocalPromptMode,
    peerContactPrompt,
    peerName,
    peerReviewRequired,
    proactiveModeFor,
    proactivePrompt,
    promptSectionPaths,
    recentWorkFor,
    recentWorkPrompt,
    redactSecretsInText,
    refreshStreamDigests,
    resolveComputerPromptKind,
    richOutputPrompt,
    followUpPreference,
    summaryModelFor,
    roomHandoffProblem,
    rulesSystemPrompt,
    runningTurnEngines,
    scopedSkillsPrompt,
    sectionContextSystemPrompt,
    setupSystemPrompt,
    skillDiscoveryAvailable,
    soloGoalSystemPrompt,
    soloGoals,
    store,
    streamDigestPrompt,
    streamTurn,
    surfacePrompt,
    teamAvailabilityPart,
    teamComputerPrompt,
    teamMemoryPromptFor,
    teamMemoryToolPrompt,
    toolDefinitionBytes,
    turnContextBuckets,
    turnPromptBytes,
    turnReachPrompt,
    turnTrace,
    uniquePeerName,
    userProfileSystemPrompt,
    usesCompactPrompt,
    usesStablePrompt,
    withholdHostToolsFor,
    workspaceCwdPrompt,
    workspaceLocationsPrompt,
    sandboxFolderFor,
    serverPathView,
    renderSkillInstructions,
  } = host;
  const noteTurnDispatch = createNoteTurnDispatch(host);

  return async function promptStartTurn(state: TurnState): Promise<void> {
    state.computerPromptKind = resolveComputerPromptKind({
      kind: state.computerKind,
      vmPrivate: localVmMode(cfg) === "per-bot"
    });
    if (!state.warmOnly) turnTrace(state.threadId, "prompt-start");
    state.coordinationNode = state.opts?.coordination ? coordinator.node(state.opts.coordination.id) : undefined;
    if (state.opts?.coordination && (!state.coordinationNode || state.coordinationNode.status !== "running" || roomHandoffProblem(state.coordinationNode,
      state.coordinationNode.parentId ? coordinator.node(state.coordinationNode.parentId) : undefined))) {
      throw new DirectTurnSetupCancelled("Coordination access changed before dispatch");
    }
    // Single stream (thread mode off): a person's turn in a stream segment
    // carries the digest of their earlier topics (server/streams/single-stream.ts),
    // and those topics leave
    // the recent-work brief so nothing is said twice.
    state.streamPart = streamTurn(state.bot, state.threadId, { person: state.commsDepth === 0 && !state.coordinationNode && !state.opts?.automationSource && !state.opts?.unattended && !state.warmOnly && !state.userMessage.peerAsk })
      ? streamDigestPrompt(state.bot, state.threadId) : null;
    if (state.streamPart?.text) refreshStreamDigests(state.bot.id, state.threadId);
    // Stable prefix on every engine. Compact tool list on Claude Code, local
    // or cloud, and on a local model (pi on a local host, #5927 a chat engine
    // on a model server of this network): the others list every tool.
    const promptMode = {
      bot: parseLocalPromptMode((state.liveBot ?? state.bot).localPrompt),
      engine: parseLocalPromptMode(process.env.SAGAX_LOCAL_PROMPT)
    };
    state.stablePrompt = usesStablePrompt(promptMode);
    // #6571: pi on the person's own server of this network counts too, read
    // for the person whose servers the turn's pi home names (piTurnPerson)
    const organization = IDENTITY.kind === "perspicax";
    const localModel = engineOnLocalModel(state.instance, state.model, organization, organization ? piTurnPerson(state.bot, state.speaker) : null);
    const promptChoice = { ...promptMode, driverKind: state.instance.driverKind, model: state.model, localModel };
    const wantsCompact = usesCompactPrompt(promptChoice);
    // #2037: Claude with localPrompt full still needs the bot's agents use
    // so native tool search can defer everything outside the core and pins.
    const needsAgentsUse = wantsCompact || state.instance.driverKind === "claudeAgent";
    const promptApprovalLevel = approvalModeForTurn(state.bot, state.commsDepth > 0, state.threadId);
    // Cold / automation turns (routines, webhooks, proactive): tighter
    // per-section budgets, lazy skill index, short rich-output (V1/R3).
    state.coldPrompt = state.opts?.automationSource !== undefined;
    // 2026-11-02 (production): an engine without file tools on the Sagax
    // server is never given a path of it (server/server-path-prompt.ts)
    const serverFiles = !withholdHostToolsFor(state.instance);
    const environmentFolder = serverFiles ? null : sandboxFolderFor?.(state.bot.id) ?? null;
    const recentLines = recentWorkFor(state.bot, state.threadId, { userName: botUserName(state.bot) }).filter((line: any) => !state.streamPart?.threadIds.has(line.threadId)).slice(0, wantsCompact ? LOCAL_RECENT_WORK_LINES : undefined);
    // #4407: the other threads whose words ride this session from now on, so
    // one of them made confidential later forgets this session too
    store.noteCarriedThreads(state.bot.id, state.threadId, [...(state.streamPart?.threadIds ?? []), ...recentLines.map((line: any) => line.threadId)]);
    const skillsPrompt = scopedSkillsPrompt(state.bot, state.instance, orgSpeakerPrincipal(state.bot, state.speaker), { managedTools: skillDiscoveryAvailable(Boolean(state.integrations.agents), state.toolScope), fileAccess: Boolean(state.privateWorkspace), syncNative: true, nativeWorkspace: state.privateWorkspace, indexOnly: state.coldPrompt, threadId: state.threadId });
    state.antigravitySkills = serverFiles ? skillsPrompt?.antigravitySkills : undefined;
    const carrier = followUpCarrier(summaryModelFor?.(state.liveBot ?? state.bot) ?? null, !state.coldPrompt && !state.opts?.unattended && !state.userMessage?.aiClient &&
      (state.speaker?.origin === "operator" || (state.speaker?.origin === "person" && Boolean(state.speaker.principalId))) &&
      followUpPreference?.enabled(state.speaker.principalId) === true);
    const query = !state.warmOnly && !state.opts?.compactOnly && !state.opts?.automationSource && !state.opts?.unattended
      && state.commsDepth === 0 && !state.coordinationNode && state.bot.memoryEnabled !== false && notebook && host.autoRecallEnabled(cfg)
      ? recallQuery(state.resolvedImages.text) : null;
    const external = query && notebook ? await notebook.recall(state.bot.id, state.threadId, query) : null;
    state.promptParts = [
      { id: "finish-until", label: "Do not finish until", text: finishUntilPrompt((state.liveBot ?? state.bot).finishUntil) },
      // #1372: a 1:1 goal's instruction, while it works; never the person's message
      { id: "goal", label: "Goal", text: soloGoalSystemPrompt(soloGoals.get(state.threadId)) },
      { id: "progress", label: "Progress", text: progressPrompt(store.taskByThread(state.bot.id, state.threadId)?.progress) }, // #5655: the bot's durable progress registry for this thread
      { id: "user-profile", label: "About the user", text: userProfileSystemPrompt(botUserProfile(state.bot)) },
      { id: "ai-client", label: "AI client", text: aiClientThreadPerson(state.bot, state.threadId, state.commsDepth, state.userMessage) },
      { id: "model", label: "Model", text: modelPrompt({ engine: engineDisplayName(state.instance), model: String(state.model ?? ""), actual: modelFallbackByThread.get(state.threadId)?.requested === state.model ? modelFallbackByThread.get(state.threadId)?.actual : modelFallbackByPayer.get(modelFallbackPayerKey(state.threadId, state.instance.instanceId, String(state.model ?? ""))) }) },
      // first after the soul: the block names agent tools, so it only goes
      // to a turn whose engine actually mounted them (setupMode is already
      // false when they are not — see agentsMounted above)
      { id: "setup", label: "Setup", text: setupSystemPrompt(state.setupMode, { skills: state.skillAuthoring, cwd: state.liveBot?.cwd ?? state.bot.cwd }) },
      { id: "files", label: "File locations", text: state.worksInWorkspace ? workspaceLocationsPrompt(state.bot.id, state.cwd, state.liveBot?.cwd ?? state.bot.cwd, { attachFile: Boolean(state.integrations.agents) && !HOSTED_WORKSPACE, confidential: store.isConfidentialThread(state.threadId), relativePaths: state.instance.driverKind === "claudeAgent", ...(state.stablePrompt ? { cwdElsewhere: true } : {}), serverFiles, environmentFolder }) : "" },
      // The conversation's own folder, on its own line, so the rest of the
      // file locations is the same bytes in every conversation of this bot.
      { id: "files-cwd", label: "Current working folder", text: state.stablePrompt && state.worksInWorkspace && serverFiles ? workspaceCwdPrompt(state.cwd) : "" },
      { id: "files-remote", label: "Folder on the connected computer", text: state.integrations.agents ? remoteFolderPrompt(remoteFolderOf(store.taskByThread(state.bot.id, state.threadId), state.bot)) : "" },
      { id: "shell", label: "Long-running commands", text: state.worksInWorkspace ? longCommandsPrompt(state.computerPromptKind) : "" },
      { id: "computer", label: "Computer", text: computerPrompt(state.computerPromptKind) },
      { id: "team-computer", label: "Team computer", text: teamComputerPrompt(state.teamComputer) },
      // Auto's standing rules, volatile: a reused session gets them once;
      // each message carries only where it starts (withWorkplaceNote)
      { id: "workplace", label: "Workspace", text: state.turnAuto?.auto ? `\n${AUTO_COMPUTER_RULES}` : "" },
      { id: "plan", label: "Surface", text: surfacePrompt({ computer: state.mountedComputer, browser: Boolean(state.integrations.browser) }, { pinned: state.plan.pinned, note: state.plan.note + state.vpsUnavailableNote + (state.computerSkipped && state.plan.computer !== "off" ? computerSkippedNote(redactSecretsInText(state.computerSkipped)) : ""), canSelect: computerSelectionTurns.has(state.threadId) || (state.warmOnly && state.maySelectComputer), cloudHome: false }) },
      { id: "cloud-home", label: "OMB Cloud", text: "" },
      // gated on the integration, not the key: the hint only goes to a
      // bot whose driver actually mounted the tools
      // every server named by name in "mcp"; what holds for this turn only (a
      // server starting, off or left out) in "mcp-state" (D-20261210-015)
      ...mcpPromptParts(Object.keys(state.integrations.custom ?? {}), { off: mcpServersOff(state.bot), leftOut: state.mcpLeftOut ?? [], starting: state.mcpStarting, notes: githubWithheldPrompt(state.githubWithheld) + mcpStartingPrompt(state.mcpStarting) }),
      { id: "perspicax", label: "Perspicax", text: state.perspicaxPrompt },
      // #3351: the one connector list, the same for this person on every engine
      { id: "claude-ai", label: "Connectors", text: engineConnectorsPromptFor(state.liveBot ?? state.bot, state.instance, state.speaker, { level: promptApprovalLevel, perspicaxConventions: hasPerspicaxConventions(state.perspicaxPrompt), threadId: state.threadId, agents: Boolean(state.integrations.agents), toolScope: state.toolScope, ...(state.connectorPlan ? { plan: state.connectorPlan } : {}) }) },
      // the level this turn really runs at (approvalModeForTurn), so Full never asks for a typed GO
      { id: "approval-level", label: "Approval level", text: approvalLevelPrompt(promptApprovalLevel) },
      // #10416: the policy allows defensive security work "only when the server says" so; the server says it here
      securityTriagePart(misuseTurnTriage(state.threadId), organization),
      // #1819: effective ask-before-contact (Full skips the Sagax peer card)
      { id: "peer-contact", label: "Peer contact", text: peerContactPrompt({ canContact: Boolean(state.coordinationPrompt), asksBeforeContact: peerReviewRequired(state.liveBot ?? state.bot, state.threadId) }) },
      // 2026-10-30: the bot knows it is proactive, and how (server/proactive/proactive-wake.ts)
      { id: "proactive", label: "Proactive", text: proactivePrompt(proactiveModeFor(state.liveBot ?? state.bot)) },
      // #3431: the owner's one-to-one turn only, when this bot has a watch
      // domain to offer them (server/proactive/proactive-ask.ts); else empty
      { id: "proactive-ask", label: "Proactive alerts", text: state.integrations.agents ? state.proactiveAskPrompt ?? "" : "" },
      // what this turn reaches, in one line: "what connectors do you have" needs no tool call (server/turns/turn-reach.ts)
      { id: "reach", label: "Reach", text: turnReachPrompt(state.liveBot ?? state.bot, state.instance, state.speaker, state.threadId, state.integrations, Boolean(state.mountedComputer), state.connectorPlan) },
      { id: "browser", label: "Browser", text: state.integrations.browser ? BUILT_IN_BROWSER_SYSTEM_PROMPT + myChromePromptFor(state.bot, state.threadId) : "" },
      { id: "data", label: "Data", text: state.integrations.data ? BUILT_IN_DATA_SYSTEM_PROMPT : "" },
      { id: "coordination", label: "Team", text: state.coordinationPrompt ? ` ${state.coordinationPrompt}` : "" },
      { id: "assignment", label: "Teammate task", text: state.coordinationNode?.parentId || (state.warmOnly && state.opts?.warmCoordination === true) ? `\n${coordinationSystemInstructions()}` : "" },
      { id: "outstanding", label: "Outstanding teammate work", text: outstandingAssignmentsPrompt(state.threadId) },
      { id: "credential", label: "Credentials", text: state.credentialPrompt },
      // its own paragraph, so a smaller model reads it as a rule of its
      // own; never on a call (the tools are not shown there either)
      { id: "reactions", label: "Reactions", text: state.integrations.agents && !state.onCall ? REACTION_PROMPT : "" },
      { id: "memes", label: "Memes", text: state.integrations.agents && !state.onCall && (state.liveBot ?? state.bot).memeReplies !== "off" ? MEME_PROMPT : "" },
      { id: "images", label: "Images", text: state.integrations.agents ? IMAGE_PROMPT : "" },
      { id: "feedback", label: "Feedback", text: state.integrations.agents && !state.opts?.automationSource ? FEEDBACK_PROMPT : "" },
      { id: "recall", label: "Recall", text: state.recallPrompt },
      { id: "routine", label: "Routines", text: state.routinePrompt },
      { id: "routine-execution", label: "Routine execution", text: routineExecutionPromptFor(state.opts?.automationSource, state.opts?.automationSource === "webhook" || state.opts?.automationSource === "startup" ? host.activeRoutineRunForThread?.(state.threadId) ?? null : null) },
      { id: "profile", label: "Profile changes", text: state.profilePrompt },
      { id: "learn", label: "Skill authoring", text: state.learnPrompt },
      { id: "rich-output", label: "Rich output", text: richOutputPrompt((state.liveBot ?? state.bot).emailDrafts !== false) },
      // Filled once the turn's listing is known. Guessing deferral here named
      // tools the listing loads whole, and dropped the rest.
      { id: "tool-cues", label: "Tool purposes", text: "" },
      followUpPromptPart(carrier === "bot"),
      { id: "dev-pods", label: "Coding view", text: devPodsPrompt(devPodsThreads.isOn(state.threadId)) },
      { id: "section-context", label: "Section context", text: sectionContextSystemPrompt(state.bot.section) },
      { id: "team-memory", label: "Team memory", text: teamMemoryPromptFor(state.bot) + (state.integrations.agents ? teamMemoryToolPrompt() : "") },
      // who on the team roster is busy right now; volatile, so a teammate
      // starting or finishing work never changes the stable half
      teamAvailabilityPart(state.coordinationPrompt ? state.sectionPeers : []),
      // what the bot said lately in its other conversations, so a task
      // never redoes — or forgets — what another one already did
      { id: "recent", label: "Recent work", text: recentWorkPrompt(recentLines) },
      { id: "stream", label: "Earlier topics", text: state.streamPart?.text ?? "" },
      // RULES.md: listed here, placed right after the soul by buildSystemPrompt
      { id: "rules", label: "Rules (RULES.md)", text: rulesSystemPrompt(state.bot.id, { writes: Boolean(state.integrations.agents) }) },
      { id: "project", label: "Project", text: projectSystemPrompt(state.bot.id, turnProject(state.bot, state.threadId, () => effectiveBotOwner(state.bot))) },
      { id: "memory", label: "Memory", text: external !== null
        ? "Personal notebook in use. Save new durable notes with memory_update (append)."
        : memoryPromptFor(state.bot, { threadId: state.threadId, managedWrites: Boolean(state.integrations.agents), fileTools: state.worksInWorkspace, withholdHostTools: withholdHostToolsFor(state.instance) }) },
      { id: "host-tools", label: "Host tools", text: withholdHostToolsFor(state.instance) ? WITHHELD_HOST_TOOLS_PROMPT : "" },
      // docs/: an index only, never the documents (server/workspace/workspace-files.ts)
      { id: "docs", label: "Documents index", text: docsIndexPrompt(state.bot.id, { tools: state.integrations.agents ? "agents" : state.worksInWorkspace && serverFiles ? "files" : "none" }) },
      { id: "project-files", label: "Project files", text: projectFilesPrompt(state.bot.id, turnProject(state.bot, state.threadId, () => effectiveBotOwner(state.bot)), { tools: state.integrations.agents ? "agents" : state.worksInWorkspace && serverFiles ? "files" : "none", staging: state.placedText?.staging?.target ?? null }) },
      // liveBot was captured before awaited setup work; an assignment PUT
      // in that window must still reach this turn's prompt.
      { id: "skills", label: "Skills index", text: skillsPrompt?.text ?? "" },
      { id: "skill-instructions", label: "Skill instructions", text: state.coldPrompt ? "" : serverFiles ? state.skillInstructions : renderSkillInstructions(state.selectedSkills, { includeRoot: false }) },
      { id: "playbooks", label: "Playbooks", text: state.coldPrompt ? "" : state.packagePlaybooks },
      { id: "webhook", label: "Webhook provenance", text: state.opts?.automationSource === "webhook" ? WEBHOOK_PROMPT : "" },
      { id: "mentions", label: "Mentions", text: state.boundedCoordination && state.tagged.length ? `The user named these existing teammates: ${state.tagged.map((b: any) => uniquePeerName(b, state.sectionPeers) ? peerName(b.name) : `${peerName(b.name)} (${b.id})`).join(", ")}. Use coordinate_bots when their contribution is needed (a unique name works as its bot_ids entry), with relay=true when the user only wants one teammate's own answer passed back; do not substitute native helper agents for these bots.` : mentionPrompt(state.tagged) },
      { id: "app-mentions", label: "Preferred apps", text: appMentionPrompt(state.preferredApps ?? []) },
      // #4901: a Heavy turn's team found this; the Leader (this turn) writes the one answer
      { id: "heavy-team", label: "Team of Experts", text: state.heavyNotes ?? "" },
      // a voice call: the phone-call instruction (server/voice/voice-call-prompt.ts)
      { id: "voice-call", label: "Phone call", text: state.voiceCallText },
    ];
    if (!serverFiles) {
      const hidden = hideServerPathsInSections(state.promptParts, serverPathView(state.bot.id));
      if (hidden.leaked.length) console.warn(`[prompt] server paths hidden for ${state.bot.id} (no server file tools): ${hidden.leaked.join(", ")}`);
      state.promptParts = hidden.sections;
    }
    if (!state.warmOnly) turnTrace(state.threadId, "prompt-sections");
    const localRoutes = localModelPrompt(promptChoice);
    const promptRefs = promptReferencesAvailable(Boolean(state.integrations.agents), state.toolScope);
    const publishPrompt = () => {
      state.builtPrompt = buildSystemPrompt(state.persona, state.liveBot?.soul ?? state.bot.soul ?? "", state.coldPrompt ? lightenColdPrompt(state.promptParts) : state.promptParts, state.stablePrompt || state.instance.driverKind === "claudeAgent"
        ? new Set([
          ...(state.instance.driverKind === "claudeAgent" ? CLAUDE_REUSE_VOLATILE_SECTIONS : []),
          ...(state.stablePrompt ? COMPACT_VOLATILE_SECTIONS : []),
        ])
        : undefined);
      // #6572: the long standing rules and the connector rules leave the fixed
      // prompt for a route. The security policy stays inline.
      if (localRoutes && promptRefs) state.builtPrompt = localStandingRoutes(state.builtPrompt);
      const ordered = state.stablePrompt ? compactVolatileOrder(state.builtPrompt) : state.builtPrompt;
      // #1276, M-20261217-007: on a local model a new bot shares the cache of
      // the others, on pi first and now on every local compact turn
      state.prompt = compactBotLastWanted({ compact: wantsCompact, driverKind: state.instance.driverKind, model: state.model }) ? compactBotLast(ordered) : ordered;
    };
    state.promptParts = onDemandPromptParts(state.promptParts, promptRefs, { local: localRoutes });
    publishPrompt();
    // #4527: every engine's turn is counted in its conversation's session
    // (server/tools/tool-keep.ts) for the person it acts for; the verdict is
    // the session's, frozen. A tool the prompt, the tool selection or a rule
    // names is never left out. Lot C: the turn's own text names tools too (a
    // routine's instruction lives there, not in the system prompt).
    state.toolKeepPerson = typeof state.turnPrincipal === "string" && state.turnPrincipal ? state.turnPrincipal : effectiveBotOwner(state.bot);
    const { leftOut: sessionLeftOut, ...compactForBot } = compactPromptFor(state.liveBot ?? state.bot, state.toolKeepPerson, {
      threadId: state.threadId,
      compaction: state.record?.id ?? null,
      routine: state.opts?.automationSource !== undefined,
      prompt: !state.warmOnly,
      context: {
        voiceCall: Boolean(state.onCall),
        named: namedByToolScope(state.toolScope),
        namedText: toolKeepNamedText(state.prompt, state.text, ruleTextsFor(state.bot.id, state.toolKeepPerson)),
      },
    });
    state.compactPrompt = wantsCompact ? compactForBot : undefined;
    state.agentsKnownUse = !state.compactPrompt && needsAgentsUse && compactForBot.agents.core === "used" ? compactForBot.agents : undefined;
    fitCompactPrompt(state);
    // #4527 lot C: an engine with no tool search of its own lists the agents
    // tools but the ones this session leaves out (server/tools/tool-keep-listing.ts);
    // what the turn offers is recorded in the session
    const listingEngine = { driverKind: state.instance.driverKind, compactPrompt: Boolean(state.compactPrompt), localModel };
    if (state.integrations.agents) state.integrations.agents = withKeptAgentsListing(state.integrations.agents, sessionLeftOut ?? [], listingEngine);
    // Purposes follow the listing this turn mounts. The first pass stays
    // empty so those names do not change what is left out or pinned.
    if (state.integrations.agents) {
      fillToolPurposes(state);
      publishPrompt();
    }
    // lot D: each connector's gate lists every tool but the ones this
    // session leaves out, and notes what it offered for the next count
    if (state.integrations.custom) state.integrations.connectorsKept = keptConnectors(state.bot.id, state.toolKeepPerson, Object.keys(state.integrations.custom), sessionLeftOut ?? [], listingEngine);
    if (!state.warmOnly) {
      offerAgentsCatalog(state.bot.id, state.toolKeepPerson, state.threadId, state.integrations.agents);
      offerConnectorCatalogs(state.bot.id, state.toolKeepPerson, state.threadId, state.integrations.connectorsKept);
    }
    turnPromptBytes.set(state.threadId, turnPromptMetadata(state.prompt, carrier === "summary" ? state.bot.id : undefined, state.instance.adapter.capabilities.images));
    const catalogBytes = toolDefinitionBytes(state.integrations.agents?.env);
    const buckets = measureContextBuckets({
      sections: state.prompt.sections,
      promptBytes: Buffer.byteLength(state.prompt.stable) + Buffer.byteLength(state.prompt.volatile),
      messages: state.transcript.length,
      messageBytes: state.transcript.reduce((sum: any, entry: any) => sum + Buffer.byteLength(entry.text ?? ""), 0),
      toolsBytes: catalogBytes.tools,
      agentsBytes: catalogBytes.agents
    });
    if (buckets) turnContextBuckets.set(state.threadId, buckets);
    else turnContextBuckets.delete(state.threadId);
    // Connectors card write is deferred past send in dispatch (fsync'd bots
    // save must stay off accept→send; #1950 leftover on #1971).
    if (!state.warmOnly) turnTrace(state.threadId, "state.prompt-built");
    // the Files list's "last used": what this turn's prompt carried
    markWorkspaceUse(state.bot.id, promptSectionPaths(state.prompt.sections));
    // Automatic recall rides in front of THIS turn's message, never in the
    // system prompt: the volatile half is re-sent whole whenever any part of
    // it changes, and recall changes nearly every turn.
    const budget = wantsCompact ? LOCAL_RECALL_BUDGET.chars : RECALL_MAX_CHARS;
    state.recalled = external !== null
      ? (external ? renderRecall([{ source: "memory", label: "Notebook", snippet: external.slice(0, budget - 500) }], budget)?.text ?? "" : "")
      : autoRecallPrompt(state.bot, state.threadId, state.resolvedImages.text, {
      // a routine run starts fresh by design, and a webhook is untrusted:
      // neither pulls earlier conversations in.
      conversations: state.commsDepth === 0 && !state.coordinationNode && !state.opts?.automationSource && !state.opts?.unattended,
      userName: botUserName(state.bot),
      // #4215: the same excerpt the memory section above showed this turn
      memoryExcerptBytes: memoryExcerptBytes({ managedWrites: Boolean(state.integrations.agents), fileTools: state.worksInWorkspace }),
      ...(wantsCompact ? { budget: LOCAL_RECALL_BUDGET } : {})
    });
    if (!state.warmOnly) {
      state.commandContext = deferredContext(host.DATA_DIR, state.bot.id, state.recalled);
      turnTrace(state.threadId, "recall");
    }
    if (!state.warmOnly && process.env.SAGAX_TURN_TRACE === "1") {
      turnTracePayloadHash(state.threadId, {
        system: `${state.prompt.stable}${state.prompt.volatile}`,
        systemStable: state.prompt.stable,
        systemVolatile: state.prompt.volatile,
        transcript: state.transcript,
        text: state.recalled ? `${state.recalled}\n\n${state.dispatchContext.turnText}` : state.dispatchContext.turnText,
        integrations: state.integrations,
        model: String(state.model ?? ""),
        effort: state.effort ?? null,
        resumeCursor: typeof state.dispatchContext.resumeCursor === "string" ? state.dispatchContext.resumeCursor : "",
        sessionReset: state.dispatchContext.sessionReset === true,
      });
    }
    runningTurnEngines.set(state.threadId, state.instance);
    if (!state.warmOnly) noteTurnDispatch(state, localModel);
    idleEngines.noteBusy(state.threadId);
    // The prompt carries the soul as saved now. If it changed during setup,
    // decide again from what is actually sent — except on a continuation
    // wake inside an automation run, where a delegated result is reviving
    // its source unattended. That turn runs
    // as the resume it planned (the new soul reaches the session through
    // system-prompt refresh), so its record keeps the config of the session
    // it resumed. The next dispatch then sees that stored config differ
    // from the soul saved now and gives the source the fresh session and
    // replay a soul change owes it. Re-deciding here instead would start a
    // new session whose record already carries the new soul, and the
    // following wake would resume it — a session started under the old soul
    // must never survive a soul change by laundering its record. A
    // person-facing delegated return still re-decides here: that turn is
    // the one the person watches.
  };
}
