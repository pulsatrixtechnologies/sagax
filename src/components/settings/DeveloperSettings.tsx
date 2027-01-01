/**
 * Settings > Developer (#2636, JC 2026-11-07: « move every item that is
 * technical into the developer section »). One page of the App group holds
 * every technical option that was spread over Appearance, General, Usage,
 * Experimental, About and Backups. #2729 (JC 2026-11-08): the Experimental
 * page itself is a card here now (Experimental features), shown to whoever may
 * flip a switch of it (server.experimental, or their own on an organization). Each option lives here only, under a
 * heading of its own.
 * Open to every member, in Simple and Advanced mode: nothing folds here, it
 * is the technical page. The installation's options (timeouts, loop guard,
 * OpenTelemetry, event log cleanup) stay with those who may edit the config,
 * as before; the person's own options show to everyone.
 */
import { t } from "@/lib/i18n";
import { setShowInspectorButton, useShowInspectorButton } from "@/lib/inspector-preferences";
import { setShowRunCard, useShowRunCard } from "@/lib/run-card-preferences";
import { setShowTurnTiming, useShowTurnTiming } from "@/lib/turn-timing-preferences";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { useStoreFields } from "@/state/store-selector";

import { ModelsDeveloperCards } from "../EnginesSettings";
import { ClaudeCodeRows } from "../ClaudeCodeSwitches";
import { setDevPodsEnabled, useDevPodPrefs } from "../dev-pods/prefs";
import { McpCallTimeoutSettings } from "../McpCallTimeoutSettings";
import { GlobalTurnLimitSettings } from "./GlobalTurnLimitSettings";
import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";
import { RoomTurnTimeoutSettings } from "../RoomTurnTimeoutSettings";
import { CompactRow, DescribedRow, SettingsGroup, Switch } from "../SettingsPrimitives";
import { ThreadCleanupSettings } from "../ThreadCleanupSettings";
import { DiagnosticsRow, DownloadLogsRow, generalAdvancedShown, LoopGuardRow } from "./AdvancedSettings";
import { InterfaceModeRow } from "./AppearanceSettings";
import { DeveloperBotCard } from "./DeveloperBotCard";
import { canEditConfig, canManageExperimental } from "@/lib/viewer";
import { ExperimentalSettings } from "./ExperimentalSettings";
import { OrgGrokBridgePolicy } from "./OrgGrokBridgePolicy";
import { OrgGithubApp } from "./OrgGithubApp";
import { ComputerCareSettings } from "./ComputerCareSettings";
import { ServerEnvironmentCard } from "./OrgComputerSettings";
import { TelemetrySettings } from "./TelemetrySettings";
import { UsageMeterRow } from "./UsageMeterRow";

/** A switch row: label at the left, the switch at the right (as Appearance). */
function SwitchLine({ label, checked, onChange, rowId, ariaLabel }: { label: string; checked: boolean; onChange: (next: boolean) => void; rowId?: string; ariaLabel?: string }) {
  return (
    <CompactRow label={label} rowId={rowId}>
      <Switch checked={checked} aria-label={ariaLabel ?? label} onClick={() => onChange(!checked)} />
    </CompactRow>
  );
}

// M-20261208-053: Advanced is on, and the mode switch is hidden.
const SHOW_INTERFACE_MODE = false;
// M-20261208-050, M-20261208-051: keep the per-bot settings behind this flag.
const SHOW_PER_BOT = false;
// M-20261208-052: keep the Context pods preferences behind this flag.
const SHOW_CONTEXT_PODS = false;

