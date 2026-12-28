// @ts-nocheck
// #1388 wave 4 step 3: startTurn prepare leaf. Never imports server/index.ts.
import { randomUUID } from "node:crypto";
import { carryAutoComputerMoves } from "../computer/auto-computer.ts";
import { turnStart } from "../../shared/turn-start.ts";
import { namedComputerIn, turnComputersOf } from "../computer/device-choice.ts";
import { projectComputerKey, turnProject } from "../projects/project-turn.ts";
import { projectStagedFiles } from "../projects/project-files-staging.ts";
import { turnLanguage } from "./turn-language.ts";
import { turnClockIn } from "./turn-clock.ts";
import { withHelpPrefetch } from "../self-knowledge/help-prefetch.ts";
import { turnTrace } from "./turn-trace.ts";
import { conversationKind } from "./turn-log.ts";
import { effortForEngine } from "../../shared/ultracode-effort.ts";
import { effortForTurn } from "./turn-effort.ts";
import { questionWithBrowserPage } from "../attached-browser-page.ts";
import { extractTurnAudio } from "./turn-images.ts";
import { armTitleAfterReply, shouldArmTitle } from "../threads/title-after-reply.ts";
import { openingChanges } from "../index-leaves/botmailConfined.ts";
import { unprovenLineText } from "../messages/written-by.ts";
import type { Store, Message } from "../store.ts";
import type { StartTurnHost } from "./start-turn-types.ts";
import type { TurnState, PrepareResult } from "./start-turn-state.ts";
import { needsCommandTurn } from "./turn-command.ts";
import { expandSwarmTurnText } from "../swarm-command.ts";

function editOrRetry(store: Store, state: TurnState): Message {
  const { threadId, text, opts } = state;
  const { editedMessageId, sendId, sender, dataContext } = opts;
  const latest = store.activePath(threadId).findLast(message => message.role === "user");
  if (latest?.refusedBeforeDispatch && latest.id === editedMessageId && latest.kind === "text" && latest.text === text) {
    // Consume the refusal so another retry after delivery forks normally.
    const receipt = sendId && sendId !== latest.sendId ? {
      sendId,
      ...(latest.sendId ? { previousSendIds: [...(latest.previousSendIds ?? []), latest.sendId] } : {}),
    } : {};
    return store.patchMessage(threadId, latest.id, { refusedBeforeDispatch: undefined, ...receipt })!;
  }
  const edited = store.branchMessage(threadId, editedMessageId, text, sendId, sender, dataContext);
  if (!edited) throw Object.assign(new Error("only a user text message can be edited"), { status: 400 });
  store.patchTask(state.bot.id, threadId, { rewound: true });
  return edited;
}

/** Resolve only transport tags from this newly submitted text. The original
 * string remains the durable message. Native-image providers get a path-free
 * prompt and bounded inputs instead of needing a Read tool; path-reading
 * drivers retain the attachment tag as their compatibility route. A
 * recording for a model that listens likewise keeps its tag in the text, so
 * every other engine keeps what it had. */
function resolvedMediaFor(state: TurnState, extractTurnImages: (text: string) => unknown): void {
  // The queue prepends reply quotes and page context. Only the actual
  // message can open a command. Restore its context after skill expansion.
  const queued = state.opts?.userMessage;
  const line = queued?.text;
  if (queued?.queueId && state.opts.excludeMessageIds?.length === 1 && !queued.peerAsk &&
      !queued.unproven && !state.opts.unattended && line && state.text.endsWith(line) && needsCommandTurn(line)) {
    state.queuedCommandPrefix = state.text.slice(0, -line.length);
  }
  state.resolvedImages = extractTurnImages(state.text.slice(state.queuedCommandPrefix?.length));
  state.resolvedAudio = state.instance.adapter.capabilities.nativeAudioInput === true ? extractTurnAudio(state.text) : [];
}

