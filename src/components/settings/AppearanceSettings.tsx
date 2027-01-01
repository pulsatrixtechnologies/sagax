import { changeFocus, useFocusPins, fullPage, useFullPage } from "@/lib/focus-pins";
import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";
import { useUiCustomize } from "../ui-customize/UiCustomizeMode";
import { offersUsageMenuBar, SettingBadge, SettingsDot, useSettingChanged } from "./SettingsNews";
import { QuestionPlacementRow } from "./QuestionPlacementRow";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { botBubbleAccent, botReplyBubbles } from "@/lib/bot-reply-bubbles";
import { chatAccent, type ChatAccent } from "@/lib/chat-accent";
import { useSkinAccentBlack } from "@/lib/color-scheme";
// Settings > Appearance, laid out as the reference design's settings pages (0.5.6):
// grey headings outside the cards, compact rows (label at the left, control
// at the right), pill menus rather than native selects, no help text but a
// short grey line where it avoids a mistake. The skin is chosen here only:
// its family, variant and Light, Dark or Auto (2026-10-19; General's Theme
// menu of #573 is gone, one option in one place).
import { accountMenuAbove, useAccountMenuAbove } from "@/lib/account-menu-above";
import { primaryBotStyle } from "@/lib/primary-bot-style";
import { useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import { FLOATING_LIVELINESS, floatingBotPrefs, HOTKEY_CHOICES, hotkeyLabel, setFloatingBarkSound, setFloatingFlyAway, setFloatingHotkey, setFloatingLiveliness, subscribeFloatingBots, type FloatingLiveliness, type HotkeyChoice } from "@/lib/floating-bots";
import { useCallSettings, writeCallSettings } from "@/lib/voice-mode/call-settings";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { shareBotFilesEnabled, showToolCallsEnabled } from "@/lib/feature-flags";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { canEditConfig } from "@/lib/viewer";
import { FONT_IDS, RESPONSE_FONT_IDS, RESPONSE_FONT_SKINS, applyFont, applyResponseFont, readFont, readResponseFont, type FontId, type ResponseFontId } from "@/lib/fonts";
import { setAdvancedMode, useAdvancedMode } from "@/lib/interface-mode";
import { useSidebarHidden } from "@/lib/sidebar-hidden";
import { hiddenSidebarRows } from "@/lib/sidebar-hidden-entries";
import { useOrgPeople } from "@/lib/perspicax-org";
import { viewerActorId } from "@/lib/viewer";
import { setShowAllHistory, useShowAllHistory } from "@/lib/panel-visibility";
import { chooseThreadsView, useLayoutOwnsConversations, useShowThreads, useShowThreadsChoice, useThreadsLocationChoice, type ThreadsView } from "@/lib/thread-preferences";
import { FRESH_TOPIC_AFTER_CHOICES, useFreshTopicAfter, writeFreshTopicAfter, type FreshTopicAfterHours } from "@/lib/fresh-topic";
import { keepAvatarOnFailure, parseSidebarDensity, setSidebarDensity, SIDEBAR_DENSITIES, useSidebarDensity, type SidebarDensity } from "@/lib/sidebar-preferences";
import { PERSONALIZE_PREFERENCES, personalizeVisible, type PersonalizeEntry, type PersonalizeGroup } from "@/lib/personalize-preferences";
import { sidebarDensityLabel } from "@/lib/sidebar-density-label";
import { setStreamReplies, useStreamReplies } from "@/lib/stream-replies-preference";
import { CHAT_WIDTHS, parseChatWidth, setChatWidth, useChatWidth, type ChatWidth } from "@/lib/chat-width-preference";
import { searchFilters, searchTiles, searchDates } from "@/lib/search-appearance";
import { routineSwitches, routineStatistics } from "@/lib/routine-appearance";
import { interfaceLayoutChoice, messageBar, useInterfaceLayout } from "@/lib/interface-layout";
import { COMPOSER_BOTTOM_SPACES, parseComposerBottomSpace, setComposerBottomSpace, useComposerBottomSpace, type ComposerBottomSpace } from "@/lib/composer-bottom-space";
import {
  contextIndicator,
  parseUsagePillPlacement,
  parseUsagePillShape,
  setUsagePillShapeFor,
  USAGE_PILL_PLACEMENTS,
  USAGE_PILL_SHAPES,
  usagePillInBar,
  usagePillPlacement,
  usagePillShapeChoice,
  type UsagePillPlace,
  type UsagePillPlacement,
  type UsagePillShape,
} from "@/lib/usage-pill-preferences";
import { CONVERSATION_HEADERS, parseConversationHeader, setConversationHeader, useConversationHeader, type ConversationHeader } from "@/lib/conversation-header";
import { BOT_PANEL_HEAD_ALIGNS, parseBotPanelHeadAlign, setBotPanelHeadAlign, useBotPanelHeadAlign, type BotPanelHeadAlign } from "@/lib/bot-panel-head-align";
import { parseSendKey, SEND_KEYS, sendKeyLabel, setSendKey, useSendKey } from "@/lib/send-key";
import { setShowSidebarLogo, useShowSidebarLogo } from "@/lib/sidebar-logo-preferences";
import { personWorkThreads, usePersonWorkThreads } from "@/lib/person-work-threads";
import { sidebarBotThreads, useSidebarBotThreads } from "@/lib/sidebar-bot-threads";
import { setSidebarPeopleApart, useSidebarPeopleApart } from "@/lib/sidebar-people-apart-preference";
import { setShowRoutinesBadge, useShowRoutinesBadge } from "@/lib/routines-badge-preferences";
import { contrastChoice, CONTRAST_CHOICES, MOTION_CHOICES, motionChoice, standardContrast, standardTextSize, TEXT_SIZE_CHOICES, textSizeChoice } from "@/lib/accessibility-preferences";
import { useDotsWorn } from "@/lib/dots-appearance";
import { DotsContrastRow, DotsTextSizeRow } from "./DotsAppearanceRows";
import { BOT_HOTKEY_MODIFIERS, botHotkeyModifierChoice, botHotkeysChoice, hardwareAccelerationChoice, hasDesktopShellPreferences, openProgramsChoice, spellcheckChoice, menuBarIconChoice, usageMenuBarChoice } from "@/lib/desktop-shell-preferences";
import { CompactRow, DescribedRow, PillSelect, SettingsGroup, Switch } from "../SettingsPrimitives";
import { SidebarHiddenSettings } from "../SidebarHiddenSettings";
import { BotPanelLayoutSettings, MessageBarLayoutSettings, messageBarItems, useBotPanelLayout } from "./PanelLayoutSettings";
import { setUiLayout, useUiLayout } from "@/lib/ui-layout/preference";
import { hideInZone, restoreInZone } from "@/lib/ui-layout/draft";
import { MASCOT_POINT_IDS } from "@/lib/ui-layout/types";
import { SkinPicker, useSkinState } from "../SkinPicker";
import { placeOfSkin } from "@/lib/skin-families";
import { InterfacePresets } from "./InterfacePresets";
import { setBotAccentEnabled, useBotAccentEnabled } from "@/lib/bot-accent";
import { setHdMascotsEnabled, useHdMascots } from "@/lib/hd-mascots-preference";
import { HD_CHARACTERS } from "../hd-mascots/manifest";
import { AppIconPicker, appIconAvailable } from "./AppIconPicker";
import { BackgroundEffectsPicker } from "./BackgroundEffectsPicker";
import { useServerFeature } from "@/lib/server-features";
import { featureMissingOnServer } from "@/lib/server-route";
import type { PersonalFeature } from "../../../shared/person-settings";

/** The reference design's "1 ⌄" pill (Computer > Other computers, #576): what a row
 * folds, opened in place. `children` is the pill's text (a count, a word). */
export function DisclosurePill({ open, onToggle, label, children }: { open: boolean; onToggle: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label}
      onClick={onToggle}
      className="inline-flex h-7 min-h-[44px] items-center gap-1 rounded-full px-2.5 text-[13px] text-ink tabular-nums transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 aria-expanded:bg-hover motion-reduce:transition-none md:min-h-0"
    >
      {children}
      <ChevronDown size={13} aria-hidden="true" className={cn("text-ink-secondary transition-transform motion-reduce:transition-none", open && "rotate-180")} />
    </button>
  );
}

