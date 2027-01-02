// The bot panel, as the reference design draws it (#2125): a round gear at
// the top left (the bot's profile page) and a round X at the top right, a
// mascot at the reference's measure (#4151: a 64px mark that fills its box),
// "Name · Title" on one line, then two tabs, Activity and Library. Once the body scrolls past the tabs, the head
// compacts into one row: gear, tabs centered, X. The bot's menu (archive,
// primary, export, copy link, float) opens on a right click on the mascot or
// the name, and the profile page holds the same actions. Every section lives
// under bot-settings/; their bodies and reads are useBotSectionContent, shared
// with the persona editor. Activity > Computer opens the live screen
// window directly (SandboxDesktopModal); every other link to the bot's
// computer (the store's computerOpen) lands here and opens that same window
// (#4208: the old computer side panel is gone).
import { useCoveringPanel } from "@/lib/covering-panel";
import { useDesktopStrip } from "./DesktopCapabilities";
import { useCallback, useEffect, useRef, useState } from "react";
import { BOT_PANEL_BOUNDS, DockedPanelResizeHandle, useDockedPanelWidth } from "./DockedPanelResize";
import { Lock, Settings, X } from "lucide-react";

import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import type { Bot } from "@/state/store";
import { useDataWindowItem } from "./DataWindowButton";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { reportAchievement } from "@/lib/achievements";
import { trackFeatureUsed } from "@/lib/insights";
import { cn } from "@/lib/cn";
import { useDockedPanelEntrance } from "@/lib/docked-panel-entrance";
import { useDockedPanelSlide } from "@/lib/docked-panel-slide";
import { useOpenMotion } from "@/lib/open-motion";
import { useAdvancedMode } from "@/lib/interface-mode";
import { BotActionsMenu, type BotActionsMenuAnchor } from "./bot-settings/BotActionsMenu";
import { LibraryTab } from "./bot-settings/LibraryTab";
import { RolePermissionsSection } from "./bot-settings/RolePermissionsSection";
import { RoutinesSection } from "./bot-settings/RoutinesSection";
import { botRoutineRuns } from "@/state/view-slices";

import { showsComputer, visiblePanelTabs, type PanelTab } from "./bot-settings/panel-tabs";
import { DesktopFolders } from "./bot-settings/DesktopFolders";
import { ComputerCard, computerWindowRequest } from "./bot-settings/ComputerCard";
import type { BrowserSignIn } from "./BrowserPanel";
import { VoiceChatCard } from "./bot-settings/VoiceChatCard";
import { ActivitySectionBody, CodingWorkSection, useBotCodingPanel } from "./bot-settings/ActivitySection";
import { BotWorkSection } from "./bot-settings/UnfinishedWork";
import { BotTaskSection } from "./bot-settings/BotTaskSection";
import { SuggestionsSection } from "./bot-settings/SuggestionsSection";
import { BotNameTitleStack } from "./bot-settings/BotNameTitleStack";
import { PackageProvenance } from "./bot-settings/PackageProvenance";
import { BotProfileAvatarCard } from "./BotProfileAvatarCard";
import { BotProfileBanner } from "./bot-profile/BotProfileBanner";
import { useCaptionChrome, useMacInsetChrome } from "./DesktopCapabilities";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { setCodingPanelHost } from "@/lib/coding-panel-host";
import { canEditBotField } from "@/lib/bot-capabilities";
import { viewerBotsReadOnly } from "@/lib/viewer";
import { useBotSectionAvailability, useBotSectionContent } from "./bot-settings/useBotSectionContent";
import { botsReadOnlyText } from "@/lib/permissions";
import { RemoteSessionsSection } from "./remote-session/RemoteSessionsSection";
import { PanelPageHostProvider } from "./bot-settings/PanelPage";
import { PanelPageReader } from "./bot-settings/PanelPageReader";
import { DotsProfileCard, useDotsProfileCard } from "./DotsProfileCard";
import { SIDE_READING_WIDTH_CLASS, useSideReading } from "@/lib/side-reading";
import { registerBotPanelHost } from "@/lib/open-page";
import { BotPanelHeadButtons, BotPanelSections } from "./bot-settings/BotPanelLayout";
import { PanelTabList } from "./bot-settings/PanelTabList";
import { UiMovable, useUiCustomize, useUiZoneProps } from "@/components/ui-customize";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { elementId } from "@/lib/ui-schema/pages";
import { botPanelTabOrder, panelTabComponentId, panelTabFromComponentId } from "@/lib/ui-layout/bot-page-order";
import { botIsPrivate } from "@/lib/bot-sharing";
import { viewerOwnsBot } from "@/lib/primary-bot";
import { viewerActorId } from "@/lib/viewer";
import { MAUS_COLORS } from "@/lib/mascot";
import { mascotColorGroup } from "../../shared/mascot-colors";
import { botAvatarProfile } from "../../shared/bot-avatar";
import { mascotDominantColor } from "@/lib/mascot-dominant";
import { profileBannerColors } from "@/lib/profile-banner";
import { useReducedMotion } from "@/components/skin-fx/skin-fx";
import { useBotPanelHeadAlign } from "@/lib/bot-panel-head-align";
import { SIDE_PANEL_LIBRARY } from "@/lib/personalize-preferences";
import { useCompactPanelHead } from "@/lib/compact-panel-head";
import { shellPanel, shellTopbar, useMarkedRef } from "@/lib/shell-facts";
import { PanelHeadBand } from "./PanelHeadBand";

