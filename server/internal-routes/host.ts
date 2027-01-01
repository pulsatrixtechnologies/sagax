// ── The internal routes (server/internal-routes/, lot L8 of the split) ──
// The INTERNAL_ROUTES array server/index.ts built inline: the routes the
// bot's own tools reach (agent sessions, recall, skills, connectors, memory,
// environments, sessions, requests, rooms, integrations, messages...). The
// factory takes the server's singletons as deps (server/host/README.md,
// rule 1); index.ts keeps the two later pushes and the leaf host getter.
import { runMacAppCall } from "../../electron/mac-apps.mjs";
import { approvalModeFor } from "../../shared/approval-mode.ts";
import { credentialIsConfigured } from "../../shared/credential-request.ts";
import { VAULT_LOGIN_TARGET } from "../../shared/credential-vault.ts";
import { memeRepliesEnabled } from "../../shared/memes.ts";
import { ASK_CHOICE_TOOL, askChoiceProseLinked } from "../../shared/options-card.ts";
import { permissionRefusal } from "../../shared/permissions.ts";
import { checkPersonQuote } from "../../shared/primary-request.ts";
import { isStreamSegment } from "../../shared/single-stream.ts";
import { SETTINGS_ACTION_CLASS } from "../../shared/step-up.ts";
import { threadRefUrl } from "../../src/lib/thread-refs.ts";
import { appendAdminAction } from "../activity/admin-activity.ts";
import { cardPosted, postedCardWaits } from "../approvals/card-turn-handoff.ts";
import { ATTACHMENTS_DIR, readAttachment, saveAudio } from "../attachments/attachments.ts";
import { attachmentDeliveryWords } from "../bots/attachment-delivery-words.ts";
import { receptionAskOutcome } from "../bots/public-reception.ts";
import { browserNavigationRefusal } from "../browser/browser-navigation.ts";
import { myChromeToolRefusal, runMyChromeTool } from "../browser/my-chrome/pilot.ts";
import { autoComputerToolRefusal } from "../computer/auto-computer.ts";
import { cloudComputerRpc } from "../computer/cloud-computer-tools.ts";
import { containerExec, containerRuntimeStatus } from "../computer/container-computer.ts";
import { turnComputersOf } from "../computer/device-choice.ts";
import { DATA_DIR, builtInBrowserEnabled, mcpCallTimeoutMinutes, meetingNotetakerEnabled, skillAuthoringEnabled, skillsLibraryEnabled } from "../config.ts";
import { deciderReady } from "../decider/index.ts";
import { appendDecision } from "../decision-log.ts";
import { handleDesktopBridgeMcp } from "../desktop/desktop-bridge-tools.ts";
import { requestOnTurnDesktop } from "../desktop/named-mac-tools.ts";
import { PERSPICAX_TOOL_NAMES } from "../drivers/agents-catalog.ts";
import { releaseVersion } from "../environment.ts";
import { githubTokenKind } from "../github/github-connect.ts";
import { bindImessageMessage } from "../imessage/imessage-cards.ts";
import { handleMessagesMcp } from "../imessage/imessage-mcp.ts";
import { readMessagesSettings } from "../imessage/imessage-settings.ts";
import { idempotencyKeyOf } from "../index-leaves/delegateOnRuntime.ts";
import { createOrgReadRoutes } from "../index-leaves/orgUsageRoutes.ts";
import { validatePageActions } from "../index-leaves/pageActionsHost.ts";
import { addDisabledMcpServer } from "../mcp/mcp-registry.ts";
import { updateGroupMemory } from "../memory/group-memory.ts";
import { messageAttachmentTags } from "../messages/message-file.ts";
import { blockedTarget, summarize, withBotNotify } from "../notify.ts";
import { pageRecordHost } from "../pages/page-records.ts";
import { pageOwnerFor } from "../pages/published-pages.ts";
import { PEER_ACCESS_HELP, archivedAgent, canAccessBot, canAccessTeam, canReachPeer, peerAllowed, peerInScope } from "../peers/peer-roster.ts";
import { enginePluginCommandRefusal } from "../people/person-integrations.ts";
import { personDisplayName } from "../people/viewer-identity.ts";
import { readPersonalCopy } from "../personal-copy.ts";
import { createPhoneLineContactInternalRoute } from "../phone/phone-line-contacts.ts";
import { phoneToolTurn } from "../phone/phone-tools.ts";
import { askTurnRefusal } from "../proactive/proactive-ask.ts";
import { summarizeSessions } from "../recall/session-summary.ts";
import { redactSecretsInText } from "../redact.ts";
import { supportFolderOwner } from "../remote-support/remote-session-probe.ts";
import { createArtifactInternalRoutes } from "../routes/artifacts.ts";
import { createBotTaskInternalRoutes } from "../routes/bot-task-list.ts";
import { createClaudeArtifactInternalRoutes } from "../routes/claude-artifacts.ts";
import { createConnectorSetupInternalRoutes } from "../routes/connector-setup.ts";
import { createCredentialVaultInternalRoutes } from "../routes/credential-vault-internal.ts";
import { createEventSubscriptionsInternalRoutes } from "../routes/event-subscriptions-internal.ts";
import { createHostComputerInternalRoutes } from "../routes/host-computers.ts";
import { createAgentSessionRoutes } from "../routes/internal-agent-sessions.ts";
import { createInternalBotChatRoutes } from "../routes/internal-bot-chat.ts"; import { connectorAccountsForTurn } from "./connector-accounts.ts";
import { createCallConnectorInternalRoute, createConnectorsInternalRoutes } from "../routes/internal-connectors.ts";
import { copyProgressPatch } from "../routes/internal-environments-shared-computers.ts";
import { createInternalEnvironmentsRoutes } from "../routes/internal-environments.ts";
import { createInternalIntegrationsRoutes } from "../routes/internal-integrations.ts";
import { createInternalMemoryRoutes, type InternalMemoryDeps } from "../routes/internal-memory.ts";
import { createInternalMessagePersonRoutes } from "../routes/internal-message-person.ts";
import { createInternalMessageUserRoutes } from "../routes/internal-message-user.ts";
import { createInternalRequestsRoutes } from "../routes/internal-requests.ts";
import { createInternalRoomsRoutes } from "../routes/internal-rooms.ts";
import { createInternalSessionsRoutes } from "../routes/internal-sessions.ts";
import { createMcpAuditInternalRoutes } from "../routes/mcp-audit-internal.ts";
import { createMeetingInternalRoutes } from "../routes/meeting-internal.ts";
import { createSendMemeInternalRoutes } from "../routes/memes-internal.ts";
import { createOpenApiInternalRoutes } from "../routes/openapi-internal.ts";
import { createPerspicaxClaimsInternalRoutes } from "../routes/perspicax-claims-internal.ts";
import { createPerspicaxToolInternalRoutes } from "../routes/perspicax-tool-internal.ts";
import { createPhoneToolInternalRoutes } from "../routes/phone-tools.ts";
import { createPrimaryApprovalsInternalRoutes } from "../routes/primary-approvals-internal.ts";
import { createProactiveAskInternalRoutes } from "../routes/proactive-ask.ts";
import { createProgressInternalRoutesFromStore as createProgressInternalRoutes } from "../routes/progress-internal.ts";
import { createRecallTopicInternalRoutes } from "../routes/recall-topic-internal.ts";
import { createRemoteSessionInternalRoutes } from "../routes/remote-sessions.ts";
import { createRouteMessageInternalRoutes } from "../routes/route-message-internal.ts";
import { createRoutineRunInternalRoutes } from "../routes/routine-run-internal.ts";
import { createSelfKnowledgeInternalRoutes } from "../routes/self-knowledge-internal.ts";
import { createSettingsActionsInternalRoutes } from "../routes/settings-actions-internal.ts";
import { createShapeAvatarGenerateInternalRoutes } from "../routes/shape-avatar-generate.ts";
import { createSkillsFindInternalRoutes } from "../routes/skills-find-internal.ts";
import { createVideoInternalRoutes } from "../routes/video-internal.ts";
import { createRoutineCitedPathWarnings } from "../routines/routine-cited-paths-place.ts";
import { routineWithoutSecretsLine } from "../routines/routine-origin.ts";
import { cardLocale } from "../routines/routine-schedule-copy.ts";
import { createRoutineTurnRule, createRoutineTurnSubmit } from "../routines/routine-turn-submit.ts";
import { standingGrantsAllowed } from "../rules/custom-rules-org.ts";
import { misusePathRefusal, misuseRefusal, misuseToolFrameText } from "../safety/misuse-guardrails.ts";
import { callAsksItself } from "../request-pipeline/unproven-action.ts"; import { safetyArm, safetyPermissionEffect, safetyToolHold } from "../safety/safety-review.ts";
import { workspaceDiskWarning } from "../sandbox/sandbox-bot-folder.ts";
import { handleUserSandboxMcp } from "../sandbox/user-sandbox-tools.ts";
import { bundledKnowledgeIndex } from "../self-knowledge/self-knowledge.ts";
import { askedChange } from "../settings-actions.ts";
import { resolvedSkillFiles } from "../skills/skills.ts";
import { recallTopicPage } from "../streams/single-stream.ts";
import { honouredPin } from "../surface.ts";
import { PeerOutcomeLedger } from "../turns/peer-outcome-relay.ts";
import { withCommandVariables } from "../vault/credential-command-env.ts";
import { fillResolverFor } from "../vault/fill-resolver.ts";
import { VideoJobError } from "../video/video-generation.ts";
import { createAgentCard } from "../widgets/chat-widgets.ts";
import { checkWidgetForTurn } from "../widgets/widget-check.ts";
import { readWorkspaceText } from "../workspace/workspace-files.ts";
import { updateDoc, updateRules } from "../workspace/workspace-tools.ts";
import { markWorkspaceUse } from "../workspace/workspace-usage.ts";
import { TASK_WORKSPACES_DIR, appendMemoryLog, memoryDate, memorySourceLabel, searchDocFiles, updateMemory, workspaceDir } from "../workspace/workspace.ts";
import { basename, dirname } from "node:path";
import type { ApprovalMode } from "../../shared/approval-mode.ts";
import type { PermissionKey } from "../../shared/permissions.ts";
import type { PersonalFeature } from "../../shared/person-settings.ts";
import type { RelayVia, WireMessage } from "../../shared/wire.ts";
import type { PersonFact } from "../achievements/achievements-mastery.ts";
import type { AdminActor } from "../activity/admin-activity.ts";
import type { FullAccessFacts } from "../approvals/full-access-gate.ts";
import type { MemberAutoReset } from "../approvals/member-auto-approval.ts";
import type { identityConfigFromEnv } from "../auth/oidc-login.ts";
import type { PrincipalRegistry } from "../auth/principals.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import type { SecurityKeys } from "../auth/security-keys.ts";
import type { BotPlugins } from "../bots/bot-plugins.ts";
import type { createBotTaskStore } from "../bots/bot-task-list.ts";
import type { createSoulSorter } from "../bots/soul-sort.ts";
import type { BrowserRuntime } from "../browser/browser-runtime.ts";
import type { MyChromeService } from "../browser/my-chrome/service.ts";
import type { AutoComputerState } from "../computer/auto-computer.ts";
import type { AutoVmClaimTable } from "../computer/auto-vm-claims.ts";
import type { ComputerControl } from "../computer/computer-control.ts";
import type { LocalVmTarget } from "../computer/container-computer.ts";
import type { SharedComputers } from "../computer/shared-computers.ts";
import type { createUserComputerRouter } from "../computer/user-computers.ts";
import type { loadConfig } from "../config.ts";
import type { createConnectorHub } from "../connectors/hub.ts";
import type { ConnectorRegistry } from "../connectors/registry.ts";
import type { ReplayEntry } from "../context/context-rebuild.ts";
import type { Handoffs } from "../context/delta-context.ts";
import type { ModelSelection, TextGenerationOptions } from "../contracts.ts";
import type { Coordinator, HandoffOpener } from "../coordinator.ts";
import type { DesktopBridges } from "../desktop/desktop-bridge.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import type { PrincipalEngineLogins } from "../engines/principal-engine-logins.ts";
import type { GithubConnectCards } from "../github/github-connect-cards.ts";
import type { GithubConnect } from "../github/github-connect.ts";
import type { ProviderRegistry } from "../harness/registry.ts";
import type { createCustomSecretVault } from "../host/custom-secrets.ts";
import type { createMcpServersHost } from "../host/mcp-servers-host.ts";
import type { createActiveGroupTurnForBot } from "../index-leaves/activeGroupTurnForBot.ts";
import type { createAddPersonalMcpServer } from "../index-leaves/addPersonalMcpServer.ts";
import type { createAdoptReservedWorkThread } from "../index-leaves/adoptReservedWorkThread.ts";
import type { createAppendSkillRequestCard } from "../index-leaves/appendSkillRequestCard.ts";
import type { createAppliesDirectly } from "../index-leaves/appliesDirectly.ts";
import type { createAskBotAndWait } from "../index-leaves/askBotAndWait.ts";
import type { createAttachmentVmForTurn } from "../index-leaves/attachmentVmForTurn.ts";
import type { createAutoAnswerStepUp } from "../index-leaves/autoAnswerStepUp.ts";
import type { createBotAtThreadCapacity } from "../index-leaves/botAtThreadCapacity.ts";
import type { createBotmailConfined } from "../index-leaves/botmailConfined.ts";
import type { createBotReaction } from "../index-leaves/botReaction.ts";
import type { createBotWireViews } from "../index-leaves/botWireViews.ts";
import type { createBrowserIntegration } from "../index-leaves/browserIntegration.ts";
import type { createCheckedModelSelection } from "../index-leaves/checkedModelSelection.ts";
import type { createClaudeAccountForPrincipal } from "../index-leaves/claudeAccountForPrincipal.ts";
import type { createComputerCallGate } from "../index-leaves/computerCallGate.ts";
import type { createComputerPreviewSurface } from "../index-leaves/computerPreviewSurface.ts";
import type { createConfinedSecretUses } from "../index-leaves/confinedSecretUses.ts";
import type { createConfirmHeldCard } from "../index-leaves/confirmHeldCard.ts";
import type { createConnectorThread } from "../index-leaves/connectorThread.ts";
import type { createCreateChannel } from "../index-leaves/createChannel.ts";
import type { createCurrentBrowserSession } from "../index-leaves/currentBrowserSession.ts";
import type { createDefaultSelection } from "../index-leaves/defaultSelection.ts";
import type { createDelegateOnRuntime } from "../index-leaves/delegateOnRuntime.ts";
import type { DelegationWatchEntry } from "../index-leaves/delegationWatchEntry.ts";
import type { ComputerSelectionTurn, DirectRequestOwner } from "../index-leaves/directTurnRecords.ts";
import type { createEngineInstalled } from "../index-leaves/engineInstalled.ts";
import type { HarnessChoice } from "../index-leaves/harnessChoice.ts";
import type { createImageProviders } from "../index-leaves/imageProviders.ts";
import type { createIncidentContext } from "../index-leaves/incidentContext.ts";
import type { createIngestEngineHook } from "../index-leaves/ingestEngineHook.ts";
import type { createInternalCapabilityIsActive } from "../index-leaves/internalCapabilityIsActive.ts";
import type { createIsUnattended } from "../index-leaves/isUnattended.ts";
import type { createKeptCardRule } from "../index-leaves/keptCardRule.ts";
import type { createLastHumanRoomMessageAt } from "../index-leaves/lastHumanRoomMessageAt.ts";
import type { createLatestFailedTurnCause } from "../index-leaves/latestFailedTurnCause.ts";
import type { createLocalVmIdleFor } from "../index-leaves/localVmIdleFor.ts";
import type { createClosedProjectsForThread, createConversationPeople, createMessageFileRootsForThread } from "../index-leaves/messageFileRootsForThread.ts";
import type { createMisuseTextRefusal } from "../index-leaves/misuseTextRefusal.ts";
import type { createMyChromeNavigationRefusal } from "../index-leaves/myChromeNavigationRefusal.ts";
import type { createNonPrimaryCreationRefusal } from "../index-leaves/nonPrimaryCreationRefusal.ts";
import type { createNotify } from "../index-leaves/notify.ts";
import type { createOfferRoomPostToBots } from "../index-leaves/offerRoomPostToBots.ts";
import type { createOnePasswordReaderFor } from "../index-leaves/onePasswordReaderFor.ts";
import type { createOpenedThreadOwner } from "../index-leaves/openedThreadOwner.ts";
import type { createOpenPersonCard } from "../index-leaves/openPersonCard.ts";
import type { createOrgJoinsRunningTurn } from "../index-leaves/orgJoinsRunningTurn.ts";
import type { createParentThreadModel } from "../index-leaves/parentThreadModel.ts";
import type { createPeerSpeaker } from "../index-leaves/peerSpeaker.ts";
import type { createPeerThreadFor } from "../index-leaves/peerThreadFor.ts";
import type { personalIntegrationDeps } from "../index-leaves/personalIntegrationDeps.ts";
import type { createPersonalStdioRelay } from "../index-leaves/personalStdioRelay.ts";
import type { createPersonClaudeArtifactCall } from "../index-leaves/personClaudeArtifactCall.ts";
import type { createPersonDirectTurn } from "../index-leaves/personDirectTurn.ts";
import type { createPersonPlaces } from "../index-leaves/personPlaces.ts";
import type { createPersonSearchRoutes } from "../index-leaves/personSearchRoutes.ts";
import type { createIndexPrimaryApprovals } from "../index-leaves/primaryApprovals.ts";
import type { createPrimaryAskedProposal } from "../index-leaves/primaryAskedProposal.ts";
import type { createPrivateRecallFilter } from "../index-leaves/privateRecallFilter.ts";
import type { createPublicGroupState } from "../index-leaves/publicGroupState.ts";
import type { createRaiseHarnessQuestion } from "../index-leaves/raiseHarnessQuestion.ts";
import type { createRelayEnginesFor } from "../index-leaves/relayEnginesFor.ts";
import type { createResolveOrgGrantee } from "../index-leaves/resolveOrgGrantee.ts";
import type { createRoomHandoffProblem } from "../index-leaves/roomHandoffProblem.ts";
import type { createRoomPostEligibility } from "../index-leaves/roomPostEligibility.ts";
import type { createRouteSteeredMessage } from "../index-leaves/routeSteeredMessage.ts";
import type { createRuntimeDelegationStatus } from "../index-leaves/runtimeDelegationStatus.ts";
import type { createSafetyReviewer } from "../index-leaves/safetyReviewer.ts";
import type { createScopedPluginFolders } from "../index-leaves/scopedPluginFolders.ts";
import type { createScopedPluginMcp } from "../index-leaves/scopedPluginMcp.ts";
import type { createScopedSkillInventory } from "../index-leaves/scopedSkillInventory.ts";
import type { createSelectableComputers } from "../index-leaves/selectableComputers.ts";
import type { createIndexSettingsActions } from "../index-leaves/settingsActions.ts";
import type { createSettleProposalByRule } from "../index-leaves/settleProposalByRule.ts";
import type { createSkillProposalPersistence } from "../index-leaves/skillProposalPersistence.ts";
import type { createSpeakerMayRunRoutineNow } from "../index-leaves/speakerMayRunRoutineNow.ts";
import type { createSpeakerOwnWordsTurn } from "../index-leaves/speakerOwnWordsTurn.ts";
import type { createStagePendingAttachments } from "../index-leaves/stagePendingAttachments.ts";
import type { createStartOrQueueOpenedThread } from "../index-leaves/startOrQueueOpenedThread.ts";
import type { createStartParallelTask } from "../index-leaves/startParallelTask.ts";
import type { StartTurnOptions } from "../index-leaves/startTurnOptions.ts";
import type { createSyncGithubForTurn } from "../index-leaves/syncGithubForTurn.ts";
import type { createSyncPluginsForTurn } from "../index-leaves/syncPluginsForTurn.ts";
import type { createTeamMemoryScope } from "../index-leaves/teamMemoryScope.ts";
import type { createTemporaryAgentSetting } from "../index-leaves/temporaryAgentSetting.ts";
import type { createTurnOrigin } from "../index-leaves/turnOrigin.ts";
import type { createTurnPluginFolders } from "../index-leaves/turnPluginFolders.ts";
import type { createUpdateChannel } from "../index-leaves/updateChannel.ts";
import type { createUserComputerSpeaking } from "../index-leaves/userComputerSpeaking.ts";
import { botNoteVoice, createSpeakVoiceNote, type createVoiceFor } from "../index-leaves/voiceFor.ts";
import type { InternalCapability } from "../index-types.ts";
import type { createMailInboundArea } from "../mail/inbound-area.ts";
import type { ManagedDesktopPolicy } from "../managed-policy.ts";
import type { StoredMcpServer } from "../mcp/mcp-registry.ts";
import type { MeetingService } from "../meetings/meeting-requests.ts";
import type { createMemeStore } from "../memes/store.ts";
import type { installConsoleMemoryMirror } from "../memory/console-memory-mirror-install.ts";
import type { TeamMemory } from "../memory/team-memory.ts";
import type { hostedModelPolicy } from "../models/hosted-models.ts";
import type { ModelRequestService } from "../models/model-requests.ts";
import type { Notification } from "../notify.ts";
import type { OrderFollowUps } from "../order-follow-ups.ts";
import type { OrgXaiMedia } from "../org/org-xai-media.ts";
import type { OutboundFeatures } from "../outbound-features.ts";
import type { attachPageLifecycle } from "../pages/page-lifecycle.ts";
import type { PageLive } from "../pages/page-live.ts";
import type { joinArtifactStores } from "../pages/page-source-store.ts";
import type { PublishedPages } from "../pages/published-pages.ts";
import type { ApprovalBus } from "../peers/peer-approval.ts";
import type { ReachablePerson } from "../people/bot-message-user.ts";
import type { PersonConnections } from "../people/person-connections.ts";
import type { TurnPersonDeps, createTurnPerson, createTurnPersonFacts } from "../people/turn-person.ts";
import type { createWorkingFolderRule } from "../people/working-folder.ts";
import type { PerspicaxDirectory } from "../perspicax/perspicax-link.ts";
import type { PerspicaxMcp } from "../perspicax/perspicax-mcp.ts";
import type { PhoneLineContactsStore } from "../phone/phone-line-contacts.ts";
import type { createPhoneToolBroker } from "../phone/phone-tools.ts";
import type { MarketplaceViewer } from "../plugins/plugin-marketplaces.ts";
import type { AskTurnFacts, ProactiveAsk } from "../proactive/proactive-ask.ts";
import type { createPersonAboutMe } from "../profiles/person-about-me.ts";
import type { ProfileRequestService } from "../profiles/profile-requests.ts";
import type { createHostComputerRouter } from "../remote-support/host-computer-router.ts";
import type { createHostComputerStore } from "../remote-support/host-computer-store.ts";
import type { createRemoteSessionService } from "../remote-support/remote-sessions.ts";
import type { installResourceUsage } from "../resource-usage/install.ts";
import type { RoomPerson } from "../rooms/room-ask-cards.ts";
import type { RoomPostBudget } from "../rooms/room-post-budget.ts";
import type { SectionChannels } from "../rooms/section-channels.ts";
import type { receiveAgentSessionEndpoint } from "../routes/internal-agent-sessions.ts";
import type { CallConnectorRan } from "../routes/internal-connectors.ts";
import type { InternalIntegrationsDeps, raiseProductKeyCard } from "../routes/internal-integrations.ts";
import type { InternalRequestsProposed } from "../routes/internal-requests-handlers.ts";
import type { InternalCapabilityView, InternalRouteHandler } from "../routes/internal-route.ts";
import type { createRoutineReadinessArea } from "../routines/readiness-deps.ts";
import type { InvestigationTurns } from "../routines/routine-investigation.ts";
import type { RoutineRequestService } from "../routines/routine-requests.ts";
import type { createRoutineRunFacts } from "../routines/routine-run-facts.ts";
import type { createRoutineZoneHelpers } from "../routines/routine-zone-helpers.ts";
import type { Routine, RoutineManager, RoutineRun } from "../routines/routines.ts";
import type { CustomRuleStore } from "../rules/custom-rules-store.ts";
import type { RuleRequestService } from "../rules/rule-requests.ts";
import type { WorkspaceTidier } from "../sandbox/sandbox-bot-folder.ts";
import type { SandboxControlHolds } from "../sandbox/sandbox-control.ts";
import type { UserSandboxManager } from "../sandbox/user-sandbox-manager.ts";
import type { PersonalSkills } from "../skills/personal-skills.ts";
import type { listStagedSkillWrites } from "../skills/skills.ts";
import type { BotRecord, GroupRecord, Message, Store, TaskRecord } from "../store.ts";
import type { Surface } from "../surface.ts";
import type { TeamSetupRequestService } from "../team/team-setup-requests.ts";
import type { installTerminalFeature } from "../terminal/terminal-install.ts";
import type { ThreadStarters } from "../threads/thread-starters.ts";
import type { ToolResults } from "../tools/tool-results.ts";
import type { WebhookManager } from "../triggers/webhooks.ts";
import type { SpeakerDerivedMap, SpeakerDerivedSet, ThreadSpeakers } from "../turns/thread-speakers.ts";
import type { TurnOwner } from "../turns/turn-resources.ts";
import type { CredentialVault } from "../vault/credential-vault.ts";
import type { VideoGenerations } from "../video/video-generation.ts";
import type { VoiceCallSessions } from "../voice/voice-call-session.ts";
import type { WidgetCheckAttempts, WidgetRenderer } from "../widgets/widget-check.ts";
import type { IncomingMessage } from "node:http";
import type { join } from "node:path";
import type { MemeScope } from "../memes/store.ts";
import type { WorkplaceDecision } from "../desktop/desktop-bridge.ts";
import type { StagingTarget, TurnAttachedFile } from "../attachments/attachment-staging.ts";
import type { TurnComputer } from "../computer/device-choice.ts";
import type { CodeChangeScope } from "../widgets/code-change.ts";

