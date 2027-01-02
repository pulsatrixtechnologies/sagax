import { SettingsNews, SettingsDot } from "./settings/SettingsNews";
// App settings, as a real modal with sections rather than one long panel.
// Per-bot settings (persona, model, computer) live in BotSettingsDialog: this
// is the stuff shared by every bot: who you are, your keys, and the
// machine your bots can borrow.
import { useEffect, useState, type RefObject } from "react";
import { X } from "lucide-react";
import type { AppSettingsSection } from "@/state/store";
import { t } from "@/lib/i18n";
import { APP_NAME, desktopAppVersion } from "@/lib/app-links";
import { brand } from "@/lib/brand";
import { useUpdaterState } from "@/lib/updater";
import { openUpdatePrompt, requestUpdateCheck } from "@/lib/update-prompt";
import { generalAdvancedShown, isSoloDesktop } from "./settings/AdvancedSettings";
import { LinkRow, PillSelect, type PillOption, SettingRow, SettingsAdvancedScope, SettingsGroup, SettingsPageActionsProvider, SETTINGS_WINDOW_SURFACE, Switch } from "./SettingsPrimitives";
import { GeneralPage } from "./settings/AppPage";
import { DeveloperLink } from "./settings/DeveloperLink";
import { requestReleaseNotes } from "@/lib/release-notes-ui";
import { perspicaxInviteUrl, usePerspicaxOrg } from "@/lib/perspicax-org";
import { perspicaxConsoleUrl } from "./PerspicaxOrgSettings";
import {
  AccountPage,
  BotPage,
  CredentialsSettings,
  OrganizationSettings,
  OrgMemorySettings,
  PermissionsPage,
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
import { SettingsRail } from "./settings/SettingsRail";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { SubPageEntry } from "./settings/sub-page-entry";
import { SubPagesForSearch } from "./settings/settings-sub-pages";

// The threads choice moved with Appearance (0.5.6); old imports still work.
// Re-exported from the thin preference module so this shell chunk does not
// pull AppearanceSettings.tsx (Refs #1971).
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

/** General > Updates (D-20261211-004, the reference's order): update while
 * away, this app's version and its check, then Sagax's channel and release
 * notes; About one page further while it is shown. */
function UpdatesGroup() {
  return (
    <>
      <div data-settings-card="updates">
        <SettingsGroup title={t("settings.updates.title")} groupId="updates">
          <AutoInstallAwayRow />
          <UpdatesRow />
          <PrereleaseRow />
          {/* D-20261208-057: Release notes is the last row of the updates card. */}
          <LinkRow rowId="releaseNotes" label={t("settings.updates.links.releaseNotes")} onClick={() => requestReleaseNotes("browse")} />
          {SHOW_UPDATES_ABOUT && <SubPageEntry id="updates.about" summary={t("settings.sub.about.summary")} />}
        </SettingsGroup>
      </div>
    </>
  );
}

/** The reference's page title (M-20261211-002): big at the top of the page;
 * once the page scrolls under it, a small centred title in a bar that stays,
 * with a hairline under it. */
export function useCompactTitle(paneRef: RefObject<HTMLElement | null>, key: string): boolean {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const update = () => setCompact(pane.scrollTop > 24);
    update();
    pane.addEventListener("scroll", update, { passive: true });
    return () => pane.removeEventListener("scroll", update);
  }, [paneRef, key]);
  return compact;
}

