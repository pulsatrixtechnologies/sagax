// App settings, as a real modal with sections rather than one long panel.
// Per-bot settings (persona, model, computer) live in BotSettingsDialog: this
// is the stuff shared by every bot: who you are, your keys, and the
// machine your bots can borrow.
import { useState } from "react";
import { ArrowUpRight, FileText, Search, X } from "lucide-react";
import type { AppSettingsSection } from "@/state/store";
import { t } from "@/lib/i18n";
import { APP_NAME, desktopAppVersion } from "@/lib/app-links";
import { brand } from "@/lib/brand";
import { useUpdaterState } from "@/lib/updater";
import { openUpdatePrompt, requestUpdateCheck } from "@/lib/update-prompt";
import { generalAdvancedShown, isSoloDesktop } from "./settings/AdvancedSettings";
import { LinkRow, PillSelect, type PillOption, SettingRow, SettingsAdvancedScope, SettingsGroup, SettingsPageActionsProvider, SETTINGS_WINDOW_SURFACE, Switch } from "./SettingsPrimitives";
import { ApprovalRulesSections } from "./settings/ApprovalRulesSections";
import { GeneralPage } from "./settings/AppPage";
import { DevicesPageEntry } from "./settings/BotWorkplaceSettings";
import { DeveloperLink } from "./settings/DeveloperLink";
import { requestReleaseNotes } from "@/lib/release-notes-ui";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { perspicaxConsoleUrl } from "./PerspicaxOrgSettings";
import {
  CredentialsSettings,
  LocalComputerSection,
  OrganizationSettings,
  OrgMemorySettings,
  PrivacyRows,
  ProvidersModelsVoice,
  ProvidersSettings,
  UsageSection,
} from "./lazy-settings-sections";
import { openSettings } from "@/lib/settings-link";
import { shortcutLabel } from "./ShortcutHint";
import { SettingsPageProvider, SettingsSubPage } from "./SettingsSubPage";
import { useApprovalLayer } from "@/lib/approval-visibility";
import { cn } from "@/lib/cn";
import { canManageComputers } from "@/lib/viewer";
import { focusSettingsSearchLabel } from "@/lib/settings-search";
import { useSettingsModal } from "./settings/useSettingsModal";
import { railSections } from "./settings/settings-nav";
import { SubPageEntry } from "./settings/sub-page-entry";
import { SubPagesForSearch } from "./settings/settings-sub-pages";
import { ShareBotFilesRow, SidebarPeopleApartRow } from "./settings/AppearanceSettings";

// The threads choice moved with Appearance (0.5.6); old imports still work.
// Re-exported from the thin preference module so this shell chunk does not
// pull AppearanceSettings.tsx (Refs #1971).
// M-20261208-108: keep the saved separation preference in effect while the row is hidden.
const SHOW_PEOPLE_APART = false;
// M-20261208-089: keep the About sub-page available from its existing routes.
const SHOW_UPDATES_ABOUT = false;

export { chooseThreadsView } from "@/lib/thread-preferences";

export { generalAdvancedShown, isSoloDesktop };

export {
  ORGANIZATION_ADVANCED_KEYWORDS,
  SECTIONS,
  cardsMatching,
  organizationHidesSection,
  memberHidesSection,
  orgMemoryAvailable,
  PUBLISHED_PAGES_KEYWORDS,
  publishedPagesMatch,
  sectionMatches,
} from "./settings/settings-nav";


/** This app's updates (#2080): version in the row title, one status, one
 * action. Shown once the desktop app answers on this computer's page. */