export function createPrepareAdmitStartTurn(
  host: StartTurnHost,
  claim: (state: TurnState) => PrepareResult,
) {
  const {
    IDENTITY,
    SMALL_TALK_TURN_NOTE,
    accessCardFor,
    activeRoutineRunForThread,
    assertTurnAdmission,
    autoComputerStateFor,
    languageOfPerson,
    autoModelRecord,
    autoStartTarget,
    autoTurnsByThread,
    bundledKnowledgeIndex,
    botmailConfined,
    autoWorkspaceWanted,
    botUserName,
    cfg,
    clearInternalTurn,
    cloudOnlyBot,
    confidentialThreadOwner,
    coordinator,
    decideWorkplace,
    deliverableNotification,
    desktopBridges,
    drainQueuedSends,
    effectiveBotOwner,
    engineAccessNotice,
    engineDisplayName,
    explainPick,
    expandSetupTurnText,
    setupModeActive,
    peerHopTurn,
    extractTurnImages,
    holdBotMemoryPlain,
    holdTurnAttachments,
    inheritedTeamComputer,
    isSmallTalk,
    limitBackupRefusedInThread,
    liveVoiceUtteranceByThread,
    listeningSoFarFor,
    llmThreadTitlesEnabled,
    markInternalTurn,
    noteAutoWorkspace,
    notifyAccess,
    officeTurnText,
    orgEngineRefusal,
    orgSpeakerPrincipal,
    principals,
    releaseVersion,
    ownerModelOfflineRefusal,
    personalFeatureOn,
    quietTurnThreads,
    remoteComputerForTurn,
    repeatsShownFailure,
    resolveTurnSpeaker,
    routineLineage,
    sandboxPrincipalForTurn,
    settleInputRequests,
    answerSignInsInChat,
    isBotActSend,
    spokenLineFields,
    store,
    supportsWorkspaceFiles,
    turnClockEnabled,
    turnHolder,
    turnStartLogLine,
    turnWorksOn,
    turnZoneFor,
    userSandbox,
    vaultPrincipalForThread,
    voiceCallSection,
    voiceCallTurnPrompt,
    voiceCalls,
    withTurnClock,
    withWorkplaceNote,
    workplaceTurnText,
  } = host;


  return async function(state: TurnState): Promise<PrepareResult> {

  // Codex and the API drivers cannot start without a prompt. Sending them
  // an empty one would bill a turn and show it. Claude is the engine that
  // can hold a process with stdin open and no model call.
  if (state.warmOnly && state.instance.adapter.capabilities.warmSession !== true) {
    console.error(`[voice-call] warm skipped: ${state.instance.driverKind}`);
    state.opts?.onWarmSettled?.(false);
    return { kind: "return", value: {
      id: `warm-${randomUUID()}`,
      at: Date.now(),
      role: "user" as const,
      kind: "text" as const,
      text: "",
      ...(state.opts?.voiceCall ? { voiceCall: state.opts.voiceCall } : {})
    } };
  }
  resolvedMediaFor(state, extractTurnImages);
  // Files sealed at rest go plain in place for the engine (server/encryption/content-at-rest.ts):
  // this message's attachments before anything reads them; the bot's memory
  // files in parallel with the rest of the setup, awaited before the engine
  // starts (below).
  if (!state.warmOnly && supportsWorkspaceFiles(state.instance.driverKind)) void holdBotMemoryPlain(state.bot.id, turnHolder(state.threadId));
  const usesNativeImageInput = state.instance.adapter.capabilities.nativeImageInput === true;
  const attachmentsHold = state.warmOnly ? undefined : holdTurnAttachments(state.threadId, [state.text], state.resolvedImages.images, {
    picturesByPath: state.instance.driverKind === "codex",
    // ffmpeg needs the plain video before frames are sampled after the claim.
    ...(usesNativeImageInput && state.resolvedImages.videos?.length ? { videos: state.resolvedImages.videos } : {}),
  });
  if (attachmentsHold) {
    await attachmentsHold;
    // The wait yielded: another start may have taken this slot since the
    // checks above. From here to the dispatch claim nothing yields again.
    assertTurnAdmission(state.botId, state.threadId);
  }
  state.commsDepth = state.opts?.commsDepth ?? 0;
  // 2026-10-28: every turn of an engine that mounts the agents server gets
  // it; a teammate one hop away gets it without the peer tools (peerHop).
  // The person-facing parts (setup, skill authoring, the computer choice,
  // the team roster) stay with the turns that may reach a peer.
  state.peerHop = peerHopTurn(state.commsDepth, state.coordinated);
  state.agentsMounted = state.instance.adapter.capabilities.agentsMcp === true;
  state.peerToolsMounted = state.agentsMounted && !state.peerHop;

  // Parse the person's command before the clock, page context or workplace
  // notes wrap it. The transcript keeps the submitted text.
  const inputText = usesNativeImageInput ? state.resolvedImages.text : state.text.slice(state.queuedCommandPrefix?.length);
  state.setupMode = state.peerToolsMounted && setupModeActive({ text: inputText });
  state.providerText = questionWithBrowserPage(state.setupMode ? expandSetupTurnText(inputText) : state.peerToolsMounted ? expandSwarmTurnText(inputText) : inputText, state.opts?.dataContext, state.opts?.browserPageBlock);
  state.turnImages = usesNativeImageInput ? state.resolvedImages.images : [];
  // Classify the turn where the peer paths' depth actually arrives: by the
  // time it settles, the fold has only a thread id to go on.
  if (state.commsDepth > 0) markInternalTurn(state.threadId);
  else clearInternalTurn(state.threadId);
  if (state.answer.quiet) quietTurnThreads.add(state.threadId);
  else quietTurnThreads.delete(state.threadId);
  // a task takes its name from the first thing you asked it to do
  if (!state.warmOnly && state.resolvedImages.text.trim() && !state.opts?.cardContinuation) {
    const titled = store.titleTaskFromFirstMessage(state.bot.id, state.resolvedImages.text, state.threadId);
    // Peer assignments keep their titles. The writer is resolved after
    // the reply and need not be the engine handling this turn.
    const snippet = titled?.title;
    if (shouldArmTitle({
      peer: Boolean(titled?.openedBy?.botId),
      snippet,
      request: state.resolvedImages.text,
      enabled: Boolean(titled && personalFeatureOn("llmThreadTitles", llmThreadTitlesEnabled(cfg), vaultPrincipalForThread(state.threadId))),
    })) {
      armTitleAfterReply({
        threadId: state.threadId,
        botId: state.bot.id,
        snippet: snippet!,
        request: state.resolvedImages.text,
      });
    }
  }

  // Spoken words never reach the log. A direct send says so itself; a
  // drained queue (or a continuation) carries it on the user lines it runs.
  const turnLineIds = new Set(state.opts?.excludeMessageIds ?? []);
  state.spoken = state.opts?.via === "call" || state.opts?.userMessage?.via === "call" || Boolean(state.opts?.voiceCall ?? state.opts?.userMessage?.voiceCall) ||
    (turnLineIds.size > 0 && store.messagesFor(state.threadId).some((message: any) => turnLineIds.has(message.id) && message.via === "call"));
  if (state.warmOnly) console.error(`[voice-call] warming thread ${state.threadId}`);
  else console.error(turnStartLogLine({
    botId: state.botId, text: state.resolvedImages.text, images: state.turnImages.length, depth: state.commsDepth, card: Boolean(state.opts?.cardContinuation), spoken: state.spoken,
    confidential: store.isConfidentialThread(state.threadId),
    threadId: state.threadId, conversation: conversationKind(store.taskByThread(state.botId, state.threadId)),
  }));
  state.instanceId = state.instance.instanceId;
  chooseTurnModelAndEffort(host, state);

  // read before its line is written: the verdict it is saved with (server/index-leaves/botmailConfined.ts)
  const opening = botmailConfined.opening(state.threadId, { ...state.opts, warmOnly: state.warmOnly }, state.text);
  state.userMessage = state.opts?.editedMessageId ? editOrRetry(store, state) : state.opts?.userMessage;
  if (state.userMessage && openingChanges(state.userMessage, opening)) state.userMessage = store.patchMessage(state.threadId, state.userMessage.id, opening) ?? state.userMessage;
  if (!state.userMessage) {
    state.userMessage = state.warmOnly
      ? { id: `warm-${randomUUID()}`, at: Date.now(), role: "user", kind: "text", text: "", ...(state.opts?.voiceCall ? { voiceCall: state.opts.voiceCall } : {}) }
      : state.opts?.cardContinuation
      ? { id: `card-${randomUUID()}`, at: Date.now(), role: "user", kind: "text", text: state.text }
      : store.appendMessage(state.threadId, {
          role: "user",
          kind: "text",
          text: state.text,
          replyToId: state.opts?.replyTo?.id,
          sendId: state.opts?.sendId,
          ...(state.opts?.dataContext ? { dataContext: state.opts.dataContext } : {}),
          peerAsk: state.opts?.peerAsk,
          sender: state.opts?.sender,
          ...(state.opts?.peerAsk && state.autoTurn?.pick.role === "worker" ? { autoModel: autoModelRecord(state.autoTurn.pick, Date.now()) } : {}),
          ...(state.opts?.voiceCall ? { voiceCall: state.opts.voiceCall } : {}),
          ...spokenLineFields(state.opts?.via, state.opts?.callId),
          ...(state.opts?.relayed ? { relayed: true } : {}),
          ...opening
        });
  }
  // Runtime path only (coordinator.answer is always false on the legacy
  // tree): a person's ordinary message into a thread whose coordinated
  // assignment is parked on a question IS the answer. The assignment takes
  // the words and the runtime runs the teammate's next turn itself (run
  // hook, with the answer in its envelope), so no turn starts here. Only a
  // person's own line counts: not a continuation, a wake, a routine, a peer
  // hop or an edit. The early return happens before admission — no dispatch
  // claim, request owner, busy flag or watchdog exists yet — so it settles
  // only what callers read: the message route carries the stored user line
  // in its receipt, and a drained queue holds its receipt until
  // onTurnSettled; a turn that never started publishes no completion, so
  // the drain is nudged as its own error path does (M2 in drainQueuedSends).
  state.personLine = isPersonOwnLine(state, isBotActSend);
  if (state.personLine && coordinator.answer(state.threadId, state.text)) {
    store.appendMessage(state.threadId, { role: "bot", kind: "activity", tool: { name: "Answer passed to the waiting work", ok: true } });
    settleInputRequests(state.threadId);
    state.opts?.onTurnSettled?.();
    queueMicrotask(drainQueuedSends);
    return { kind: "return", value: state.userMessage };
  }
  // The person's own line answers the sign-in requests still open in this
  // conversation (#3305): the cards settle in place and the work parked on
  // them ends, so the conversation leaves Needs you.
  if (state.personLine) answerSignInsInChat(state.bot.id, state.threadId);
  if (!state.warmOnly && state.opts?.voiceCall?.utteranceId) {
    liveVoiceUtteranceByThread.set(state.threadId, state.opts.voiceCall.utteranceId);
  }
  // Organization server (slice 3, D13): no turn without engine access. The
  // person's message stays; the thread gets the card saying why, the owner
  // a notification, and the sender an ordinary accepted send.
  state.speaker = resolveTurnSpeaker({
    speaker: state.opts?.speaker,
    sender: state.opts?.sender ?? (state.opts?.editedMessageId ? undefined : state.userMessage.sender),
    peerAsk: state.opts?.peerAsk ?? (state.opts?.editedMessageId ? undefined : state.userMessage.peerAsk),
    trigger: state.opts?.trigger,
    automationSource: state.opts?.automationSource
  });
  // an automatic recovery re-enters with these options: same speaker
  state.opts = { ...state.opts, speaker: state.speaker };
  // A voice call turn gets the hidden phone-call instruction; the first
  // written turn after a call is told the call ended. Only a person's own
  // turn: a continuation or a peer hop is not said on the phone.
  // The thread is on a live call (server/voice/voice-call-session.ts): the engine
  // may stay warm between turns.
  state.onCall = Boolean(voiceCalls.active(state.threadId)) && !state.opts?.commsDepth && !state.userMessage.peerAsk;
  state.voiceCallText = state.opts?.cardContinuation || state.opts?.commsDepth || state.userMessage.peerAsk
    ? ""
    : voiceCallSection(
      state.userMessage,
      store.activePath(state.threadId).findLast((message: any) => message.role === "user" && message.id !== state.userMessage?.id && !message.peerAsk && message.at <= state.userMessage!.at),
      state.userMessage.sender?.name ?? botUserName(state.bot),
    );
  // Organization server: where this turn's tools run, and for whom, decided
  // once (server/desktop/desktop-bridge.ts); the speaker's own attachments are
  // pointed there and small text ones given inline.
  const turnRemote = remoteComputerForTurn({
    organization: IDENTITY.kind === "perspicax",
    runOnCloud: state.opts?.runOn === "cloud" || cloudOnlyBot(state.bot.id),
    hasTeamComputer: Boolean(inheritedTeamComputer(state.bot))
  });
  // A place the person pinned from the Computer menu is where Auto starts,
  // not a lock (#2576): "dans ton sandbox" still reaches the cloud. The
  // bot's own Cloud is a starting place too (M-20261119-034): their computer,
  // in Always allow, stays one computer_select away. A place forced on the
  // turn and the bot's own Local VM or This computer stay fixed (#2842).
  const turnWorksPinned = turnWorksOn(state.plan, turnRemote.forceCloud);
  state.turnPrincipal = sandboxPrincipalForTurn({
    botOwnerPrincipalId: effectiveBotOwner(state.bot),
    confidentialOwnerPrincipalId: confidentialThreadOwner(state.threadId),
    routine: routineLineage(state.speaker),
    speakerPrincipalId: orgSpeakerPrincipal(state.bot, state.speaker)
  });
  const turnPersonAsked = !routineLineage(state.speaker) && Boolean(orgSpeakerPrincipal(state.bot, state.speaker));
  // Auto (2026-10-15; routines 2026-11-01; M-20261207-063, which replaces
  // #2670's server environment first): the person's own computer when it is
  // connected, for a routine only when it may work there unattended; else
  // the cloud. A thread opened with a workspace starts there when allowed
  // (server/computer/auto-computer.ts).
  // Which of the person's own computers their own words name (M-20261129-036):
  // "sur mon Mac", "the office PC", a name from their device rows. A name
  // settles which machine, never which kind of place: Auto still starts where
  // Auto starts (#2670) and the bot moves the turn itself, so the switch keeps
  // its reason and its audit row. Once the turn works on their computer, every
  // call of the turn there answers for the machine their words named. A name
  // that could be two of theirs names nothing: the bot asks, or picks one with
  // computer_select.
  // Only the person's own line names a machine, and only their own words: not a
  // routine, a bot hop, a peer's ask, a card continuation, a coordination line
  // or a send a bot wrote (server/turns/start-turn-person-line.test.ts). Another
  // bot's sentence must never settle which of their computers this turn works
  // on, whatever the speaker of the turn happens to be.
  const turnComputers = IDENTITY.kind === "perspicax" && state.turnPrincipal
    ? turnComputersOf(desktopBridges.devices(state.turnPrincipal))
    : [];
  const turnNamedComputer = turnComputers.length && state.personLine
    ? namedComputerIn(String(state.userMessage?.text ?? ""), turnComputers)
    : null;
  const turnPersonId = state.turnPrincipal?.trim().toLowerCase() ?? "";
  const turnKind = routineLineage(state.speaker) ? "routine" : turnPersonAsked ? "asked" : "unasked";
  const turnDevices = IDENTITY.kind === "perspicax" && turnPersonId && typeof desktopBridges.devices === "function"
    ? desktopBridges.devices(turnPersonId).flatMap((device: { key: string; kind?: string; online: boolean; access: "always" | "ask" | "never" | null; lastSeenAt: number }) => device.kind === "phone" || !device.access ? [] : [{ key: device.key, online: device.online, access: device.access, lastSeenAt: device.lastSeenAt }])
    : [];
  const vmKeys = typeof desktopBridges.localVmKeys === "function" ? desktopBridges.localVmKeys(turnPersonId) : null;
  const turnOrderDevices = vmKeys ? turnDevices.map((device: { key: string }) => ({ ...device, localVm: vmKeys.has(device.key) })) : turnDevices;
  // Where this turn starts: one rule (shared/turn-start.ts), which a
  // routine's settings, its editor and its check also read (#7933). The
  // pinned start, the bot's own order, the person's saved order, then Auto.
  const turnBegins = turnStart({
    organization: IDENTITY.kind === "perspicax",
    forcedCloud: turnRemote.forceCloud,
    person: Boolean(turnPersonId),
    principal: Boolean(state.turnPrincipal),
    bot: state.bot,
    worksOn: turnWorksPinned,
    pinned: Boolean(state.plan.pinned),
    wanted: () => autoWorkspaceWanted(state.bot, state.threadId),
    personOrder: typeof desktopBridges.orderOf === "function" ? desktopBridges.orderOf(turnPersonId) : null,
    devices: turnOrderDevices,
    kind: turnKind,
    sandboxConfigured: Boolean(userSandbox),
    desktopConnected: () => desktopBridges.connected(turnPersonId),
    desktopUnattended: () => desktopBridges.unattended?.(turnPersonId) ?? true,
    browserAvailable: state.plan.browser,
    autoStart: autoStartTarget,
  });
  const turnPinnedStart = turnBegins.pinnedStart;
  const turnWorks = turnBegins.works;
  const botAdmission = turnBegins.admission;
  const turnAutoWanted = turnBegins.wanted;
  const turnOrder = turnBegins.order;
  const turnAutoStart = turnBegins.start;
  state.turnPlace = decideWorkplace({
    desktopTargeted: turnAutoStart ? turnAutoStart.target === "this_computer" || turnAutoStart.target === "local_vm" : turnWorks.fixed === "local" || turnWorks.fixed === "vm",
    routine: routineLineage(state.speaker),
    principal: state.turnPrincipal,
    personAsked: turnPersonAsked
  });
  const namedKey = turnNamedComputer?.key ?? projectComputerKey(turnProject(state.bot, state.threadId, () => effectiveBotOwner(state.bot)), turnComputers) ?? null; // their words, then the project's computer
  const turnOrderKey = botAdmission ? (botAdmission.fromOrder ? botAdmission.pinKey : null) : turnOrder && turnAutoStart?.target === "this_computer" && turnOrder.first === "this_computer" ? turnOrder.key : null;
  const turnOrderPin = !namedKey && (botAdmission ? botAdmission.fromOrder : turnOrderKey !== null)
    ? { tokens: desktopBridges.orderOf(turnPersonId) ?? [], kind: turnKind }
    : null;
  state.turnAuto = autoComputerStateFor(state.turnPlace, turnWorks, routineLineage(state.speaker), turnAutoStart, state.plan.browser, turnComputers, namedKey ?? botAdmission?.pinKey ?? turnOrderKey ?? undefined, turnOrderPin, botAdmission?.places);
  // #2763: a continuation after select_computer goes on with the request's moves.
  if (state.turnAuto && state.opts?.computerSelectionContinuation) state.turnAuto = carryAutoComputerMoves(state.turnAuto, state.opts.computerMovesSoFar);
  // #2762: the refusals of a move speak the language of the person's message.
  if (state.turnAuto) state.turnAuto = { ...state.turnAuto, language: turnLanguage(state.userMessage?.text, languageOfPerson(state.turnPrincipal)) };
  // #4100: the person's own message while they listen in this conversation
  // carries the transcript so far (server/listening/listening-turn.ts).
  if (!state.warmOnly && !state.opts.cardContinuation && !state.opts.commsDepth && !state.opts.automationSource && !state.userMessage.peerAsk && !routineLineage(state.speaker)) {
    state.providerText = listeningSoFarFor(state.threadId, orgSpeakerPrincipal(state.bot, state.speaker), state.providerText);
  }
  if (state.userMessage.unproven && !state.opts.cardContinuation) state.providerText = unprovenLineText(state.providerText, state.userMessage.application); // nothing proves who sent it: the model is told so
  // Each call turn's words carry the call mark themselves: a live session
  // gets the volatile call section only when it changed, so from the second
  // call turn on the section alone never reached the engine.
  if (state.userMessage.voiceCall && !state.opts.cardContinuation && !state.opts.commsDepth && !state.userMessage.peerAsk) {
    state.providerText = voiceCallTurnPrompt(state.providerText, state.userMessage.voiceCall);
  }
  // A greeting, thanks or small talk alone (server/small-talk.ts) asks for
  // no action: the engine is told so, and the cloud computer is not woken.
  state.smallTalk = !state.warmOnly && !state.opts.cardContinuation && !state.opts.commsDepth && !state.opts.automationSource && !state.userMessage.peerAsk
    && !state.userMessage.voiceCall && !routineLineage(state.speaker) && isSmallTalk(state.userMessage.text, state.bot.name);
  if (state.smallTalk) state.providerText += SMALL_TALK_TURN_NOTE;
  if (!state.opts.cardContinuation && !state.warmOnly) {
    // Pictures ride as image input only on Claude Code, which reads them for
    // sure; another engine gets the saved picture files to read instead.
    const office = officeTurnText(state.providerText, state.turnPlace.principal, usesNativeImageInput && state.instance.driverKind === "claudeAgent", state.turnImages);
    state.providerText = office.text;
    state.turnImages.push(...office.images);
  }
  // `opensNoFiles`: an engine with no file tools must be handed the text of a
  // small upload in the message itself (server/index-leaves/soloArchiveText.ts).
  state.placedText = state.opts.cardContinuation ? { text: state.providerText, staging: null } : workplaceTurnText(state.providerText, state.turnPlace, state.text, !supportsWorkspaceFiles(state.instance.driverKind), IDENTITY.kind === "perspicax" ? projectStagedFiles(state.bot.id, turnProject(state.bot, state.threadId, () => effectiveBotOwner(state.bot))) : []); // a project's binary files ride the attachments' copy (server/projects/project-files-staging.ts)
  state.providerText = withWorkplaceNote(state.placedText.text, state.turnPlace, state.turnAuto, state.bot.id, state.threadId);
  // The engine's container runs in UTC: tell it the time where its person is
  // (server/turns/turn-clock.ts), so times are said in their zone. The
  // dispatch reads it again when it hands the turn to the engine.
  const clockZone = state.opts.cardContinuation || !turnClockEnabled() ? null : turnZoneFor(state.bot, state.speaker);
  if (clockZone) {
    const clocked = withTurnClock(state.providerText, new Date(), clockZone);
    if (clocked !== state.providerText) state.turnClock = turnClockIn(clocked, clockZone);
    state.providerText = clocked;
  }
  // A question about Sagax itself: the sagax_help lookup runs here, before
  // the engine, so it answers in one model round (server/self-knowledge/help-prefetch.ts).
  if (state.personLine && !state.warmOnly && !state.smallTalk && !state.opts.cardContinuation && !state.opts.commsDepth && !state.userMessage.peerAsk) {
    const organization = IDENTITY.kind === "perspicax";
    const speakerId = organization ? orgSpeakerPrincipal(state.bot, state.speaker) : null;
    const person = speakerId ? principals.byId(speakerId) : null;
    const role = !organization || !person ? null : person.local === true || person.orgRole === "admin" ? "admin" : "member";
    // #4215: the lookup is its own part of the turn's queue (help), so a
    // slow one is named on the latency line instead of hiding in admit
    turnTrace(state.threadId, "help-start");
    const prefetched = withHelpPrefetch(state.providerText, state.userMessage.text, await bundledKnowledgeIndex().catch(() => null), {
      organization, role, perspicaxTools: organization && Boolean(speakerId), release: releaseVersion()
    });
    turnTrace(state.threadId, "help-prefetched");
    if (prefetched.ids.length) {
      state.providerText = prefetched.text;
      console.error(`[help-prefetch] thread=${state.threadId} sections=${prefetched.ids.length}`);
    }
  }
  // A compaction summarizes with the bot's engine too, so it is gated like
  // a turn, and so is a fresh delegated turn (a hop, as ask_bot's is); other
  // card continuations resume a turn already admitted.
  const freshHop = Boolean(state.opts.coordination && !state.opts.coordination.resumed);
  const accessRefusal = state.opts.cardContinuation && !state.opts.compactOnly && !freshHop ? null
    : orgEngineRefusal(state.bot, state.instance, state.speaker, state.routineModel ?? state.bot.modelSelection.model) ?? ownerModelOfflineRefusal(state.bot, state.instance, state.speaker, state.routineModel ?? state.bot.modelSelection.model);
  if (accessRefusal) {
    if (state.warmOnly) {
      console.error(`[voice-call] warm skipped: ${accessRefusal.reason}`);
      state.opts?.onWarmSettled?.(false);
      return { kind: "return", value: state.userMessage };
    }
    if (!state.opts.cardContinuation && !state.opts.userMessage) {
      state.userMessage = store.patchMessage(state.threadId, state.userMessage.id, { refusedBeforeDispatch: true });
    }
    state.engine = engineDisplayName(state.instance);
    // A backup the usage-limit failover picked: one plain error, no card.
    state.backupRefused = limitBackupRefusedInThread(state.botId, state.threadId, state.speaker);
    state.card = accessCardFor(state.bot, accessRefusal, state.engine);
    if (!state.backupRefused && !repeatsShownFailure(store.messagesFor(state.threadId), { role: "bot", kind: "access", access: state.card }, state.bot.id)) {
      store.appendMessage(state.threadId, {
        role: "bot",
        kind: "access",
        access: state.card
      });
    }
    state.notice = state.backupRefused ?? engineAccessNotice(accessRefusal.reason, state.engine, accessRefusal);
    const refusedRun = routineLineage(state.speaker) ? activeRoutineRunForThread(state.threadId)?.id : undefined;
    notifyAccess(deliverableNotification("turn-failed", state.bot, state.threadId, state.notice, { avatarUrl: state.bot.avatarUrl, personTurn: state.personLine === true }), state.card, refusedRun);
    console.error(`[omb-turn] bot=${state.botId} refused: ${accessRefusal.reason}${accessRefusal.cause ? `/${accessRefusal.cause}` : ""} (${state.instance.instanceId})`);
    state.opts?.coordination?.settle({ ok: false, text: state.notice });
    state.opts?.onDispatchError?.(state.notice);
    state.opts?.onTurnSettled?.();
    return { kind: "return", value: state.userMessage };
  }
  // Auto: one discreet line when this turn starts on another place than the
  // thread last showed, or could not start where it was sent. A bot whose
  // own Works on is Cloud starting there says nothing its setting does not.
  const botCloudStart = !state.plan.pinned && turnPinnedStart === "cloud" && !turnAutoStart?.fallback;
  if (state.turnAuto?.auto && turnAutoStart && !botCloudStart && !state.warmOnly && !state.opts.cardContinuation) noteAutoWorkspace(state.threadId, turnAutoStart, turnAutoWanted !== null);
  state.recoveryUserMessageId = state.opts?.coordination
    ? store.activePath(state.threadId).findLast((m: any) => m.role === "user" && m.kind === "text")?.id
    : state.userMessage.id;
  // Auto: the pick is this thread's now that the turn is admitted, and
  // work handed out gets its activity row (which model, and why).
  if (state.autoTurn) {
    const earlierPick = store.taskByThread(state.bot.id, state.threadId)?.autoModel;
    store.patchTask(state.bot.id, state.threadId, { autoModel: autoModelRecord(state.autoTurn.pick, Date.now()) });
    autoTurnsByThread.set(state.threadId, { payer: state.autoTurn.payer, entry: { instanceId: state.autoTurn.pick.selection.instanceId, model: state.autoTurn.pick.selection.model } });
    // The person's own turn (2026-10-29): the words decide the model, so a
    // turn that runs on another model than the last one says so in one
    // line (the chip and the picker say it on the first turn).
    const ownTurnMoved = state.autoTurn.pick.role === "orchestration" && earlierPick !== undefined &&
      (earlierPick.instanceId !== state.autoTurn.pick.selection.instanceId || earlierPick.model !== state.autoTurn.pick.selection.model);
    if ((state.autoTurn.pick.role === "worker" || ownTurnMoved) && !state.warmOnly && !state.autoContinuing) {
      store.appendMessage(state.threadId, {
        role: "bot",
        kind: "activity",
        autoModel: autoModelRecord(state.autoTurn.pick, Date.now()),
        tool: { name: `notice: ${explainPick(state.autoTurn.pick)}`, ok: true }
      });
    }
  } else {
    autoTurnsByThread.delete(state.threadId);
    // The photo model answered instead of the model the chip
    // names, so the turn says it in one line (a card's continuation said it).
    if (state.photoPick && !state.warmOnly && !state.opts?.cardContinuation && !state.opts?.computerSelectionContinuation) {
      store.appendMessage(state.threadId, {
        role: "bot",
        kind: "activity",
        autoModel: autoModelRecord(state.photoPick, Date.now()),
        tool: { name: `notice: ${explainPick(state.photoPick)}`, ok: true }
      });
    }
  }
  return claim(state);
  };
}