/** A local switch row: label at the left, the switch at the right. */
function SwitchLine({ label, checked, onChange, rowId, ariaLabel }: { label: string; checked: boolean; onChange: (next: boolean) => void; rowId?: string; ariaLabel?: string }) {
  return (
    <CompactRow label={label} rowId={rowId}>
      <Switch checked={checked} aria-label={ariaLabel ?? label} onClick={() => onChange(!checked)} />
    </CompactRow>
  );
}

/** Moved to App > Advanced (#2080 L2). Exported for AppPage. */
export function InterfaceModeRow() {
  const advanced = useAdvancedMode();
  // The one grey line kept: switching back to Simple loses nothing.
  return (
    <DescribedRow label={t("settings.advancedMode.title")} description={t("settings.advancedMode.subtitle")} rowId="advancedMode">
      <Switch checked={advanced} aria-label={t("settings.advancedMode.title")} onClick={() => setAdvancedMode(!advanced)} />
    </DescribedRow>
  );
}

function FontRow() {
  const [current, setCurrent] = useState<FontId>(readFont);
  return (
    <CompactRow label={t("settings.font.title")} rowId="font">
      <PillSelect
        value={current}
        ariaLabel={t("settings.font.aria")}
        onChange={(id) => {
          applyFont(id);
          setCurrent(id);
        }}
        options={FONT_IDS.map((id) => ({ value: id, label: t(`settings.font.${id}`) }))}
      />
    </CompactRow>
  );
}

/** The response font (#8704): the face of the replies, apart from the
 * interface font. Offered only while the Inspired by Claude theme is worn,
 * the one theme that reads it; every other theme keeps one face. Exported
 * for its test. */
export function ResponseFontRow() {
  const changed = useSettingChanged();
  const { skin } = useSkinState();
  const [current, setCurrent] = useState<ResponseFontId>(readResponseFont);
  if (!RESPONSE_FONT_SKINS.includes(skin)) return null;
  return (
    <CompactRow label={<>{t("settings.responseFont.title")}<SettingBadge id="responseFont" /></>} rowId="responseFont">
      <PillSelect
        value={current}
        ariaLabel={t("settings.responseFont.title")}
        onChange={(id) => {
          applyResponseFont(id);
          changed("responseFont");
          setCurrent(id);
        }}
        options={RESPONSE_FONT_IDS.map((id) => ({ value: id, label: t(`settings.responseFont.${id}`) }))}
      />
    </CompactRow>
  );
}

/** Which keys send a message, on this device only. Moved to App > Input
 * (#2080 L2). The grey line says the other choice still sends. */
export function SendKeyRow() {
  const sendKey = useSendKey();
  return (
    <DescribedRow label={t("settings.sendKey.title")} description={t("settings.sendKey.short", { key: sendKeyLabel("mod-enter") })} rowId="sendKey">
      <PillSelect
        value={sendKey}
        ariaLabel={t("settings.sendKey.title")}
        onChange={(next) => setSendKey(parseSendKey(next))}
        options={SEND_KEYS.map((mode) => ({ value: mode, label: sendKeyLabel(mode) }))}
      />
    </DescribedRow>
  );
}

function SidebarDensityRow() {
  const density = useSidebarDensity();
  return (
    <CompactRow label={t("sidebar.density.title")} rowId="sidebarDensity">
      <PillSelect<SidebarDensity>
        value={density}
        ariaLabel={t("sidebar.density.chooseAria")}
        onChange={(next) => setSidebarDensity(parseSidebarDensity(next))}
        options={SIDEBAR_DENSITIES.map((option) => ({
          value: option,
          label: sidebarDensityLabel(option),
        }))}
      />
    </CompactRow>
  );
}

function PrimaryBotStyleRow() {
  const style = primaryBotStyle.use();
  return (
    <CompactRow label={t("sidebar.primaryStyle.title")} rowId="primaryBotStyle">
      <PillSelect<"tile" | "row">
        value={style}
        ariaLabel={t("sidebar.primaryStyle.chooseAria")}
        onChange={(next) => primaryBotStyle.set(next === "row" ? "row" : "tile")}
        options={[
          { value: "tile", label: t("sidebar.primaryStyle.tile") },
          { value: "row", label: t("sidebar.primaryStyle.row") },
        ]}
      />
    </CompactRow>
  );
}

/** The accent of a 1:1 conversation (#8695): the bot's own colour, the
 * default, or black, on the person's messages and the cards. Shown only where
 * the worn theme offers the choice (src/lib/chat-accent.ts); hidden elsewhere,
 * never greyed. The person's own setting. */
