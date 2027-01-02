// #1388 wave 4 step 3: explicit TurnState for startTurn phases.
// Fields are declared up front and mutated only through this object.
// Leaf modules take TurnState plus host deps; they must not close over
// orchestrator locals or Object.assign partial contexts.
import type { TurnClock } from "./turn-clock.ts";
import type { EngineConfinement } from "./unproven-turn.ts";

export type StartTurnFn = (botId: string, text: string, opts?: any) => Promise<any>;

/**
 * Mutable bag for one startTurn invocation. Every cross-phase field lives
 * here before try so catch/finally and stream post-dispatch never hit TDZ.
 */
export type TurnState = {
  // Call inputs (immutable intent; opts may be replaced for routine continue).
  botId: string;
  text: string;
  opts: any;
  startTurn: StartTurnFn;

  // Admission / prepare fields (former shared lets).
  agentsMounted: any;
  answer: any;
  autoBaseSelection: any;
  autoTurn: any;
  backupRefused: any;
  bot: any;
  boundedCoordination: any;
  card: any;
  commsDepth: any;
  computerSkipped: any;
  continuingRoutine: any;
  coordinated: any;
  dispatchClaimId: any;
  effort: any;
  contextWindow: any;
  engine: any;
  guestConfined: any;
  /** How the engine runs a confined turn (unproven-turn.ts). */
  engineConfinement: EngineConfinement;
  /** Where the line came from, when nothing proves its sender (botmailConfined.unprovenBy). */
  unprovenBy: string | null;
  instance: any;
  instanceId: any;
  levels: any;
  maySelectComputer: any;
  model: any;
  /** 2026-11-04: the routine's model this turn runs on (shared/routine-model.ts), else undefined. */
  routineModel: any;
  /** #2038: per-routine Claude sub-agent model override (RoutineRun.subagentModel). */
  routineSubagentModel: any;
  routineEffort: any;
  notice: any;
  onCall: any;
  onDispatchError: any;
  payer: any;
  peerHop: any;
  peerToolsMounted: any;
  skillAuthoringOffered: any;
  person: any;
  personLine: any;
  placedText: any;
  plan: any;
  profile: any;
  queuedCommandPrefix?: string;
  providerText: any;
  /** The clock note providerText carries, read again at dispatch (server/turns/turn-clock.ts). */
  turnClock: TurnClock | null;
  recoveryUserMessageId: any;
  requestMessageId: any;
  resolvedImages: any;
  resolvedAudio: any;
  resourceOwner: any;
  selection: any;
  smallTalk: any;
  source: any;
  speaker: any;
  spoken: any;
  task: any;
  threadId: any;
  toolScope: any;
  trigger: any;
  turnAuto: any;
  turnImages: any;
  turnPlace: any;
  turnPrincipal: any;
  userMessage: any;
  variant: any;
  voiceCallText: any;
  warmOnly: any;
  /** #3431: the Proactive alerts section of an owner's one-to-one turn. */
  proactiveAskPrompt: any;
  autoContinuing: boolean;
  /** #4901: a Heavy turn's team ran: the Leader's notes, and the row's tracker. */
  heavyNotes: string | undefined;
  heavyTracker: any;
  /** The model a routine run, webhook run or proactive wake a usage limit refused goes on with
   * (RoutineRun.limitTakeover, server/routines/routine-recovery.ts); its wake skips the fast pick. */
  limitTakeover: any;
  /** Sagax runs this turn on a quick model of its own pick (a call's or a wake's, #1694), not on the
   * conversation's: a limit that refuses it is that model's (limit failover's LimitDispatch.detour). */
  fastDetour: boolean;
  /** How many pictures the message this turn answers carries, when the bot has a photo model. */
  turnPhotos: number;
  /** The bot's photo model took this turn of a bot on a model its owner picked (an AutoPick, reason "photos"). */
  photoPick: any;

  activeMessages: any;
  liveBot: any;
  /** The turn's connector plan (server/connectors/turn-plan.ts), set in setup. */
  connectorPlan: any;
  prompt: any;
  tagged: any;
  /** Slugs of connected apps named in this message. A preference only. */
  preferredApps: any;
  builtPrompt: any;
  coldPrompt: any;
  computerKind: any;
  computerPromptKind: any;
  coordinationNode: any;
  coordinationPrompt: any;
  credentialPrompt: any;
  githubWithheld: any;
  /** #5976: personal MCP servers still warming when this turn's wait ended. */
  mcpStarting: any;
  /** the person's own MCP servers the address check left out, with their reasons */
  mcpLeftOut: any;
  learnPrompt: any;
  mountedComputer: any;
  packagePlaybooks: any;
  persona: any;
  perspicaxPrompt: any;
  profilePrompt: any;
  promptParts: any;
  recallPrompt: any;
  routinePrompt: any;
  sectionPeers: any;
  setupMode: any;
  skillAuthoring: any;
  skillInstructions: any;
  antigravitySkills?: import("../contracts.ts").SendTurnInput["antigravitySkills"];
  stablePrompt: any;
  streamPart: any;
  teamComputer: any;
  vpsUnavailableNote: any;
  worksInWorkspace: any;
  selectedSkills: any;
  sessionConfig: any;
  decideContext: any;
  skipComputer: any;
  localVmPreviewFor: any;
  claimAutoLocalVm: any;
  surfaceLazyClaimRejection: any;
  adoptClaimedCapture: any;
  attachLocalVm: any;
  cloudBackend: any;
  mountsLocalComputer: any;
  mountsComputerMcp: any;
  remote: any;
  inheritedComputer: any;
  namedPlace: any;
  autoVpsProblem: any;
  autoVpsReachable: any;
  checkpointCwd: any;
  dispatchTask: any;
  // Try-scoped fields that stream post-dispatch / finish may read.
  warmOk: boolean;
  /** #4456: the semantic recall query's embedding, started at setup and
   * awaited just before dispatch */
  semanticRecallPrepared: Promise<void> | undefined;
  /** #4456: the Proactive alerts section (a read of the person's watches),
   * started at setup and awaited where the tools are listed */
  proactiveAskPrepared: Promise<string> | undefined;
  browser: any;
  browserCapture: any;
  contextOrder: any;
  contextReset: any;
  contextStillPending: any;
  cwd: any;
  dispatch: any;
  /** the engine's sendTurn was called for this turn */
  engineCalled: boolean;
  dispatchContext: any;
  externalContextMarker: any;
  origin: any;
  previewCapture: any;
  record: any;
  resource: any;
  rewound: any;
  integrations: any;
  compactPrompt: any;
  /** #2037: agents pins for native tool-search deferral when not compact. */
  agentsKnownUse: any;
  /** #4527: the person whose tool keep counts this turn (server/tools/tool-keep.ts) */
  toolKeepPerson: any;
  recalled: any;
  transcript: any;
  wants: any;
  placeSource: any;
  localVmTarget: any;
  runtime: any;
  enginesRead: any;
  plannedConfig: any;
  strictResume: any;
  privateWorkspace: any;
  providerTurnId: any;
};

