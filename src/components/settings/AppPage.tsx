// Settings > General (id "general") and Settings > About (id
// "about"), JC 2026-11-06: the old App page was a catch-all. General holds
// how this app behaves on the computer (System), the composer keys
// (Keyboard and typing) and Advanced mode; About holds the About
// window, the tours and Send feedback. People's tool access went to
// Security. #2636 (JC 2026-11-07): the loop guard, OpenTelemetry, event log
// cleanup, the usage meter, diagnostics and logs are on Developer; each page
// here keeps one discreet link to it.
import { useState, type ReactNode } from "react";

import { api } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { withTourReset } from "@/lib/guided-tour";
import { completionPatch } from "@/lib/onboarding";
import { CompactRow, LinkRow, SettingsGroup } from "../SettingsPrimitives";
import { OpenAtLoginRow } from "../OpenAtLoginOffer";
import { isSoloDesktop, SendFeedbackRow } from "./AdvancedSettings";
import { OrganizationBotRows } from "./OrganizationBotRules";
import { PeopleToolAccessSettings } from "../ToolAccessSettings";
import { canEditConfig } from "@/lib/viewer";
import {
  AppearanceThemeRows,
  HardwareAccelerationRow,
  SendKeyRow,
  SpellcheckRow,
} from "./AppearanceSettings";
import { localeChoices } from "@/locales";
import { effectiveLanguage, setLanguageChoice, useLanguageChoice } from "@/lib/language-preference";
import { PillSelect } from "../SettingsPrimitives";
import { useSettingsPage } from "../SettingsSubPage";
import { NotificationQuickRows } from "../lazy-settings-sections";
import { MicrophonePermissionRow, MicrophoneSettings } from "./MicrophoneSettings";
import { SubPageEntry } from "./sub-page-entry";

// M-20261208-049: hide the entry while keeping the Mascots page available.
const SHOW_MASCOTS = false;

/** Guided tours: one row, two actions kept (app tour and welcome). Mounted
 * on About so Account stays identity-only. */
export function GuidedToursRow() {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const replayAppTour = () => {
    setSaving(true);
    setFailed(false);
    void api("/api/config", {
      method: "PUT",
      body: JSON.stringify({ onboarding: {
        ...(!state.config?.onboarding?.completedAt ? completionPatch().onboarding : {}),
        hintsSeen: withTourReset(state.config?.onboarding),
      } }),
      signal: AbortSignal.timeout(10_000),
    })
      .then((config) => {
        dispatch({ type: "configStatus", config });
        dispatch({ type: "toggleTour", open: true });
      })
      .catch(() => setFailed(true))
      .finally(() => setSaving(false));
  };
  return (
    <>
      <CompactRow label={t("settings.tours.title")} rowId="tours">
        <button type="button" disabled={saving} onClick={replayAppTour} className="ui-button">
          {t("settings.appTour.title")}
        </button>
        <button type="button" onClick={() => dispatch({ type: "toggleWelcome", open: true })} className="ui-button">
          {t("settings.welcome.title")}
        </button>
      </CompactRow>
      {failed && <p role="alert" className="px-3.5 pb-2 text-[12px] text-danger">{t("onboarding.tour.error")}</p>}
    </>
  );
}

function LanguageRow() {
  const state = useStoreFields("config");
  // Follows the account: anyone can switch, including a chat-only teammate,
  // and nobody changes another person's screen. The server's language is
  // the default until this person picks one.
  const current = effectiveLanguage(useLanguageChoice(), state.config?.language);
  return (
    <CompactRow label={t("settings.language.title")} rowId="language">
      <PillSelect
        value={current}
        ariaLabel={t("settings.language.aria")}
        onChange={(next) => setLanguageChoice(next)}
        options={[{ value: "", label: t("settings.language.system") }, ...localeChoices.map(({ code, label }) => ({ value: code, label }))]}
      />
    </CompactRow>
  );
}