export function ChatAccentRow() {
  const changed = useSettingChanged();
  const offered = useSkinAccentBlack() !== null;
  const accent = chatAccent.use();
  const blackFirst = useInterfaceLayout().settingsChoices === "rows";
  if (!offered) return null;
  const options: ChatAccent[] = blackFirst ? ["black", "bot"] : ["bot", "black"];
  return (
    <CompactRow label={<>{t("settings.chatAccent.title")}<SettingBadge id="chatAccent" /></>} rowId="chatAccent">
      <PillSelect<ChatAccent>
        value={accent}
        ariaLabel={t("settings.chatAccent.chooseAria")}
        onChange={(next) => { chatAccent.set(next === "black" ? "black" : "bot"); changed("chatAccent"); }}
        options={options.map((value) => ({ value, label: t(`settings.chatAccent.${value}`) }))}
      />
    </CompactRow>
  );
}

/** The bot panel's head (mascot, name and title, tabs): centred, the default,
 * or on the left edge [D-20261203-018]. */
function BotPanelHeadAlignRow() {
  const align = useBotPanelHeadAlign();
  return (
    <CompactRow label={t("settings.botPanelHeadAlign.title")} rowId="botPanelHeadAlign">
      <PillSelect<BotPanelHeadAlign>
        value={align}
        ariaLabel={t("settings.botPanelHeadAlign.chooseAria")}
        onChange={(next) => setBotPanelHeadAlign(parseBotPanelHeadAlign(next))}
        options={BOT_PANEL_HEAD_ALIGNS.map((option) => ({
          value: option,
          label: t(option === "left" ? "settings.botPanelHeadAlign.left" : "settings.botPanelHeadAlign.center"),
        }))}
      />
    </CompactRow>
  );
}

function ChatWidthRow() {
  const width = useChatWidth();
  return (
    <CompactRow label={t("settings.chatWidth.title")} rowId="chatWidth">
      <PillSelect<ChatWidth>
        value={width}
        ariaLabel={t("settings.chatWidth.chooseAria")}
        onChange={(next) => setChatWidth(parseChatWidth(next))}
        options={CHAT_WIDTHS.map((option) => ({
          value: option,
          label: t(
            option === "wide"
              ? "settings.chatWidth.wide"
              : option === "full"
                ? "settings.chatWidth.full"
                : "settings.chatWidth.reading",
          ),
        }))}
      />
    </CompactRow>
  );
}

export function LayoutVisibilityRows() {
  const layout = useInterfaceLayout();
  const searchFiltersShown = searchFilters.use() === "on";
  const searchTilesShown = searchTiles.use() === "on";
  const searchDatesShown = searchDates.use() === "on";
  const routineSwitchesShown = routineSwitches.use() === "on";
  const routineStatisticsShown = routineStatistics.use() === "on";
  return <>
    {layout.routineList === "compact" && <>
      <SwitchLine label={t("settings.routineSwitches")} checked={routineSwitchesShown} onChange={(on) => routineSwitches.set(on ? "on" : "off")} rowId="routineSwitches" />
      <SwitchLine label={t("settings.routineStatistics")} checked={routineStatisticsShown} onChange={(on) => routineStatistics.set(on ? "on" : "off")} rowId="routineStatistics" />
    </>}
    {layout.search === "split" && <>
      <SwitchLine label={t("settings.searchFilters")} checked={searchFiltersShown} onChange={(on) => searchFilters.set(on ? "on" : "off")} rowId="searchFilters" />
      <SwitchLine label={t("settings.searchTiles")} checked={searchTilesShown} onChange={(on) => searchTiles.set(on ? "on" : "off")} rowId="searchTiles" />
      <SwitchLine label={t("settings.searchDates")} checked={searchDatesShown} onChange={(on) => searchDates.set(on ? "on" : "off")} rowId="searchDates" />
    </>}
  </>;
}

export function MessageBarRow() {
  const changed = useSettingChanged();
  const value = messageBar.use();
  if (interfaceLayoutChoice.use() !== "sagax") return null;
  const label = t("settings.messageBar.title");
  const compact = t("settings.messageBar.compact");
  const expanded = t("settings.messageBar.expanded");
  return (
    <CompactRow label={<>{label}<SettingBadge id="messageBar" /></>} rowId="messageBar" keywords={`${compact} ${expanded}`}>
      <PillSelect value={value} ariaLabel={label} onChange={(next) => { messageBar.set(next); changed("messageBar"); }}
        options={[{ value: "compact", label: compact }, { value: "expanded", label: expanded }]} />
    </CompactRow>
  );
}

function ComposerBottomSpaceRow() {
  const space = useComposerBottomSpace();
  return (
    <CompactRow label={t("settings.composerBottomSpace.title")} rowId="composerBottomSpace">
      <PillSelect<ComposerBottomSpace>
        value={space}
        ariaLabel={t("settings.composerBottomSpace.chooseAria")}
        onChange={(next) => setComposerBottomSpace(parseComposerBottomSpace(next))}
        options={COMPOSER_BOTTOM_SPACES.map((option) => ({
          value: option,
          label: t(
            option === "small"
              ? "settings.composerBottomSpace.small"
              : option === "large"
                ? "settings.composerBottomSpace.large"
                : "settings.composerBottomSpace.standard",
          ),
        }))}
      />
    </CompactRow>
  );
}

/** One shape row for a place the pill shows (M-20261126-108). */
function UsagePillShapeRow({ place }: { place: Exclude<UsagePillPlace, "messageBar"> }) {
  const shape = usagePillShapeChoice(place).use();
  return (
    <CompactRow label={t(`settings.usagePill.shape.${place}.title`)} rowId={`usagePillShape.${place}`}>
      <PillSelect<UsagePillShape>
        value={shape}
        ariaLabel={t(`settings.usagePill.shape.${place}.chooseAria`)}
        onChange={(next) => setUsagePillShapeFor(place, parseUsagePillShape(next))}
        options={USAGE_PILL_SHAPES.map((option) => ({ value: option, label: t(`settings.usagePill.shape.${option}`) }))}
      />
    </CompactRow>
  );
}

/** The plan's limits in the message bar (M-20261126-106, #5406;
 * D-20261127-001; two rings since #10385): shown or not, where they sit, and
 * the conversation's context indicator. */