export type PrepareResult =
  | { kind: "return"; value: any }
  | { kind: "continue" };

export function createTurnState(init: {
  botId: string;
  text: string;
  opts?: any;
  startTurn: StartTurnFn;
}): TurnState {
  return {
    botId: init.botId,
    text: init.text,
    opts: init.opts,
    startTurn: init.startTurn,

    agentsMounted: undefined,
    answer: undefined,
    autoBaseSelection: undefined,
    autoTurn: undefined,
    backupRefused: undefined,
    bot: undefined,
    boundedCoordination: undefined,
    card: undefined,
    commsDepth: undefined,
    computerSkipped: undefined,
    continuingRoutine: undefined,
    coordinated: undefined,
    dispatchClaimId: undefined,
    effort: undefined,
    contextWindow: undefined,
    engine: undefined,
    guestConfined: undefined,
    engineConfinement: "none",
    unprovenBy: null,
    instance: undefined,
    instanceId: undefined,
    levels: undefined,
    maySelectComputer: undefined,
    model: undefined,
    routineModel: undefined,
    routineSubagentModel: undefined,
    routineEffort: undefined,
    notice: undefined,
    onCall: undefined,
    onDispatchError: undefined,
    payer: undefined,
    peerHop: undefined,
    peerToolsMounted: undefined,
    skillAuthoringOffered: undefined,
    person: undefined,
    personLine: undefined,
    placedText: undefined,
    plan: undefined,
    profile: undefined,
    providerText: undefined,
    turnClock: null,
    recoveryUserMessageId: undefined,
    requestMessageId: undefined,
    resolvedImages: undefined,
    resolvedAudio: undefined,
    resourceOwner: undefined,
    selection: undefined,
    smallTalk: undefined,
    source: undefined,
    speaker: undefined,
    spoken: undefined,
    task: undefined,
    threadId: undefined,
    toolScope: undefined,
    trigger: undefined,
    turnAuto: undefined,
    turnImages: undefined,
    turnPlace: undefined,
    turnPrincipal: undefined,
    userMessage: undefined,
    variant: undefined,
    voiceCallText: undefined,
    warmOnly: undefined,
    proactiveAskPrompt: undefined,
    autoContinuing: false,
    heavyNotes: undefined,
    heavyTracker: undefined,
    limitTakeover: undefined,
    fastDetour: false,
    turnPhotos: 0,
    photoPick: null,

    activeMessages: undefined,
    liveBot: undefined,
    connectorPlan: undefined,
    prompt: undefined,
    tagged: undefined,
    preferredApps: undefined,
    builtPrompt: undefined,
    coldPrompt: undefined,
    computerKind: undefined,
    computerPromptKind: undefined,
    coordinationNode: undefined,
    coordinationPrompt: undefined,
    credentialPrompt: undefined,
    githubWithheld: undefined,
    mcpStarting: undefined,
    mcpLeftOut: undefined,
    learnPrompt: undefined,
    mountedComputer: undefined,
    packagePlaybooks: undefined,
    persona: undefined,
    perspicaxPrompt: undefined,
    profilePrompt: undefined,
    promptParts: undefined,
    recallPrompt: undefined,
    routinePrompt: undefined,
    sectionPeers: undefined,
    setupMode: undefined,
    skillAuthoring: undefined,
    skillInstructions: undefined,
    stablePrompt: undefined,
    streamPart: undefined,
    teamComputer: undefined,
    vpsUnavailableNote: undefined,
    worksInWorkspace: undefined,
    selectedSkills: undefined,
    sessionConfig: undefined,
    decideContext: undefined,
    skipComputer: undefined,
    localVmPreviewFor: undefined,
    claimAutoLocalVm: undefined,
    surfaceLazyClaimRejection: undefined,
    adoptClaimedCapture: undefined,
    attachLocalVm: undefined,
    cloudBackend: undefined,
    mountsLocalComputer: undefined,
    mountsComputerMcp: undefined,
    remote: undefined,
    inheritedComputer: undefined,
    namedPlace: undefined,
    autoVpsProblem: undefined,
    autoVpsReachable: undefined,
    checkpointCwd: undefined,
    dispatchTask: undefined,
    warmOk: false,
    semanticRecallPrepared: undefined,
    proactiveAskPrepared: undefined,
    browser: undefined,
    browserCapture: undefined,
    contextOrder: undefined,
    contextReset: undefined,
    contextStillPending: undefined,
    cwd: undefined,
    dispatch: undefined,
    engineCalled: false,
    dispatchContext: undefined,
    externalContextMarker: undefined,
    origin: undefined,
    previewCapture: undefined,
    record: undefined,
    resource: undefined,
    rewound: undefined,
    integrations: undefined,
    compactPrompt: undefined,
    agentsKnownUse: undefined,
    toolKeepPerson: undefined,
    recalled: undefined,
    transcript: undefined,
    wants: undefined,
    placeSource: undefined,
    localVmTarget: undefined,
    runtime: undefined,
    enginesRead: undefined,
    plannedConfig: undefined,
    strictResume: undefined,
    privateWorkspace: undefined,
    providerTurnId: undefined,
  };
}