export type TurnWorkplace = {
  generation: string;
  botId: string;
  decision: WorkplaceDecision;
  /** The speaker's own attachments still to copy where the tools run. */
  staging: { target: StagingTarget; files: TurnAttachedFile[] } | null;
  /** Works on and, when Auto, the computer the bot chose with
   * computer_select (server/computer/auto-computer.ts). Absent on a solo server. */
  auto?: AutoComputerState;
  /** The servers mountUserSandbox mounted as the person's environment for
   * this turn (`sagax-environment`, `sagax-desktop`): how the approval path
   * recognizes the owner's own environment (member-environment.ts). */
  ownEnvironmentServers?: ReadonlySet<string>;
  /** Sagax mounted computer_select (`sagax-computer`) for this turn: how the
   * approval path recognizes it (member-environment.ts ownComputerChoiceCall). */
  computerChoice?: boolean;
  /** #4449: the person whose own Mac apps (`messages`) Sagax mounted for
   * this turn through their desktop app: their card, never an admin's. */
  messagesPrincipal?: string;
  /** The person's own computers, live or remembered (M-20261129-036): what
   * computer_select can name, one row per computer of theirs. */
  computers?: TurnComputer[];
  /** Which of those computers this turn's work on their machine runs on, by
   * device key. Absent: whichever of theirs is connected, as before. Every
   * desktop call of the turn routes through it (desktopBridgesRequest). */
  device?: string;
};
// Audio entries carry their transcript until the message they land on; the
// wire attachment itself has no text field.
export type ParkedTurnAttachment = NonNullable<Message["attachments"]>[number] & { text?: string };