/** #2149: the panel body's scroll per bot and tab, put back when the header
 * pill reopens the panel it closed. */
const panelScroll = new Map<string, number>();

/**
 * Bot panel mascot size (#4151, measured on the reference): a 64px mark drawn
 * as large as its box (fillBox), 8px under the top bar, 16px over the name.
 * Locked by BotSettingsDialog.mascot-size.test.ts.
 */
export const BOT_PANEL_AVATAR_SIZE = 64;

// A covering panel hides the header control that would otherwise close it.
function useShowPanelClose() {
  const strip = useDesktopStrip();
  const covering = useCoveringPanel();
  return !strip || covering;
}

export function BotSettingsDialog({ bot, onOpenVmWorkspace }: {
  bot: Bot;
  onOpenVmWorkspace?: (botId: string) => void;
  /** Accepted for upstream callers; this panel is a resizable column. */
  overlay?: boolean;
}) {
  const advanced = useAdvancedMode();
  // Dots (lot D5c, DotsProfileCard.tsx): the panel is the bot's floating profile card
  const card = useDotsProfileCard();
  const entrance = useDockedPanelEntrance("bot-panel");
  const dispatch = useStoreDispatch();
  const state = useStoreSelector((current) => ({ botSettingsSection: current.botSettingsSection, botSettingsExpandAccordion: current.botSettingsExpandAccordion, computerOpen: current.computerOpen, computerWindowView: current.computerWindowView, signInFocus: current.signInFocus, config: current.config, botPanelTab: current.botPanelTab, botPanelRestored: current.botPanelRestored, codingChat: current.codingChat, connected: current.connected }), shallowEqual);
  const runs = useStoreSelector((current) => botRoutineRuns(current, bot.id), shallowEqual);
  const showClose = useShowPanelClose();
  const { padClass, dragProps } = useCaptionChrome();
  const { macInset, browser } = useMacInsetChrome();
  const section = state.botSettingsSection;
  // The Skills section on screen: the product entry point, noted when it is
  // the section the panel shows, never when the card mounts elsewhere.
  useEffect(() => { if (section === "skills") trackFeatureUsed("skills"); }, [section]);
  const dialogRef = useRef<HTMLElement | null>(null);
  const [panelHost, setPanelHost] = useState<HTMLElement | null>(null);
  const asideRef = useCallback((node: HTMLElement | null) => { dialogRef.current = node; setPanelHost(node); }, []);
  const panelRef = useMarkedRef(asideRef, shellPanel);
  // The opening (#6319): a spring slide, then the head, the tabs and each
  // card rise in turn; never replayed when the open panel changes bot (#5228).
  const openMotion = useOpenMotion(dialogRef, "sheet", entrance);
  // The conversation follows the panel's edge, both ways (the grok layout).
  const leaving = useDockedPanelSlide(dialogRef, entrance);
  // Keep expansion in the store too: header deep links can arrive while
  // this panel is already mounted, including after collapsing the same row.
  const collapsed = !state.botSettingsExpandAccordion;
  // Every deep link that reaches the panel (the old Details, Routines)
  // lands on Activity: the store resets the tab then (#2149: kept in the
  // store so the header pill can reopen the panel on the tab it closed).
  // M-20261216-012, lot L1a: with the Library-first switch on, a plain
  // opening lands on Library; a named deep link and the computer pin
  // Activity in the store, so only a reset falls back here. The effect
  // below records the fallback so the pill carries it like any pick.
  const libraryFirst = SIDE_PANEL_LIBRARY.choice.use() === "on";
  const rememberedTab = state.botPanelTab?.botId === bot.id ? state.botPanelTab.tab : undefined;
  const pickedTab: PanelTab = rememberedTab ?? (libraryFirst ? "library" : "activity");
  useEffect(() => {
    if (rememberedTab === undefined && libraryFirst) dispatch({ type: "pickBotPanelTab", botId: bot.id, tab: "library" });
  }, [rememberedTab, libraryFirst, bot.id, dispatch]);
  // Every "open the computer" link is the store's computerOpen: the panel
  // shows Activity (the store picks it) and its Computer section opens the
  // screen window (#4208). Off is gone: a saved Off reads as Auto and keeps
  // the card.
  const computerOff = false;
  const computerShown = showsComputer({ advanced, computerOff });
  // A sign-in card's Open: the window takes the browser to its page.
  const [signIn, setSignIn] = useState<BrowserSignIn>();
  const requestedSignIn = state.signInFocus?.botId === bot.id ? state.signInFocus : undefined;
  useEffect(() => {
    if (!requestedSignIn || requestedSignIn.consumed) return;
    if (requestedSignIn.place === "browser") setSignIn({ url: requestedSignIn.url, site: requestedSignIn.site, nonce: requestedSignIn.requestId });
    dispatch({ type: "signInFocusConsumed", requestId: requestedSignIn.requestId });
  }, [dispatch, requestedSignIn]);
  const windowRequest = computerShown ? computerWindowRequest(state, signIn) : null;
  // The window closed: the panel stays, on Activity.
  const closeComputerWindow = useCallback(() => {
    setSignIn(undefined);
    dispatch({ type: "toggleSettings", open: true });
  }, [dispatch]);
  // an organization server's bots act as Perspicax roles: a recent refusal
  // shows as one row in Activity > Permissions
  const rolesOn = Boolean(state.config?.viewer?.role);
  // The Coding tab shows while this bot's coding chat is the open
  // conversation (JC 2026-11-06), and while the bot has pull requests,
  // branches or commits to show, which live there (#2599, JC 2026-11-07);
  // without either, a Coding pick falls back to Activity.
  const codingChatKey = state.codingChat?.botId === bot.id ? state.codingChat.itemId : null;
  // #3462: a step of this bot's work open in the chat column: the Coding tab
  // is offered beside Activity with that session's card, never switched to.
  const stepThreadId = state.codingChat?.step?.orchestratorId === bot.id ? state.codingChat.threadId : undefined;
  // One activity fetch for both tabs: Activity's agent rows, Coding's code work.
  const codingPanel = useBotCodingPanel(bot);
  const uiCustomize = useUiCustomize();
  const storedLayout = useUiLayout();
  const botZone = uiCustomize.active ? uiCustomize.draft.zones.botPage : storedLayout.zones.botPage;
  const offeredPanelTabs = visiblePanelTabs({ advanced, computerOff, coding: codingChatKey !== null || stepThreadId !== undefined || codingPanel.hasCodeWork });
  const offeredSet = new Set(offeredPanelTabs);
  const orderedPanel = botPanelTabOrder(botZone)
    .map((id) => panelTabFromComponentId(id))
    .filter((id): id is PanelTab => id !== null && offeredSet.has(id as PanelTab)) as PanelTab[];
  const panelTabs = orderedPanel.length > 0 ? orderedPanel : [...offeredPanelTabs];
  const tab: PanelTab = panelTabs.includes(pickedTab) ? pickedTab : (panelTabs[0] ?? "activity");
  // Opening a coding chat brings its tab forward, where its session is.
  useEffect(() => {
    if (codingChatKey !== null) dispatch({ type: "pickBotPanelTab", botId: bot.id, tab: "coding" });
  }, [codingChatKey, bot.id, dispatch]);
  // the Library holds the bot's files (an achievement teaches it)
  useEffect(() => {
    if (tab === "library") reportAchievement("files.opened");
  }, [tab]);
  const chooseTab = (next: PanelTab) => {
    if (state.computerOpen || !collapsed) dispatch({ type: "toggleSettings", open: true });
    dispatch({ type: "pickBotPanelTab", botId: bot.id, tab: next });
  };
  // Suggested > Add to meeting opens a new routine in Upcoming.
  const closePanel = () => {
    dispatch({ type: "toggleSettings", open: false });
    dispatch({ type: "toggleComputer", open: false });
  };
  const dockedPanel = useDockedPanelWidth(BOT_PANEL_BOUNDS);
  // M-20261216-012: the panel reads a page or an artifact for its bot and
  // widens while it does; the person's own width comes back with Back.
  useEffect(() => leaving ? undefined : registerBotPanelHost(bot.id), [bot.id, leaving]);
  const reading = useSideReading(bot.id);
  // Compact head: once the in-flow tabs reach the top bar, they move into it.
  const { bodyRef, tabsRef, compact, covered, onBodyScroll } = useCompactPanelHead();
  const codingHost = useCallback((element: HTMLDivElement | null) => setCodingPanelHost(bot.id, element), [bot.id]);
  // #2149: reopened by the header pill, the panel scrolls back where it was.
  const restoredScroll = useRef(state.botPanelRestored ? panelScroll.get(`${bot.id}:${tab}`) : undefined);
  useEffect(() => {
    const top = restoredScroll.current;
    restoredScroll.current = undefined;
    if (!top) return;
    const frame = window.requestAnimationFrame(() => {
      if (bodyRef.current) bodyRef.current.scrollTop = top;
      onBodyScroll();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  // The bot's "..." menu: under its button in the header, or where a right
  // click on the mascot or the name happened.
  const [actionsMenu, setActionsMenu] = useState<BotActionsMenuAnchor | null>(null);
  const [renameRequest, setRenameRequest] = useState(0);
  const openActionsAt = (event: React.MouseEvent) => {
    event.preventDefault();
    setActionsMenu({ x: event.clientX, y: event.clientY });
  };
  const dataItem = useDataWindowItem(bot);
  const { slackUrl } = useBotSectionAvailability(bot.id);
  const { dialogs, derived } = useBotSectionContent(bot, {
    section,
    expanded: !collapsed,
    // Sections other than Details open in the persona editor (store).
    onOpenSection: (target) => dispatch({ type: "toggleSettings", open: true, section: target }),
    returnFocusRef: dialogRef,
    slackUrl,
  });

  useEffect(() => {
    // A deep link to Routines scrolls to its row.
    if (collapsed) return;
    dialogRef.current?.querySelector(`[data-bot-settings-section="${section}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [collapsed, section]);

  useEffect(() => {
    // leaving: a picture of a panel, its keys and its focus already given back
    if (leaving) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    // The sheet is still translated off to the side on the first frames.
    // A bare focus() scrolls the page to chase it (phone width: the whole
    // viewport; desktop: a few dozen pixels), then the scroll snaps back.
    dialog?.focus({ preventScroll: true });

    const onKey = (event: KeyboardEvent) => {
      // A dialog opened from inside this one (the routine editor, a skill
      // review, the model picker's popover, a computer warning) owns Escape
      // while it is up: Escape closes only that layer.
      // Only a *visible* nested dialog owns Escape. A hidden or
      // zero-size leftover (display:none, empty hit box) must not trap
      // the settings panel's own dismiss path.
      const nested = dialog?.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
      if (nested && nested.getClientRects().length > 0) return;
      // A pushed page (PanelPage) inside this panel owns Escape: it is a
      // nested [role=dialog] and the check above leaves it alone. A key
      // pressed with focus outside this panel belongs to whoever holds it.
      if (dialog && event.target instanceof Node && !dialog.contains(event.target)) return;
      // A key something inside already took is taken (the avatar's mascot
      // with a turn or a previewed state to cancel, docs/mascots.md): the
      // panel closes only on a key nobody wanted.
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        dispatch({ type: "toggleSettings", open: false });
        dispatch({ type: "toggleComputer", open: false });
      }
    };

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // The grok layout hides the header's gear while the panel is open, so a
      // gear that opened it had already lost the focus: it is back now.
      const opener = previousFocus === document.body ? document.querySelector<HTMLElement>("[data-chat-bot-panel]") : previousFocus;
      opener?.focus({ preventScroll: true });
    };
  }, [dispatch, leaving]);

  const panelZoneProps = useUiZoneProps("botPage");
  const viewerId = viewerActorId(state.config);
  const privateToYou = botIsPrivate(bot) && viewerOwnsBot(bot, viewerId);
  const reduceMotion = useReducedMotion();
  // the whole head, centred (the default) or on the left edge: the person's
  // own choice in Settings > Appearance > Sidebar [D-20261203-018]
  const headAlign = useBotPanelHeadAlign();
  const bannerPalette = mascotColorGroup(bot.color);
  const bannerAccent = bannerPalette === "neutral" ? "#8e949e" : (MAUS_COLORS[bot.color] ?? MAUS_COLORS.green);
  const avatarProfile = botAvatarProfile(bot);
  const wearsPicture = Boolean(avatarProfile.avatarUrl) && avatarProfile.avatarCrop !== "mascot";
  const bannerWash = profileBannerColors(bannerAccent, wearsPicture ? null : mascotDominantColor(bot));
  const showCompact = compact;

  const computer = computerShown ? {
    onPatch: derived.patch, readOnly: !canEditBotField(state.config, bot, "computer"),
    windowRequest, onWindowClose: closeComputerWindow, onOpenVmWorkspace,
  } : null;
  if (card) return <>{dialogs}<DotsProfileCard bot={bot} slackUrl={slackUrl} onClose={closePanel} computer={computer} /></>;
  return (
    <>
      <PanelPageHostProvider value={panelHost}>
      <aside
        ref={panelRef}
        role="dialog"
        aria-labelledby="bot-settings-title"
        tabIndex={-1}
        style={{ width: dockedPanel.width }}
        data-panel-bot={bot.id}
        {...panelZoneProps}
        {...openMotion}
        {...(leaving ? { inert: true, "aria-hidden": true, "data-panel-leaving": "" } : {})}
        className={cn("app-docked-panel relative flex h-full min-w-0 shrink-0 flex-col border-l-[0.5px] border-pane-edge bg-[var(--bot-panel-bg)] outline-none", "max-lg:absolute max-lg:inset-0 max-lg:z-40 max-lg:w-auto!", reading && SIDE_READING_WIDTH_CLASS)}
        {...(reading ? { "data-side-reading": "" } : {})}
      >
        <DockedPanelResizeHandle label={t("computer.resizeAria")} panel={dockedPanel} />
        {(macInset || browser) && <div className={cn("content-topbar-strip", showCompact && "relative z-10 bg-[var(--bot-panel-bg)]")} />}
        {/* Sticky controls over the colour banner (M-20261130-140): gear
            (M-20261119-082) and close sit at the top right (#5985). Share
            is the chat header's pill. The mascot opens the appearance
            picker [D-20261130-046]. */}
        <div
          ref={shellTopbar}
          {...dragProps}
          className={cn(
            "content-topbar relative z-20 flex h-12 shrink-0 items-center justify-end px-3 pointer-events-none",
            padClass,
            showCompact ? "bg-[var(--bot-panel-bg)]" : "bg-transparent!",
          )}
        >
          <PanelHeadBand shown={covered} />
          {showCompact && <div className="pointer-events-none absolute inset-x-14 flex justify-center [&>*]:pointer-events-auto">{renderPanelTabs(panelTabs, tab, chooseTab, true)}</div>}
          {/* M-20261203-037: the person orders and hides these buttons; a
              hidden Close leaves Escape and the conversation's panel button. */}
          <BotPanelHeadButtons offered={{
            gear: (
              <button
                type="button"
                data-bot-panel-gear=""
                onClick={() => dispatch({ type: "openPersonaEditor", botId: bot.id, section: "overview" })}
                aria-label={t("botPanel.editPersona")}
                title={t("botPanel.editPersona")}
                className={CIRCLE_BUTTON}
              >
                <Settings size={18} strokeWidth={1.75} />
              </button>
            ),
            close: !showClose ? null : (
              <button type="button" data-bot-panel-close="" onClick={closePanel} aria-label={t("common.close")} title={t("common.close")} className={CIRCLE_BUTTON}>
                <X size={18} strokeWidth={1.75} />
              </button>
            ),
          }}>
            <BotActionsMenu
              bot={bot}
              anchor={actionsMenu}
              onAnchor={setActionsMenu}
              onRename={() => setRenameRequest((count) => count + 1)}
              data={dataItem}
              trigger={false}
            />
          </BotPanelHeadButtons>
        </div>

        <div
          ref={bodyRef}
          onScroll={(event) => {
            panelScroll.set(`${bot.id}:${tab}`, event.currentTarget.scrollTop);
            onBodyScroll();
          }}
          data-open-motion-cascade=""
          className="content-card-body absolute inset-0 flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden [&>*]:shrink-0"
        >
          <>
              {/* Colour banner with the avatar overlapping its lower edge
                  (M-20261130-140); name wraps, title is the one-line
                  description, then Private to you. The mascot, the name
                  stack and that line share one alignment (headAlign). */}
              <div data-bot-panel-banner-block="" data-open-motion-still="" className="relative shrink-0">
                <BotProfileBanner
                  bot={bot}
                  wash={bannerWash}
                  accent={bannerAccent}
                  palette={bannerPalette}
                  scrollRef={bodyRef}
                  dragProps={{}}
                  reduceMotion={reduceMotion}
                  heightClass="h-[96px]"
                />
              </div>
              <div data-bot-panel-head="" data-bot-panel-head-align={headAlign} className={cn("-mt-8 flex shrink-0 flex-col px-3 max-lg:px-2", headAlign === "left" ? "items-start" : "items-center")}>
                <BotProfileAvatarCard
                  bot={bot}
                  size={BOT_PANEL_AVATAR_SIZE}
                  fillBox
                  align={headAlign}
                  activeState={derived.activeState}
                  mascotMotion={derived.mascotMotion}
                  onPatch={derived.patch}
                  onContextMenu={openActionsAt}
                />
                <BotNameTitleStack
                  className="mt-[9px]"
                  align={headAlign}
                  name={bot.name}
                  title={bot.title}
                  onSaveName={canEditBotField(state.config, bot, "name") ? (name) => derived.patch({ name }) : undefined}
                  onSaveTitle={canEditBotField(state.config, bot, "title") ? (title) => derived.patch({ title }) : undefined}
                  renameRequest={renameRequest}
                  onContextMenu={openActionsAt}
                />
                {privateToYou && (
                  <span data-bot-panel-audience="private" className="mt-1 inline-flex items-center gap-1.5 text-[13px] leading-5 text-ink-secondary">
                    <Lock size={13} aria-hidden="true" /> {t("botProfile.privateToYou")}
                  </span>
                )}
              </div>
              {viewerBotsReadOnly(state.config) && (
                <p role="note" data-bots-read-only className="mx-4 mb-2 rounded-lg bg-raised/60 px-3 py-2 text-center text-[12.5px] leading-snug text-ink-secondary">{botsReadOnlyText(state.config)}</p>
              )}
              {/* The tabs; once scrolled to the top they move into the top bar.
                  16px under the name and 10px over the content, as the
                  reference's panel (#4151), aligned as the head above
                  (#5985 left, D-20261203-018 centred). Full width cards below. */}
              <div ref={tabsRef} data-bot-panel-tabs="" className={cn("flex px-3 pb-2.5 pt-4 max-lg:px-2", headAlign === "left" ? "justify-start" : "justify-center", showCompact && "invisible")}>
                {renderPanelTabs(panelTabs, tab, chooseTab, false, showCompact)}
              </div>

              {/* The sections in the person's order, without the ones they
                  hid (M-20261203-037); by default in this order. */}
              {tab === "activity" && (
                <BotPanelSections offered={{
                  // #2941 (the owner, 2026-11-08): the bot's routines, as
                  // Upcoming; the bot page's Routines sub-page keeps them
                  // too. Links to a routine and Add to meeting still open
                  // that sub-page (#2624).
                  routines: (
                    <section data-bot-settings-section="routines" className="flex flex-col gap-2">
                      <RoutinesSection bot={bot} routines={derived.botRoutines} runs={runs} grouped upcoming followFocus={false} />
                    </section>
                  ),
                  suggestions: (
                    <SuggestionsSection
                      bot={bot}
                      routineCount={derived.botRoutines.length}
                      routines={derived.botRoutines}
                      slackUrl={slackUrl}
                      onAddToMeeting={() => dispatch({ type: "openRoutine", botId: bot.id })}
                    />
                  ),
                  ...(computer ? { computer: <ComputerCard bot={bot} {...computer} /> } : {}),
                  ...(computer && !computer.readOnly ? { desktopFolders: <DesktopFolders key={bot.id} bot={bot} /> } : {}),
                  voiceChat: <VoiceChatCard bot={bot} onPatch={derived.patch} readOnly={!canEditBotField(state.config, bot, "voice")} />,
                  // What the bot does now and did: each folds away when empty.
                  taskList: <BotTaskSection botId={bot.id} />,
                  unfinishedWork: <BotWorkSection key={bot.id} bot={bot} />,
                  // #2599: the agent rows only; the pull requests and branches
                  // are in the Coding tab.
                  coding: <ActivitySectionBody bot={bot} panel={codingPanel} codeWork={false} streaming={state.connected} openStepThreadId={stepThreadId} />,
                  // Temporary attended remote sessions: only while active.
                  // Unattended hosts live in the Computer place picker.
                  remoteSessions: <RemoteSessionsSection bot={bot} />,
                  ...(rolesOn ? { permissions: <RolePermissionsSection botId={bot.id} /> } : {}),
                  provenance: <PackageProvenance bot={bot} />,
                }} />
              )}

              {tab === "library" && <LibraryTab bot={bot} />}

              {/* #2285, JC 2026-11-06: the open coding chat's session
                  (Status, Duration, Tokens) and dev pods (Environment,
                  Connectors, Context, Changes, Background tasks, Outputs);
                  #2599, JC 2026-11-07: then the bot's pull requests,
                  branches and commits. */}
              {tab === "coding" && (
                <div data-bot-panel-coding="" className="flex flex-col gap-5 px-4 pb-6 max-lg:px-2">
                  <div ref={codingHost} data-coding-panel-host="" className="flex flex-col gap-5 empty:hidden" />
                  <CodingWorkSection panel={codingPanel} />
                </div>
              )}
          </>

        </div>
        <PanelPageReader bot={bot} onClosePanel={closePanel} />
      </aside>
      </PanelPageHostProvider>
      {dialogs}
    </>
  );
}

function renderPanelTabs(panelTabs: PanelTab[], tab: PanelTab, chooseTab: (next: PanelTab) => void, inBar: boolean, hidden = false) {
  return (
    <PanelTabList
      tabs={panelTabs}
      current={tab}
      onChoose={chooseTab}
      ariaLabel={t("botPanel.tabsAria")}
      labelOf={(id) => t(`botPanel.tab.${id}`)}
      inBar={inBar}
      // The in-flow copy stays mounted for measurement when the compact bar takes over.
      tabProps={hidden ? undefined : id => ({ "data-ui-id": elementId("botPage", panelTabComponentId(id)) })}
      wrap={(id, button) => (
        <UiMovable
          zoneId="botPage"
          id={panelTabComponentId(id)}
          label={t(`ui.customize.item.panel.${id}` as LocaleKey)}
        >
          {button}
        </UiMovable>
      )}
    />
  );
}