export function UpdatesRow() {
  const s = useUpdaterState();
  const updater = window.ogb?.updater;
  if (!s || !updater) return null;
  const label =
    s.status === "checking"
      ? t("settings.updates.checking")
      : s.status === "downloading"
        ? s.percent == null
          ? t("settings.updates.startingDownload")
          : t("settings.updates.downloading", { percent: Math.round(s.percent) })
        : s.status === "preparing"
          ? t("settings.updates.preparing")
          : s.status === "downloaded"
            ? s.installMode === "handoff"
              ? t("settings.updates.readyInstall", { app: brand().name, version: s.version ?? "" })
              : t("settings.updates.ready", { app: brand().name, version: s.version ?? "" })
            : s.status === "installing"
              ? s.message ||
                (s.installMode === "handoff"
                  ? t("settings.updates.openingTerminal")
                  : t("settings.updates.restarting"))
              : s.status === "handed-off"
                ? t("settings.updates.handedOff")
                : s.status === "error"
                  ? t("settings.updates.failed", { message: s.message ?? t("settings.updates.unknownError") })
                  : t("settings.updates.upToDate");
  // A native staging failure (retryable === false) cannot be retried in place:
  // the message tells the person to quit and reopen, so this button must do
  // exactly that and stay clickable, never be greyed out.
  const mustRestart = s.retryable === false;
  return (
    <SettingRow title={t("settings.updates.rowTitle", { name: APP_NAME, version: desktopAppVersion() })} subtitle={label}>
      <button
        // The update dialog follows the check and asks before any restart
        // ("Restart to install" or "Later"); this button never installs.
        onClick={() =>
          mustRestart
            ? void window.ogb?.relaunch?.()
            : s.status === "downloaded"
              ? openUpdatePrompt()
              : requestUpdateCheck()
        }
        disabled={
          s.status === "checking" || s.status === "downloading" || s.status === "preparing" ||
          s.status === "installing"
        }
        className="ui-button"
      >
        {s.retryable === false
          ? t("settings.updates.quitReopen")
          : s.status === "downloaded"
            ? s.installMode === "handoff"
              ? t("settings.updates.install")
              : t("settings.updates.restart")
            : s.status === "preparing"
              ? t("settings.updates.preparingShort")
              : s.status === "installing"
                ? s.installMode === "handoff"
                  ? t("settings.updates.opening")
                  : t("settings.updates.restartingShort")
                : t("settings.updates.check")}
      </button>
    </SettingRow>
  );
}

/** The named update channel: Stable, or Nightly (versions still in testing).
 * Updates only ever come from Sagax's own GitHub releases
 * (electron/update-feed.mjs); this only widens the channel. */
function PrereleaseRow() {
  const s = useUpdaterState();
  const updater = window.ogb?.updater;
  // An older main process only knows the pre-release switch.
  const setChannel = updater?.setChannel ?? (updater?.setPrereleases ? (next: "stable" | "nightly") => updater.setPrereleases?.(next === "nightly") : undefined);
  if (!setChannel) return null;
  const channel = s?.channel ?? (s?.allowPrerelease === true ? "nightly" : "stable");
  const options: ReadonlyArray<PillOption<"stable" | "nightly">> = [
    { value: "stable", label: t("settings.updates.channel.stable") },
    { value: "nightly", label: t("settings.updates.channel.nightly") },
  ];
  return (
    <SettingRow
      title={t("settings.updates.channel.title")}
      subtitle={t("settings.updates.channel.help")}
      help={t("settings.updates.channel.originHelp")}
    >
      <PillSelect value={channel} options={options} ariaLabel={t("settings.updates.channel.title")} onChange={(next) => void setChannel(next)} />
    </SettingRow>
  );
}

/** Install a downloaded update while the person is away, never with a bot at work. */
function AutoInstallAwayRow() {
  const s = useUpdaterState();
  const setAway = window.ogb?.updater?.setAutoInstallAway;
  if (!setAway || s?.installMode === "handoff") return null;
  const on = s?.autoInstallWhenAway === true;
  return (
    <SettingRow
      title={t("settings.updates.away.title")}
      subtitle={t("settings.updates.away.help")}
    >
      <Switch checked={on} aria-label={t("settings.updates.away.title")} onClick={() => void setAway(!on)} />
    </SettingRow>
  );
}

// M-20261208-099: leave tool access available at its existing sub-page routes.
const SHOW_MY_TOOL_ACCESS = false;
const SHOW_PEOPLE_TOOL_ACCESS = false;