export function UsagePillRows() {
  const inBar = usagePillInBar.use() === "on";
  const placement = usagePillPlacement.use();
  const context = contextIndicator.use() === "on";
  return (
    <>
      <SwitchLine label={t("settings.usagePill.inBar.title")} ariaLabel={t("settings.usagePill.inBar.show")} checked={inBar} onChange={(on) => usagePillInBar.set(on ? "on" : "off")} rowId="usagePillInBar" />
      {inBar && (
        <CompactRow label={t("settings.usagePill.placement.title")} rowId="usagePillPlacement">
          <PillSelect<UsagePillPlacement>
            value={placement}
            ariaLabel={t("settings.usagePill.placement.chooseAria")}
            onChange={(next) => usagePillPlacement.set(parseUsagePillPlacement(next))}
            options={USAGE_PILL_PLACEMENTS.map((option) => ({
              value: option,
              label: t(`settings.usagePill.placement.${option}`),
            }))}
          />
        </CompactRow>
      )}
      <SwitchLine label={t("settings.contextIndicator.title")} ariaLabel={t("settings.contextIndicator.show")} checked={context} onChange={(on) => contextIndicator.set(on ? "on" : "off")} rowId="contextIndicator" />
    </>
  );
}

function ConversationHeaderRow() {
  const header = useConversationHeader();
  return (
    <CompactRow label={t("settings.conversationHeader.title")} rowId="conversationHeader">
      <PillSelect<ConversationHeader>
        value={header}
        ariaLabel={t("settings.conversationHeader.chooseAria")}
        onChange={(next) => setConversationHeader(parseConversationHeader(next))}
        options={CONVERSATION_HEADERS.map((option) => ({
          value: option,
          label: t(option === "title" ? "settings.conversationHeader.titleLeft" : "settings.conversationHeader.pill"),
        }))}
      />
    </CompactRow>
  );
}


export { chooseThreadsView, type ThreadsView };

/** One choice for whether and where conversation threads show. Both stored
 * values stay: hiding keeps the last place for when they return. */
function ThreadsViewRow() {
  const enabled = useShowThreadsChoice();
  const location = useThreadsLocationChoice();
  const value: ThreadsView = enabled ? location : "hidden";
  // a layout that lists the conversations opens each on its own (#10941)
  if (useLayoutOwnsConversations()) return null;
  return (
    <CompactRow label={t("settings.threadsView.title")} rowId="threadsView">
      <PillSelect<ThreadsView>
        value={value}
        ariaLabel={t("settings.threadsView.title")}
        onChange={chooseThreadsView}
        options={[
          { value: "hidden", label: t("settings.threadsView.single") },
          { value: "header", label: t("settings.threadsLocation.header") },
          { value: "sidebar", label: t("settings.threadsLocation.sidebar") },
        ]}
      />
    </CompactRow>
  );
}

/** One conversation only: how long away (or quiet) before coming back opens
 * a fresh topic (src/lib/fresh-topic.ts). Hidden while threads show. */
function FreshTopicRow() {
  const enabled = useShowThreads();
  const hours = useFreshTopicAfter();
  if (enabled) return null;
  return (
    <DescribedRow label={t("settings.freshTopic.title")} description={t("settings.freshTopic.subtitle")} rowId="freshTopic">
      <PillSelect<string>
        value={String(hours)}
        ariaLabel={t("settings.freshTopic.title")}
        onChange={(next) => writeFreshTopicAfter(Number(next) as FreshTopicAfterHours)}
        options={FRESH_TOPIC_AFTER_CHOICES.map((choice) => ({
          value: String(choice),
          label: choice === 0 ? t("settings.freshTopic.never") : t("settings.freshTopic.hours", { count: choice }),
        }))}
      />
    </DescribedRow>
  );
}

export function HdMascotsRow({ characters = HD_CHARACTERS }: { characters?: readonly string[] }) {
  const enabled = useHdMascots();
  if (characters.length === 0) return null;
  return (
    <DescribedRow label={t("settings.hdMascots.title")} description={t("settings.hdMascots.subtitle")} rowId="hdMascots">
      <Switch checked={enabled} aria-label={t("settings.hdMascots.title")} onClick={() => setHdMascotsEnabled(!enabled)} />
    </DescribedRow>
  );
}

/** One personal switch (shared/person-settings.ts PERSONAL_FEATURE_KEYS). On an
 * organization server it is the person's own choice (/api/me/experimental),
 * with no right to edit the installation; elsewhere the installation's
 * (PATCH /api/config), or no row when `installation` is false. An older server
 * refuses a member's own choice (shared/server-features.ts): the switch then
 * shows the server's state, locked, with the neutral line. */
function PersonalSwitchRow({ feature, checked, installation, rowId, label, description, aria, failed }: {
  feature: PersonalFeature; checked: boolean; installation: boolean;
  rowId: string; label: string; description: string; aria: string; failed: string;
}) {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const personalServed = useServerFeature("memberPersonSettings") !== "no";
  const personal = state.config?.personalSettings === true;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const missing = personal && !personalServed;
  const toggle = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    const body = JSON.stringify({ features: { [feature]: !checked } });
    try {
      if (personal) {
        await api("/api/me/experimental", { method: "PATCH", body });
        dispatch({ type: "configStatus", config: await api<ConfigStatus>("/api/config") });
        return;
      }
      dispatch({ type: "configStatus", config: await api<ConfigStatus>("/api/config", { method: "PATCH", body }) });
    } catch (cause) {
      if (featureMissingOnServer("memberPersonSettings", cause)) return;
      setError(cause instanceof Error ? cause.message : failed);
    } finally {
      setSaving(false);
    }
  };
  if (!personal && !installation) return null;
  return (
    <DescribedRow
      label={label}
      description={description}
      rowId={rowId}
      below={error ? <p role="alert" className="mt-1 text-[12px] text-danger">{error}</p>
        : missing ? <p role="note" data-needs-server-update="" className="mt-1 text-[12px] text-ink-secondary">{t("serverRoute.needsUpdate")}</p> : null}
    >
      <Switch
        checked={checked}
        aria-label={aria}
        disabled={saving || missing}
        onClick={() => void toggle()}
        className="disabled:cursor-wait disabled:opacity-50"
      />
    </DescribedRow>
  );
}

/** Show tool calls: each person's own display choice on an organization
 * server (#1098, 2026-10-28), elsewhere the installation's. */
export function ToolCallsRow() {
  const state = useStoreFields("config");
  return (
    <PersonalSwitchRow feature="showToolCalls" checked={showToolCallsEnabled(state.config)} installation rowId="toolCalls"
      label={t("settings.toolCalls.title")} description={t("settings.toolCalls.description")}
      aria={t("settings.toolCalls.aria")} failed={t("settings.toolCalls.error")} />
  );
}