export function SettingsModal() {
  const {
    state, dispatch, advanced, retroSkin, remoteActive, organization, dialogRef, paneRef,
    searchLabels, closeSettings, confirmLeave, query, setQuery, q, changedOnly, setChangedOnly,
    lockedServer, allowed, memoryShown, availableSections, section, visibleSections,
    pagesHit, sectionLabelKey, sectionIntroKey, subPageId, subPage, closeSubPage,
    pageScope,
  } = useSettingsModal();
  // #4457: the rail's link to the organization console, where the
  // organization's settings are managed (none when no console is linked);
  // D-20261211-005: its admins invite teammates there (hidden on a solo server)
  const perspicaxOrg = usePerspicaxOrg();
  const consoleIssuer = perspicaxOrg?.org.identity.issuer;
  const inviteUrl = consoleIssuer && perspicaxOrg?.viewerRole === "admin" ? perspicaxInviteUrl(consoleIssuer) : undefined;
  const computerSettingsShown = !remoteActive && (organization || canManageComputers(state.config));
  // #4094: the header's action slot (the Vault's New item, top right)
  const [pageActions, setPageActions] = useState<HTMLDivElement | null>(null);
  const deep = useInterfaceLayout().windowDepth === "deep";
  const approvalBlock = useApprovalLayer(Infinity);
  const compact = useCompactTitle(paneRef, `${section}:${subPageId ?? ""}`);
  const title = sectionLabelKey ? t(sectionLabelKey) : null;

  return (
    <SettingsPageProvider value={pageScope}>
    <SettingsNews person={state.config?.viewer?.principalId} page={subPageId ?? section}>
    <div
      ref={approvalBlock}
      // in: the backdrop fades and the sheet settles from 98% (starting:, the
      // first paint); out: a quick page cross-fade (navigate, "back")
      className={cn("fixed inset-0 z-50 flex items-center justify-center p-3 transition-opacity duration-base ease-out-quint starting:opacity-0 motion-reduce:transition-none sm:p-6", deep ? "bg-(--deep-dim)" : "bg-black/50")}
      onMouseDown={(e) => e.target === e.currentTarget && closeSettings()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
        tabIndex={-1}
        data-settings-window=""
        data-deep={deep ? "" : undefined}
        onBlur={(event) => {
          // A width change swaps the rail and the page selector. Follow it
          // only when the focused navigation control itself went away.
          const target = event.target;
          if (event.relatedTarget || target.checkVisibility()) return;
          if (target.closest("[data-settings-rail]")) {
            event.currentTarget.querySelector<HTMLSelectElement>("[data-settings-section-picker]")?.focus();
          } else if (target.matches("[data-settings-section-picker]")) {
            event.currentTarget.querySelector<HTMLInputElement>("[data-settings-search]")?.focus();
          }
        }}
        onKeyDown={(event) => {
          // The column's arrow keys never take Escape. In the search, the
          // first Escape clears the query; the next one (or one in an empty
          // field) is left for the window listener, which closes and returns
          // focus to whatever opened Settings.
          if (event.key !== "Escape" || event.defaultPrevented) return;
          const target = event.target;
          if (!(target instanceof HTMLElement) || !target.closest("[data-settings-search]") || !query) return;
          event.preventDefault();
          event.stopPropagation();
          setQuery("");
        }}
        className={cn(SETTINGS_WINDOW_SURFACE, "flex h-[min(700px,calc(var(--dialog-height)-96px))] w-[min(900px,calc(var(--dialog-width)-40px))] overflow-hidden outline-none transition-[opacity,scale] duration-base ease-out-quint starting:scale-98 starting:opacity-0 motion-reduce:transition-none",
          deep && "[box-shadow:var(--deep-shadow)]")}
      >
        <span id="app-settings-title" className="sr-only">{t("settings.title")}</span>
        {/* M-20261211-002: the reference's left column, its six pages and Invite teammates (D-20261211-005) */}
        <SettingsRail
          query={query}
          onQuery={(next) => {
            if (next.trim() && subPage) confirmLeave(() => setQuery(next));
            else setQuery(next);
          }}
          changedOnly={changedOnly}
          onChangedOnly={() => setChangedOnly((on) => !on)}
          sections={visibleSections}
          section={section}
          onSelect={(id) => confirmLeave(() => dispatch({ type: "toggleAppSettings", open: true, section: id }))}
          searchLabels={searchLabels}
          onSearchLabel={(label) => { if (paneRef.current) focusSettingsSearchLabel(paneRef.current, label); }}
          pagesHit={pagesHit}
          onPagesHit={() => openSettings(dispatch, "pages")}
          consoleUrl={consoleIssuer ? perspicaxConsoleUrl(consoleIssuer) : undefined}
          inviteUrl={inviteUrl}
        />

        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <button
            onClick={closeSettings}
            aria-label={t("settings.close")}
            title={`${t("settings.close")} (${shortcutLabel("close-panel")})`}
            className="absolute right-4 top-3 z-10 flex size-7 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.08] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none"
          >
            <X size={18} />
          </button>
          <div className="flex shrink-0 items-center gap-1 px-4 pb-1 pr-14 pt-3 sm:hidden">
            <select
              data-settings-section-picker=""
              aria-label={t("settings.title")}
              value={section}
              onChange={(event) => {
                setQuery("");
                confirmLeave(() => dispatch({ type: "toggleAppSettings", open: true, section: event.target.value as AppSettingsSection }));
              }}
              className="w-full min-w-0 rounded-lg border border-border bg-ink/[0.03] px-2.5 py-1.5 text-[13px] leading-[18px] text-ink focus:border-border-strong focus:outline-none sm:hidden"
            >
              {railSections(availableSections).map(({ id, labelKey }) => (
                <option key={id} value={id}>{t(labelKey)}</option>
              ))}
            </select>
            <SettingsDot section={section} />
          </div>

          {subPage && subPageId ? (
            <SettingsSubPage
              pageId={subPageId}
              sectionLabel={title ?? ""}
              title={subPage.title()}
              onBack={closeSubPage}
            >
              {subPage.render()}
            </SettingsSubPage>
          ) : (
          <div ref={paneRef} data-settings-pane="" className="flex flex-1 flex-col overflow-y-auto">
            {/* M-20261211-002: the reference's title. A bar stays at the top (the close X on its line); once the
                page scrolls, the small centred title shows in it with a hairline under it (no shadow,
                M-20261208-086). The big title starts on the line of every group's label below it (M-20261208-090). */}
            <div data-settings-page-header="" data-compact={compact ? "" : undefined}
              className={cn("sticky top-0 z-[5] hidden h-[52px] shrink-0 items-center justify-center border-b px-14 transition-colors duration-fast motion-reduce:transition-none sm:-mb-[52px] sm:flex", compact ? "border-hairline-weak bg-app" : "pointer-events-none border-transparent bg-transparent")}>
              <span aria-hidden="true" className={cn("truncate text-[15px] font-medium leading-6 text-ink transition-opacity duration-fast motion-reduce:transition-none", compact ? "opacity-100" : "opacity-0")}>{title}</span>
            </div>
            <div className="flex shrink-0 items-center gap-3 px-4 pb-1 sm:pl-[46px] sm:pr-8 sm:pt-[30px] max-sm:has-[[data-settings-page-actions]:empty]:sr-only">
              <div className="min-w-0 flex-1">
                <h2 data-settings-page-title="" className="hidden truncate text-[22px] font-medium leading-8 tracking-[-0.01em] text-ink sm:block">{title}</h2>
              </div>
              <div ref={setPageActions} data-settings-page-actions="" className="flex shrink-0 items-center gap-2 empty:hidden" />
            </div>
            <div data-settings-page-body="" className="flex flex-col gap-3 px-4 pb-6 pt-4 sm:px-8">
            {sectionIntroKey && <p className="sr-only">{t(sectionIntroKey)}</p>}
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

            {/* M-20261211-002, D-20261211-004: the reference's six pages, in its order */}
            {section === "general" && <GeneralPage remoteActive={remoteActive} updates={<UpdatesGroup />} />}
            {section === "account" && <AccountPage lockedServer={lockedServer} />}
            {section === "usage" && (
              <>
                <UsageSection />
                {/* the usage meter in the chat is on General > Advanced (#2636, M-20261127-068) */}
                <DeveloperLink />
              </>
            )}
            {section === "bot" && <BotPage computerShown={computerSettingsShown} />}
            {/* Permissions (#4457, id "security") */}
            {section === "security" && <PermissionsPage computerShown={computerSettingsShown} />}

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
              <button type="button" className="r98-dialog-ok" onClick={closeSettings}>
                {t("retro.button.ok")}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
    </SettingsNews>
    </SettingsPageProvider>
    );
}
