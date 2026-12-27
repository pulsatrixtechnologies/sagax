// Settings in the reference app's six pages (M-20261211-002, D-20261211-004):
// Account, Bot and Permissions, drawn from Sagax's existing cards. General is
// AppPage.tsx, Usage UsageSection.tsx and Vault CredentialsSettings.tsx. Each
// card keeps the visibility rules of the page it came from (scope.allowed);
// nothing was removed, every former page id opens its new place
// (PAGE_MOVES in src/lib/settings-sections.ts).
import { t } from "@/lib/i18n";
import { useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { SettingsGroup } from "../SettingsPrimitives";
import { useSettingsPage } from "../SettingsSubPage";
import { ComputerCareSettings } from "./ComputerCareSettings";
import { AccountCard, type LockedServer } from "./AccountCard";
import { ApprovalRulesSections } from "./ApprovalRulesSections";
import { OpenProgramsRow, ShareBotFilesRow, SidebarPeopleApartRow } from "./AppearanceSettings";
import { DevicesPageEntry } from "./BotWorkplaceSettings";
import { OrgComputerSettings } from "./OrgComputerSettings";
import { ModelsPageRow, ProvidersModelsVoice } from "./ProvidersModelsVoice";
import { ProvidersSettings } from "./ProvidersSettings";
import { SubPageEntry } from "./sub-page-entry";
import { TimeZoneRows } from "./TimeZoneSettings";
import { YourComputerCard } from "./YourComputerCard";
import { PrivacyRows } from "../NotificationSettings";

// M-20261208-108: keep the saved separation preference in effect while the row is hidden.
const SHOW_PEOPLE_APART = false;
// M-20261208-099: leave tool access available at its existing sub-page routes.
const SHOW_MY_TOOL_ACCESS = false;
const SHOW_PEOPLE_TOOL_ACCESS = false;

/** Account (D-20261211-004): Profile (who is signed in, Add account, Sign
 * out), then Connected accounts (the former Providers page: every account
 * and key the bots run on, Other services and the accounts' connectors). */
export function AccountPage({ lockedServer }: { lockedServer: LockedServer | null }) {
  const scope = useSettingsPage();
  return (
    <>
      {scope.allowed("account") && (
        <SettingsGroup title={t("settings.profile.title")} groupId="account">
          <AccountCard lockedServer={lockedServer} />
        </SettingsGroup>
      )}
      {scope.allowed("providers")
        ? <ProvidersSettings />
        : scope.allowed("engines") && (
          <SettingsGroup title={t("settings.group.connectedAccounts")} groupId="providersModels">
            <ModelsPageRow />
          </SettingsGroup>
        )}
    </>
  );
}

/** Bot (D-20261211-004): Personalization (the time zone the bots read),
 * the bots' Voice (Live calls one page further), then the Bots' computer
 * (recover, reset, Advanced one page further), the reference's Cloud
 * computer. */
export function BotPage({ computerShown }: { computerShown: boolean }) {
  const scope = useSettingsPage();
  return (
    <>
      {scope.allowed("account") && (
        <div data-settings-card="bot.personalization">
          <SettingsGroup title={t("settings.group.personalization")} groupId="botPersonalization">
            <TimeZoneRows />
          </SettingsGroup>
        </div>
      )}
      <ProvidersModelsVoice />
      {computerShown && (
        <ComputerCareSettings part="main" after={<SubPageEntry id="computer.advanced" summary={t("settings.sub.computerAdvanced.summary")} />} />
      )}
    </>
  );
}

/** Permissions > This computer (D-20261211-004): what bots may do on this
 * computer and through it (on an organization server's desktop bridge), the
 * Mac control row, and this computer's system permissions one page further. */
function ThisComputerGroup({ computerShown }: { computerShown: boolean }) {
  const bridge = useDesktopBridgeStatus();
  const title = t("settings.permissions.thisComputer");
  const permissions = <><OpenProgramsRow /><SubPageEntry id="security.system" summary={t("settings.intro.permissions")} /></>;
  if (computerShown && bridge) return <OrgComputerSettings part="top" bridge={bridge} title={title} devices={false} rows={permissions} />;
  if (computerShown) return <YourComputerCard title={title} devices={false} rows={permissions} />;
  return (
    <SettingsGroup title={title} groupId="yourComputer">
      {permissions}
    </SettingsGroup>
  );
}

/** Permissions (the reference's order): Approvals and its Exceptions (Ask
 * first, Never ask, and Sagax's Always refuse), This computer, Privacy,
 * Sign-in and purchases (the person's keys), then Devices. */
export function PermissionsPage({ computerShown }: { computerShown: boolean }) {
  const scope = useSettingsPage();
  return (
    <div className="flex min-w-0 flex-col gap-3" data-security-page="">
      {scope.allowed("security") && <ApprovalRulesSections />}
      {scope.allowed("security") && (SHOW_MY_TOOL_ACCESS || SHOW_PEOPLE_TOOL_ACCESS) && (
        <SettingsGroup title={t("settings.permissions.beforeActing")} groupId="permissionsBeforeActing">
          {SHOW_MY_TOOL_ACCESS && <SubPageEntry id="security.toolGrants" summary={t("settings.sub.toolGrants.summary")} />}
          {SHOW_PEOPLE_TOOL_ACCESS && <SubPageEntry id="security.peopleToolAccess" summary={t("settings.toolAccess.people.subtitle")} />}
        </SettingsGroup>
      )}
      <ThisComputerGroup computerShown={computerShown} />
      <div data-settings-card="notifications.privacy">
        <SettingsGroup title={t("settings.section.privacy")} groupId="privacy">
          {/* D-20261130-003: each person's own choice about their own bots' files */}
          {SHOW_PEOPLE_APART && scope.allowed("appearance") && <SidebarPeopleApartRow />}
          <ShareBotFilesRow />
          {scope.allowed("notifications") && <PrivacyRows privacy={scope.allowed("privacy")} />}
        </SettingsGroup>
      </div>
      <SettingsGroup title={t("settings.permissions.signIn")} groupId="permissionsSecurity">
        <SubPageEntry id="security.keys" summary={t("settings.sub.keys.summary")} />
      </SettingsGroup>
      <DevicesPageEntry />
    </div>
  );
}