/** General (#4457, then M-20261211-002 and D-20261211-004): the reference
 * app's General, in its order. Appearance (theme, accent, language, then More
 * appearance); Input (spell check, send key, microphone); Updates (this app's
 * version and updates, drawn by SettingsModal); then Sagax's own groups:
 * Notifications (desktop notifications, the approval chime, More
 * notifications) and System (hardware acceleration, open at login, Shortcuts,
 * Backups and storage, Advanced). The account moved to Account and the time
 * zone to Bot. Each card keeps its former page's rules (a remote client shows
 * this desktop's own cards only). On a solo desktop Organization is hidden,
 * so the bot rules stay here under Advanced; a remote client keeps people's
 * tool access here. */
export function GeneralPage({ remoteActive = false, updates }: { remoteActive?: boolean; updates?: ReactNode }) {
  const state = useStoreFields("config");
  const scope = useSettingsPage();
  const editConfig = canEditConfig(state.config);
  const solo = isSoloDesktop(state.config);
  return (
    <>
      <SettingsGroup title={t("settings.section.appearance")} groupId="generalAppearance">
        {scope.allowed("appearance") && <AppearanceThemeRows />}
        {scope.allowed("account") && <LanguageRow />}
        <SubPageEntry id="general.appearance" summary={t("settings.sub.moreAppearance.summary")} />
      </SettingsGroup>

      <div data-settings-card="general.input">
        <SettingsGroup title={t("settings.group.input")} groupId="generalInput">
          <SpellcheckRow />
          <SendKeyRow />
          {/* this computer's microphone: everyone's (#4457, it sat on Voice) */}
          {scope.allowed("voice") && (
            <div data-settings-card="connections.audio" className="flex flex-col">
              <MicrophonePermissionRow />
              <MicrophoneSettings />
            </div>
          )}
        </SettingsGroup>
      </div>

      {updates}

      {scope.allowed("notifications") && (
        <div data-settings-card="general.notifications">
          <SettingsGroup title={t("settings.section.notifications")} groupId="generalNotifications">
            <NotificationQuickRows />
            <SubPageEntry id="general.notifications" summary={t("settings.sub.moreNotifications.summary")} />
          </SettingsGroup>
        </div>
      )}

      {SHOW_MASCOTS && scope.allowed("appearance") && (
        <div data-settings-card="general.mascots">
          <SettingsGroup title={t("settings.group.mascots")} groupId="generalMascots">
            <SubPageEntry id="general.mascots" summary={t("settings.sub.moreMascots.summary")} />
          </SettingsGroup>
        </div>
      )}

      <div data-settings-card="general.system">
        <SettingsGroup title={t("settings.general.system")} groupId="generalSystem">
          <HardwareAccelerationRow />
          <OpenAtLoginRow />
          <SubPageEntry id="general.shortcuts" summary={t("settings.sub.shortcuts.summary")} />
          <SubPageEntry id="general.backups" summary={t("settings.sub.backups.summary")} />
          {/* D-20261208-043: Advanced is the last row of System. */}
          <SubPageEntry id="general.advanced" summary={t("settings.sub.advanced.summary")} />
        </SettingsGroup>
      </div>

      {solo && (
        <div data-settings-card="general.bots">
          <SettingsGroup advanced title={t("organization.group.bots")} groupId="organizationBots">
            <OrganizationBotRows />
          </SettingsGroup>
        </div>
      )}
      {remoteActive && editConfig && <PeopleToolAccessSettings />}

    </>
  );
}

/** About: the About window (version, license, documentation,
 * release notes) and the tours, then Help (Send feedback; diagnostics and
 * logs are on Developer, #2636). */
export function AboutPage({ remoteActive, openAbout }: { remoteActive: boolean; openAbout: () => void }) {
  return (
    <>
      <div data-settings-card="about.about">
        <SettingsGroup title={t("settings.about.group")} groupId="aboutApp">
          <LinkRow rowId="about" label={t("settings.app.openAbout")} onClick={openAbout} />
          {!remoteActive && <GuidedToursRow />}
        </SettingsGroup>
      </div>

      <div data-settings-card="about.help">
        <SettingsGroup title={t("settings.app.help")} groupId="appHelp">
          <SendFeedbackRow />
        </SettingsGroup>
      </div>
    </>
  );
}