export function DeveloperSettings({ remoteActive }: { remoteActive: boolean }) {
  const state = useStoreFields("config");
  const editConfig = canEditConfig(state.config);
  const runCard = useShowRunCard();
  const inspector = useShowInspectorButton();
  const turnTiming = useShowTurnTiming();
  // Claude Code on this computer: a solo installation only (as Connect apps showed it).
  const organization = usePerspicaxOrg();
  // Diagnostics and logs: this computer's, or the server's when the config allows it (as About did).
  const showDiagnostics = !remoteActive || generalAdvancedShown(state.config);
  // #2729: the former Experimental page, for those who saw it (same rule as memberHidesSection).
  const showExperimental = canManageExperimental(state.config) || state.config?.personalSettings === true;
  return (
    <div className="flex flex-col gap-6">
      {/* Conversation: what the chat shows of a run (was Appearance > Advanced and Usage > Advanced) */}
      <div data-settings-card="developer.conversation">
        <SettingsGroup title={t("settings.developer.conversation")} groupId="developerConversation">
          <DescribedRow label={t("settings.runCard.title")} description={t("settings.runCard.description")} rowId="runCard">
            <Switch checked={runCard} aria-label={t("settings.runCard.show")} onClick={() => setShowRunCard(!runCard)} />
          </DescribedRow>
          <SwitchLine label={t("settings.inspectorButton.title")} ariaLabel={t("settings.inspectorButton.show")} checked={inspector} onChange={setShowInspectorButton} rowId="inspectorButton" />
          <SwitchLine label={t("settings.turnTiming.title")} ariaLabel={t("settings.turnTiming.show")} checked={turnTiming} onChange={setShowTurnTiming} rowId="turnTiming" />
          <UsageMeterRow />
        </SettingsGroup>
      </div>
      {/* Bots: the two timeouts (were Organization > Bot rules, General on a solo desktop) */}
      {editConfig && (
        <div data-settings-card="developer.bots">
          <SettingsGroup title={t("settings.developer.bots")} groupId="developerBots">
            <SettingsChoiceBlocks zoneId="botLimits" items={{
              global: !organization || organization.viewerRole === "admin" ? <GlobalTurnLimitSettings /> : null,
              turns: <RoomTurnTimeoutSettings />,
              replies: <RoomTurnTimeoutSettings replies />,
              calls: <McpCallTimeoutSettings />,
            }} />
          </SettingsGroup>
        </div>
      )}
      {editConfig && (
        <div data-settings-card="general.loopGuard">
          <SettingsGroup title={t("settings.loopGuard.title")} groupId="loopGuard">
            <LoopGuardRow />
          </SettingsGroup>
        </div>
      )}
      {editConfig && (
        <div data-settings-card="general.telemetry">
          <SettingsGroup title={t("telemetry.title")} groupId="telemetry">
            <TelemetrySettings />
          </SettingsGroup>
        </div>
      )}
      {editConfig && <ThreadCleanupSettings />}
      {/* Models: the cards that left the Models page */}
      <ModelsDeveloperCards />
      {/* Grok bridge policy (was Organization): the admin's kill switch, same switch and wording */}
      {organization?.viewerRole === "admin" && (
        <OrgGrokBridgePolicy key={String(organization.settings.allowGrokBridge !== false)} initial={organization.settings.allowGrokBridge !== false} />
      )}
      {/* GitHub OAuth App client id (was Organization): admin input, same field and Save; the device flow is unchanged */}
      {organization?.viewerRole === "admin" && (
        <SettingsGroup title={t("organization.github.title")} groupId="organizationGithub">
          <OrgGithubApp initial={organization.settings} />
        </SettingsGroup>
      )}
      {/* Reset server environment (was Computer): same button, same confirmation */}
      <ServerEnvironmentCard resetOnly />
      {/* Scheduled update (was Computer): same switch and pickers */}
      <ComputerCareSettings part="schedule" />
      {SHOW_INTERFACE_MODE && (
        <div data-settings-card="developer.interface">
          <SettingsGroup title={t("settings.general.interface")} groupId="generalInterface">
            <InterfaceModeRow />
          </SettingsGroup>
        </div>
      )}
      {SHOW_PER_BOT && <DeveloperBotCard />}
      {/* Claude Code on this computer (#2658, was Connect apps > Installed) */}
      {!organization && editConfig && (
        <div data-settings-card="developer.claudeCode">
          <SettingsGroup title={t("settings.developer.claudeCode")} groupId="developerClaudeCode">
            <ClaudeCodeRows />
          </SettingsGroup>
        </div>
      )}
      {showDiagnostics && (
        <div data-settings-card="developer.diagnostics">
          <SettingsGroup title={t("settings.developer.diagnostics")} groupId="developerDiagnostics">
            <DiagnosticsRow />
            <DownloadLogsRow />
          </SettingsGroup>
        </div>
      )}
      {/* Experimental features (#2729, was the Experimental page): same switches, same count */}
      {showExperimental && <ExperimentalSettings />}
      {SHOW_CONTEXT_PODS && <ContextPodsGroup />}
    </div>
  );
}

function ContextPodsGroup() {
  const devPods = useDevPodPrefs().enabled;
  return (
    <div data-settings-card="developer.devPods">
      <SettingsGroup title={t("settings.developer.devPods")} groupId="developerDevPods">
        <DescribedRow label={t("settings.experimental.devPods")} description={t("settings.experimental.devPodsDescription")} rowId="devPods">
          <Switch checked={devPods} aria-label={t("settings.experimental.devPodsAria")} onClick={() => setDevPodsEnabled(!devPods)} />
        </DescribedRow>
      </SettingsGroup>
    </div>
  );
}