/** The model, effort, variant and context size this turn runs at, and the
 * receipt of what it runs on: the bot's own selection, or its routine's. */
function chooseTurnModelAndEffort(host: StartTurnHost, state: TurnState): void {
  const {
    assertModelVariantSupported,
    effortAcceptedByEngine,
    effortForModel,
    routineEffortForTurn,
    routineModelForTurn,
    routineSubagentModelForTurn,
    turnContextWindow,
    turnModelRequested,
    turnRunByThread,
    turnRunFor,
    voiceCalls,
  } = host;
  // A turn always runs on the bot's own engine, model, effort and variant,
  // wherever it works: a cloud computer is a tool it mounts, never a reason
  // to swap the engine (the provider_not_configured incident).
  state.model = state.bot.modelSelection.model;
  // 2026-11-04: a routine run uses its routine's model on the bot's own
  // engine (a limit takeover wins). Chat on the bot keeps the bot's model.
  const routineModel = state.warmOnly ? null : routineModelForTurn?.(state.bot.id, state.threadId, state.instance);
  if (routineModel?.model) {
    state.model = routineModel.model;
    state.routineModel = routineModel.model;
  }
  // #2038: per-routine Claude sub-agent override (does not change the main model).
  const routineSubagent = state.warmOnly ? null : routineSubagentModelForTurn?.(state.bot.id, state.threadId, state.instance);
  if (routineSubagent && "model" in routineSubagent) state.routineSubagentModel = routineSubagent.model;
  const routineEffort = state.warmOnly ? null : routineEffortForTurn?.(state.bot.id, state.threadId, state.instance, state.model);
  state.routineEffort = routineEffort?.effort;
  const askedEffort = effortForEngine(state.routineEffort ?? state.bot.modelSelection.effort, state.instance.adapter.capabilities.effortLevels);
  state.variant = state.routineModel || state.routineEffort ? undefined : state.bot.modelSelection.variant;
  // What this turn runs on, kept for the bot text it writes (a quiet line
  // under the reply shows it). The stamped effort is the one that runs: a
  // remembered level this model does not take (D-20261222-004) is filtered
  // here too, the model's own default runs and the stamp stays true.
  const stampedEffort = effortForModel(askedEffort, state.instance.models.options.find((option: any) => option.id === state.model), state.instance.adapter.capabilities.effortLevels);
  if (!state.warmOnly) turnRunByThread.set(state.threadId, turnRunFor({ ...state.bot.modelSelection, model: state.model, effort: stampedEffort, variant: state.variant }, turnModelRequested.get(state.threadId)));
  assertModelVariantSupported({ variant: state.variant, effort: askedEffort }, state.instance.adapter.capabilities);
  // A selection can be persisted while its engine is offline. Re-check when
  // the engine returns so an old or unsupported value never reaches a CLI.
  if (askedEffort && !effortAcceptedByEngine(askedEffort, state.instance.adapter.capabilities.effortLevels ?? [])) {
    throw Object.assign(
      new Error(`effort "${askedEffort}" is not offered by this bot's engine — choose another level in settings`),
      { status: 409 },
    );
  }
  // The engine takes it but this model may not (shared/model-capabilities.ts):
  // then nothing is sent and the model runs at its own default.
  // On a live call a bot whose effort nobody chose reasons at the engine's
  // low level, the warm that prepares the call's process included (one
  // launch for both); a chosen effort stays (server/turns/turn-effort.ts).
  const callTurn = Boolean(voiceCalls.active(state.threadId)) && !state.opts?.automationSource && !state.opts?.commsDepth &&
    !(state.opts?.peerAsk ?? state.opts?.userMessage?.peerAsk);
  const turnEffortAsked = askedEffort ?? (callTurn
    ? effortForTurn({ kind: "call", driverKind: state.instance.driverKind, levels: state.instance.adapter.capabilities.effortLevels })
    : undefined);
  state.effort = effortForModel(turnEffortAsked, state.instance.models.options.find((option: any) => option.id === state.model),
    state.instance.adapter.capabilities.effortLevels);
  // #4417: the context size this turn runs at (shared/context-size.ts),
  // read each turn so a change applies to the bot's next one
  state.contextWindow = turnContextWindow?.(state.bot, state.instance, state.model);
}

/** The person's own line: not a continuation, a wake, a routine, a peer hop,
 * an edit, a line nothing proves they sent (`unproven`), nor (0.8.46) a line a bot's act wrote as the person, which must
 * never answer a question parked on the person (2026-11-04). */
export function isPersonOwnLine(state: { opts?: { coordination?: unknown; cardContinuation?: unknown; automationSource?: unknown; compactOnly?: unknown; computerSelectionContinuation?: unknown; editedMessageId?: unknown; peerAsk?: unknown; unproven?: unknown; sendId?: string }; warmOnly?: unknown; commsDepth?: unknown; userMessage: { peerAsk?: unknown; unproven?: unknown } },
  isBotActSend: (sendId: string | undefined) => boolean): boolean {
  return !state.opts?.coordination && !state.opts?.cardContinuation && !state.opts?.automationSource && !state.opts?.compactOnly
    && !state.opts?.computerSelectionContinuation && !state.opts?.editedMessageId && !state.warmOnly && !state.commsDepth && !state.opts?.peerAsk && !state.userMessage.peerAsk
    && !state.opts?.unproven && !state.userMessage.unproven && !isBotActSend(state.opts?.sendId);
}
