import { useNewConversation } from "@/hooks/use-new-conversation";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { layerOver, windowOver } from "./layout-chord-modal";
import { useBotListDrawer } from "@/hooks/use-bot-list-drawer";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAdvancedMode } from "@/lib/interface-mode";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { openBot } from "@/state/store";
import { shallowEqual, useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { useShowThreads } from "@/lib/thread-preferences";
import { mainConversation } from "@/lib/main-view";
import { useCaptionChrome, useDesktopCapabilities } from "@/components/DesktopCapabilities";
import { activeLocale, loadLocale } from "@/lib/i18n";
import { appShortcutFor, openPanelShortcut, shouldOpenKeyboardShortcuts } from "@/lib/keyboard-shortcuts";
import { toggleInboxTray } from "@/lib/inbox-tray";
import { focusNotices } from "@/lib/notices-focus";
import { focusComposer } from "@/lib/composer-focus";
import { effectiveLanguage, useLanguageChoice } from "@/lib/language-preference";
import { openCommandPalette, openSearchChord } from "@/lib/command-palette-open";
import { dotsSecondChordFor } from "@/lib/layout-chords";
import { toggleScreenPanel } from "@/lib/screen-panel";
import { toggleSidebarCollapsed } from "@/lib/sidebar-preferences";
import { botShowsUnread } from "@/lib/bot-unread";
import { navigate } from "@/lib/view-transitions";
import { useLayoutChords } from "./useLayoutChords";

/** Reuse the displayed order and each row's own handling of bots, rooms
 * and routine runs. Without a list, keep the usual bot shortcuts. */
function selectRecent(event: KeyboardEvent, closeDrawer: () => void): boolean {
  const { key, code, shiftKey, ctrlKey, metaKey, altKey } = event;
  if (altKey || ctrlKey === metaKey) return false;
  const index = !shiftKey && /^[1-9]$/.test(key) ? Number(key) - 1 : -1;
  const delta = ctrlKey && key === "Tab" ? (shiftKey ? -1 : 1)
    : !shiftKey ? 0
    : key === "[" || code === "BracketLeft" ? -1
    : key === "]" || code === "BracketRight" ? 1 : 0;
  if (index < 0 && !delta) return false;
  // None of these keys belongs to a text field, and a switch puts the keyboard
  // in the message box: they answer there too. What is open over the page holds them.
  if (layerOver()) return true;
  const rows = Array.from(document.querySelectorAll<HTMLButtonElement>(
    ":is([data-places-pinned], [data-places-section], [data-recent-threads]) button[data-sidebar-thread-row]:not(:disabled)",
  )).filter(row => !row.closest("[inert], [hidden]"));
  if (!rows.length) return false;
  const current = rows.findIndex(row => row.getAttribute("aria-current") === "page");
  const start = current < 0 && delta < 0 ? 0 : current;
  const target = rows[index >= 0 ? index : (start + delta + rows.length) % rows.length];
  if (target) {
    event.preventDefault();
    target.click();
    closeDrawer();
  }
  return true;
}

/** Drawer, compose, calendar, panel and keyboard navigation for Shell. */
export function useShellNavigation() {
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const state = useStoreSelector((current) => ({
    activeView: current.activeView,
    appSettingsOpen: current.appSettingsOpen,
    archivedBotsOpen: current.archivedBotsOpen,
    botCatalogOpen: current.botCatalogOpen,
    botWizard: current.botWizard,
    computerOpen: current.computerOpen,
    config: current.config,
    connected: current.connected,
    everConnected: current.everConnected,
    inspectorOpen: current.inspectorOpen,
    memoryManagerOpen: current.memoryManagerOpen,
    notice: current.notice,
    standingNotice: current.standingNotice,
    orgImportOpen: current.orgImportOpen,
    orgImportStaged: current.orgImportStaged,
    personPanelId: current.personPanelId,
    memoryRecordId: current.memoryRecordId,
    memoryRecordMark: current.memoryRecordMark,
    artifactPanel: current.artifactPanel,
    personaEditor: current.personaEditor,
    pluginsOpen: current.pluginsOpen,
    selectedId: current.selectedId,
    settingsOpen: current.settingsOpen,
    shortcutsOpen: current.shortcutsOpen,
    hydrated: current.hydrated,
  }), shallowEqual);
  const showThreads = useShowThreads();
  const { capabilities } = useDesktopCapabilities();
  const captionChrome = useCaptionChrome();
  const unreadCount = useStoreSelector((current) =>
    current.bots.filter((bot) => !bot.hidden && botShowsUnread(bot)).length +
    current.groups.filter((group) => group.unread).length);
  const remoteClient = window.ogb?.remoteClient?.active === true;
  // Apply this device's language, else the server's default, the moment
  // either changes; "" follows the system. The epoch bump re-renders
  // extracted strings — t() reads a module variable, so React needs this nudge.
  const language = effectiveLanguage(useLanguageChoice(), state.config?.language);
  const [, setLocaleEpoch] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void loadLocale(language || globalThis.navigator?.language).then(() => {
      if (cancelled) return;
      setLocaleEpoch((epoch) => epoch + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [language]);
  // The conversation views are compiled by the React Compiler, which keeps a
  // catalog string it built once; a language change mounts them afresh.
  const uiLocale = activeLocale();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const startNew = useNewConversation(() => setComposeOpen(true));
  const openCompose = useCallback(() => setComposeOpen(true), []);
  const toggleCompose = useCallback(() => setComposeOpen((open) => !open), []);
  // ⌘⇧N opens the compose picker straight on "Create group chat".
  const [composeGroup, setComposeGroup] = useState(false);
  useEffect(() => {
    if (!composeOpen) setComposeGroup(false);
  }, [composeOpen]);
  const [localVmWorkspaceBotId, setLocalVmWorkspaceBotId] = useState<string | null>(null);
  // the Browser tab, expanded into the main column (the small preview in
  // the panel hands off to this and back)
  const previousViewRef = useRef(state.activeView);
  const calendarOriginRef = useRef<"chat" | "team-map">("chat");
  // Someone with no bot of their own still opens on a group they are in.
  const conversation = useStoreSelector((current) => {
    const main = mainConversation(current.bots, current.groups, current.selectedId, current.sidebarHiddenKeys);
    return { botId: main.bot?.id, groupId: main.group?.id, threadId: main.bot?.threadId ?? main.group?.threadId };
  }, shallowEqual);
  const bot = conversation.botId ? { id: conversation.botId, threadId: conversation.threadId } : undefined;
  const group = conversation.groupId ? { id: conversation.groupId, threadId: conversation.threadId } : undefined;
  // Advanced is the default for everyone (2026-10-16). The choice itself
  // is written only on the switch.
  const advanced = useAdvancedMode();
  const org = usePerspicaxOrg();
  // Nothing on this machine can run a bot. On an organization server the
  // person's own engines decide instead (OrgEngineNotice and the first-run
  // step, shared/org-engine-readiness.ts). A missing cloud login does not
  // count — that CLI can still host a local model. Wait for the first
  // /api/instances response before deciding: an empty list means "not asked
  // yet", and flashing the setup screen at every launch would be worse.
  const noEngines = useStoreSelector((current) => current.connected && current.instances.length > 0 &&
    !current.instances.some((instance) => instance.snapshot.state === "available"));
  // An organization cloud home with none of the person's own engines signed in yet:
  // its first run, and every bot until then, is the engine sign-in.

  // Sidebar scopes its drawer positioning and translate to max-drawer:.
  // On wider screens an emitted translate would reparent fixed overlays.
  const { drawerOpen, setDrawerOpen, noteDrawerAction } = useBotListDrawer({
    selectedId: state.selectedId,
    botThread: bot?.threadId,
    groupThread: group?.threadId,
    view: state.activeView,
    pluginsOpen: state.pluginsOpen,
    settingsOpen: state.settingsOpen,
  });

  // Previous (-1) or next (1) bot of the list, around its ends.
  const stepBot = useCallback((delta: -1 | 1): boolean => {
    const bots = getState().bots.filter((b) => !b.hidden);
    const idx = bots.findIndex((b) => b.id === state.selectedId);
    const next = bots[(idx + delta + bots.length) % bots.length];
    if (!next) return false;
    setDrawerOpen(false);
    navigate(() => openBot(dispatch, next, showThreads), delta === 1 ? "forward" : "back");
    return true;
  }, [getState, state.selectedId, dispatch, showThreads, setDrawerOpen]);
  // The chords of a layout that wears another list (#8697), and back and forward (#9858).
  const layoutChord = useLayoutChords({ stepBot, setDrawerOpen });

  // App-wide shortcuts: ⌘N new bot · ⌘1–9 jump to bot · ⌘⇧[ / ⌘⇧] prev/next · ⌘/ or ? shortcuts cheat sheet,
  // and the reference design's ⌘B sidebar · ⌘I composer · ⌘⇧F search · ⌘⇧N group chat (appShortcutFor;
  // ⌘⇧P the command menu and ⌘⇧O a new chat answer in the Dots layout alone (dotsSecondChordFor, #8800);
  // ⌘L, quote the selection, lives with the selection in CitationUI).
  // A layout that wears another list of chords answers first (layoutChord, #8697).
  // Kept deliberately small; every panel already closes on Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || state.shortcutsOpen) return;
      if (shouldOpenKeyboardShortcuts(e)) {
        e.preventDefault();
        dispatch({ type: "toggleShortcuts", open: true });
        return;
      }
      if (layoutChord(e)) return;

      const dotsChord = dotsSecondChordFor(e);
      if (dotsChord === "command-palette") {
        e.preventDefault();
        openCommandPalette();
        return;
      }
      if (dotsChord === "new-bot") {
        e.preventDefault();
        setComposeOpen(true);
        return;
      }

      const chord = appShortcutFor(e);
      // An open dialog keeps the sidebar where it is. The chord is still
      // taken, so the browser does not use Cmd+B for its own bar (#11163).
      if (chord === "toggle-sidebar") {
        e.preventDefault();
        const dialog = document.activeElement?.closest('[role="dialog"], [role="alertdialog"]');
        const covered = document.querySelector("dialog[open], [aria-modal=true]") !== null
          || (dialog != null && !dialog.matches(".app-docked-panel, [data-panel-page], [data-dots-profile-card], [data-dots-work-card]"));
        if (!covered) toggleSidebarCollapsed();
        return;
      }
      if (chord === "toggle-screen-panel") {
        e.preventDefault();
        toggleScreenPanel();
        return;
      }
      if (chord === "focus-composer") {
        if (focusComposer()) e.preventDefault();
        return;
      }
      if (chord === "search-everything") {
        e.preventDefault();
        openSearchChord();
        return;
      }
      if (chord === "new-group") {
        e.preventDefault();
        setComposeGroup(true);
        setComposeOpen(true);
        return;
      }
      const panel = openPanelShortcut(e, {
        settingsOpen: state.settingsOpen || state.appSettingsOpen,
        dialogOpen: document.querySelector("dialog[open], [role=dialog]") !== null,
        noticesAvailable: document.querySelector("[data-sidebar-notice-stack], [data-sidebar-rail-notices]") !== null,
        drawerOpen,
      });
      if (panel === "close-drawer") {
        e.preventDefault();
        setDrawerOpen(false);
        return;
      }
      // Answer keys are active as soon as the tray opens, so the request
      // has no focus flag. The tray takes the keyboard on every open.
      if (panel === "open-inbox") {
        e.preventDefault();
        toggleInboxTray();
        return;
      }
      if (panel === "open-notices") {
        e.preventDefault();
        focusNotices();
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (!composeOpen && interfaceLayoutChoice.get() === "claude" && selectRecent(e, () => setDrawerOpen(false))) return;
      const bots = getState().bots.filter((b) => !b.hidden);
      if (e.key === "n" && !e.shiftKey) {
        e.preventDefault();
        if (interfaceLayoutChoice.get() === "claude" && !composeOpen) {
          if (e.repeat || windowOver()) return;
          setDrawerOpen(false);
          startNew();
        } else setComposeOpen((open) => !open);
      } else if (composeOpen && /^[1-9]$/.test(e.key)) {
        return;
      } else if (/^[1-9]$/.test(e.key)) {
        const target = bots[Number(e.key) - 1];
        if (target) {
          e.preventDefault();
          setDrawerOpen(false);
          navigate(() => openBot(dispatch, target, showThreads));
        }
      } else if (e.shiftKey && (e.key === "[" || e.key === "]")) {
        if (stepBot(e.key === "]" ? 1 : -1)) e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [getState, state.shortcutsOpen, state.settingsOpen, state.appSettingsOpen, drawerOpen, composeOpen, showThreads, dispatch, setDrawerOpen, stepBot, layoutChord, startNew]);

  useEffect(() => {
    setComposeOpen(false);
  }, [state.selectedId, state.activeView]);

  if (previousViewRef.current !== state.activeView) {
    if (state.activeView === "routines" && previousViewRef.current !== "routines") {
      calendarOriginRef.current = previousViewRef.current === "team-map" ? "team-map" : "chat";
    }
    previousViewRef.current = state.activeView;
  }
  // The bot panel is the main chat's unless a split-view section's pill
  // opened it (panelOwner): then it is that section's bot. Always at the
  // window's right edge, one panel at a time. A group section's panel
  // portals into panelSlot, at the same place.
  const panelBotId = useStoreSelector((current) => current.panelOwner ? current.panelOwner.botId : bot?.id);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  const botPanelOpen = !remoteClient && (state.settingsOpen || state.computerOpen) && panelBotId !== undefined;
  const mainIsCode = state.activeView === "code";
  const mainIsPages = state.activeView === "pages";
  const mainIsApps = state.activeView === "apps" || state.pluginsOpen;
  const archivedBots = useStoreSelector((current) => current.archivedBotsOpen ? current.bots.filter((bot) => bot.hidden) : [], shallowEqual);

  const openLocalVmWorkspace = (botId: string) => {
    dispatch({ type: "toggleComputer", open: false });
    setLocalVmWorkspaceBotId(botId);
  };

  const openComputerFromWorkspace = (botId: string) => {
    setLocalVmWorkspaceBotId(null);
    dispatch({ type: "select", id: botId });
    dispatch({ type: "toggleComputer", open: true });
  };

  const closeCalendar = useCallback(() => {
    if (calendarOriginRef.current === "team-map") {
      dispatch({ type: "showTeamMap" });
      return;
    }
    dispatch({ type: "select", id: state.selectedId });
  }, [dispatch, state.selectedId]);
  const openCalendarRoom = useCallback((id: string) => {
    dispatch({ type: "select", id });
  }, [dispatch]);

  const nativeViewOverlayOpen =
    drawerOpen ||
    paletteOpen ||
    state.settingsOpen ||
    state.computerOpen ||
    state.inspectorOpen ||
    state.appSettingsOpen ||
    state.artifactPanel !== null ||
    state.personaEditor !== null;

  return {
    dispatch,
    getState,
    state,
    showThreads,
    capabilities,
    captionChrome,
    unreadCount,
    remoteClient,
    drawerOpen,
    setDrawerOpen,
    noteDrawerAction,
    uiLocale,
    paletteOpen,
    setPaletteOpen,
    composeOpen,
    setComposeOpen,
    openCompose,
    toggleCompose,
    composeGroup,
    setComposeGroup,
    localVmWorkspaceBotId,
    setLocalVmWorkspaceBotId,
    bot,
    group,
    advanced,
    org,
    noEngines,
    panelBotId,
    panelSlot,
    setPanelSlot,
    botPanelOpen,
    mainIsCode,
    mainIsPages,
    mainIsApps,
    archivedBots,
    openLocalVmWorkspace,
    openComputerFromWorkspace,
    closeCalendar,
    openCalendarRoom,
    nativeViewOverlayOpen,
    calendarOriginRef,
    previousViewRef,
  };
}

export type ShellNavigation = ReturnType<typeof useShellNavigation>;
