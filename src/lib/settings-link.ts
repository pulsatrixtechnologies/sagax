// A sentence that used to say "Settings > Connections" names the section the
// screen actually shows, and a button opens it. The label is the same one
// the Settings navigation uses, so a renamed section updates every pointer.
import type { LocaleKey } from "@/locales";
import { requestAbout } from "@/lib/about-ui";
import { requestProviderRow } from "@/lib/provider-row-request";
import { t } from "@/lib/i18n";
import { trackFeatureUsed } from "@/lib/insights";
import type { InsightFeatureName } from "../../shared/insights-events";
import { requestSettingsCard } from "@/components/SettingsPrimitives";
import type { AppSettingsSection } from "@/state/store";
import { currentSettingsCard, currentSettingsSection, mergedSettingsCard, SETTINGS_SUB_PAGES, settingsTarget } from "@/lib/settings-sections";

export { currentSettingsSection, mergedSettingsCard };

const SECTION_LABEL = {
  account: "settings.section.account",
  general: "settings.section.general",
  // D-20261211-004: the reference's Bot page
  bot: "settings.section.bot",
  organization: "settings.section.organization",
  appearance: "settings.section.appearance",
  experimental: "settings.section.developer",
  developer: "settings.section.developer",
  // Integrations, Connected apps and Decision model are in Models
  // (2026-10-14, "Models and voice" until 2026-10-28, when Voice became a
  // page of its own); Privacy and Memory are cards of Notifications and
  // Organization. A pointer names the page that shows them.
  // D-20261211-004: the provider list is Account > Connected accounts
  connections: "settings.section.account",
  connectedApps: "settings.section.models",
  decisionModel: "settings.section.models",
  engines: "settings.section.models",
  providers: "settings.section.account",
  voice: "settings.section.voice",
  // Pair devices, Activity and Email are hidden (2026-10-14), People and
  // Installations too (2026-10-15): a pointer names the page an old link opens.
  // #6086: Remote access came back as the Devices page, one page further on
  // Computer, so its old id names Computer.
  // D-20261211-004: the Devices page is one page further on Permissions, the
  // bots' computer is on Bot.
  companion: "settings.sub.devices",
  computer: "settings.section.bot",
  permissions: "settings.sub.systemPermissions",
  usage: "settings.section.usage",
  // 2026-10-28: Security and Vault are pages again.
  credentials: "settings.section.vault",
  people: "settings.section.general",
  mail: "settings.section.general",
  activity: "settings.section.general",
  backups: "settings.section.backupsAndStorage",
  import: "settings.section.backupsAndStorage",
  workspaces: "settings.section.general",
  // #4457: Privacy is a card of Permissions
  privacy: "settings.section.permissions",
  notifications: "settings.section.notifications",
  memory: "settings.section.organization",
  updates: "settings.updates.title",
  // About (was Help and about, JC 2026-11-07); a bare link opens the About window (requestAbout).
  about: "settings.section.about",
  // #4457: Permissions keeps the id "security"
  security: "settings.section.permissions",
  // Published pages are a section of Connect apps > Manage (2026-10-26).
  pages: "connectApps.title",
} as const satisfies Record<AppSettingsSection, LocaleKey>;

/** `prepare` runs just before the page opens (#2658: the bot page's link
 * names the bot that Developer > Per bot should show). */
export type SettingsLinkTarget = { section: AppSettingsSection; cardId?: string; prepare?: () => void };

export function settingsSectionLabel(section: AppSettingsSection): string {
  return t(SECTION_LABEL[section]);
}

/** The name a pointer shows for a settings target (#4457): the sub-page it
 * opens when it is one page further, else the page. */
export function settingsPlaceLabel(section: AppSettingsSection, cardId?: string): string {
  const target = settingsTarget(section, cardId);
  return target.subPage ? t(SETTINGS_SUB_PAGES[target.subPage].titleKey) : settingsSectionLabel(target.section);
}

type SettingsDispatch = (action:
  | { type: "toggleAppSettings"; open: true; section: AppSettingsSection; subPage?: string }
  | { type: "togglePlugins"; open: true; page: "pages" | "providers" | "sources" }) => void;

/** The feature a settings section is, from the fixed catalog
 * (shared/insights-events.ts); every other section is "settings". */
const SECTION_FEATURE: Partial<Record<AppSettingsSection, InsightFeatureName>> = {
  voice: "voice",
  mail: "email",
  companion: "remoteAccess",
};

/** Opens Settings on a section, and a card when the sentence points at one.
 * A section that became a card of another page opens that card. */
export function openSettings(dispatch: SettingsDispatch, section: AppSettingsSection, cardId?: string): void {
  // A settings page opened: a product entry point, a catalog name only.
  trackFeatureUsed(SECTION_FEATURE[section] ?? "settings");
  // Published pages moved to Connect apps > Manage (2026-10-26).
  if (section === "pages") {
    dispatch({ type: "togglePlugins", open: true, page: "pages" });
    return;
  }
  // The About window is its own centred modal; a card (about.* /
  // general.*) opens the page that holds it (CARD_HOME) instead.
  if (section === "about" && !(cardId && /^(about|general)\./.test(cardId))) {
    requestAbout();
    return;
  }
  // The organization's sources and access moved to Connect apps > Sources
  // (2026-10-27).
  if (cardId === "organization.plugins") {
    dispatch({ type: "togglePlugins", open: true, page: "sources" });
    return;
  }
  const target = settingsTarget(section, cardId);
  dispatch({ type: "toggleAppSettings", open: true, section: target.section, ...(target.subPage ? { subPage: target.subPage } : {}) });
  const card = cardId ? currentSettingsCard(cardId) : mergedSettingsCard(section);
  if (card) requestSettingsCard(card);
}

/** Settings > Providers (2026-10-30; Models > Keys until then): where a
 * model that cannot run gets its key (New bot's "no model works" line). */
export function openModelKeysSettings(dispatch: SettingsDispatch): void {
  openSettings(dispatch, "providers", "providers.list");
}

/** Settings > Providers with the Claude engine row open: where the engine's
 * claude.ai sign-in is changed (a claude.ai card's "Reconnect the account"). */
export function openClaudeEngineSettings(dispatch: SettingsDispatch): void {
  openSettings(dispatch, "providers", "providers.list");
  requestProviderRow("claude");
}

export type SettingsLinkPart = { kind: "text"; text: string } | { kind: "link"; name: string };

/** `{name}` in a translated sentence is a settings link. Other text stays text. */
export function settingsLinkParts(text: string): SettingsLinkPart[] {
  const parts: SettingsLinkPart[] = [];
  const pattern = /\{(\w+)\}/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ kind: "text", text: text.slice(last, index) });
    parts.push({ kind: "link", name: match[1] ?? "" });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  if (parts.length === 0) parts.push({ kind: "text", text });
  return parts;
}