/** My bots' files (D-20261130-003, on by default since D-20261202-010): whether
 * the other readers of a conversation may download the files this person's bots
 * cite there. Each person's own choice, so it only exists where a person has
 * their own settings (an organization server); a solo installation has no
 * other reader. The switch only mirrors the choice: the server rechecks it on
 * every download, never trusting what the interface drew. */
export function ShareBotFilesRow() {
  const state = useStoreFields("config");
  return (
    <PersonalSwitchRow feature="shareBotFiles" checked={shareBotFilesEnabled(state.config)} installation={false} rowId="shareBotFiles"
      label={t("settings.shareBotFiles.title")} description={t("settings.shareBotFiles.description")}
      aria={t("settings.shareBotFiles.aria")} failed={t("settings.shareBotFiles.error")} />
  );
}

/** App icon: the picker opens under its row. Moved to App > Startup (#2080 L2). */
export function AppIconRow() {
  const [open, setOpen] = useState(false);
  if (!appIconAvailable()) return null;
  return (
    <DescribedRow
      label={t("settings.appIcon.title")}
      rowId="appIcon"
      keywords="dock taskbar"
      below={open && <div className="mt-2.5"><AppIconPicker /></div>}
    >
      <DisclosurePill open={open} onToggle={() => setOpen((value) => !value)} label={t("settings.appIcon.title")}>
        {t(open ? "settings.appearance.hide" : "settings.appearance.choose")}
      </DisclosurePill>
    </DescribedRow>
  );
}

/** Whether the desktop app draws mascots on the desktop (its main process). */
function desktopMascotsServed(): boolean {
  return typeof window !== "undefined" && Boolean(window.ogb?.floatingBots);
}

/** Point and chat's pieces (#11705): each one shown or hidden here, or from Customize like any element. The pieces
 * themselves are drawn outside the app's window, so these rows stand for them in the mode. */
function MascotPointRows() {
  const layout = useUiLayout();
  const { active } = useUiCustomize();
  const { hidden } = layout.zones.mascotPoint;
  const rows = Object.fromEntries(MASCOT_POINT_IDS.map((id) => [id, (
    <SwitchLine key={id} label={t(`settings.mascotPoint.${id}`)} checked={!hidden.includes(id)}
      onChange={(on) => setUiLayout((on ? restoreInZone : hideInZone)(layout, "mascotPoint", id))} />
  )]));
  return active ? <SettingsChoiceBlocks zoneId="mascotPoint" items={rows} /> : <>{MASCOT_POINT_IDS.map((id) => rows[id])}</>;
}

/** General > Mascots > More mascots (#4457): HD, fly away during tasks, the
 * activity level, the bark and the call captions, on one page (they folded
 * under Appearance > Mascots > Behavior before). */