export interface InternalRoutesHostDeps {
  achievementThreadPerson: (threadId: string) => string | null;
  activeGroupTurnForBot: ReturnType<typeof createActiveGroupTurnForBot>;
  activeRoutineRunForThread: (threadId: string) => RoutineRun | null;
  addPersonalMcpServer: ReturnType<typeof createAddPersonalMcpServer>;
  adoptReservedWorkThread: ReturnType<typeof createAdoptReservedWorkThread>;
  agentApiSecret: (...args: any[]) => any;
  agentSessionEndpoint: ReturnType<typeof receiveAgentSessionEndpoint>;
  answeredItemCard: (bot: any, target: string, key: string) => { answer?: string } | null;
  appendSkillRequestCard: ReturnType<typeof createAppendSkillRequestCard>;
  appliesDirectly: ReturnType<typeof createAppliesDirectly>;
  applyDelegatedLevel: (from: BotRecord, fromThreadId: string, target: BotRecord, threadId: string, fromNodeId?: string) => void;
  applyOwnStagedSkill: (...args: any[]) => any; approvalBus: ApprovalBus;
  approvalModeForTurn: (bot: BotRecord, peerInitiated?: boolean, threadId?: string) => ApprovalMode;
  artifactStore: ReturnType<typeof joinArtifactStores>;
  askBotAndWait: ReturnType<typeof createAskBotAndWait>;
  askKeysFor: (owning: { id: string; ownerUserId?: unknown }, threadId: string, cardThread: string) => { find: (key: string, accepts: (message: Message) => boolean) => { threadId: string; message: WireMessage } | null; remember: (key: string, cardThreadId: string, messageId: string) => void; retire: (cardThreadId: string, message: Message, reason?: string) => void };
  attachmentVmForTurn: ReturnType<typeof createAttachmentVmForTurn>;
  auditBotTarget: (botId: string) => { kind: "bot"; id: string; name?: string };
  auditRoutineRunNowBy: (actor: AdminActor, routine: Routine, run: RoutineRun) => void;
  autoAnswerStepUp: ReturnType<typeof createAutoAnswerStepUp>;
  autoComputerSelectionFor: (capability: { threadId: string; generation: string }) => AutoComputerState | null;
  autoVmClaims: AutoVmClaimTable;
  botAtThreadCapacity: ReturnType<typeof createBotAtThreadCapacity>;
  botComputerControlSnapshot: (botId: string, pinnedComputerId?: string) => { held: boolean };
  botEventDestinationCheck: ReturnType<typeof createRoutineReadinessArea>["botEventDestinationCheck"];
  botEventSubscriptions: ReturnType<typeof createRoutineReadinessArea>["botEventSubscriptions"];
  botForThread: (botId: string, threadId: string) => BotRecord | null;
  botmailConfined: ReturnType<typeof createBotmailConfined>;
  botPlugins: InstanceType<typeof BotPlugins>; botReaction: ReturnType<typeof createBotReaction>;
  botTaskStore: ReturnType<typeof createBotTaskStore>;
  botTextEngine: (botId: string, purpose: string) => { generateText: (prompt: string, options?: Pick<TextGenerationOptions, "noThinking" | "signal" | "model" | "maxTokens" | "background">) => Promise<string> } | null;
  botUserName: (bot: { ownerUserId?: unknown }) => string;
  bridgeAudit: { record: (entry: never) => unknown };
  broadcast: (payload: Record<string, unknown>, options?: { adminOnly?: boolean }) => void;
  browserIntegration: ReturnType<typeof createBrowserIntegration>;
  browserRuntime: InstanceType<typeof BrowserRuntime>;
  cardTurnHandoffDeps: () => Parameters<typeof cardPosted>[0];
  cfg: ReturnType<typeof loadConfig>;
  checkedModelSelection: ReturnType<typeof createCheckedModelSelection>;
  claimedBoatId: (capability: InternalCapability) => string | undefined;
  claimTurnResource: (owner: TurnOwner, resource: string) => boolean;
  claudeAccountForPrincipal: ReturnType<typeof createClaudeAccountForPrincipal>;
  claudeArtifactWorkspaceFile: (...args: any[]) => any;
  closedProjectsForThread: ReturnType<typeof createClosedProjectsForThread>;
  cloudGuestDriven: (threadId: string) => boolean;
  codeChangeScopeForTurn: (bot: any, threadId: string) => CodeChangeScope | undefined;
  commandVariablesFor: (botId: string, threadId: string, principalId?: string | null, turn?: string) => Record<string, string>;
  computerCallGate: ReturnType<typeof createComputerCallGate>;
  computerControl: InstanceType<typeof ComputerControl>;
  computerPreviewSurface: ReturnType<typeof createComputerPreviewSurface>;
  computerSelectionMoves: Map<string, Surface>;
  computerSelectionTurns: Map<string, ComputerSelectionTurn>;
  confidentialPerspicaxRefusal: (...args: any[]) => any;
  confinedSecretUses: ReturnType<typeof createConfinedSecretUses>; confinedWrites: ReturnType<typeof import("../approvals/confined-writes.ts").confinedWritesOf>;
  confirmHeldCard: ReturnType<typeof createConfirmHeldCard>;
  connectorCallRan: (call: CallConnectorRan) => void;
  connectorHub: () => ReturnType<typeof createConnectorHub>;
  connectorRegistry: () => InstanceType<typeof ConnectorRegistry>;
  connectorSetupContext: (...args: any[]) => any;
  connectorSetupSpeaker: (threadId: string) => string | undefined;
  connectorSetupStore: (...args: any[]) => any;
  connectorsTurnPrincipal: (botId: string, threadId: string) => string;
  icloudForTurn: ReturnType<typeof import("../index-leaves/icloudForTurn.ts").createIcloudForTurn>;
  connectorThread: ReturnType<typeof createConnectorThread>;
  consoleEngineAllowed: (instanceId: string) => boolean;
  consoleMemoryMirror: ReturnType<typeof installConsoleMemoryMirror>;
  conversationPeople: ReturnType<typeof createConversationPeople>;
  coordinationRequestId: (threadId: string) => string | undefined; coordinator: Coordinator;
  createChannel: ReturnType<typeof createCreateChannel>;
  credentialVault: InstanceType<typeof CredentialVault>;
  currentBrowserSession: ReturnType<typeof createCurrentBrowserSession>;
  customRules: InstanceType<typeof CustomRuleStore>;
  customSecretVault: ReturnType<typeof createCustomSecretVault>;
  defaultSelection: ReturnType<typeof createDefaultSelection>;
  delegateOnRuntime: ReturnType<typeof createDelegateOnRuntime>;
  delegationWatch: Map<string, DelegationWatchEntry>;
  desktopBridges: InstanceType<typeof DesktopBridges>;
  directRequestOwners: Map<string, DirectRequestOwner>;
  effectiveBotOwner: (bot: { ownerUserId?: unknown }) => string;
  effectiveBrowserProfile: (botId: string, profile: string | undefined) => string | undefined;
  engineDisplayName: (instance: { displayName?: string; driverKind: string }) => string;
  engineEligibility: (bot: BotRecord) => string | undefined;
  engineInstalled: ReturnType<typeof createEngineInstalled>;
  engineLogins: PrincipalEngineLogins | null;
  externalCompletion: (capability: InternalCapability) => { completionOwner?: "external" };
  folderInstance: (driver: string, accountId: string) => string | undefined;
  fullAccessForSource: (botId: string, threadId: string) => boolean;
  fyiReplyThreads: Set<string>; getLeafHost: () => Record<string, any>;
  githubConnect: InstanceType<typeof GithubConnect>;
  githubConnectCards: InstanceType<typeof GithubConnectCards>;
  groupMemoryWritable: (group: GroupRecord | undefined, botId: string) => boolean;
  handoffOpener: (capability: Pick<InternalCapability, "botId" | "threadId" | "externalRuntime">, threadId: string) => HandoffOpener | undefined;
  handoffs: InstanceType<typeof Handoffs>; harnessQuestionThread: (threadId: string) => boolean;
  heartbeat: ReturnType<typeof createRoutineReadinessArea>["heartbeat"];
  holdConnectorCall: (...args: any[]) => any;
  hostComputers: ReturnType<typeof createHostComputerRouter>;
  hostComputerStore: ReturnType<typeof createHostComputerStore>;
  hostedModels: ReturnType<typeof hostedModelPolicy>;
  IDENTITY: ReturnType<typeof identityConfigFromEnv>;
  imageRoute: ReturnType<typeof createImageProviders>["imageRoute"];
  incidentLedger: ReturnType<typeof createIncidentContext>["incidentLedger"];
  ingestEngineHook: ReturnType<typeof createIngestEngineHook>;
  internalCapabilities: Map<string, InternalCapability>;
  internalCapabilityIsActive: ReturnType<typeof createInternalCapabilityIsActive>;
  investigationTurns: InstanceType<typeof InvestigationTurns>;
  isInternalTurn: (threadId: string) => boolean; isRelayPart: (threadId: string) => boolean;
  isUnattended: ReturnType<typeof createIsUnattended>;
  joinPerson: (threadId: string) => string | undefined;
  journalRefusedQuote: (botId: string, targetBotId: string, kind: string, reason: string) => void;
  keptCardRule: ReturnType<typeof createKeptCardRule>["keptCardRule"];
  keyOnlyInstance: (instanceId: string) => boolean;
  languageOfPerson: (person: string | null | undefined) => string;
  lastHumanRoomMessageAt: ReturnType<typeof createLastHumanRoomMessageAt>;
  latestFailedTurnCause: ReturnType<typeof createLatestFailedTurnCause>;
  lendingEnabled: () => boolean; liveTurnByThread: Map<string, string>;
  localPrincipalId: () => string; localVmIdleFor: ReturnType<typeof createLocalVmIdleFor>;
  managedPolicy: InstanceType<typeof ManagedDesktopPolicy>;
  mcpPolicyRefusal: (name: string, server: object) => string | undefined;
  mcpServersHost: ReturnType<typeof createMcpServersHost>; meetingService: MeetingService;
  memberOwnedInOrg: (bot: { ownerUserId?: unknown }) => boolean; memberRulesChange: InternalMemoryDeps["memberRulesChange"];
  memeScopeForThread: (threadId: string) => MemeScope | null;
  memeStore: ReturnType<typeof createMemeStore>;
  messageFileRootsForThread: ReturnType<typeof createMessageFileRootsForThread>;
  messageUserReachablePeople: (ownerId: string) => ReachablePerson[];
  misuseActor: (principalId: string | undefined | null, origin?: string) => { triage: boolean; principalId?: string };
  misuseTextRefusal: ReturnType<typeof createMisuseTextRefusal>;
  modelRequests: InstanceType<typeof ModelRequestService>;
  myChrome: InstanceType<typeof MyChromeService>;
  myChromeHeldLevel: (input: { botId: string; threadId: string; tool: string; summary: string }) => { level: ApprovalMode; facts: FullAccessFacts };
  myChromeLevelAnswered: (input: { botId: string; threadId: string; tool: string; summary: string }) => void;
  myChromeNavigationRefusal: ReturnType<typeof createMyChromeNavigationRefusal>;
  newBotSelection: (owner: string | null | undefined, selection: ModelSelection, harness?: string | null, requestAuth?: RequestAuth) => Promise<ModelSelection>;
  nonPrimaryCreationRefusal: ReturnType<typeof createNonPrimaryCreationRefusal>;
  noteAskReplaced: (threadId: string) => void;
  notePeerNotice: (threadId: string, fromThreadId: string) => void;
  noteRelayParent: (threadId: string, parentThreadId: string) => void;
  notify: ReturnType<typeof createNotify>;
  notifyRoomAskAddressee: (threadId: string, messageId: string) => void;
  offerRoomPostToBots: ReturnType<typeof createOfferRoomPostToBots>;
  onePasswordReaderFor: ReturnType<typeof createOnePasswordReaderFor>;
  openedThreadOwner: ReturnType<typeof createOpenedThreadOwner>;
  openerFrom: (fromThreadId: string) => string | undefined;
  openPersonCard: ReturnType<typeof createOpenPersonCard>;
  orderFollowUps: InstanceType<typeof OrderFollowUps>;
  orgEngineHidden: (instanceId: string) => boolean;
  orgJoinsRunningTurn: ReturnType<typeof createOrgJoinsRunningTurn>;
  orgOfferedEngines: <T extends { instanceId: string }>(every: readonly T[], person?: string | null) => T[];
  orgOwnAccountsOutsideList: () => boolean;
  orgXaiMediaGiven: (media: OrgXaiMedia, principalId: string | null | undefined, ownerPrincipalId?: string | null) => boolean;
  outbound: OutboundFeatures; ownerBotsReadOnly: (bot: { ownerUserId?: unknown }) => boolean;
  pageLive: InstanceType<typeof PageLive>;
  pageStore: ReturnType<typeof attachPageLifecycle>["pageStore"];
  pageThreadName: (id: string) => string;
  parentThreadModel: ReturnType<typeof createParentThreadModel>;
  peerOutcomeLedger: InstanceType<typeof PeerOutcomeLedger>;
  peerReviewRequired: (bot: BotRecord, threadId: string) => boolean;
  peerSpeaker: ReturnType<typeof createPeerSpeaker>;
  peerThreadFor: ReturnType<typeof createPeerThreadFor>;
  persistMcpServers: (...args: any[]) => any;
  personAboutMe: ReturnType<typeof createPersonAboutMe>;
  personalFeatureOn: (feature: PersonalFeature, installation: boolean, principalId: string | null | undefined) => boolean;
  personalRoutes: ReturnType<typeof personalIntegrationDeps>;
  personalSkillInputs: (bot: { id: string; ownerUserId?: unknown }, principal?: string) => any[];
  personalSkills: InstanceType<typeof PersonalSkills>; personAskAt: Map<string, number>;
  personAttentionDeps: { conversation: (owning: any, threadId: string) => string | undefined };
  personBrowserSession: (botId: string, threadId: string) => Promise<string | null>;
  personClaudeArtifactCall: ReturnType<typeof createPersonClaudeArtifactCall>;
  personConnections: InstanceType<typeof PersonConnections>;
  personDirectTurn: ReturnType<typeof createPersonDirectTurn>;
  personGithub: (principalId: string | null | undefined) => ReturnType<PersonConnections["readGithub"]>["connection"];
  personPaysEngine: (...args: any[]) => any; personPlaces: ReturnType<typeof createPersonPlaces>;
  personSearchRoutes: ReturnType<typeof createPersonSearchRoutes>;
  perspicaxDirectory: () => PerspicaxDirectory | null; perspicaxMcp: () => PerspicaxMcp | null;
  perspicaxNativeReview: (text: string, capability: InternalCapabilityView) => Promise<string | null>;
  phoneLineContacts: InstanceType<typeof PhoneLineContactsStore>;
  phoneTools: ReturnType<typeof createPhoneToolBroker>; phoneToolTaintedThreads: Set<string>;
  placedBotReactions: Map<string, { messageId: string; emoji: string; at: number }>;
  pollOnlyCaller: (capability: InternalCapability) => boolean;
  primaryApprovals: ReturnType<typeof createIndexPrimaryApprovals>;
  primaryAskedProposal: ReturnType<typeof createPrimaryAskedProposal>;
  primaryBotSameOwner: (from: { ownerUserId?: unknown }, target: { ownerUserId?: unknown }) => boolean;
  primaryTurnGate: (...args: any[]) => any;
  principalCan: (principalId: string | undefined | null, key: PermissionKey) => boolean;
  principalIsOrgAdmin: (principalId: string | undefined | null) => boolean;
  principals: InstanceType<typeof PrincipalRegistry>;
  privateRecallFilter: ReturnType<typeof createPrivateRecallFilter>; turnAudience: ReturnType<typeof import("../index-leaves/turnAudience.ts").createTurnAudience>;
  privateThreads: () => boolean; proactiveAsk: () => InstanceType<typeof ProactiveAsk>;
  proactiveAskTurnFacts: (bot: BotRecord, threadId: string, depth: number) => AskTurnFacts;
  proactiveHopsFromThread: (threadId: string | undefined) => number;
  productKeyCardDeps: () => Parameters<typeof raiseProductKeyCard>[0] & { ownerProduct: NonNullable<InternalIntegrationsDeps["ownerProduct"]> };
  profileRequests: InstanceType<typeof ProfileRequestService>;
  proposalPersistence: (...args: any[]) => any;
  publicGroupState: ReturnType<typeof createPublicGroupState>;
  publicReception: () => ReturnType<typeof createMailInboundArea>["publicReception"];
  publishedPageOrigin: (req: IncomingMessage) => string;
  publishedPages: InstanceType<typeof PublishedPages>;
  raiseHarnessQuestion: ReturnType<typeof createRaiseHarnessQuestion>;
  recordLinksInReply: (text: string, threadId: string, bot: { id?: string } | undefined, speakerBotId?: string) => string;
  recordMastery: (facts: readonly PersonFact[]) => void;
  registry: InstanceType<typeof ProviderRegistry>;
  relayEnginesFor: ReturnType<typeof createRelayEnginesFor>;
  relayViaOf: (botId: string, threadId: string) => RelayVia | undefined;
  REMOTE_SUPPORT_DIR: ReturnType<typeof join>;
  remoteHostBotGate: (input: { botId: string; threadId: string; principalId: string; hostId: string }) => Promise<string | null>;
  remoteSessions: ReturnType<typeof createRemoteSessionService>;
  remoteSessionSpeaker: (threadId: string) => string | undefined;
  resolveOrgGrantee: ReturnType<typeof createResolveOrgGrantee>;
  resourceUsage: ReturnType<typeof installResourceUsage>;
  roomFeedsBot: (group: GroupRecord, bot: Pick<BotRecord, "visibility">) => boolean;
  roomHandoffProblem: ReturnType<typeof createRoomHandoffProblem>;
  roomPeopleOf: (group: { threadId: string; dm?: boolean; peopleDm?: boolean } | null | undefined) => RoomPerson[];
  roomPostBudgets: Map<string, RoomPostBudget>;
  roomPostEligibility: ReturnType<typeof createRoomPostEligibility>;
  routeSteeredMessage: ReturnType<typeof createRouteSteeredMessage>;
  routineAnswerLearning: (threadId: string) => Parameters<typeof createAgentCard>[0]["answerLearning"];
  routineInFlightRun: ReturnType<typeof createRoutineRunFacts>["routineInFlightRun"];
  routineRequests: InstanceType<typeof RoutineRequestService>;
  routineRunInFlight: ReturnType<typeof createRoutineRunFacts>["routineRunInFlight"];
  routineRunReceiptFacts: ReturnType<typeof createRoutineZoneHelpers>["routineRunReceiptFacts"];
  routineRunRoom: (threadId: string, botId: string) => string | null;
  routines: () => RoutineManager | null;
  routineScheduleForChat: ReturnType<typeof createRoutineReadinessArea>["routineScheduleForChat"];
  routineTimeZone: () => string; ruleRequests: InstanceType<typeof RuleRequestService>;
  runningTurnInstance: (bot: BotRecord | null | undefined, threadId: string) => ReturnType<InstanceType<typeof ProviderRegistry>["get"]>;
  runtimeDelegationStatus: ReturnType<typeof createRuntimeDelegationStatus>;
  safetyPrincipal: (threadId: string) => { principalId?: string; triage: boolean };
  safetyReviewer: ReturnType<typeof createSafetyReviewer>;
  samePerson: (a: string | null | undefined, b: string | null | undefined) => boolean;
  sandboxBotFolder: (botId: string) => string | null;
  sandboxBridgeTurnEnv: (capability: { botId: string; threadId: string; generation: string }, ownerId: string) => Record<string, string> | null;
  sandboxControlHolds: InstanceType<typeof SandboxControlHolds>;
  sandboxTidier: WorkspaceTidier | null;
  savedSteps: ReturnType<typeof createRoutineReadinessArea>["savedSteps"];
  scopedPluginFolders: ReturnType<typeof createScopedPluginFolders>;
  scopedPluginMcp: ReturnType<typeof createScopedPluginMcp>;
  scopedSkillInventory: ReturnType<typeof createScopedSkillInventory>;
  sectionChannels: SectionChannels | null; securityKeys: InstanceType<typeof SecurityKeys>;
  segmentHistory: (bot: BotRecord, threadId: string) => { entries: ReplayEntry[]; files: string[]; lastId?: string };
  segmentStamp: (task: TaskRecord) => number;
  selectableComputers: ReturnType<typeof createSelectableComputers>;
  serverBotRoots: (botId: string) => string[];
  serverCommandPaths: (botId: string, ownerId: string) => { dataRoots: string[]; plugins: Array<{ name: string; dir: string }> };
  settingsActions: ReturnType<typeof createIndexSettingsActions>;
  settleMemberAutoLevels: (botIds: readonly string[]) => MemberAutoReset;
  settleProposalByRule: ReturnType<typeof createSettleProposalByRule>;
  shapeAvatarGenerator: (...args: any[]) => any;
  sharedComputerPrincipal: (capability: Pick<InternalCapability, "botId" | "threadId" | "generation">) => string | null;
  sharedComputers: InstanceType<typeof SharedComputers>;
  sharedMcpPersonalRefusal: (name: string, server: StoredMcpServer, personalNames?: string[]) => string | null;
  silentReplyThreads: Set<string>;
  skillProposalPersistence: ReturnType<typeof createSkillProposalPersistence>;
  smallTalkTurns: Map<string, { generation: string; messageId: string }>;
  soloMacAppEnabled: (app: string) => boolean; soulSorter: ReturnType<typeof createSoulSorter>;
  sourceApprovalMode: (botId: string, threadId: string) => ApprovalMode;
  speakerMayRunRoutineNow: ReturnType<typeof createSpeakerMayRunRoutineNow>;
  speakerOwnWordsTurn: ReturnType<typeof createSpeakerOwnWordsTurn>;
  stagedSkillListing: (staged: ReturnType<typeof listStagedSkillWrites>[number]) => Omit<ReturnType<typeof listStagedSkillWrites>[number], "files" | "baseSha256" | "baseAppliedStageId">;
  stagePendingAttachments: ReturnType<typeof createStagePendingAttachments>;
  startOrQueueOpenedThread: ReturnType<typeof createStartOrQueueOpenedThread>;
  startParallelTask: ReturnType<typeof createStartParallelTask>;
  startTurn: (botId: string, text: string, opts?: StartTurnOptions) => Promise<unknown>;
  stdioRelay: ReturnType<typeof createPersonalStdioRelay>; store: InstanceType<typeof Store>;
  streamCandidates: (bot: BotRecord, threadId: string) => TaskRecord[];
  submitPluginTeamImport: (input: Record<string, unknown>) => Promise<InternalRequestsProposed | { status: number; error: string }>;
  subscriptionRoutine: ReturnType<typeof createRoutineReadinessArea>["subscriptionRoutine"];
  surfaceRoutineHolders: (from: BotRecord) => Array<{ id: string; name: string }> | null;
  syncGithubForTurn: ReturnType<typeof createSyncGithubForTurn>;
  syncPluginsForTurn: ReturnType<typeof createSyncPluginsForTurn>;
  teamMemory: InstanceType<typeof TeamMemory>;
  teamMemoryKeyFor: ReturnType<typeof createTeamMemoryScope>["teamMemoryKeyFor"];
  teamMemoryPersonScoped: ReturnType<typeof createTeamMemoryScope>["teamMemoryPersonScoped"];
  teamSetupRequests: InstanceType<typeof TeamSetupRequestService>;
  teamSetupTeams: (ownerKey: string) => string[];
  temporaryAgentSetting: ReturnType<typeof createTemporaryAgentSetting>;
  terminalFeature: ReturnType<typeof installTerminalFeature>;
  threadBusy: (botId: string, threadId: string) => boolean;
  threadStarters: InstanceType<typeof ThreadStarters>;
  toolResults: () => InstanceType<typeof ToolResults>;
  turnAttachmentKey: (threadId: string, turnId?: string) => string;
  turnAttachmentsByTurn: Map<string, Array<ParkedTurnAttachment>>;
  turnMediaPrincipal: (threadId: string) => string | null;
  turnOrigin: ReturnType<typeof createTurnOrigin>;
  turnPerson: ReturnType<typeof createTurnPerson>;
  turnPersonAt: ReturnType<typeof createTurnPersonFacts>["turnPersonAt"];
  turnPersonDeps: TurnPersonDeps & { organization: () => boolean };
  turnPluginFolders: ReturnType<typeof createTurnPluginFolders>;
  turnRoutineLineage: InstanceType<typeof SpeakerDerivedSet>;
  turnSpeakerPrincipals: SpeakerDerivedMap<string>;
  turnSpeakers: InstanceType<typeof ThreadSpeakers>; turnStartFor: (...args: any[]) => any;
  turnWorkplaces: Map<string, TurnWorkplace>;
  updateChannel: ReturnType<typeof createUpdateChannel>;
  userComputers: ReturnType<typeof createUserComputerRouter>;
  userComputerSpeaking: ReturnType<typeof createUserComputerSpeaking>;
  userSandbox: UserSandboxManager | null;
  vaultPrincipalForThread: (threadId: string) => string | null;
  videoGenerations: () => InstanceType<typeof VideoGenerations>;
  videoInputMessage: (capability: InternalCapabilityView) => Message | undefined;
  voiceCalls: InstanceType<typeof VoiceCallSessions>;
  voiceFor: ReturnType<typeof createVoiceFor>;
  watchCarrierOf: (person: string, botId: string) => BotRecord | null;
  webhooks: InstanceType<typeof WebhookManager>;
  widgetCheckAttempts: () => InstanceType<typeof WidgetCheckAttempts>;
  widgetRenderer: () => InstanceType<typeof WidgetRenderer>;
  wireBot: ReturnType<typeof createBotWireViews>["wireBot"];
  withPrimaryAsked: <T>(proof: { botName: string; messageId: string; person: string; quote: string } | string, scope: { botId: string; threadId: string; targetBotId: string; kind: string }, submit: (primaryAsked: boolean) => T | Promise<T>) => Promise<T>;
  workingFolder: ReturnType<typeof createWorkingFolderRule>;
}
export function createInternalRoutesHost(deps: InternalRoutesHostDeps) {
  const {
    IDENTITY, REMOTE_SUPPORT_DIR, achievementThreadPerson, activeGroupTurnForBot,
    activeRoutineRunForThread, addPersonalMcpServer, adoptReservedWorkThread, agentApiSecret,
    agentSessionEndpoint, answeredItemCard, appendSkillRequestCard, appliesDirectly,
    applyDelegatedLevel, applyOwnStagedSkill, approvalBus, approvalModeForTurn, artifactStore,
    askBotAndWait, askKeysFor, attachmentVmForTurn, auditBotTarget, auditRoutineRunNowBy,
    autoAnswerStepUp, autoComputerSelectionFor, autoVmClaims, botAtThreadCapacity,
    botComputerControlSnapshot, botEventDestinationCheck, botEventSubscriptions, botForThread,
    botPlugins, botReaction, botTaskStore, botTextEngine, botUserName, botmailConfined,
    bridgeAudit, broadcast, browserIntegration, browserRuntime, cardTurnHandoffDeps, cfg,
    checkedModelSelection, claimTurnResource, claimedBoatId, claudeAccountForPrincipal,
    claudeArtifactWorkspaceFile, closedProjectsForThread, cloudGuestDriven,
    codeChangeScopeForTurn, commandVariablesFor, computerCallGate, computerControl,
    computerPreviewSurface, computerSelectionMoves, computerSelectionTurns,
    confidentialPerspicaxRefusal, confinedSecretUses, confinedWrites, confirmHeldCard, connectorCallRan,
    connectorSetupContext, connectorSetupSpeaker, connectorSetupStore, connectorThread,
    connectorsTurnPrincipal, consoleEngineAllowed, consoleMemoryMirror, conversationPeople,
    coordinationRequestId, coordinator, createChannel, credentialVault, currentBrowserSession,
    customRules, customSecretVault, defaultSelection, delegateOnRuntime, delegationWatch,
    desktopBridges, directRequestOwners, effectiveBotOwner, effectiveBrowserProfile,
    engineDisplayName, engineEligibility, engineInstalled, engineLogins, externalCompletion,
    folderInstance, fullAccessForSource, fyiReplyThreads, getLeafHost, githubConnect,
    githubConnectCards, groupMemoryWritable, handoffOpener, handoffs, harnessQuestionThread,
    heartbeat, holdConnectorCall, hostComputerStore, hostComputers, hostedModels, imageRoute,
    incidentLedger, ingestEngineHook, internalCapabilities, internalCapabilityIsActive,
    investigationTurns, isInternalTurn, isRelayPart, isUnattended, joinPerson,
    journalRefusedQuote, keptCardRule, keyOnlyInstance, languageOfPerson,
    lastHumanRoomMessageAt, latestFailedTurnCause, lendingEnabled, liveTurnByThread,
    localPrincipalId, localVmIdleFor, managedPolicy, mcpPolicyRefusal, mcpServersHost,
    meetingService, memberOwnedInOrg, memberRulesChange, memeScopeForThread, memeStore, messageFileRootsForThread,
    messageUserReachablePeople, misuseActor, misuseTextRefusal, modelRequests, myChrome,
    myChromeHeldLevel, myChromeLevelAnswered, myChromeNavigationRefusal, newBotSelection,
    nonPrimaryCreationRefusal, noteAskReplaced, notePeerNotice, noteRelayParent, notify,
    notifyRoomAskAddressee, offerRoomPostToBots, onePasswordReaderFor, openPersonCard,
    openedThreadOwner, openerFrom, orderFollowUps, orgEngineHidden, orgJoinsRunningTurn,
    orgOfferedEngines, orgOwnAccountsOutsideList, orgXaiMediaGiven, outbound,
    ownerBotsReadOnly, pageLive, pageStore, pageThreadName, parentThreadModel,
    peerOutcomeLedger, peerReviewRequired, peerSpeaker, peerThreadFor, persistMcpServers,
    personAboutMe, personAskAt, personAttentionDeps, personBrowserSession,
    personClaudeArtifactCall, personConnections, personDirectTurn, personGithub,
    personPaysEngine, personPlaces, personSearchRoutes, personalFeatureOn, personalRoutes,
    personalSkillInputs, personalSkills, perspicaxNativeReview, phoneLineContacts,
    phoneToolTaintedThreads, phoneTools, placedBotReactions, pollOnlyCaller, primaryApprovals,
    primaryAskedProposal, primaryBotSameOwner, primaryTurnGate, principalCan,
    principalIsOrgAdmin, principals, privateRecallFilter, turnAudience, privateThreads,
    proactiveAskTurnFacts, proactiveHopsFromThread, profileRequests, proposalPersistence,
    publicGroupState, publishedPageOrigin, publishedPages, raiseHarnessQuestion,
    recordLinksInReply, recordMastery, registry, relayEnginesFor, relayViaOf,
    remoteHostBotGate, remoteSessionSpeaker, remoteSessions, resolveOrgGrantee, resourceUsage,
    roomFeedsBot, roomHandoffProblem, roomPeopleOf, roomPostBudgets, roomPostEligibility,
    routeSteeredMessage, routineAnswerLearning, routineInFlightRun, routineRequests,
    routineRunInFlight, routineRunReceiptFacts, routineRunRoom, routineScheduleForChat,
    routineTimeZone, ruleRequests, runningTurnInstance, runtimeDelegationStatus,
    safetyPrincipal, safetyReviewer, samePerson, sandboxBotFolder, sandboxBridgeTurnEnv,
    sandboxControlHolds, sandboxTidier, savedSteps, scopedPluginFolders, scopedPluginMcp,
    scopedSkillInventory, sectionChannels, securityKeys, segmentHistory, segmentStamp,
    selectableComputers, serverBotRoots, serverCommandPaths, settingsActions,
    settleMemberAutoLevels, settleProposalByRule, shapeAvatarGenerator,
    sharedComputerPrincipal, sharedComputers, sharedMcpPersonalRefusal, silentReplyThreads,
    skillProposalPersistence, smallTalkTurns, soloMacAppEnabled, soulSorter,
    sourceApprovalMode, speakerMayRunRoutineNow, speakerOwnWordsTurn, stagePendingAttachments,
    stagedSkillListing, startOrQueueOpenedThread, startParallelTask, startTurn, stdioRelay,
    store, streamCandidates, submitPluginTeamImport, subscriptionRoutine,
    surfaceRoutineHolders, syncGithubForTurn, syncPluginsForTurn, teamMemory, teamMemoryKeyFor,
    teamMemoryPersonScoped, teamSetupRequests, teamSetupTeams, temporaryAgentSetting,
    terminalFeature, threadBusy, threadStarters, turnAttachmentKey, turnAttachmentsByTurn,
    turnMediaPrincipal, turnOrigin, turnPerson, turnPersonAt, turnPersonDeps,
    turnPluginFolders, turnRoutineLineage, turnSpeakerPrincipals, turnSpeakers, turnStartFor,
    turnWorkplaces, updateChannel, userComputerSpeaking, userComputers, userSandbox,
    vaultPrincipalForThread, videoInputMessage, voiceCalls, voiceFor, watchCarrierOf, webhooks,
    wireBot, withPrimaryAsked, workingFolder,
  } = deps;
  // The coordinate_bots route, also reached by start_thread on a teammate
  // (internal-rooms-threads.ts), which the rooms routes answer through it.
  let internalBotChatRoute: InternalRouteHandler | undefined;
const INTERNAL_ROUTES = [
  createAgentSessionRoutes({
    bridges: desktopBridges, shared: (capability) => lendingEnabled() ? { bridge: sharedComputers, person: sharedComputerPrincipal(capability as InternalCapability) } : null,
    person: (capability) => {
      const bot = store.bot(capability.botId);
      const speaker = remoteSessionSpeaker(capability.threadId);
      return bot && speaker && bot.computer !== "off" && managedPolicy.summary()?.computers.thisComputer !== false && samePerson(speaker, effectiveBotOwner(bot)) ? speaker : undefined;
    },
    local: (person) => IDENTITY.kind !== "perspicax" && samePerson(person, localPrincipalId()) ? agentSessionEndpoint() : null,
    hold: holdConnectorCall,
    active: (capability) => internalCapabilityIsActive(capability as InternalCapability),
  }),
  // recall_topic (server/routes/recall-topic-internal.ts, server/streams/single-stream.ts)
  createRecallTopicInternalRoutes({
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    topics: (capability) => {
      const bot = store.bot(capability.botId);
      const source = store.taskByThread(capability.botId, capability.threadId);
      if (!bot || capability.depth !== 0 || !source || source.streamSegment !== true || !isStreamSegment(source)) return null;
      return streamCandidates(bot, capability.threadId)
        .sort((a, b) => segmentStamp(b) - segmentStamp(a))
        .map((task) => ({ id: task.threadId, title: task.title, createdAt: task.createdAt, lastAt: segmentStamp(task) }));
    },
    page: (capability, topicId, before) => {
      const bot = store.bot(capability.botId)!;
      const userName = botUserName(bot);
      const page = recallTopicPage(segmentHistory(bot, topicId).entries, { person: userName, bot: bot.name }, before);
      return { ...page, text: redactSecretsInText(page.text) };
    },
    noteCarried: (capability, topicIds) => store.noteCarriedThreads(capability.botId, capability.threadId, topicIds)
  }),
  // skills_find (#2613, server/routes/skills-find-internal.ts): the marketplaces
  // this bot's person sees, read only
  createSkillsFindInternalRoutes({
    listings: (botId) => {
      const bot = store.bot(botId);
      if (!bot) return [];
      const viewer: MarketplaceViewer = IDENTITY.kind !== "perspicax" ? { seesAll: true } : { principal: effectiveBotOwner(bot) };
      return botPlugins.listMarketplaces(botId, viewer);
    },
  }),
  // route_message (server/routes/route-message-internal.ts, server/busy-routing.ts)
  createRouteMessageInternalRoutes({
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    route: (input) => routeSteeredMessage(input)
  }),
  // place_phone_call (business/server/outbound/outbound-wiring.ts)
  outbound.internalRoutes({
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    principalForThread: vaultPrincipalForThread,
    inRoom: (threadId) => Boolean(store.groupByThread(threadId))
  }),
  // phone_line_contact (#2194): allowlisted SMS persona in the person's Sagax profile
  createPhoneLineContactInternalRoute({
    store: phoneLineContacts,
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    principalForThread: vaultPrincipalForThread,
  }),
  // request_login and vault_http_request (server/routes/credential-vault-internal.ts)
  createCredentialVaultInternalRoutes({
    vault: credentialVault,
    principalForThread: vaultPrincipalForThread,
    readOnePassword: (threadId) => onePasswordReaderFor(threadId),
    // #4980 lot 3 (D-20261216-006): the delivery a card gives, for a secret the
    // vault hands back to a bot that asks it by the name it was saved under.
    give: ({ botId, threadId, key, label, value, delivery }) =>
      customSecretVault.storeByName({ botId, threadId }, key, label, value, delivery, { host: workspaceDir(botId), shown: workspaceDir(botId) }),
    botOwner: (botId) => {
      if (IDENTITY.kind !== "perspicax") return null;
      const bot = store.bot(botId);
      return bot ? effectiveBotOwner(bot).trim().toLowerCase() || null : null;
    },
    endPersonSignIn: async (botId, threadId) => {
      const session = await personBrowserSession(botId, threadId);
      if (session) browserRuntime.endPersonSignIn(session);
    },
    botName: (botId, threadId) => {
      const owner = connectorThread(botId, threadId);
      return owner ? owner.bot.name : null;
    },
    postCard: (botId, threadId, secret) => {
      const owner = connectorThread(botId, threadId);
      const bot = owner?.bot;
      const message = store.appendMessage(threadId, {
        role: "bot",
        kind: "secret",
        text: `${secret.label}: allow a saved login from Sagax on your phone or computer. It is never added to chat.`,
        ...(owner?.group && bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}),
        secret
      });
      // A newer request from this bot replaces its still-pending login cards here.
      for (const prior of store.activePath(threadId)) {
        if (prior.id === message.id || prior.secret?.target !== VAULT_LOGIN_TARGET) continue;
        if (prior.secret.provided || prior.secret.dismissed || prior.secret.superseded) continue;
        if (owner?.group && prior.from?.botId !== botId) continue;
        store.patchMessage(threadId, prior.id, { secret: { ...prior.secret, superseded: true } });
      }
      return message.id;
    }
  }),
  createPerspicaxClaimsInternalRoutes({ perspicaxMcp: () => deps.perspicaxMcp(), review: perspicaxNativeReview }),
  // sagax_settings (server/routes/settings-actions-internal.ts)
  createSettingsActionsInternalRoutes({
    speaking: (botId, threadId) => {
      const bot = store.projectBotForTask(botId, threadId) ?? store.bot(botId);
      return { name: bot?.name ?? "Bot", color: bot?.color ?? "#888888" };
    },
    handle: async (input) => (await temporaryAgentSetting(input)) ?? settingsActions().handle(input)
  }),
  // sagax_approvals (server/routes/primary-approvals-internal.ts)
  createPrimaryApprovalsInternalRoutes({ handle: (input) => primaryApprovals().handle(input) }),
  // sagax_web_search and start_research: one search step, the person's own
  // key behind one address refusal (server/index-leaves/personSearchRoutes.ts)
  ...personSearchRoutes.internal, ...createOrgReadRoutes(getLeafHost, connectorsTurnPrincipal, turnPersonAt), // #9743: list_org_members, #9762: org_usage
  createSendMemeInternalRoutes({
    config: (capability) => {
      const scope = memeScopeForThread(capability.threadId);
      return scope ? memeStore.config(scope) : null;
    },
    memeRepliesEnabled: (capability) => {
      const bot = botForThread(capability.botId, capability.threadId) ?? store.bot(capability.botId);
      return memeRepliesEnabled(bot);
    },
    appendMeme: (capability, attachment, caption) => {
      const from = store.bot(capability.botId);
      const source = connectorThread(capability.botId, capability.threadId);
      if (!from || !source) return;
      store.appendMessage(capability.threadId, {
        role: "bot",
        kind: "text",
        text: caption ?? "",
        attachments: [attachment],
        ...(source.group ? { from: { botId: from.id, name: from.name, color: from.color } } : {}),
      });
    },
  }),
  createShapeAvatarGenerateInternalRoutes({ generate: shapeAvatarGenerator }),
  createVideoInternalRoutes({
    jobs: () => deps.videoGenerations(),
    scope: (capability) => {
      if (!connectorThread(capability.botId, capability.threadId)) return null;
      const principalId = turnMediaPrincipal(capability.threadId) ?? (IDENTITY.kind !== "perspicax" ? localPrincipalId() ?? "solo" : null);
      return principalId ? { botId: capability.botId, threadId: capability.threadId, principalId } : null;
    },
    active: (capability) => [...internalCapabilities.values()].some(current => current.botId === capability.botId && current.threadId === capability.threadId && current.generation === capability.generation && internalCapabilityIsActive(current)),
    requestKey: (capability) => {
      const request = directRequestOwners.get(capability.threadId);
      if (request?.messageId) return request.messageId;
      const run = deps.routines()?.activeBotRunForBot(capability.botId);
      if (run?.threadId === capability.threadId) return run.id;
      return videoInputMessage(capability)?.id ?? capability.generation;
    },
    image: async (capability, reference) => {
      const message = videoInputMessage(capability);
      const candidates = [
        ...(message?.attachments?.filter(item => item.kind === "image").map(item => item.path) ?? []),
        ...messageAttachmentTags(message?.text ?? "").filter(item => item.kind === "image").map(item => item.path),
      ];
      const path = candidates.find(path => path === reference || `/api/attachments/${basename(path)}` === reference);
      if (!path || dirname(path) !== ATTACHMENTS_DIR) throw new VideoJobError("image must identify an image already attached in the current person's message.", 400);
      const image = readAttachment(basename(path));
      if (!image || !["image/png", "image/jpeg", "image/webp"].includes(image.mime)) throw new VideoJobError("The attached image is unavailable or is not PNG, JPEG or WebP.", 400);
      return `data:${image.mime};base64,${image.bytes.toString("base64")}`;
    }
  }),
  imageRoute,
  createProgressInternalRoutes(store), createOpenApiInternalRoutes(personalRoutes.openApi), // progress_update: wiring in its module
  // sagax_help (server/routes/self-knowledge-internal.ts)
  createSelfKnowledgeInternalRoutes({
    index: bundledKnowledgeIndex,
    context: (threadId) => {
      const organization = IDENTITY.kind === "perspicax";
      const speaker = turnSpeakerPrincipals.get(threadId);
      const person = speaker ? principals.byId(speaker) : null;
      const role = !organization || !person ? null : person.local === true || person.orgRole === "admin" ? "admin" as const : "member" as const;
      return { organization, role, perspicaxTools: organization && Boolean(speaker), release: releaseVersion() };
    }
  }),
  createPerspicaxToolInternalRoutes({
    tools: PERSPICAX_TOOL_NAMES,
    perspicaxMcp: () => deps.perspicaxMcp(),
    review: perspicaxNativeReview,
    confidential: confidentialPerspicaxRefusal,
    // remote_support_*: who opened it, written into the support folder
    owner: (capability) => {
      const principalId = deps.perspicaxMcp()?.turnPrincipal(capability.threadId, capability.generation, capability.botId) || remoteSessionSpeaker(capability.threadId);
      return principalId ? { principalId: principalId.trim().toLowerCase(), botId: capability.botId } : null;
    },
    // status/close: the support folder must name this very owner, checked
    // before Perspicax is called (server/remote-support/remote-session-probe.ts). A folder
    // with no recorded owner (or none at all) is refused to everyone: nobody
    // status- or close- es a session no one is known to own.
    ownsSupportCode: (code, owner) => {
      const folder = supportFolderOwner(REMOTE_SUPPORT_DIR, code);
      if (!folder || !folder.principalId || !folder.botId) return false;
      return Boolean(owner) && folder.principalId === owner!.principalId.trim().toLowerCase() && folder.botId === owner!.botId;
    },
    // remote_support_open on an enrolled host: the person's bot access (#2723)
    hostAccess: (capability, owner, hostId) => owner
      ? remoteHostBotGate({ botId: capability.botId, threadId: capability.threadId, principalId: owner.principalId, hostId })
      : Promise.resolve(null)
  }),
  createMcpAuditInternalRoutes({ append: (row) => appendAdminAction(DATA_DIR, { ...row, actor: { kind: "loopback" } }), confidential: (threadId) => store.isConfidentialThread(threadId) }),
  createRoutineRunInternalRoutes<Routine, RoutineRun>({
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    routines: () => deps.routines()?.listRoutines() ?? [],
    speaker: turnPersonAt,
    mayRunNow: speakerMayRunRoutineNow,
    check: (routine) => deps.routines()!.checkReadiness(routine),
    // #1996, #7933: cited paths are looked for where the routine will run; a place it cannot read says why.
    missingPaths: createRoutineCitedPathWarnings(getLeafHost),
    inFlight: routineRunInFlight,
    inFlightRun: routineInFlightRun,
    // #4201: only a turn the person started with their own words
    personTurn: (threadId) => turnStartFor(threadId) === "person",
    observed: (threadId, run) => investigationTurns.verifying(threadId, run),
    runNow: (routineId, startedBy, threadId) => {
      const investigation = investigationTurns.context(threadId);
      return deps.routines()?.runNow(routineId, undefined, startedBy, investigation?.routineId === routineId ? investigation.id : undefined);
    },
    standing: (runId) => deps.routines()?.runStanding(runId) ?? null,
    describe: (routine, run) => routineRunReceiptFacts(routine, run),
    audit: (routine, run, principalId) => auditRoutineRunNowBy(principalId ? { kind: "person", principalId, via: "sagax" } : { kind: "worker" }, routine, run)
  }),
  // event_subscriptions (#2700): the bot's own outbound event subscriptions
  createEventSubscriptionsInternalRoutes({
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    speaker: turnPersonAt,
    botOwner: (botId) => {
      const bot = store.bot(botId);
      return bot ? effectiveBotOwner(bot) || undefined : undefined;
    },
    routine: subscriptionRoutine,
    mayRunNow: speakerMayRunRoutineNow,
    store: botEventSubscriptions,
    checkDestination: botEventDestinationCheck
  }),
  // list_terminal_resources and offer_shell_terminal (server/routes/terminal-internal.ts)
  terminalFeature.internalRoute,
  // publish_remote_session (server/routes/remote-sessions.ts)
  createRemoteSessionInternalRoutes({
    sessions: remoteSessions,
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    speaker: remoteSessionSpeaker
  }),
  // host_computer (server/routes/host-computers.ts, #2726)
  createHostComputerInternalRoutes({
    router: hostComputers,
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    speaker: remoteSessionSpeaker
  }),
  // resource_usage (server/routes/resource-usage.ts)
  resourceUsage.internalRoute,
  // connectors (server/routes/internal-connectors.ts, #3347): the turn's
  // connector principal from the capability, never the arguments
  createConnectorsInternalRoutes({
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    principal: connectorsTurnPrincipal,
    // a text's turn has them: each call is a card in the app (D-20261222-102)
    confined: (threadId) => cloudGuestDriven(threadId) || (botmailConfined(threadId) && !botmailConfined.cards(threadId)),
    accounts: (person, capability) => connectorAccountsForTurn(deps, person, capability),
    callable: (provider) => deps.connectorHub().callable(provider)
  }),
  // call_connector (#3348): a held request on the calling turn, then the
  // provider's host; the same person as connectors
  createCallConnectorInternalRoute({
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    principal: connectorsTurnPrincipal,
    // a text's turn has them: each call is a card in the app (D-20261222-102)
    confined: (threadId) => cloudGuestDriven(threadId) || (botmailConfined(threadId) && !botmailConfined.cards(threadId)),
    accounts: (person, capability) => connectorAccountsForTurn(deps, person, capability),
    hub: () => deps.connectorHub(),
    hold: holdConnectorCall,
    // #3350: the host found the account's sign-in missing or expired: the
    // same Connect card as open_connector_setup's, for that person only
    signInCard: ({ botId, threadId, principalId, account }) => {
      const owner = connectorThread(botId, threadId);
      const instanceId = folderInstance(account.driver, account.instanceId);
      const engine = instanceId ? registry.instances().find((candidate) => candidate.instanceId === instanceId) : undefined;
      if (!owner || !engine) return false;
      const name = engineDisplayName(engine);
      store.appendMessage(threadId, {
        role: "bot",
        kind: "access",
        text: `${owner.bot.name} asks you to sign in to ${name} again to use ${account.label} connectors. Open Settings > Providers > Models to sign in.`,
        ...(owner.group ? { from: { botId: owner.bot.id, name: owner.bot.name, color: owner.bot.color } } : {}),
        access: { reason: "sign_in", engine: name, instanceId: engine.instanceId, botId: owner.bot.id, botName: owner.bot.name, ownerPrincipalId: principalId, payerPrincipalId: principalId }
      });
      return true;
    },
    // #3357: the host's model round, on the calling thread
    ran: connectorCallRan,
    // #5140: a file the host's own Claude saved on this server lands in the
    // person's place (an organization server; solo is their own computer)
    ...(IDENTITY.kind === "perspicax" ? { connectorFilePlaces: (capability: InternalCapabilityView) => personPlaces.placesForTurn(capability) } : {})
  }),
  // open_connector_setup (server/routes/connector-setup.ts)
  createConnectorSetupInternalRoutes({
    ...connectorSetupStore(),
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    principal: (_botId, threadId) => connectorSetupSpeaker(threadId),
    context: connectorSetupContext,
    post: ({ botId, threadId, view, text }) => {
      const bot = store.bot(botId);
      store.appendMessage(threadId, { role: "bot", kind: "text", text, ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}), connectorSetup: view });
    },
    // 2026-10-29: no account of the person's own to attach the connector to,
    // and Claude takes a personal sign-in here: the same "Connect Claude"
    // card as sagax_settings' sign-in (#1545), posted for that person only
    signIn: (botId, threadId, principalId) => {
      if (IDENTITY.kind !== "perspicax" || !engineLogins) return null;
      const owner = connectorThread(botId, threadId);
      if (!owner) return null;
      const claude = registry.instances().find((candidate) => candidate.enabled && candidate.driverKind === "claudeAgent" && !keyOnlyInstance(candidate.instanceId) && engineInstalled(candidate.instanceId));
      // #2384: any of the person's Claude accounts is enough
      if (!claude || engineLogins.signedInAny(principalId, "claudeAgent")) return null;
      const name = engineDisplayName(claude);
      store.appendMessage(threadId, {
        role: "bot",
        kind: "access",
        text: `${owner.bot.name} asks you to sign in to ${name}. Open Settings > Providers > Models to sign in.`,
        ...(owner.group ? { from: { botId: owner.bot.id, name: owner.bot.name, color: owner.bot.color } } : {}),
        access: { reason: "sign_in", engine: name, instanceId: claude.instanceId, botId: owner.bot.id, botName: owner.bot.name, ownerPrincipalId: principalId, payerPrincipalId: principalId }
      });
      return { engine: name };
    }
  }),
  // claude_artifact: claude.ai artifacts through the speaker's own account (#2018)
  createClaudeArtifactInternalRoutes({
    call: (principalId, tool, input, page) => personClaudeArtifactCall(principalId, tool, input, page),
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    speaker: (threadId) => safetyPrincipal(threadId).principalId ?? (IDENTITY.kind === "solo" ? localPrincipalId() : undefined),
    workspaceFile: (botId, file, threadId) => claudeArtifactWorkspaceFile(botId, file, threadId)
  }),
  // save_artifact, update_artifact, list_artifacts, delete_artifact (server/routes/artifacts.ts)
  createArtifactInternalRoutes({
    artifacts: () => artifactStore, confinedWrites,
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    speaker: (threadId) => safetyPrincipal(threadId).principalId,
    // list_pages, delete_page (server/routes/page-list-tools.ts): this conversation's person, null on a one-person server
    pages: publishedPages,
    person: (botId, threadId) => IDENTITY.kind !== "perspicax" ? null : safetyPrincipal(threadId).principalId ?? (store.bot(botId) ? pageOwnerFor(store.taskByThread(botId, threadId), effectiveBotOwner(store.bot(botId)!)) : undefined),
    chat: {
      messagesFor: (threadId) => store.messagesFor(threadId),
      appendMessage: (threadId, message) => store.appendMessage(threadId, message),
      patchMessage: (threadId, messageId, patch) => store.patchMessage(threadId, messageId, patch),
    },
  }),
  createBotTaskInternalRoutes({
    dataDir: DATA_DIR,
    changed: (botId, threadId, audience) => broadcast({ kind: "bot.tasks", botId, threadId, audience }),
    tasks: () => botTaskStore,
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    speaker: (threadId) => safetyPrincipal(threadId).principalId
  }),
  // propose_proactive (server/routes/proactive-ask.ts, #3431)
  createProactiveAskInternalRoutes({
    turn: (capability) => {
      const bot = store.bot(capability.botId);
      if (!bot) return { refused: "Unknown bot: no card." };
      const refused = askTurnRefusal(proactiveAskTurnFacts(bot, capability.threadId, capability.depth ?? 0));
      if (refused) return { refused };
      // the owner's own message of this turn (never a tool result's words)
      const gate = primaryTurnGate(bot.id, capability.threadId, capability.generation, "cards");
      if ("status" in gate) return { refused: `${gate.error} No card.` };
      const person = (effectiveBotOwner(bot) || "").trim().toLowerCase();
      if (!person || !watchCarrierOf(person, bot.id)) return { refused: "This bot cannot carry a watch for its person (not theirs, hidden or temporary): no card." };
      return { person, message: gate.message.text };
    },
    ask: () => deps.proactiveAsk(),
    learn: (person, botId, facts) => {
      const bot = store.bot(botId);
      const owner = personAboutMe.ofBot(person);
      return bot && owner ? personAboutMe.learn(owner, { botId: bot.id, botName: bot.name }, facts, memoryDate()) : 0;
    }
  }),
  // phone_tool (server/routes/phone-tools.ts)
  createPhoneToolInternalRoutes({
    broker: () => phoneTools,
    turn: (capability) => {
      const bot = store.bot(capability.botId);
      if (!bot) return { error: "unknown bot" };
      const turn = phoneToolTurn({
        ownsThread: Boolean(connectorThread(capability.botId, capability.threadId)),
        inRoom: Boolean(store.groupByThread(capability.threadId)),
        depth: capability.depth ?? 0,
        speakerOrigin: turnSpeakers.get(capability.threadId)?.origin,
        speakerPrincipal: turnSpeakerPrincipals.get(capability.threadId),
        ownTurn: speakerOwnWordsTurn(bot, capability.threadId),
        tainted: phoneToolTaintedThreads.has(capability.threadId)
      });
      return "error" in turn ? turn : { person: turn.person, botName: bot.name };
    }
  }),
  // join_meeting (server/routes/meeting-internal.ts)
  createMeetingInternalRoutes({
    meetings: () => meetingService,
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    isDirect: (botId, threadId) => Boolean(store.taskByThread(botId, threadId)) && !store.groupByThread(threadId),
    enabled: () => meetingNotetakerEnabled(cfg)
  }),
  // #1388 wave 0b: empty INTERNAL_ROUTES anchors in original handleRequest order
  // (first path of each slice). Each worker replaces only its own line with
  // createXRoutes({...}).
  createInternalMemoryRoutes({
    bot: (id) => store.bot(id) ?? undefined,
    botByThread: (threadId) => store.botByThread(threadId),
    groupByThread: (threadId) => store.groupByThread(threadId),
    taskByThread: (botId, threadId) => store.taskByThread(botId, threadId),
    isConfidentialThread: (threadId) => store.isConfidentialThread(threadId),
    ownsThread: (botId, threadId) => Boolean(connectorThread(botId, threadId)),
    requireActive: (capability) => {
      const live = [...internalCapabilities.values()].find((current) =>
        current.botId === capability.botId && current.threadId === capability.threadId && current.generation === capability.generation);
      if (!live || !internalCapabilityIsActive(live)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    ingestHook: (capability, body) => ingestEngineHook(capability as InternalCapability, body),
    saveToolResult: (capability, text, truncated) => deps.toolResults().save(capability, text, truncated),
    readToolResult: (capability, id, offset) => deps.toolResults().read(capability, id, offset),
    queryToolResult: (capability, id, expression, offset) => deps.toolResults().query(capability, id, expression, offset),
    checkWidget: (turnKey, body) => checkWidgetForTurn(deps.widgetRenderer(), deps.widgetCheckAttempts(), turnKey, body),
    createCard: ({ bot, threadId, body, authored, proposePage }) => {
      const confidential = store.isConfidentialThread(threadId);
      const owning = store.botByThread(threadId) ?? bot;
      const person = IDENTITY.kind === "perspicax"
        ? pageOwnerFor(store.taskByThread(owning.id, threadId), effectiveBotOwner(owning))
        : localPrincipalId();
      const claude = person ? claudeAccountForPrincipal(person) : { unavailable: "no_engine" as const };
      const claudeOk = !("unavailable" in claude);
      const defaultId = typeof owning.pageTargetDefault === "string" ? owning.pageTargetDefault : null;
      // #4219: a keyed or addressed ask_choice card of a room is a real
      // question card there; a routine run whose source is a room raises
      // it in that room
      const ask = body && typeof body === "object" && (body as { tool?: unknown }).tool === ASK_CHOICE_TOOL ? body as Record<string, unknown> : null;
      const investigated = ask && investigationTurns.question(bot.id, threadId, ask);
      if (investigated) return investigated;
      const keyedAsk = Boolean(ask && ((typeof ask.key === "string" && ask.key.trim()) || (typeof ask.to === "string" && ask.to.trim())));
      const runRoom = keyedAsk ? routineRunRoom(threadId, bot.id) : null;
      // #4238: an ask_choice in a teammate's exchange is for the person: it
      // goes to their own conversation with this bot, keyed, holding nothing
      const peerHome = ask && !runRoom && !store.groupByThread(threadId) && relayViaOf(owning.id, threadId) === "teammate"
        ? personAttentionDeps.conversation(owning, threadId) : undefined;
      const personThread = peerHome && peerHome !== threadId ? peerHome : null;
      // #4241: the turn of a message left at the line's public reception:
      // its card takes the same keyed form, under the message's key
      const reception = ask && !runRoom && !personThread ? deps.publicReception().active(threadId) : null;
      if (reception && ask && !(typeof ask.key === "string" && ask.key.trim())) body = { ...ask, key: reception.key };
      // its tell is said in the bot's reply, like anywhere else; its card
      // is recorded so the turn's end knows the person was asked
      const receptionOutcome = reception && ask ? receptionAskOutcome(ask, {
        record: (item: Parameters<PeerOutcomeLedger["record"]>[1]) => peerOutcomeLedger.record(threadId, item),
        answered: (key: string) => answeredItemCard(owning, threadId, key),
      }) : undefined;
      const cardThread = runRoom ?? personThread ?? threadId;
      const cardRoom = store.groupByThread(cardThread);
      const room = cardRoom && !cardRoom.dm && !cardRoom.peopleDm ? { people: roomPeopleOf(cardRoom), name: cardRoom.name, ...(runRoom ? { fromRun: true } : {}) } : undefined;
      // #4490: a form or a checklist is always a real question card: its rows
      // are answered on it, which a passive card cannot carry
      const formAsk = Boolean(ask && (ask.questions !== undefined || ask.items !== undefined));
      const raises = harnessQuestionThread(cardThread) || Boolean(room && keyedAsk) || Boolean(personThread) || Boolean(reception) || formAsk;
      const posted = botmailConfined.shownFor(threadId, () => createAgentCard({
        store, bot, threadId: cardThread,
        requestMessageId: cardThread === threadId ? directRequestOwners.get(threadId)?.messageId : undefined,
        input: askChoiceProseLinked(body, (text) => recordLinksInReply(text, threadId, bot)),
        routineSchedule: (id) => routineScheduleForChat(id, owning, person, cardRoom?.id),
        // a card raised in the run's room is not the run's own line
        // (#4238: nor one raised in the person's conversation)
        ...(runRoom || personThread ? {} : { authored }),
        ...(personThread ? { peerOutcome: {
          record: (item: Parameters<PeerOutcomeLedger["record"]>[1]) => peerOutcomeLedger.record(threadId, item),
          // #4233's answered handling: an item the person answered stands
          answered: (key: string) => answeredItemCard(owning, personThread, key),
        } } : receptionOutcome ? { peerOutcome: receptionOutcome } : {}),
        ...(room ? { room, notifyAddressee: notifyRoomAskAddressee } : {}),
        // #4233: a repeating routine's run: ask_choice holds nothing by default
        ...(deps.routines()?.asksHoldNothing(threadId) ? { repeatingRun: true } : {}),
        // #4250 (S7): a run's keyed card learns from the person's answers
        ...(() => { const learning = room ? undefined : routineAnswerLearning(threadId); return learning ? { answerLearning: learning } : {}; })(),
        proposePage: proposePage as Parameters<typeof createAgentCard>[0]["proposePage"],
        codeChangeScope: () => codeChangeScopeForTurn(owning, threadId), publishRuntime: (event) => broadcast({ kind: "runtime", event }),
        // #1905: a may-I ask_choice under Full access is answered, not drawn
        approvalLevel: sourceApprovalMode(bot.id, threadId),
        personLanguage: languageOfPerson(person ?? undefined),
        // 2026-11-03: where nobody watches, a real question card (raiseHarnessQuestion)
        ...(raises ? { raiseQuestion: (choice: HarnessChoice) => raiseHarnessQuestion(cardThread, room ? { ...choice, askerBotId: bot.id } : choice) } : {}),
        // #4205: an ask_choice key spans this bot's conversations with the
        // same person (a routine's every run), never another person's
        askKeys: askKeysFor(owning, threadId, cardThread),
        // #2048: publish-target availability for this bot, engine and person
        pageTargetContext: {
          defaultId,
          availability: {
            pages: !confidential,
            claudeArtifacts: claudeOk,
            ...(claudeOk ? {} : {
              claudeReason: "unavailable" in claude && claude.unavailable === "not_signed_in"
                ? "Claude is not signed in for this person."
                : "Claude artifacts are not available for this person.",
            }),
          },
        },
      }));
      // #4219: a card the run drew in its source room dies with the run
      if (runRoom && posted.ok && posted.messageId) deps.routines()?.recordRoomCard(threadId, { threadId: runRoom, messageId: posted.messageId });
      // #4233: a keyed ask that replaced its pending card in an earlier
      // run's conversation was drawn on this turn all the same
      if (posted.ok && "replaced" in posted && posted.replaced) noteAskReplaced(threadId);
      // #3514: the turn that posted a waiting card ends at its safe point
      // when its engine cannot take the answer live
      // #4205: the tool result then says this turn ends here (no other card
      // can follow in it unless raised with wait false)
      if (postedCardWaits(body && typeof body === "object" ? (body as { tool?: unknown }).tool : undefined, posted) && posted.ok
        && cardPosted(cardTurnHandoffDeps(), owning.id, threadId, posted.messageId) === "cut") return { ...posted, turnEnds: true as const };
      return posted;
    },
    authored: (threadId, generation, messageId) => handoffs.authored(threadId, generation, messageId),
    proposePublishedPage: (input) => publishedPages.propose({
      ...input,
      kind: input.kind as Parameters<typeof publishedPages.propose>[0]["kind"]
    }),
    pagesLinkSharing: () => publishedPages.policy().linkSharing,
    validatePageActions: validatePageActions(() => deps.perspicaxMcp()),
    getPage: (id) => publishedPages.get(id),
    getPageByAddress: (address) => publishedPages.open(address)?.page,
    pageOrigin: publishedPageOrigin, pagesCommonDomain: () => publishedPages.commonDomain(),
    pageRecords: (body, caller) => pageRecordHost(publishedPages, pageStore, pageLive)(body, caller),
    pageSource: (pageId, n, range) => publishedPages.source(pageId, n, range),
    replyPage: (pageId, threadId, input) => publishedPages.reply(pageId, threadId, input),
    resolvePageThread: (pageId, threadId, input) => publishedPages.resolveThread(pageId, threadId, input),
    markBotRead: (pageId) => publishedPages.markBotRead(pageId),
    pageChanged: (pageId) => pageLive.changed(pageId),
    pageThreadName,
    isPerspicax: () => IDENTITY.kind === "perspicax",
    botOwner: (bot) => effectiveBotOwner(bot),
    groupMemoryWritable,
    notesDestination: turnAudience.notes, memorySource: (botId, threadId) => memorySourceLabel({
      room: store.groupByThread(threadId),
      task: store.taskByThread(botId, threadId),
      threadId
    }),
    voiceCallActive: (threadId) => Boolean(voiceCalls.active(threadId)),
    botReaction,
    recordPlacedReaction: (threadId, botId, info) => { placedBotReactions.set(`${threadId}:${botId}`, info); },
    setReplyNotify: (threadId, alert, fyi) => { if (alert) silentReplyThreads.delete(threadId); else silentReplyThreads.add(threadId); if (fyi) fyiReplyThreads.add(threadId); else fyiReplyThreads.delete(threadId); },
    roomFeedsBot,
    turnSpeaker: (threadId) => turnSpeakerPrincipals.get(threadId),
    threadPeople: (_botId, threadId) => conversationPeople(threadId),
    localPrincipalId,
    skillsLibraryEnabled: () => skillsLibraryEnabled(cfg),
    personalSkillInputs,
    resolvedLibrarySkill: (bot, name) => {
      const skill = resolvedSkillFiles(bot.id, bot.assignedSkills).find((entry) => entry.name === name);
      return skill?.file ? { name: skill.name, file: skill.file } : null;
    },
    scopedPluginFolders,
    turnPluginFolders,
    personalSkillsRoot: (person) => personalSkills.root(person),
    readWorkspaceText: (botId, path, offset, plugins, personalRoot, librarySkills) =>
      readWorkspaceText(botId, path, offset, plugins as Parameters<typeof readWorkspaceText>[3], personalRoot, librarySkills),
    updateGroupMemory: (groupId, update, opts) => updateGroupMemory(groupId, update as never, opts),
    updateMemory: (botId, update, opts) => {
      const result = updateMemory(botId, update as never, opts);
      // #4461: tool writes skip the journal; mirror MEMORY.md when the write lands
      if (result.ok) consoleMemoryMirror.onBotMemoryWritten(botId, "MEMORY.md");
      return result;
    },
    appendMemoryLog: (botId, text, opts) => appendMemoryLog(botId, text as string, opts),
    updateRules: (botId, update, opts) => updateRules(botId, update as never, opts), memberRulesChange,
    updateDoc: (botId, update, opts) => heartbeat.noted(botId, updateDoc(botId, update as never, opts)),
    searchDocs: (botId, q, limit) => searchDocFiles(botId, q, limit),
    markWorkspaceUse, confinedWrites,
    // #4439: the bot saves it itself, into the memory its person may write
    saveTeamMemory: (section, entry, meta) => {
      const owner = meta.botId ? effectiveBotOwner(store.bot(meta.botId) ?? {}) : undefined;
      const saved = teamMemory.save(teamMemoryKeyFor(section, owner), entry, meta);
      // #4461: person-scoped team memory appears in the console for its owner
      if (owner) consoleMemoryMirror.onTeamEntrySaved(owner, saved.entry);
      return saved;
    },
    appendDecision: (row) => appendDecision(DATA_DIR, row as never),
    teamMemoryPersonScoped,
  }),
  createInternalEnvironmentsRoutes({
    bot: (id) => store.bot(id) ?? undefined,
    projectBotForTask: (botId, threadId) => store.projectBotForTask(botId, threadId),
    isConfidentialThread: (threadId) => store.isConfidentialThread(threadId),
    requireActive: (capability) => {
      if (!internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    isActive: (capability) => internalCapabilityIsActive(capability as InternalCapability),
    isPerspicax: () => IDENTITY.kind === "perspicax",
    lendingEnabled: () => lendingEnabled(),
    identityKind: () => IDENTITY.kind,
    platform: () => process.platform,
    dataDir: () => DATA_DIR,
    localPrincipalId,
    computerSelection: (threadId) => computerSelectionTurns.get(threadId),
    selectionStillCurrent: (threadId, source) => computerSelectionTurns.get(threadId) === source,
    setComputerSelected: (threadId, botId, surface) => {
      const source = computerSelectionTurns.get(threadId);
      if (!source) return;
      source.selected = surface as typeof source.selected;
      const bot = store.bot(botId);
      source.previousSurface = bot?.threadId ? store.taskByThread(bot.id, bot.threadId)?.surface : undefined;
    },
    autoVmClaim: (threadId) => autoVmClaims.get(threadId),
    selectableComputers: (bot) => selectableComputers(bot as BotRecord),
    computerPreviewSurface: (bot, threadId) => computerPreviewSurface(bot as BotRecord, threadId),
    // #2726: the person's hosts this bot may use (bot computer, All bots or this bot)
    selectableHosts: async (botId, threadId) => {
      const principalId = remoteSessionSpeaker(threadId);
      if (!principalId) return [];
      const picked = hostComputerStore.botHost(principalId, botId);
      const { hosts } = await hostComputers.botHosts(principalId, botId);
      return hosts.map((host) => ({ name: host.name, os: host.os, online: host.online, shellOnly: host.shellOnly, access: host.access, current: host.hostId === picked }));
    },
    selectHost: async (botId, threadId, name) => {
      const principalId = remoteSessionSpeaker(threadId);
      if (!principalId) return { ok: false as const, error: "No person speaks in this turn, so no host is theirs." };
      const out = await hostComputers.selectByBot(principalId, botId, name);
      return out.ok ? { ok: true as const, name: out.host.name, asked: out.asked } : { ok: false as const, error: out.error };
    },
    builtInBrowserEnabled: () => builtInBrowserEnabled(cfg),
    effectiveBrowserProfile,
    myChromeUnavailable: () => myChrome.unavailable(),
    myChromeNavigationRefusal,
    browserNavigationRefusal,
    browserIntegration: (botId, profile, threadId) => browserIntegration(botId, profile ?? undefined, undefined, threadId),
    currentBrowserSession,
    vaultPrincipalForThread,
    fillBrowserCredentials: ({ principalId, botId, threadId, approvalMode, turn }) => fillResolverFor(
      credentialVault,
      { principalId, botId, threadId },
      onePasswordReaderFor(threadId),
      (listing) => outbound.purchaseCard(listing),
      {
        autoApprove: () => {
          const current = store.bot(botId);
          if (!current || approvalMode() !== "full") return null;
          const keyed = securityKeys.required(IDENTITY.kind === "perspicax" ? principalId : localPrincipalId(), [SETTINGS_ACTION_CLASS["purchase.allow"]!]);
          return keyed.length ? null : "Full access";
        },
        onOrder: (listing, hours) => orderFollowUps.schedule({ principalId, purchaseId: listing.id, botId: listing.botId, threadId: listing.threadId }, hours),
        confined: () => confinedSecretUses.fillRefusal(threadId, principalId, turn)
      },
    ),
    claimTurnResource: (capability, resource) => claimTurnResource(capability as InternalCapability, resource),
    browserAgentRpc: (session, spec, method, params, beforeDispatch, credentials, turn) =>
      browserRuntime.agentRpc(session, spec as never, method as "tools/call" | "tools/list", params, beforeDispatch, credentials as never, turn),
    myChromeMemory: () => myChrome.memory,
    myChromeTakeNotes: (session) => myChrome.takeNotes(session),
    myChromeToolAllowed: (tool) => myChromeToolRefusal(tool) === null,
    runMyChromeTool,
    confirmHeldCard,
    sourceApprovalMode,
    myChromeHeldLevel,
    myChromeLevelAnswered,
    userSandboxAvailable: () => Boolean(userSandbox),
    smallTalkTurn: (threadId) => smallTalkTurns.get(threadId),
    activePathLastUserId: (threadId) => store.activePath(threadId).findLast((message) => message.role === "user")?.id,
    stagePendingAttachments,
    syncGithubForTurn,
    syncPluginsForTurn,
    sandboxControlHeld: (ownerId) => sandboxControlHolds.held(ownerId),
    autoComputerSelectionFor: (capability) => autoComputerSelectionFor(capability),
    autoComputerToolRefusal,
    handleUserSandboxMcp,
    saveToolResult: (capability, text, truncated) => deps.toolResults().save(capability, text, truncated),
    commandVariablesFor: (botId, threadId, principalId, turn) => commandVariablesFor(botId, threadId, principalId, turn),
    withCommandVariables,
    sandboxBridgeEnv: (capability, ownerId) => sandboxBridgeTurnEnv(capability, ownerId),
    userSandboxExec: (ownerId, input, botId) => userSandbox!.exec(ownerId, input as never, botId),
    userSandboxOverQuota: async (ownerId, botId) => userSandbox!.workspaceOverQuota(ownerId, botId),
    sandboxBotFolder,
    serverBotRoots: (botId) => serverBotRoots(botId),
    serverCommandPaths: (botId, ownerId) => serverCommandPaths(botId, ownerId),
    sandboxTidy: async (ownerId, botId) => { await sandboxTidier?.ensure(ownerId, botId); },
    sandboxDiskWarning: (ownerId, folder) => workspaceDiskWarning(sandboxTidier?.disk(ownerId) ?? null, folder ?? undefined),
    enginePluginCommandRefusal,
    misuseTextRefusal,
    misusePathRefusal: (pathValue, meta) => misusePathRefusal(pathValue, meta),
    misuseToolFrameText,
    misuseRefusal: (text, meta) => misuseRefusal(text, meta as never),
    safetyPrincipal,
    misuseActor,
    safetyReviewer,
    // the routes' bridge to the review, which reads the turn's Full access
    // itself (setSafetyFullAccess); full-access: safety-review
    safetyToolHold: (input) => safetyToolHold(input as never),
    samePerson,
    personalMcpServer: (person, name) => {
      try { return personConnections.runtimeServer(person, name); } catch { return undefined; }
    },
    scopedPluginMcp: (bot, person) => scopedPluginMcp(bot, person) as never,
    stdioRelay: (input) => stdioRelay.relay(input as never),
    // #5138: a file the person's own MCP server returns lands in their place
    connectorFilePlaces: (capability) => personPlaces.placesForTurn(capability),
    desktopConnected: (person) => desktopBridges.connected(person),
    handleDesktopBridgeMcp,
    // The turn's computer, or the desktop id a shell or file call named
    // (M-20261129-036). Offline answers "not connected" and never runs elsewhere.
    desktopBridgesRequest: (person, operation, active, onProgress, context) => requestOnTurnDesktop(
      desktopBridges,
      (threadId) => {
        const workplace = turnWorkplaces.get(threadId);
        return workplace ? { device: workplace.device } : undefined;
      },
      person, operation, active, onProgress, context,
    ),
    deviceIdFor: (person, key) => desktopBridges.deviceIdFor(person, key),
    // Their computers, read each time a tool asks (2026-11-30, review of the
    // named-computer lot): one woken while the turn runs is connected again,
    // instead of staying refused as not connected until the turn ends.
    turnComputers: (threadId) => {
      const workplace = turnWorkplaces.get(threadId);
      if (!workplace) return [];
      const person = workplace.decision?.principal;
      const live = person ? turnComputersOf(desktopBridges.devices(person)) : [];
      return live.length ? live : workplace.computers ?? [];
    },
    setTurnWorkplaceDevice: (threadId, key) => {
      const workplace = turnWorkplaces.get(threadId);
      if (!workplace) return;
      workplace.device = key;
      if (workplace.auto) workplace.auto = { ...workplace.auto, device: key };
    },
    desktopBridgeMacApps: (person) => desktopBridges.current(person)?.capabilities.macApps === true,
    desktopBridgeMacAppsOn: (person, computer) => desktopBridges.macAppsOf(person, computer).apps,
    desktopBridgeMacAppTools: (person, computer) => desktopBridges.macAppsOf(person, computer).tools,
    bridgeAuditRecord: (row) => bridgeAudit.record(row as never),
    broadcast,
    turnWorkplace: (threadId) => turnWorkplaces.get(threadId) as never,
    setTurnWorkplaceAuto: (threadId, auto) => {
      const workplace = turnWorkplaces.get(threadId);
      if (workplace) workplace.auto = auto as never;
    },
    appendAdminAction: (row) => appendAdminAction(DATA_DIR, row as never),
    auditBotTarget,
    claimedBoatId: (capability) => claimedBoatId(capability as InternalCapability),
    computerCallGate: (capability, signal) => computerCallGate(capability as InternalCapability, signal) as never,
    cloudComputerRpc: (body, opts) => cloudComputerRpc(body as never, opts as never),
    cloudComputerCfg: () => cfg,
    messagesUseMessages: () => readMessagesSettings(DATA_DIR).useMessages,
    macAppEnabled: (app) => soloMacAppEnabled(app),
    runMacApp: (tool, args, context) => runMacAppCall(tool, args, context ?? {}),
    standingGrantsAllowed,
    autoAnswerStepUp: (bot, threadId, input) => autoAnswerStepUp(bot as BotRecord, threadId, input),
    handleMessagesMcp,
    appendMessage: (threadId, message) => store.appendMessage(threadId, message as never),
    reportCopyProgress: (threadId, filePath) => {
      const patch = copyProgressPatch(store.messagesFor(threadId), filePath);
      if (patch) store.patchMessage(threadId, patch.id, { tool: patch.tool as never });
    },
    bindImessageMessage,
    keptCardRule: (bot, threadId, candidate) => keptCardRule(bot as unknown as BotRecord, threadId, candidate),
    workspaceDir,
    closedProjectsForThread: (botId, threadId, readers) => closedProjectsForThread(botId, threadId, [...readers, turnSpeakerPrincipals.get(threadId)]),
    taskWorkspacesDir: () => TASK_WORKSPACES_DIR,
    sharedComputerPrincipal: (capability) => sharedComputerPrincipal(capability as InternalCapability),
    userComputerSpeaking: (principal, capability) => userComputerSpeaking(principal, capability),
    userComputersList: (speaker, context) => userComputers.list(speaker as never, context as never) as never,
    userComputersRequest: (speaker, operation, active, context) => userComputers.request(speaker as never, operation as never, active, context as never),
    sharedComputersList: (principal) => sharedComputers.list(principal),
    sharedComputersRequest: (operation, principal, active) => sharedComputers.request(operation as never, principal, active),
    readPersonalCopy: (principal, kind, name) => readPersonalCopy(DATA_DIR, principal, kind, name),
    computerOff: (botId) => store.bot(botId)?.computer === "off",
    gateChecked: (capability) => savedSteps.gateChecked(capability as InternalCapability),
    requestHelpLease: (controlKey, reason) => computerControl.requestHelpLease(controlKey, reason),
    expireHelp: (controlKey, requestId) => computerControl.expireHelp(controlKey, requestId),
    activeGroupTurnForBot,
    blockedTarget: (bot, room) => blockedTarget(bot as never, room as never),
    computerSelectionMove: (threadId) => computerSelectionMoves.get(threadId),
    taskSurfacePin: (botId, threadId) => honouredPin(store.taskByThread(botId, threadId)),
    notify
  }),
  createInternalSessionsRoutes({
    summarizeRecall: async (bot, query, sessions) => {
      const engine = botTextEngine(bot.id, "session-summary");
      return engine ? summarizeSessions((prompt, options) => engine.generateText(prompt, options), bot.name, query, sessions) : null;
    },
    bot: (id) => (store.bot(id) ?? undefined) as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["bot"]>,
    bots: () => store.bots as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["bots"]>,
    tasks: (botId) => store.tasks(botId) as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["tasks"]>,
    taskByThread: (botId, threadId) => store.taskByThread(botId, threadId) as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["taskByThread"]>,
    groups: () => store.groups as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["groups"]>,
    groupByThread: (threadId) => store.groupByThread(threadId) as unknown as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["groupByThread"]>,
    isConfidentialThread: (threadId) => store.isConfidentialThread(threadId),
    ownsThread: (botId, threadId) => {
      const owner = connectorThread(botId, threadId);
      return owner ? { group: (owner.group ?? undefined) as NonNullable<ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["groupByThread"]>> | undefined } : null;
    },
    threadBusy,
    awaitingAnswer: (threadId) => coordinator.awaitingAnswer(threadId),
    activeDirect: (threadId) => coordinator.activeDirect(threadId),
    appendMessage: (threadId, message) => store.appendMessage(threadId, message as never), languageOfThread: (threadId) => languageOfPerson(joinPerson(threadId)) || undefined,
    patchAttachment: (threadId, messageId, patch) => Boolean((store.botByThread(threadId) || store.groupByThread(threadId)) && store.patchMessage(threadId, messageId, patch)),
    attachmentWords: (principal, state) => attachmentDeliveryWords(languageOfPerson(principal || undefined), state),
    patchTask: (botId, threadId, patch) => store.patchTask(botId, threadId, patch),
    setTaskClosedBy: (botId, threadId, closedBy) => store.setTaskClosedBy(botId, threadId, closedBy),
    roomPostEligibility: (bot, group) => roomPostEligibility(bot as unknown as BotRecord, group as unknown as GroupRecord),
    attachmentVm: (capability) => attachmentVmForTurn(capability as InternalCapability) as unknown as Promise<import("../routes/internal-sessions.ts").InternalSessionsVm | undefined>,
    personDirectTurn: (bot, threadId) => personDirectTurn(bot as unknown as BotRecord, threadId),
    messageFileRoots: (botId, threadId) => messageFileRootsForThread(botId, threadId),
    closedProjectsForThread: (botId, threadId, readers) => closedProjectsForThread(botId, threadId, readers),
    personPlaceFile: (capability, path, maxBytes) => personPlaces.readFromPersonPlace(capability, path, maxBytes),
    dataDir: () => DATA_DIR,
    isActive: (capability) => internalCapabilityIsActive(capability as InternalCapability),
    requireActive: (capability) => {
      if (!internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    computerHeld: (botId) => botComputerControlSnapshot(botId).held,
    commandVariables: (botId, threadId, turn) => commandVariablesFor(botId, threadId, undefined, turn),
    touchVmIdle: (vm) => localVmIdleFor(vm as unknown as LocalVmTarget).touch(),
    containerRuntime: async () => (await containerRuntimeStatus()).runtime ?? undefined,
    containerExec: (vm, command, opts) => containerExec(vm as unknown as LocalVmTarget, command, {
      ...opts,
      runtime: opts.runtime as "container" | "docker" | "podman"
    }),
    roomFeedsBot: (group, bot) => roomFeedsBot(group as unknown as GroupRecord, bot as Pick<BotRecord, "visibility">),
    privateRecallFilter: (bot, threadId) => privateRecallFilter(bot as unknown as BotRecord, threadId), turnAudience,
    noteCarriedThreads: (botId, threadId, carried) => store.noteCarriedThreads(botId, threadId, carried),
    turnSpeaker: (threadId) => turnSpeakerPrincipals.get(threadId),
    localPrincipalId,
    isPerspicax: () => IDENTITY.kind === "perspicax",
    runningTurnInstance: (bot, threadId) => {
      const instance = runningTurnInstance(bot as unknown as BotRecord, threadId);
      return instance ? { driverKind: instance.driverKind } : null;
    },
    scopedSkillInventory: (bot, instance, person) =>
      scopedSkillInventory(bot as unknown as BotRecord, instance, person) as ReturnType<Parameters<typeof createInternalSessionsRoutes>[0]["scopedSkillInventory"]>,
    stagedSkillListing: (staged) => stagedSkillListing(staged),
    skillAuthoringEnabled: () => skillAuthoringEnabled(cfg),
    vaultPrincipal: (threadId) => vaultPrincipalForThread(threadId),
    personalFeatureOn: (feature, installation, principalId) => personalFeatureOn(feature, installation, principalId),
    appliesDirectly,
    skillProposalPersistence,
    recordSkillLearned: (threadId, skillName) =>
      recordMastery([{ person: achievementThreadPerson(threadId) ?? "", fact: { kind: "skill.learned", skill: skillName } }]),
    keptCardRule: (bot, threadId, candidate, classes) =>
      keptCardRule(bot as unknown as BotRecord, threadId, candidate, classes as Parameters<typeof keptCardRule>[3]),
    appendSkillRequestCard: (args) => appendSkillRequestCard(args),
    applyOwnStagedSkill: (from, threadId, staged, direct) =>
      applyOwnStagedSkill(from as unknown as BotRecord, threadId, staged, direct),
    appendDecision: (row) => appendDecision(DATA_DIR, row as Parameters<typeof appendDecision>[1])
  }),
  createInternalRequestsRoutes({
    bot: (id) => (store.bot(id) ?? undefined) as ReturnType<Parameters<typeof createInternalRequestsRoutes>[0]["bot"]>,
    bots: () => store.bots as unknown as ReturnType<Parameters<typeof createInternalRequestsRoutes>[0]["bots"]>,
    ownsThread: (botId, threadId) => {
      const owner = connectorThread(botId, threadId);
      return owner ? { group: owner.group } : null;
    },
    messagesFor: (threadId) => store.messagesFor(threadId),
    listRoutines: () => (deps.routines()?.listRoutines() ?? []) as unknown as ReturnType<Parameters<typeof createInternalRequestsRoutes>[0]["listRoutines"]>,
    listRuns: () => (deps.routines()?.listRuns() ?? []) as unknown as ReturnType<Parameters<typeof createInternalRequestsRoutes>[0]["listRuns"]>,
    listWebhooks: () => webhooks.list(),
    timeZone: () => routineTimeZone(),
    canReachPeer: (from, target) => canReachPeer(from as unknown as BotRecord, target as unknown as BotRecord),
    primaryBotSameOwner,
    surfaceRoutineHolders: (from) => surfaceRoutineHolders(from as unknown as BotRecord),
    peerAccessHelp: PEER_ACCESS_HELP,
    proposalPersistence,
    safetyPrincipal,
    // the routes' bridge to the review, which reads the turn's Full access
    // itself (setSafetyFullAccess); full-access: safety-review
    safetyPermissionEffect: (input) => safetyPermissionEffect(input as Parameters<typeof safetyPermissionEffect>[0]),
    primaryAskedProposal,
    journalRefusedQuote,
    withPrimaryAsked,
    settleProposalByRule: (bot, threadId, proposed, resolve) =>
      settleProposalByRule(bot as unknown as BotRecord, threadId, proposed, resolve),
    safetyArm,
    appendDecision: (row) => appendDecision(DATA_DIR, row as Parameters<typeof appendDecision>[1]),
    // The schedule replaces the card details. A bot reply also reaches the person by text.
    postRoutineNotice: (threadId, botId, group) => {
      const bot = store.bot(botId);
      const from = group && bot ? { botId, name: bot.name, color: bot.color } : undefined;
      const text = routineWithoutSecretsLine(cardLocale(languageOfPerson(turnPerson.of(threadId, bot))));
      store.appendMessage(threadId, { role: "bot", kind: "text", text, from });
    },
    submitRoutine: createRoutineTurnSubmit(routineRequests, { ...turnPersonDeps, turnPerson }),
    resolveRoutine: createRoutineTurnRule(routineRequests, { ...turnPersonDeps, turnPerson }),
    submitProfile: (input) => profileRequests.submit(input as unknown as Parameters<typeof profileRequests.submit>[0]),
    soulSorted: (botId) => soulSorter.flush(botId),
    resolveProfile: (args) => profileRequests.resolve(args) as { claimed: boolean; state: string; targetBotId: string },
    submitModel: (input) => modelRequests.submit(input as unknown as Parameters<typeof modelRequests.submit>[0]),
    resolveModel: (args) => modelRequests.resolve(args) as { claimed: boolean; state: string; targetBotId: string },
    engineDisplayName: (instanceId) => registry.get(instanceId)?.displayName,
    primaryTurnGate,
    checkPersonQuote,
    effectiveBotOwner,
    customRuleWhen: (ownerId, ruleId) => customRules.get(ownerId, ruleId)?.when,
    askedChange,
    submitRule: (input) => ruleRequests.submit(input as unknown as Parameters<typeof ruleRequests.submit>[0]),
    resolveRule: (args) => ruleRequests.resolve(args) as { claimed: boolean; state: string },
    appendAdminAction: (row) => appendAdminAction(DATA_DIR, row as Parameters<typeof appendAdminAction>[1]),
    identityKind: () => IDENTITY.kind,
    isActive: (capability) => internalCapabilityIsActive(capability as InternalCapability),
    requireActive: (capability) => {
      if (!internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    describeInstances: () => registry.describe(),
    canAccessBot: (from, target) => canAccessBot(from as unknown as BotRecord, target as unknown as BotRecord),
    peerAllowed: (from, target) => peerAllowed(from as unknown as BotRecord, target as unknown as BotRecord),
    peerInScope: (from, target) => peerInScope(from as unknown as BotRecord, target as unknown as BotRecord),
    archivedAgent: (bot) => archivedAgent(bot as unknown as BotRecord),
    teamSetupTeams,
    departmentCatalog: id => teamSetupRequests.departmentCatalog(id),
    canAccessTeam: (bot, name, sectionId) => {
      const owner = effectiveBotOwner(bot as unknown as BotRecord);
      const resolve = (label: string) => sectionChannels?.byNameForOwner(label, owner)?.id ?? null;
      const targetId = sectionId ?? (name ? resolve(name) ?? undefined : undefined);
      return canAccessTeam(bot as unknown as BotRecord, name, targetId, resolve);
    },
    orgOfferedEngines,
    consoleEngineAllowed,
    orgEngineHidden,
    orgOwnAccountsOutsideList,
    personPaysEngine,
    ownerBotsReadOnly,
    // Same body as BOTS_READ_ONLY (declared later in this file).
    botsReadOnlyBody: { error: "org_bots_read_only", message: "Your administrator lets you use shared bots only." },
    submitTeamSetup: (input) => teamSetupRequests.submit(input as unknown as Parameters<typeof teamSetupRequests.submit>[0]),
    submitBotDeletion: (input) => teamSetupRequests.submitDeletion(input as unknown as Parameters<typeof teamSetupRequests.submitDeletion>[0]),
    submitPluginImport: (input) => submitPluginTeamImport(input),
    fullAccessForSource,
    broadcastBot: (bot) => broadcast({ kind: "bot", bot: wireBot(bot as unknown as BotRecord) })
  }),
  internalBotChatRoute = createInternalBotChatRoutes({
    confinedVerdict: (threadId) => botmailConfined.verdict(threadId),
    store: store as unknown as Parameters<typeof createInternalBotChatRoutes>[0]["store"],
    startTurn: (botId, text, opts) => startTurn(botId, text, opts as Parameters<typeof startTurn>[2]),
    coordinator: coordinator as unknown as Parameters<typeof createInternalBotChatRoutes>[0]["coordinator"],
    approvalBus,
    delegationWatch: delegationWatch as unknown as Parameters<typeof createInternalBotChatRoutes>[0]["delegationWatch"],
    phoneToolTaintedThreads,
    incidentLedger,
    threadStarters: threadStarters as unknown as Map<string, string | undefined>,
    directRequestOwners: directRequestOwners as unknown as Map<string, { messageId?: string } | undefined>,
    coordinationRequestId,
    engineEligibility: (bot) => engineEligibility(bot as unknown as BotRecord),
    connectorThread: (botId, threadId) => {
      const owner = connectorThread(botId, threadId);
      if (!owner) return null;
      return { group: owner.group as never };
    },
    pollOnlyCaller: (capability) => pollOnlyCaller(capability as InternalCapability),
    delegateOnRuntime: (from, target, message, capability, delegatedThisTurn, pollRoot, kind, idempotencyKey) =>
      delegateOnRuntime(from as unknown as BotRecord, target as unknown as BotRecord, message, capability as InternalCapability, delegatedThisTurn, pollRoot, kind, idempotencyKey),
    peerThreadFor: (bot) => peerThreadFor(bot as unknown as BotRecord),
    threadBusy,
    runningTurnInstance: (bot, threadId) => runningTurnInstance(bot as unknown as BotRecord, threadId) as ReturnType<Parameters<typeof createInternalBotChatRoutes>[0]["runningTurnInstance"]>,
    orgJoinsRunningTurn: (bot, threadId, speaker) => orgJoinsRunningTurn(bot as never, threadId, speaker as TurnSpeaker),
    peerSpeaker: (fromBotId, fromThreadId) => peerSpeaker(fromBotId, fromThreadId),
    isUnattended,
    peerReviewRequired: (bot, threadId) => peerReviewRequired(bot as unknown as BotRecord, threadId),
    cloudGuestDriven,
    idempotencyKeyOf,
    runtimeDelegationStatus: (taskId, from, fromThreadId, deadline) =>
      runtimeDelegationStatus(taskId, from as unknown as BotRecord, fromThreadId, deadline),
    openPersonCard,
    roomHandoffProblem: (node, parent) => roomHandoffProblem(node as never, parent as never), resultWithheld: turnAudience.withheld,
    turnOrigin: (capability) => turnOrigin(capability as InternalCapability),
    joinPerson,
    applyDelegatedLevel: (from, fromThreadId, target, threadId, fromNodeId) =>
      applyDelegatedLevel(from as unknown as BotRecord, fromThreadId, target as unknown as BotRecord, threadId, fromNodeId),
    adoptReservedWorkThread,
    openerFrom,
    latestFailedTurnCause,
    requireActive: (capability) => {
      if (!internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    beginExternalRoot: (capability, id, address, brief) => {
      const opener = handoffOpener(capability as InternalCapability, address.threadId);
      const sender = store.bot(address.botId);
      const running = sender ? store.projectBotForTask(sender.id, address.threadId) ?? sender : undefined;
      coordinator.beginTurn({ id, address, brief,
        level: running ? approvalModeForTurn(running, true, address.threadId) : "ask",
        ...(opener ? { opener } : {}) });
    },
  }),
  createInternalRoomsRoutes({
    coordinateTeammateThread: (ctx, body) => internalBotChatRoute!({ ...ctx, method: "POST", path: "/api/internal/coordinate-bots", readBody: async () => body }),
    store: store as unknown as Parameters<typeof createInternalRoomsRoutes>[0]["store"],
    coordinator: coordinator as unknown as Parameters<typeof createInternalRoomsRoutes>[0]["coordinator"],
    approvalBus,
    delegationWatch: delegationWatch as unknown as Map<string, Record<string, unknown>>,
    threadStarters: threadStarters as unknown as Map<string, string | undefined>,
    directRequestOwners: directRequestOwners as unknown as Map<string, { messageId?: string } | undefined>,
    coordinationRequestId,
    roomPostBudgets,
    personAskAt,
    turnAttachmentsByTurn: turnAttachmentsByTurn as unknown as Parameters<typeof createInternalRoomsRoutes>[0]["turnAttachmentsByTurn"],
    liveTurnByThread,
    connectorThread: (botId, threadId) => {
      const owner = connectorThread(botId, threadId);
      if (!owner) return null;
      return { group: owner.group as never };
    },
    roomPostEligibility: (bot, group) => roomPostEligibility(bot as unknown as BotRecord, group as unknown as GroupRecord),
    lastHumanRoomMessageAt: (group) => lastHumanRoomMessageAt(group as unknown as GroupRecord),
    peerReviewRequired: (bot, threadId) => peerReviewRequired(bot as unknown as BotRecord, threadId),
    isUnattended,
    turnAttachmentKey,
    offerRoomPostToBots: (room, poster, text, messageId, hops) =>
      offerRoomPostToBots(room as unknown as GroupRecord, poster as unknown as BotRecord, text, messageId, hops),
    notePeerNotice,
    notifyRoomPost: (room, poster, text, alert) => notify(withBotNotify({
      kind: "message", botId: poster.id, botName: poster.name, threadId: room.threadId, groupId: room.id,
      title: `${poster.name} in ${room.name}`, body: summarize(text),
      ...(typeof poster.avatarUrl === "string" && poster.avatarUrl ? { avatarUrl: poster.avatarUrl } : {}),
    } satisfies Notification, alert)),
    setReplyNotify: (threadId, alert, fyi) => { if (alert) silentReplyThreads.delete(threadId); else silentReplyThreads.add(threadId); if (fyi) fyiReplyThreads.add(threadId); else fyiReplyThreads.delete(threadId); },
    proactiveHopsFromThread,
    pollOnlyCaller: (capability) => pollOnlyCaller(capability as InternalCapability),
    peerSpeaker: (fromBotId, fromThreadId) => peerSpeaker(fromBotId, fromThreadId),
    cloudGuestDriven,
    botmailConfined, confinedWrites,
    relayEnginesFor: (bot, speaker, confined) => relayEnginesFor(bot as unknown as BotRecord, speaker as TurnSpeaker, confined) as never,
    approvalModeForBot: (bot) => approvalModeFor(bot as never),
    effectiveBotOwner: (bot) => effectiveBotOwner(bot as never),
    cliDriverKind: (instanceId) => registry.cliTarget(instanceId ?? "")?.driverKind,
    openedThreadOwner: (from, fromThreadId, target) =>
      openedThreadOwner(from as unknown as BotRecord, fromThreadId, target as unknown as BotRecord),
    openerFrom,
    noteRelayParent,
    isRelayPart,
    askBotAndWait: (targetBotId, message, depth, fromBotId, fromThreadId, targetThreadId, opts) =>
      askBotAndWait(targetBotId, message, depth, fromBotId, fromThreadId, targetThreadId, opts) as Promise<{ status: string; text?: string }>,
    mcpCallTimeoutMinutes: () => mcpCallTimeoutMinutes(cfg),
    externalCompletion: (capability) => externalCompletion(capability as InternalCapability),
    activeRoutineRunForThread: (threadId) => {
      const run = activeRoutineRunForThread(threadId);
      return run ? { id: run.id } : null;
    },
    delegatedThisTurn: () => undefined,
    parentThreadModel,
    privateThreads: () => privateThreads(),
    startOrQueueOpenedThread: (botId, threadId, opening, unattended, origin, fromThreadId) =>
      startOrQueueOpenedThread(botId, threadId, opening, unattended, origin as never, fromThreadId) as Promise<Record<string, unknown>>,
    startParallelTask: (input) => startParallelTask(input as never) as Promise<{ parallel: { threadId: string; title: string; state: string } }>,
    globalRuntimeSettings: () => cfg as never,
    turnOrigin: (capability) => turnOrigin(capability as InternalCapability),
    applyDelegatedLevel: (from, fromThreadId, target, threadId, fromNodeId) =>
      applyDelegatedLevel(from as unknown as BotRecord, fromThreadId, target as unknown as BotRecord, threadId, fromNodeId),
    threadBusy,
    botAtThreadCapacity: (botId: string) => botAtThreadCapacity(botId),
    activeGroupTurnForBot: (botId: string) => activeGroupTurnForBot(botId),
    idempotencyKeyOf,
    joinPerson,
    threadRefUrl,
    agentApiSecret,
    nonPrimaryCreationRefusal: (bot, threadId, body) =>
      nonPrimaryCreationRefusal(bot as unknown as BotRecord, threadId, body),
    ownerBotsReadOnly: (bot) => ownerBotsReadOnly(bot),
    personDirectTurn: (bot, threadId) => personDirectTurn(bot as unknown as BotRecord, threadId),
    defaultSelection: () => defaultSelection(),
    newBotSelection: (owner, selection) => newBotSelection(owner, selection),
    checkedModelSelection: (value, fallback, requireComplete, ownerId) =>
      checkedModelSelection(value, fallback, requireComplete, ownerId) as never,
    hostedModelsAllows: (selection) => !hostedModels || hostedModels.allows(selection),
    hostedModelsError: () => hostedModels ? hostedModels.error() : "hosted models unavailable",
    memberOwnedInOrg: (bot) => memberOwnedInOrg(bot),
    workingFolder,
    settleMemberAutoLevels: (botIds) => { settleMemberAutoLevels(botIds); },
    isPerspicax: () => IDENTITY.kind === "perspicax",
    internalCapabilityIsActive: (capability) => internalCapabilityIsActive(capability as InternalCapability),
    teamSetupSuggest: (setup) => teamSetupRequests.suggest(setup as never) as never,
    teamSetupSubmit: (setup) => teamSetupRequests.submit(setup as never) as never,
    dataDir: () => DATA_DIR,
    fullAccessForSource,
    createChannel: (value) => createChannel(value) as never,
    updateChannel: (groupId, value) => updateChannel(groupId, value) as never,
    deciderReadyRoomRouting: () => deciderReady(cfg, "roomRouting"),
    requireActive: (capability) => {
      if (!internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    }
  }),
  // #2118: a bot writes to another person via owner + person + bot group chat
  createInternalMessagePersonRoutes({
    organization: () => IDENTITY.kind === "perspicax",
    store: store as never,
    shownFor: botmailConfined.shownFor,
    approvalBus,
    connectorThread: (botId, threadId) => {
      const owner = connectorThread(botId, threadId);
      return owner ? { group: owner.group } : null;
    },
    effectiveBotOwner: (bot) => effectiveBotOwner(bot as never),
    resolvePerson: (ref) => {
      const resolved = resolveOrgGrantee(ref);
      if (!resolved.ok) return { ok: false, code: "unknown_person" };
      const principal = principals.byId(resolved.id);
      const listed = principal?.subject ? deps.perspicaxDirectory()?.directory()?.people.find((entry) => entry.sub === principal.subject!.sub) : undefined;
      if (listed && (listed.kind === "service" || listed.type === "service")) return { ok: false, code: "service_account" };
      return { ok: true, id: resolved.id, name: personDisplayName(principal) || listed?.login || "" };
    },
    displayName: (principalId) => personDisplayName(principals.byId(principalId)) || "",
    createChannel: (value) => createChannel(value) as never,
    markCreatedBy: (groupId, ownerId) => { store.patchGroup(groupId, { createdBy: ownerId }); },
    notify: (notification) => notify(notification),
    isUnattended,
    requireActive: (capability) => {
      if (!internalCapabilityIsActive(capability as InternalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    peerReviewRequired: (bot, threadId) => peerReviewRequired(bot as never, threadId),
  }),
  createInternalIntegrationsRoutes({
    bot: (id) => store.bot(id) ?? undefined,
    isPerspicax: () => IDENTITY.kind === "perspicax",
    ownerProduct: (botId, productId) => deps.productKeyCardDeps().ownerProduct(botId, productId),
    ownsThread: (botId, threadId) => {
      const owner = connectorThread(botId, threadId);
      return owner ? { group: Boolean(owner.group) } : null;
    },
    vaultPrincipalForThread,
    principalIsOrgAdmin,
    principalCan: (principalId, key) => principalCan(principalId, key as Parameters<typeof principalCan>[1]),
    permissionRefusal: (key) => permissionRefusal(key as Parameters<typeof permissionRefusal>[0]),
    addPersonalMcpServer,
    sourceApprovalMode,
    ...personalRoutes.integrations,
    tryBeginMcpConfigUpdate: () => {
      if (getLeafHost().mcpConfigBusy) return false;
      getLeafHost().mcpConfigBusy = true;
      return true;
    },
    endMcpConfigUpdate: () => { getLeafHost().mcpConfigBusy = false; },
    mcpServers: () => cfg.mcpServers ?? {},
    addDisabledMcpServer,
    botAddMcpServer: (current, body, botId, check) => mcpServersHost.botAdd(current, body, botId, check),
    mcpKeyGranted: (itemId, botId, threadId) => {
      const principal = vaultPrincipalForThread(threadId);
      try { return Boolean(principal) && credentialVault.secretGranted(principal!, itemId, botId, threadId); } catch { return false; }
    },
    redeemMcpBody: (body, botId, threadId, turn) => confinedSecretUses.redeemMcpBody(body, botId, threadId, turn) as never,
    refSavedForLabel: (botId, label) => customSecretVault.hasLiveRef(botId, label),
    sharedMcpPersonalRefusal, confinedWrites,
    mcpPolicyRefusal,
    persistMcpServers,
    healthChanged: (name) => mcpServersHost.health.changed(name),
    restartMcpServer: (name, botId) => mcpServersHost.restart(name, botId),
    turnSpeaker: (threadId) => turnSpeakers.get(threadId),
    turnIsRoutine: (threadId) => turnRoutineLineage.has(threadId),
    turnIsInternal: (threadId) => isInternalTurn(threadId),
    turnIsAutomation: (threadId) => Boolean(directRequestOwners.get(threadId)?.automation),
    turnIsUnattended: (botId, threadId) => isUnattended(botId, threadId),
    localPrincipalId,
    personGithub,
    githubProbeStatus: (principalId, current) => githubConnect.probeStatus(principalId, current as Parameters<typeof githubConnect.probeStatus>[1]),
    githubDeviceFlowAvailable: () => githubConnect.deviceFlowAvailable(),
    githubStartDeviceFlow: (principalId) => githubConnect.startDeviceFlow(principalId),
    githubPostCard: (principalId, threadId, start, from) => githubConnectCards.post(principalId, threadId, start, from).messageId,
    githubTokenKind,
    credentialConfigured: (credentialId) => credentialIsConfigured(cfg, credentialId),
    appendMessage: (threadId, message) => store.appendMessage(threadId, message as never),
    activePath: (threadId) => store.activePath(threadId) as ReturnType<Parameters<typeof createInternalIntegrationsRoutes>[0]["activePath"]>,
    patchMessage: (threadId, messageId, patch) => store.patchMessage(threadId, messageId, patch as never),
    botForThread,
    orgXaiMediaGiven,
    turnMediaPrincipal,
    botOwner: (bot) => effectiveBotOwner(bot),
    noteVoice: (bot, owner) => botNoteVoice(getLeafHost(), bot, owner),
    speakVoiceNote: createSpeakVoiceNote(() => cfg, voiceFor),
    requireActive: (capability) => {
      const live = [...internalCapabilities.values()].find((current) =>
        current.botId === capability.botId && current.threadId === capability.threadId && current.generation === capability.generation);
      if (!live || !internalCapabilityIsActive(live)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    },
    liveTurnId: (threadId) => liveTurnByThread.get(threadId),
    saveAudio,
    pushTurnAttachment: (threadId, turnId, attachment) => {
      const key = turnAttachmentKey(threadId, turnId);
      const current = turnAttachmentsByTurn.get(key) ?? [];
      current.push(attachment);
      turnAttachmentsByTurn.set(key, current);
    },
    isConfidentialThread: (threadId) => store.isConfidentialThread(threadId),
    confidentialPerspicaxRefusal,
    misuseToolFrameText,
    misuseTextRefusal,
    safetyPrincipal,
    misuseActor,
    safetyReviewer,
    safetyToolHold, callAsksItself: (threadId, tool, args) => callAsksItself(getLeafHost(), threadId, tool, args),
    perspicaxMounted: (capability) => Boolean(deps.perspicaxMcp()?.hasMounted(capability.threadId, capability.generation, capability.botId)),
    perspicaxRelay: (input) => deps.perspicaxMcp()!.relay(input),
    // #5138: a file a connector returns lands in the person's own place
    connectorFilePlaces: (capability) => personPlaces.placesForTurn(capability)
  }),
  // message_user (#2118): a bot writes to one person in the group of its
  // owner, that person and the bot, created when missing.
  createInternalMessageUserRoutes({
    store: store as unknown as Parameters<typeof createInternalMessageUserRoutes>[0]["store"],
    shownFor: botmailConfined.shownFor, verdict: botmailConfined.verdict, confinedWrites,
    connectorThread,
    ownerOf: (bot) => { const record = store.bot(bot.id); return record ? effectiveBotOwner(record) : ""; },
    reachablePeople: (ownerId) => messageUserReachablePeople(ownerId),
    personName: (id) => personDisplayName(principals.byId(id)) || "",
    broadcastGroup: (group) => broadcast({ kind: "group", group: publicGroupState(group as unknown as GroupRecord) }),
    notifyMessage: ({ bot, group, text, audience, notify: alert }) => notify(withBotNotify({
      kind: "message", botId: bot.id, botName: bot.name, threadId: group.threadId, groupId: group.id,
      title: group.name, body: summarize(text), audience,
    } satisfies Notification, alert !== false))
  }),
];

  return INTERNAL_ROUTES;
}