export function SettingsModal() {
  const {
    state, dispatch, advanced, retroSkin, remoteActive, organization, dialogRef, paneRef,
    searchLabels, closeSettings, query, setQuery, q,
    lockedServer, allowed, memoryShown, availableSections, section, visibleSections,
    pagesHit, sectionLabelKey, sectionIntroKey, subPageId, subPage, closeSubPage,
    pageScope,
  } = useSettingsModal();
  // #4457: the footer's link to the organization console, where the
  // organization's settings are managed (none when no console is linked)
  const perspicaxOrg = usePerspicaxOrg();
  const consoleIssuer = perspicaxOrg?.org.identity.issuer;
  const computerSettingsShown = !remoteActive && (organization || canManageComputers(state.config));
  // #4094: the header's action slot (the Vault's New item, top right)
  const [pageActions, setPageActions] = useState<HTMLDivElement | null>(null);
  const approvalBlock = useApprovalLayer(Infinity);

  return (
    <SettingsPageProvider value={pageScope}>
    <div
      ref={approvalBlock}
      // in: the backdrop fades and the sheet settles from 98% (starting:, the
      // first paint); out: a quick page cross-fade (navigate, "back")
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 transition-opacity duration-base ease-out-quint starting:opacity-0 motion-reduce:transition-none sm:p-6"
      onMouseDown={(e) => e.target === e.currentTarget && closeSettings()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
        tabIndex={-1}
        className={cn(SETTINGS_WINDOW_SURFACE, "flex h-[min(700px,calc(100dvh-96px))] w-[min(900px,calc(100vw-40px))] overflow-hidden outline-none transition-[opacity,scale] duration-base ease-out-quint starting:scale-98 starting:opacity-0 motion-reduce:transition-none")}
      >
        {/* section nav */}
        <span id="app-settings-title" className="sr-only">{t("settings.title")}</span>
        {/* M-20261208-042: search starts the rail; the dialog keeps its accessible title. */}
        <nav className="hidden min-h-0 w-[198px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-hairline-weak bg-panel px-3 py-4 sm:flex">
          <div className="mb-2 flex shrink-0 items-center gap-2 rounded-lg border border-border bg-ink/[0.03] px-2.5 py-1.5 focus-within:border-border-strong">
            <Search size={14} className="shrink-0 text-ink-secondary" />
            <input
              data-settings-search
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                e.stopPropagation();
                if (query) setQuery("");
                else closeSettings();
              }}
              placeholder={t("settings.search")}
              aria-label={t("settings.searchAria")}
              className="w-full bg-transparent text-[13px] leading-[18px] text-ink placeholder:text-ink-secondary focus:outline-none"
            />
          </div>
          {visibleSections.length === 0 && !pagesHit && (
            <div className="px-2.5 py-4 text-[12.5px] leading-relaxed text-ink-secondary">
              {t("settings.noMatch", { query: query.trim() })}
            </div>
          )}
          {/* #4457 (the owner, 2026-11-16): the reference app's rail, seven
              entries with no group title; a search lists the pages it finds. */}
          {visibleSections.map(({ id, labelKey, icon: Icon }) => (
            <div key={id} className="flex min-w-0 shrink-0 flex-col">
              <button
                onClick={() => dispatch({ type: "toggleAppSettings", open: true, section: id })}
                aria-current={section === id ? "page" : undefined}
                data-settings-nav-row={id}
                className={cn(
                  // M-20261208-073: the text and the icon one point larger (14px, 16px)
                  "flex items-center gap-[9px] rounded-lg px-[9px] py-[7px] text-left text-[14px] leading-[18px] text-ink transition-colors motion-reduce:transition-none",
                  // JC 2026-11-07: the hover fill (hover, 17% grey) read as a
                  // second selected row next to bg-selected (32% grey). The
                  // hover is a barely visible ink wash, as the reference asks.
                  section === id ? "bg-selected" : "hover:bg-ink/[0.05]",
                )}
              >
                {/* The reference design's nav item (198px rail, 7/9px padding, 9px gap,
                    8px corners, 16px icon) with its thinner glyph stroke */}
                <Icon size={16} strokeWidth={1.5} className="shrink-0" />
                {t(labelKey)}
              </button>
              {section === id && q && searchLabels.length > 0 && (
                <ul data-settings-search-hits="" className="mb-0.5 flex flex-col">
                  {searchLabels.map((label) => (
                    <li key={label}>
                      <button
                        type="button"
                        className="w-full truncate rounded-md py-0.5 pl-[33px] pr-2 text-left text-[12px] leading-4 text-ink-secondary hover:bg-hover hover:text-ink"
                        onClick={() => {
                          const pane = paneRef.current;
                          if (pane) focusSettingsSearchLabel(pane, label);
                        }}
                      >
                        {label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {pagesHit && (
            <button
              type="button"
              data-settings-pages-hit=""
              onClick={() => openSettings(dispatch, "pages")}
              className="mt-2 flex items-center gap-[9px] rounded-lg px-[9px] py-[7px] text-left text-[13px] leading-[18px] text-ink hover:bg-hover"
            >
              <FileText size={15} strokeWidth={1.5} className="shrink-0" />
              <span className="min-w-0"><span className="block truncate">{t("settings.section.pages")}</span><span className="block truncate text-[12px] text-ink-secondary">{t("connectApps.title")}</span></span>
            </button>
          )}
          {/* #4457: the organization's settings live in its console; the
              rail's footer links there (the reference's Invite teammates slot) */}
          {consoleIssuer && (
            <a
              href={perspicaxConsoleUrl(consoleIssuer)}
              target="_blank"
              rel="noreferrer"
              data-settings-console-link=""
              className="mt-auto flex shrink-0 items-center gap-[9px] rounded-lg px-[9px] py-[7px] text-[13px] leading-[18px] text-ink-secondary transition-colors hover:bg-ink/[0.05] hover:text-ink motion-reduce:transition-none"
            >
              <span className="min-w-0 truncate">{t("settings.consoleLink")}</span>
              <ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
            </a>
          )}
        </nav>

        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <button
            onClick={closeSettings}
            aria-label={t("settings.close")}
            title={`${t("settings.close")} (${shortcutLabel("close-panel")})`}
            className="absolute right-4 top-3 z-10 flex size-7 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.08] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none"
          >
            <X size={18} />
          </button>
          <div className="shrink-0 px-4 pb-1 pr-14 pt-3 sm:hidden">
            <select
              aria-label={t("settings.title")}
              value={section}
              onChange={(event) => {
                setQuery("");
                dispatch({ type: "toggleAppSettings", open: true, section: event.target.value as AppSettingsSection });
              }}
              className="w-full min-w-0 rounded-lg border border-border bg-ink/[0.03] px-2.5 py-1.5 text-[13px] leading-[18px] text-ink focus:border-border-strong focus:outline-none sm:hidden"
            >
              {railSections(availableSections).map(({ id, labelKey }) => (
                <option key={id} value={id}>{t(labelKey)}</option>
              ))}
            </select>
          </div>

          {subPage && subPageId ? (
            <SettingsSubPage
              pageId={subPageId}
              sectionLabel={sectionLabelKey ? t(sectionLabelKey) : ""}
              title={subPage.title()}
              onBack={closeSubPage}
            >
              {subPage.render()}
            </SettingsSubPage>
          ) : (
          <div ref={paneRef} data-settings-pane="" className="flex flex-1 flex-col overflow-y-auto">
            {/* M-20261208-084: the title sits in a bar that stays at the top while the page scrolls under it; the
                close X is on that bar's line, a circle; the bar casts no shadow (M-20261208-086). The title starts 14px in, on the
                same line as every group's label and every row's text below it (M-20261208-090). */}
            <div data-settings-page-header="" className="sticky top-0 z-[5] flex min-h-[52px] shrink-0 items-center gap-3 bg-app px-4 py-2 pr-14 max-sm:has-[[data-settings-page-actions]:empty]:sr-only sm:pl-[46px]">
              {/* M-20261208-090: align Usage with the shared heading and row insets. */}
              <div className={cn("min-w-0 flex-1", section === "usage" && "ps-3.5")}>
                <h2 className="hidden text-[16px] font-medium leading-6 text-ink sm:block">
                  {sectionLabelKey ? t(sectionLabelKey) : null}
                </h2>
              </div>
              <div ref={setPageActions} data-settings-page-actions="" className="flex shrink-0 items-center gap-2 empty:hidden" />
            </div>
            <div className="flex flex-col gap-3 px-4 pb-6 pt-2 sm:px-8">
            {sectionIntroKey && section !== "updates" && <p className="sr-only">{t(sectionIntroKey)}</p>}
            {/* Developer is the technical page (#2636): nothing folds there, in Simple mode too */}
            <SettingsAdvancedScope key={section} pageId={section} fold={!advanced && section !== "developer"} searching={Boolean(q)}>
            {/* 0.5.6: the reference design's layout (OrganizationSettings): grey
                headings over cards of rows. Memory and, from General >
                Advanced (2026-10-15), routines in the conversation, group
                turns and MCP calls are rows of its groups. */}
            {section === "organization" && (
              allowed("organization")
                ? <OrganizationSettings memoryShown={memoryShown} />
                : memoryShown && (
                  <SettingsGroup title={t("organization.group.memory")} groupId="organizationMemory">
                    <OrgMemorySettings />
                  </SettingsGroup>
                )
            )}

            {/* General (#4457): Account, Appearance, Notifications, Mascots, System */}
            {section === "general" && <GeneralPage remoteActive={remoteActive} lockedServer={lockedServer} />}

            {/* Permissions (#4457, id "security"): Before acting, Privacy, Security, this computer */}
            {section === "security" && (
              <div className="flex min-w-0 flex-col gap-3" data-security-page="">
                {allowed("security") && <ApprovalRulesSections />}
                {allowed("security") && (SHOW_MY_TOOL_ACCESS || SHOW_PEOPLE_TOOL_ACCESS) && (
                  <SettingsGroup title={t("settings.permissions.beforeActing")} groupId="permissionsBeforeActing">
                    {SHOW_MY_TOOL_ACCESS && <SubPageEntry id="security.toolGrants" summary={t("settings.sub.toolGrants.summary")} />}
                    {SHOW_PEOPLE_TOOL_ACCESS && <SubPageEntry id="security.peopleToolAccess" summary={t("settings.toolAccess.people.subtitle")} />}
                  </SettingsGroup>
                )}
                <div data-settings-card="notifications.privacy">
                  <SettingsGroup title={t("settings.section.privacy")} groupId="privacy">
                    {SHOW_PEOPLE_APART && allowed("appearance") && <SidebarPeopleApartRow />}
                    {/* D-20261130-003: each person's own choice about their own
                        bots' files, so it needs no right to edit a section: the
                        row itself only shows where a person has their own settings. */}
                    <ShareBotFilesRow />
                    {allowed("notifications") && <PrivacyRows privacy={allowed("privacy")} />}
                  </SettingsGroup>
                </div>
                <SettingsGroup title={t("settings.section.security")} groupId="permissionsSecurity">
                  <SubPageEntry id="security.keys" summary={t("settings.sub.keys.summary")} />
                  <SubPageEntry id="security.system" summary={t("settings.intro.permissions")} />
                </SettingsGroup>
              </div>
            )}

            {/* Vault (2026-10-28, out of Account; #4094 the reference's
                way): the New item menu (each kind, Import, Export), the
                tabs with counts and the search, one list with Manage, the
                one-time card, purchases and 1Password. */}
            {section === "credentials" && (
              <div className="flex min-w-0 flex-col gap-3" data-vault-page="">
                <SettingsPageActionsProvider slot={pageActions}>
                  <CredentialsSettings />
                </SettingsPageActionsProvider>
              </div>
            )}

            {/* Updates (#4457): the version card and its release history. */}
            {section === "updates" && (
              <>
                <div data-settings-card="updates">
                  <SettingsGroup groupId="updates">
                    <UpdatesRow />
                    <PrereleaseRow />
                    <AutoInstallAwayRow />
                    {/* D-20261208-057: Release notes is the last row of the updates card. */}
                    <LinkRow rowId="releaseNotes" label={t("settings.updates.links.releaseNotes")} onClick={() => requestReleaseNotes("browse")} />
                  </SettingsGroup>
                </div>
                {SHOW_UPDATES_ABOUT && (
                  <SettingsGroup groupId="updatesMore">
                    <SubPageEntry id="updates.about" summary={t("settings.sub.about.summary")} />
                  </SettingsGroup>
                )}
              </>
            )}

            {/* Providers (2026-10-30; #4457: Accounts, Models, Voice, then Advanced) */}
            {section === "providers" && (
              allowed("providers")
                ? <ProvidersSettings><ProvidersModelsVoice /></ProvidersSettings>
                : <ProvidersModelsVoice modelsRow />
            )}

            {section === "computer" && (
              computerSettingsShown ? <LocalComputerSection /> : <DevicesPageEntry />
            )}

            {section === "usage" && (
              <>
                <UsageSection />
                {/* the usage meter in the chat is on General > Advanced (#2636, M-20261127-068) */}
                <DeveloperLink />
              </>
            )}
            {/* #4457: a search finds every setting one page further, drawn here under its sub-page's title */}
            {q && <SubPagesForSearch section={section} />}
            </SettingsAdvancedScope>
            </div>
          </div>
          )}
          {/* Hibou 98 only: the era's dialog footer. Settings save as you go,
              so OK simply closes, like the other skins' close box. */}
          {retroSkin && (
            <div className="r98-dialog-footer">
              <button type="button" className="r98-dialog-ok" onClick={() => dispatch({ type: "toggleAppSettings", open: false })}>
                {t("retro.button.ok")}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
    </SettingsPageProvider>
    );
}