export function MascotsPage() {
  const prefs = useSyncExternalStore(subscribeFloatingBots, floatingBotPrefs, floatingBotPrefs);
  const call = useCallSettings();
  const captions = call.captions !== false;
  return (
    <div data-settings-card="appearance.mascots-hd">
      <SettingsGroup groupId="mascots">
        <HdMascotsRow />
        {desktopMascotsServed() && (
          <div data-settings-card="appearance.mascots" data-mascot-rows="" className="flex flex-col">
            <SwitchLine label={t("settings.floatingBots.flyAway.title")} checked={prefs.flyAway} onChange={setFloatingFlyAway} />
            <CompactRow label={t("settings.floatingBots.liveliness.title")}>
              <PillSelect<FloatingLiveliness>
                value={prefs.liveliness}
                ariaLabel={t("settings.floatingBots.liveliness.title")}
                onChange={setFloatingLiveliness}
                options={FLOATING_LIVELINESS.map((level) => ({ value: level, label: t(`settings.floatingBots.liveliness.${level}`) }))}
              />
            </CompactRow>
            <SwitchLine label={t("settings.floatingBots.barkSound.title")} checked={prefs.barkSound} onChange={setFloatingBarkSound} />
            <SwitchLine label={t("settings.floatingBots.captions.title")} checked={captions} onChange={(next) => writeCallSettings({ captions: next })} />
            {window.ogb?.quickBar?.point && <MascotPointRows />}
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}

/** The call hotkey of the desktop mascots, on General > System > Shortcuts
 * (#4457; it sat in Appearance > Mascots > Behavior). */
export function FloatingHotkeyRow() {
  const prefs = useSyncExternalStore(subscribeFloatingBots, floatingBotPrefs, floatingBotPrefs);
  const hotkeyServed = typeof window !== "undefined" && Boolean((window.ogb?.floatingBots as { hotkey?: unknown } | undefined)?.hotkey);
  const mac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform || navigator.userAgent);
  if (!desktopMascotsServed() || !hotkeyServed) return null;
  return (
    <CompactRow label={t("settings.floatingBots.hotkey.title")} rowId="floatingHotkey">
      <PillSelect<HotkeyChoice>
        value={prefs.hotkeyKeys}
        disabled={!prefs.hotkey}
        ariaLabel={t("settings.floatingBots.hotkey.keys")}
        onChange={(keys) => setFloatingHotkey({ keys })}
        options={HOTKEY_CHOICES.map((keys) => ({ value: keys, label: hotkeyLabel(keys, mac) }))}
      />
      <Switch checked={prefs.hotkey} aria-label={t("settings.floatingBots.hotkey.title")} onClick={() => setFloatingHotkey({ on: !prefs.hotkey })} />
    </CompactRow>
  );
}

/** Settings > Appearance > Accessibility: motion, contrast and text size,
 * each its own key for sagax_settings (appearance.reduceMotion, highContrast,
 * textSize). */
export function AccessibilityGroup({ title = t("settings.group.accessibility") }: { title?: string } = {}) {
  const motion = motionChoice.use();
  const contrast = contrastChoice.use();
  const size = textSizeChoice.use();
  const dots = useDotsWorn();
  return (
    <div data-settings-card="appearance.accessibility">
      <SettingsGroup title={title} groupId="accessibility">
        {/* #8718: the Dots theme shows its app's own contrast and text size controls on the same two keys */}
        {dots ? <DotsTextSizeRow /> : <CompactRow label={t("settings.a11y.textSize.title")} rowId="textSize">
          <PillSelect
            value={standardTextSize(size)}
            ariaLabel={t("settings.a11y.textSize.title")}
            onChange={(next) => textSizeChoice.set(next)}
            options={TEXT_SIZE_CHOICES.map((id) => ({ value: id, label: t(`settings.a11y.textSize.${id}`) }))}
          />
        </CompactRow>}
        {dots ? <DotsContrastRow /> : <CompactRow label={t("settings.a11y.contrast.title")} rowId="highContrast">
          <PillSelect
            value={standardContrast(contrast)}
            ariaLabel={t("settings.a11y.contrast.title")}
            onChange={(next) => contrastChoice.set(next)}
            options={CONTRAST_CHOICES.map((id) => ({ value: id, label: t(`settings.a11y.contrast.${id}`) }))}
          />
        </CompactRow>}
        <CompactRow label={t("settings.a11y.motion.title")} rowId="reduceMotion">
          <PillSelect
            value={motion}
            ariaLabel={t("settings.a11y.motion.title")}
            onChange={(next) => motionChoice.set(next)}
            options={MOTION_CHOICES.map((id) => ({ value: id, label: t(`settings.a11y.motion.${id}`) }))}
          />
        </CompactRow>
      </SettingsGroup>
    </div>
  );
}

/** Spell check: App > Input (#2080 L2). */
export function SpellcheckRow() {
  const spelling = spellcheckChoice.use() === "true";
  if (!hasDesktopShellPreferences()) return null;
  return <SwitchLine label={t("settings.spellcheck.title")} checked={spelling} onChange={(next) => spellcheckChoice.set(next ? "true" : "false")} rowId="spellcheck" />;
}

/** GPU acceleration: App > Advanced (#2080 L2). */
export function HardwareAccelerationRow() {
  const acceleration = hardwareAccelerationChoice.use() === "true";
  if (!hasDesktopShellPreferences()) return null;
  return (
    <DescribedRow label={t("settings.hardwareAcceleration.title")} description={t("settings.hardwareAcceleration.note")} rowId="hardwareAcceleration">
      <Switch checked={acceleration} aria-label={t("settings.hardwareAcceleration.title")} onClick={() => hardwareAccelerationChoice.set(acceleration ? "false" : "true")} />
    </DescribedRow>
  );
}

/** A program, a script or a shortcut a message names, opened from its link:
 * Permissions > This computer. The desktop shell reads it at each click. */
export function OpenProgramsRow() {
  const programs = openProgramsChoice.use() === "true";
  if (!hasDesktopShellPreferences()) return null;
  return (
    <DescribedRow label={t("settings.openPrograms.title")} description={t("settings.openPrograms.note")} rowId="openPrograms">
      <Switch checked={programs} aria-label={t("settings.openPrograms.title")} onClick={() => openProgramsChoice.set(programs ? "false" : "true")} />
    </DescribedRow>
  );
}

/** Global bot hotkeys: App > Startup (#2080 L2). */
export function BotHotkeysRows() {
  const hotkeys = botHotkeysChoice.use() === "true";
  const chord = botHotkeyModifierChoice.use();
  if (!hasDesktopShellPreferences()) return null;
  const menuBar = window.ogb?.platform === "darwin";
  if (!menuBar) return null;
  return (
    <>
      <DescribedRow label={t("settings.botHotkeys.title")} description={t("settings.botHotkeys.note")} rowId="botHotkeys">
        <Switch checked={hotkeys} aria-label={t("settings.botHotkeys.title")} onClick={() => botHotkeysChoice.set(hotkeys ? "false" : "true")} />
      </DescribedRow>
      {hotkeys && (
        <CompactRow label={t("settings.botHotkeys.chord")} rowId="botHotkeyChord">
          <PillSelect
            value={chord}
            ariaLabel={t("settings.botHotkeys.chord")}
            onChange={(next) => botHotkeyModifierChoice.set(next)}
            options={BOT_HOTKEY_MODIFIERS.map((id) => ({ value: id, label: t(`settings.botHotkeys.chord.${id}`) }))}
          />
        </CompactRow>
      )}
    </>
  );
}

/** Appearance > Usage (#5407): the usage icon of the macOS menu bar, or of
 * the Windows notification area. Only where the desktop app can show one. */
function UsageMenuBarRows() {
  const changed = useSettingChanged();
  const icon = menuBarIconChoice.use();
  const shown = usageMenuBarChoice.use() === "true";
  const platform = typeof window === "undefined" ? undefined : window.ogb?.platform;
  if (!offersUsageMenuBar()) return null;
  const label = t(platform === "win32" ? "settings.usageMenuBar.titleWindows" : "settings.usageMenuBar.title");
  return (
    <>
      <SwitchLine label={label} checked={shown} onChange={(on) => usageMenuBarChoice.set(on ? "true" : "false")} rowId="usageMenuBar" />
      {shown && (
        <CompactRow label={<>{t("settings.usageMenuBar.icon")}<SettingBadge id="menuBarIcon" /></>} rowId="menuBarIcon">
          <PillSelect<"usage" | "bot">
            ariaLabel={t("settings.usageMenuBar.icon")}
            value={icon}
            onChange={(next) => { menuBarIconChoice.set(next); changed("menuBarIcon"); }}
            options={[
              { value: "bot", label: t("settings.section.bot") },
              { value: "usage", label: t("settings.section.usage") },
            ]}
          />
        </CompactRow>
      )}
    </>
  );
}

function ThemeCustomizeRows() {
  const [open, setOpen] = useState(false);
  // a theme without duo-tones and moods does not announce them (D-20261221-215)
  const { skin, tint } = useSkinState();
  const moods = placeOfSkin(skin, tint).family.variants.some((variant) => variant.group === "duo");
  return (
    <>
      <DescribedRow
        label={t("settings.theme.customize")}
        description={<>{t(moods ? "settings.theme.customizeSummary" : "settings.theme.customizeSummaryPlain")}<SettingsDot item="responseFont" /></>}
        rowId="themeCustomize"
        below={open ? <div className="mt-2"><SkinPicker only="themes" showFamilies={false} customizeOpen /><FontRow /><ResponseFontRow /></div> : null}
      >
        <DisclosurePill open={open} onToggle={() => setOpen((value) => !value)} label={t("settings.theme.customize")}>
          {t(open ? "settings.appearance.hide" : "settings.appearance.show")}
        </DisclosurePill>
      </DescribedRow>
    </>
  );
}

function BackgroundChooseRow() {
  const [open, setOpen] = useState(false);
  return (
    <div data-settings-card="appearance.backgroundEffects">
      <DescribedRow
        label={t("settings.backgroundEffects.title")}
        rowId="backgroundEffects"
        below={open ? <div className="mt-2"><BackgroundEffectsPicker /></div> : null}
      >
        <DisclosurePill open={open} onToggle={() => setOpen((value) => !value)} label={t("settings.backgroundEffects.title")}>
          {t(open ? "settings.appearance.hide" : "settings.background.choose")}
        </DisclosurePill>
      </DescribedRow>
    </div>
  );
}

function SidebarHiddenFold() {
  const [open, setOpen] = useState(false);
  const state = useStoreFields("bots", "groups", "config");
  const hidden = useSidebarHidden();
  const people = useOrgPeople();
  const count = hiddenSidebarRows(hidden.items, { bots: state.bots, groups: state.groups, viewerId: viewerActorId(state.config), people }).length;
  return (
    <DescribedRow
      label={t("settings.sidebarHidden.title")}
      description={t(count <= 1 ? "settings.sidebar.hiddenSummaryOne" : "settings.sidebar.hiddenSummary", { count })}
      rowId="sidebarHiddenFold"
      below={open ? <div className="mt-2"><SidebarHiddenSettings /></div> : null}
    >
      <DisclosurePill open={open} onToggle={() => setOpen((value) => !value)} label={t("settings.sidebarHidden.title")}>
        {t(open ? "settings.appearance.hide" : "settings.appearance.show")}
      </DisclosurePill>
    </DescribedRow>
  );
}

/** Sidebar > Bot panel layout (M-20261203-037): the panel's tabs, sections
 * and round buttons, in order, each with its eye; folded like Hidden from
 * the sidebar. */
function BotPanelLayoutFold() {
  const [open, setOpen] = useState(false);
  const layout = useBotPanelLayout();
  return (
    <DescribedRow
      label={t("settings.botPanelLayout.title")}
      description={t(layout.hiddenCount <= 1 ? "settings.sidebar.hiddenSummaryOne" : "settings.sidebar.hiddenSummary", { count: layout.hiddenCount })}
      rowId="botPanelLayout"
      below={open ? <div className="mt-2"><BotPanelLayoutSettings layout={layout} /></div> : null}
    >
      <DisclosurePill open={open} onToggle={() => setOpen((value) => !value)} label={t("settings.botPanelLayout.title")}>
        {t(open ? "settings.appearance.hide" : "settings.appearance.show")}
      </DisclosurePill>
    </DescribedRow>
  );
}

/** Conversation > Message bar buttons (M-20261203-037): the bar's buttons
 * around the message field, each with its eye (no Stop, D-20261204-015). */
function MessageBarLayoutFold() {
  const [open, setOpen] = useState(false);
  const items = messageBarItems(useUiLayout(), useInterfaceLayout().composer);
  return (
    <DescribedRow
      label={t("settings.messageBarLayout.title")}
      description={t(items.filter((item) => item.hidden).length <= 1 ? "settings.sidebar.hiddenSummaryOne" : "settings.sidebar.hiddenSummary", { count: items.filter((item) => item.hidden).length })}
      rowId="messageBarLayout"
      below={open ? <div className="mt-2"><MessageBarLayoutSettings items={items} /></div> : null}
    >
      <DisclosurePill open={open} onToggle={() => setOpen((value) => !value)} label={t("settings.messageBarLayout.title")}>
        {t(open ? "settings.appearance.hide" : "settings.appearance.show")}
      </DisclosurePill>
    </DescribedRow>
  );
}

/** M-20261208-044: one accent choice for the theme or the open bot. */
function AccentChoiceRow() {
  const enabled = useBotAccentEnabled();
  // beside the accent of the messages, this one says it is the app's (#11365)
  const label = t(useInterfaceLayout().settingsChoices === "rows" ? "settings.accent.app" : "settings.accent.title");
  return (
    <CompactRow label={label} rowId="botAccent" keywords={t("settings.botAccent.title")}>
      <PillSelect
        value={enabled ? "bot" : "theme"}
        ariaLabel={label}
        onChange={(next) => setBotAccentEnabled(next === "bot")}
        options={[
          { value: "theme", label: t("settings.accent.theme") },
          { value: "bot", label: t("settings.accent.bot"), hint: t("settings.botAccent.subtitle") },
        ]}
      />
    </CompactRow>
  );
}

/** General > Appearance (M-20261208-042): one line per choice, no picture. The themes, their colours and the
 * rest of the look are in More appearance. */
export function AppearanceThemeRows() {
  const movable = useInterfaceLayout().settingsChoices === "rows";
  const offered = useSkinAccentBlack() !== null;
  return (
    <div data-settings-card="appearance.skin" className="flex flex-col">
      {movable ? <SettingsChoiceBlocks zoneId="appearanceChoices" items={{
        skinMode: <SkinPicker only="mode" />,
        chatAccent: offered ? <ChatAccentRow /> : null,
        botAccent: <AccentChoiceRow />,
      }} /> : <><SkinPicker only="mode" /><AccentChoiceRow /></>}
    </div>
  );
}

/** Permissions > Privacy: keep this control available behind the page flag. */
export function SidebarPeopleApartRow() {
  const peopleApart = useSidebarPeopleApart();
  return <SwitchLine label={t("settings.sidebarPeopleApart.title")} ariaLabel={t("settings.sidebarPeopleApart.show")} checked={peopleApart} onChange={setSidebarPeopleApart} rowId="sidebarPeopleApart" />;
}

/** #8492: one row, one component: the hook lives in its own render so the
 * list around it can grow and shrink (a preset flips entries) without changing
 * PersonalizeRows' hook count. */
function PersonalizeRow({ entry }: { entry: PersonalizeEntry }) {
  const checked = entry.choice.use() === "on";
  return <SwitchLine label={t(entry.titleKey)} checked={checked} onChange={(on) => entry.choice.set(on ? "on" : "off")} rowId={`personalize.${entry.id}`} />;
}

/** General > Appearance > More appearance (#4457): what the Appearance page
 * held beside the theme, accent, language, time zone and keyboard rows (on
 * General's card) and the mascots (General > Mascots): font, background
 * effects, app icon, conversations, the sidebar, accessibility. */
/** M-20261216-012: one group's rows of the four personal switches (src/lib/
 * personalize-preferences.ts). A row shows only once its entry is wired and
 * the option can apply here; an impossible option is hidden, never greyed. */
type PersonalizeRowsProps = { remoteActive: boolean } & ({ group: PersonalizeGroup } | { id: string });

export function PersonalizeRows(props: PersonalizeRowsProps) {
  const { remoteActive } = props;
  const followUps = followUpSuggestions.use() === "on";
  return (
    <>
      {PERSONALIZE_PREFERENCES
        .filter((entry) => ("id" in props ? entry.id === props.id : entry.group === props.group) && personalizeVisible(entry, { followUpsOn: followUps, remoteActive }))
        .map((entry) => <PersonalizeRow key={entry.id} entry={entry} />)}
    </>
  );
}

export function FocusLayoutRows() {
  const focus = useFocusPins();
  const full = useFullPage();
  return <>
    <SwitchLine label={t("ui.customize.item.focusPins")} checked={focus} onChange={changeFocus} rowId="focusPins" />
    <SwitchLine label={t("settings.fullPage")} checked={full} onChange={on => fullPage.set(on ? "on" : "off")} rowId="fullPage" />
  </>;
}

export function AppearanceSettings() {
  const movable = useInterfaceLayout().settingsChoices === "rows";
  const state = useStoreFields("config");
  const remoteActive = typeof window !== "undefined" && window.ogb?.remoteClient?.active === true;
  const editConfig = canEditConfig(state.config);
  // #1098: on an organization server Show tool calls is each person's own.
  const personalSettings = state.config?.personalSettings === true;
  const logo = useShowSidebarLogo();
  const keepAvatar = keepAvatarOnFailure.use() === "on";
  const menuAbove = useAccountMenuAbove();
  const routinesBadge = useShowRoutinesBadge();
  const allHistory = useShowAllHistory();
  const botThreads = useSidebarBotThreads();
  const workThreads = usePersonWorkThreads();
  const streamReplies = useStreamReplies();
  const followUps = followUpSuggestions.use() === "on";
  const replyBubbles = botReplyBubbles.use() === "on";
  const bubbleAccent = botBubbleAccent.use() === "1";
  return (
    <div className="flex flex-col gap-5 [&_h3]:font-semibold [&_h3]:text-ink">
      <div data-settings-card="appearance.customize">
        <InterfacePresets>
          <ThemeCustomizeRows />
          <BackgroundChooseRow />
          <AppIconRow />
        </InterfacePresets>
      </div>
      <SettingsGroup title={t("settings.group.layout")} groupId="layout">
        <ChatWidthRow />
        <ConversationHeaderRow />
        <ComposerBottomSpaceRow />
        <FocusLayoutRows />
        <BotPanelLayoutFold />
        <BotPanelHeadAlignRow />
        <PersonalizeRows id="sidePanelLibrary" remoteActive={remoteActive} />
        <SwitchLine label={t("settings.allHistory.title")} ariaLabel={t("settings.allHistory.show")} checked={allHistory} onChange={setShowAllHistory} rowId="allHistory" />
        <UsageMenuBarRows />
        <UsagePillShapeRow place="menuBar" />
      </SettingsGroup>
      <SettingsGroup title={t("settings.developer.conversation")} groupId="conversation">
        <LayoutVisibilityRows />
        <MessageBarRow />
        <MessageBarLayoutFold />
        <QuestionPlacementRow />
        <PersonalizeRows id="lightModelMenu" remoteActive={remoteActive} />
        <UsagePillRows />
        <SwitchLine label={t("settings.botReplyBubbles.title")} checked={replyBubbles} onChange={(on) => botReplyBubbles.set(on ? "on" : "off")} rowId="botReplyBubbles" />
        {!movable && <ChatAccentRow />}
        <SwitchLine label={t("settings.botBubbleAccent.title")} checked={bubbleAccent} onChange={(on) => botBubbleAccent.set(on ? "1" : "0")} rowId="botBubbleAccent" />
        <SwitchLine label={t("settings.followUpSuggestions.title")} checked={followUps} onChange={(on) => followUpSuggestions.set(on ? "on" : "off")} rowId="followUpSuggestions" />
        <PersonalizeRows id="composerSuggestions" remoteActive={remoteActive} />
        <ThreadsViewRow />
        <FreshTopicRow />
        <SwitchLine label={t("settings.streamReplies.title")} ariaLabel={t("settings.streamReplies.show")} checked={streamReplies} onChange={setStreamReplies} rowId="streamReplies" />
        {(personalSettings || (!remoteActive && editConfig)) && <ToolCallsRow />}
      </SettingsGroup>
      <SettingsGroup title={t("settings.group.sidebar")} groupId="sidebar">
        <SidebarDensityRow />
        <PrimaryBotStyleRow />
        <PersonalizeRows id="hideSidebarAvatars" remoteActive={remoteActive} />
        <SwitchLine label={t("settings.keepAvatarOnFailure.title")} checked={keepAvatar} onChange={(on) => keepAvatarOnFailure.set(on ? "on" : "off")} rowId="keepAvatarOnFailure" />
        <PersonalizeRows id="projects" remoteActive={remoteActive} />
        <SwitchLine label={t("settings.sidebarBotThreads.title")} ariaLabel={t("settings.sidebarBotThreads.show")} checked={botThreads} onChange={(on) => sidebarBotThreads.set(on ? "on" : "off")} rowId="sidebarBotThreads" />
        <SwitchLine label={t("settings.personWorkThreads.title")} ariaLabel={t("settings.personWorkThreads.show")} checked={workThreads} onChange={(on) => personWorkThreads.set(on ? "on" : "off")} rowId="personWorkThreads" />
        <SidebarHiddenFold />
        <SwitchLine label={t("settings.sidebarLogo.title")} ariaLabel={t("settings.sidebarLogo.show")} checked={logo} onChange={setShowSidebarLogo} rowId="sidebarLogo" />
        <SwitchLine label={t("settings.routinesBadge.title")} ariaLabel={t("settings.routinesBadge.show")} checked={routinesBadge} onChange={setShowRoutinesBadge} rowId="routinesBadge" />
        <SwitchLine label={t("settings.accountMenuAbove.title")} ariaLabel={t("settings.accountMenuAbove.show")} checked={menuAbove} onChange={(on) => accountMenuAbove.set(on ? "on" : "off")} rowId="accountMenuAbove" />
        <UsagePillShapeRow place="accountMenu" />
      </SettingsGroup>
      <AccessibilityGroup title={t("settings.group.text")} />
    </div>
  );
}
