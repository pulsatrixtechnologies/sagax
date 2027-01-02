import { useRef, type ReactNode } from "react";
import { Bot as BotIcon, Loader2, Plus } from "lucide-react";
import type { Bot, Group } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
import { AppSidebar } from "@/components/AppSidebar";
import { ChatView } from "@/components/ChatView";
import { GroupView, NoEngines } from "@/components/lazy-views";
import { PluginsMainView } from "@/components/plugins/plugins-page";
import { SplitWorkspace } from "@/components/SplitWorkspace";
import { SideThreadPanel } from "@/components/SideThreadPanel";
import { LibraryPageStage } from "@/components/LibraryPageStage";
import { useLibraryNavigation } from "./useLibraryNavigation";
import { useScreenPanelOpen } from "@/lib/screen-panel";
import { ScreenPanelWindowHost } from "@/components/ScreenPanelWindowHost";
import { ComposeToPicker } from "@/components/ComposeToPicker";
import {
  ArtifactsHost, BotCatalogModal, BotSettingsDialog, BotWizard, CodePage, CommandPalette, InboxPage, InspectorPanel, KeyboardShortcutsModal, LocalVmWorkspace,
  MyProfileHost, OrgImportDialog, PersonaEditorModal, PersonPanel, MemoryRecordPanel, PluginsPanel, PublishedPagesPage, RemoteAgentSettingsPanel, RemoteDesktopPanel, ScreenPanel, SettingsModal, StagedOrgImport,
} from "@/components/lazy-screens";
import { ArchivedBotsPanel } from "@/components/Sidebar";
import { AboutPrompt } from "@/components/AboutDialog";
import { ReleaseNotesPrompt } from "@/components/ReleaseNotesPrompt";
import { TermsGate } from "@/components/TermsGate";
import { UpdateBanner } from "@/components/UpdateBanner";
import { InboxNoticesSource } from "@/components/approvals/InboxNotices";
import { InboxTrayHost } from "@/components/approvals/InboxTrayHost";
import { WindowCaptionButtons } from "@/components/WindowCaptionButtons";
import { DesktopStrip, WindowDragStrip } from "@/components/DesktopCapabilities";
import { OrgEngineNotice } from "@/components/OrgEngineSetup";
import { ProjectsView } from "@/components/projects/ProjectsPage";
import { RetroAssistantHost } from "@/components/RetroAssistantHost";
import { AchievementToaster } from "@/components/achievements/AchievementToaster";
import { canOpenPersonalHere, LaunchOpenPersonal } from "@/components/ConnectionNotice";
import { LaunchWaitingSends } from "@/components/LaunchWaitingSends";
import { MyChromeIndicator } from "@/components/MyChromeIndicator";
import { HostControlIndicator } from "@/components/HostControlIndicator";
import { QuickBarHost } from "@/components/quick-bar/useQuickBar";
import { FloatingBotsHost } from "@/components/FloatingBotsHost";
import { FloatingWindowsHost } from "@/components/floating/FloatingWindowsHost";
import { CallEngineHost } from "@/components/CallView";
import { RetroBootSlot, RetroChromeSlot } from "@/components/RetroChromeHost";
import { UsageTrayDetailHost } from "@/components/UsageTrayDetail";
import { t } from "@/lib/i18n";
import { useShowThreads } from "@/lib/thread-preferences";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { viewerBotsReadOnly, viewerCanCreateBots } from "@/lib/viewer";
import { isProfilePage } from "@/lib/profile-views";
import { botsReadOnlyText } from "@/lib/permissions";
import { ModelWindowHost } from "@/components/ModelWindowHost";
import { ChatNotice, ChatStandingNotice } from "@/components/ChatErrorBanner";
import { TeamBotFromThreadHost } from "@/components/TeamBotFromThreadDialog";
import { ProfileRoomPanel } from "@/components/GroupView.tsx-parts/ProfileRoomPanel";
import { ForeignRoutinePanel } from "@/components/routines/ScopedRoutinePanel";
import { useFailedSendKeep } from "@/lib/use-failed-send-keep";
import type { ShellNavigation } from "./useShellNavigation";
import { LayoutFrame } from "./LayoutFrame";
import { BotPanelHost } from "./BotPanelHost";

function BotSurface({ id, children }: { id: string; children: (bot: Bot) => ReactNode }) {
  const bot = useStoreSelector((current) => current.bots.find((candidate) => candidate.id === id));
  return bot ? children(bot) : null;
}

function GroupSurface({ id, children }: { id: string; children: (group: Group) => ReactNode }) {
  const group = useStoreSelector((current) => current.groups.find((candidate) => candidate.id === id));
  return group ? children(group) : null;
}

/** Shell chrome and main column: sidebar, conversation surfaces, panels, modals. */
export function ShellLayout(shell: ShellNavigation) {
  const showThreads = useShowThreads();
  // The Projects page or a project's page (M-20261216-012), a full page like Published pages
  const mainIsProjects = shell.state.activeView === "projects";
  // The Inbox opened wide, from its tray or its own address (#11389)
  const mainIsInbox = shell.state.activeView === "inbox";
  // the left column of the layout the person wears (src/lib/interface-layout.ts)
  const { left } = useInterfaceLayout();
  const {
    dispatch,
    state,
    capabilities,
    captionChrome,
    remoteClient,
    drawerOpen,
    setDrawerOpen,
    noteDrawerAction,
    uiLocale,
    setPaletteOpen,
    composeOpen,
    setComposeOpen,
    openCompose,
    toggleCompose,
    composeGroup,
    localVmWorkspaceBotId,
    setLocalVmWorkspaceBotId,
    bot,
    group,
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
  } = shell;
  const shellRef = useRef<HTMLDivElement>(null);
  const { fallback: libraryPage, close: returnFromLibraryPage } = useLibraryNavigation(shell, shellRef);
  const profileFillsMain = !remoteClient && state.personaEditor !== null;
  // My profile (#6129, #6476): every Tools page and every view of the
  // profile shows inside its frame.
  const myProfileFillsMain = isProfilePage(state.activeView);
  // A room routine opens the room's panel beside the profile. GroupView is
  // not mounted then, so the same panel is hosted here. A direct conversation
  // has none, and a split section keeps its own.
  const profileRoomId = useStoreSelector((current) => {
    if (!myProfileFillsMain || !current.settingsOpen || current.panelOwner) return null;
    const found = current.groups.find((candidate) => candidate.id === current.selectedId);
    if (!found || found.dm || found.peopleDm) return null;
    return found.id;
  });
  // Cmd+Shift+B (#4452): the selected bot's live screen beside its chat.
  const screenPanelOpen = useScreenPanelOpen();
  // Another panel at the bot panel's place: a person's, a record's, the live
  // screen, a group's. The bot panel then hands over in one frame.
  const panelPlaceTaken = Boolean(state.personPanelId || state.memoryRecordId || profileRoomId)
    || (screenPanelOpen && state.activeView === "chat")
    || (!botPanelOpen && (state.settingsOpen || state.computerOpen));
  useFailedSendKeep();

  return (
    <div ref={shellRef} className="flex h-full flex-col" data-app-shell="" onClickCapture={drawerOpen ? noteDrawerAction : undefined}>
      <DesktopStrip>
      {/* Available on request from the sidebar and the app menus. Both sit outside the layout flow. */}
      <ReleaseNotesPrompt />
      {/* About: centred modal from Settings > About, the profile menu, the app menu. */}
      <AboutPrompt />
      {/* The terms of use, once per account (App Store 1.2). */}
      <TermsGate />
      <UpdateBanner noticesInStack />
      {/* M-20261210-019: the notices, one source for the Inbox bell and the Inbox */}
      <InboxNoticesSource />
      {/* A bot driving the person's own Chrome: who, where, and Stop. */}
      <MyChromeIndicator />
      {/* A bot controlling this computer's own screen: who, and Stop. */}
      <HostControlIndicator />
      {/* Menu-bar / tray usage icon click: the pill's accounts detail (M-20261126-104). */}
      <UsageTrayDetailHost />
      {/* D-20261212-052: the Inbox, a tray that opens above the sidebar's bell. */}
      <InboxTrayHost />
      {/* The one bottom-left card at a time (only the star is left in Sagax). */}
      {/* Hibou 98 only: title bar, menus and toolbar (renders nothing otherwise) */}
      <RetroChromeSlot slot="top" onNewBot={() => setComposeOpen((open) => !open)} />
      <div className="app-shell-row relative flex min-h-0 flex-1" data-layout-left={left}>
      {/* the drawer on a phone, the icons rail up to 768px, then the
          person's own sidebar (AppSidebar.tsx). Every layout's left slot
          draws it until its own column lands: the places (lot D3a),
          the rail (D5a). */}
      <AppSidebar
        drawerOpen={drawerOpen}
        onDrawerOpenChange={setDrawerOpen}
        composeOpen={composeOpen}
        onCompose={toggleCompose}
      />
      <div className="relative flex min-w-0 flex-1">
      <div className="contents" data-library-background="" inert={libraryPage !== null}>
      <div className="app-content-frame relative flex h-full min-w-0 flex-1 flex-col" data-sidebar-follower="">
      {/* nothing answers this person on an organization server: say so above
          the conversation, with the way back to the first-run step */}
      {org && (group || bot) && !profileFillsMain && !myProfileFillsMain && !mainIsCode && !mainIsPages && !mainIsProjects && !mainIsInbox && !mainIsApps && <OrgEngineNotice />}
      {/* The split view (#1504): the main view below is one section; others
          show more conversations beside it (src/lib/split-view.ts). */}
      {/* The layout's frame (LayoutFrame.tsx): the Dots layout's work review
          sheet; every other layout, untouched. */}
      <LayoutFrame>
      <SplitWorkspace panelSlot={panelSlot} main={profileFillsMain ? (
        // The bot's profile page fills the main panel in place of the chat
        // (#2136); X or Escape goes back to the bot's chat.
        <PersonaEditorModal />
      ) : composeOpen && (group || bot) ? (
        group ? <GroupSurface key={`${group.id}:${uiLocale}`} id={group.id}>{(current) => <GroupView group={current} />}</GroupSurface> : bot ? <BotSurface key={uiLocale} id={bot.id}>{(current) => <ChatView bot={current} />}</BotSurface> : null
      ) : myProfileFillsMain ? (
        <MyProfileHost organization={org !== null} onRoutinesBack={closeCalendar} onOpenRoom={openCalendarRoom} />
      ) : mainIsCode ? (
        <CodePage />
      ) : mainIsPages && !mainIsApps ? (
        <PublishedPagesPage />
      ) : mainIsProjects && !mainIsApps ? (
        <ProjectsView />
      ) : mainIsInbox && !mainIsApps ? (
        <InboxPage key={uiLocale} />
      ) : mainIsApps ? (
        /* Capabilities centred modal (decided exception like Settings).
           Over the wizard when Tools opens it: botWizard stays set. */
        <PluginsMainView><PluginsPanel /></PluginsMainView>
      ) : !remoteClient && localVmWorkspaceBotId ? (
        <LocalVmWorkspace
          primaryBotId={localVmWorkspaceBotId}
          overlayOpen={nativeViewOverlayOpen || libraryPage !== null}
          onClose={() => setLocalVmWorkspaceBotId(null)}
          onOpenComputer={openComputerFromWorkspace}
        />
      ) : noEngines && !org ? (
        <NoEngines />
      ) : group ? (
        <GroupSurface key={`${group.id}:${uiLocale}`} id={group.id}>{(current) => <GroupView group={current} />}</GroupSurface>
      ) : bot ? (
        <BotSurface key={uiLocale} id={bot.id}>{(current) => <ChatView bot={current} />}</BotSurface>
      ) : (
        state.connected && state.hydrated ? (
          // Connected, the bots are in, and there is none: an empty state that
          // invites creating one, not a spinner (nothing is loading). Before the
          // bots are in, nobody knows yet: every launch used to flash it.
          <main className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-app text-ink-secondary">
            <WindowDragStrip />
            {/* a chat link opened with no bots here still says it found nothing */}
            <div className="w-full max-w-md"><ChatStandingNotice notice={state.standingNotice} /><ChatNotice notice={state.notice} /></div>
            <BotIcon size={28} aria-hidden />
            <div className="text-center">
              <div className="text-[15px] text-ink">{t("app.empty.title")}</div>
              <div className="mt-1 text-[13px]">{t("app.empty.body")}</div>
            </div>
            {viewerCanCreateBots(state.config) ? (
              <button type="button" className="ui-button mt-1 inline-flex items-center gap-1.5" onClick={() => dispatch({ type: "openBotWizard" })}>
                <Plus size={14} aria-hidden />
                {t("app.empty.create")}
              </button>
            ) : viewerBotsReadOnly(state.config) && (
              <p role="note" data-bots-read-only className="max-w-sm text-center text-[13px]">{botsReadOnlyText(state.config)}</p>
            )}
          </main>
        ) : (
        <main className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-app text-ink-secondary">
          <WindowDragStrip />
          <Loader2 size={20} className="animate-spin" />
          <div className="text-[14px]">
            {state.everConnected && !state.connected ? t("chat.reconnecting") : t("app.connecting")}
          </div>
          {!state.everConnected && (canOpenPersonalHere() ? <LaunchOpenPersonal /> : (
            <div className="text-[12px]">
              {t("app.startHint")} <code className="rounded bg-raised px-1.5 py-0.5">pnpm dev:server</code>
            </div>
          ))}
          {!state.everConnected && <LaunchWaitingSends />}
        </main>
        )
      )} />
      </LayoutFrame>
      {composeOpen && <ComposeToPicker key={composeGroup ? "group" : "browse"} startInGroup={composeGroup} onClose={() => setComposeOpen(false)} />}
      </div>
      {/* A bot thread opened beside the main chat (Open beside, or
          Option-click on a thread row); one at a time. Threads shown only:
          with one conversation (#2081) no thread opens anywhere beside it. */}
      {showThreads && <SideThreadPanel />}
      {/* The bot's live screen, a column beside the one conversation (#4452). */}
      {screenPanelOpen && bot && state.activeView === "chat" && !profileFillsMain && <BotSurface key={`screen:${bot.id}`} id={bot.id}>{(current) => <ScreenPanel bot={current} />}</BotSurface>}
      <ScreenPanelWindowHost />
      {/* The panels below are siblings, so their keys must differ even
          though each is remounted per bot. Two siblings keyed `bot.id`
          collide in React's keyed reconciliation whenever both are open
          (Computer panel, then the usage chip): every re-render mounts a
          fresh settings panel and never removes the previous one, so the
          panels pile up and Close stops working. */}
      {/* One bot panel on the desktop; the store's computer flag opens it on
          Activity, whose Computer section opens the screen window (#4208),
          so both flags render the same panel under one key. */}
      <BotPanelHost botId={botPanelOpen && panelBotId ? panelBotId : null} taken={panelPlaceTaken}>
        {(id) => <BotSurface key={`panel:${id}`} id={id}>{(current) => <BotSettingsDialog bot={current} onOpenVmWorkspace={openLocalVmWorkspace} />}</BotSurface>}
      </BotPanelHost>
      {!remoteClient && <ForeignRoutinePanel />}
      {profileRoomId && (
        <GroupSurface key={`profile-room:${profileRoomId}`} id={profileRoomId}>{(current) => <ProfileRoomPanel group={current} />}</GroupSurface>
      )}
      {/* A split-view group section's panel (GroupView, by a portal): the
          same right edge as every other panel. */}
      <div ref={setPanelSlot} data-split-panel-slot="" className="contents" />
      {remoteClient && state.settingsOpen && panelBotId && <BotSurface id={panelBotId}>{(current) => <RemoteAgentSettingsPanel bot={current} />}</BotSurface>}
      {state.personPanelId && <PersonPanel key={`person:${state.personPanelId}`} personId={state.personPanelId} />}
      {state.memoryRecordId && <MemoryRecordPanel key={`record:${state.memoryRecordId}:${state.memoryRecordMark ?? ""}`} recordId={state.memoryRecordId} factMark={state.memoryRecordMark} />}
      {remoteClient && state.computerOpen && bot && (
        <BotSurface key={`computer:${bot.id}`} id={bot.id}>{(current) => <RemoteDesktopPanel bot={current} />}</BotSurface>
      )}
      {!remoteClient && state.inspectorOpen && bot && <BotSurface key={bot.threadId} id={bot.id}>{(current) => <InspectorPanel bot={current} />}</BotSurface>}
      </div>
      {libraryPage && <LibraryPageStage page={libraryPage} onClose={returnFromLibraryPage} />}
      </div>
      {state.appSettingsOpen && <SettingsModal />}
      {!remoteClient && <ModelWindowHost />}
      {/* Restored centred windows: New bot wizard, Browse Bots, archived
          bots, org import. Capabilities stays a decided modal. Edit bot is
          the main panel's profile page above (#2136). */}
      {!remoteClient && state.botWizard && <BotWizard />}
      {state.botCatalogOpen && <BotCatalogModal />}
      {state.archivedBotsOpen && (
        <ArchivedBotsPanel
          bots={archivedBots}
          onClose={() => dispatch({ type: "closeArchivedBots" })}
          onRestored={() => {}}
        />
      )}
      {state.orgImportOpen && (
        <OrgImportDialog
          staged={state.orgImportStaged}
          onClose={() => dispatch({ type: "closeOrgImport" })}
        />
      )}
      {state.shortcutsOpen && (
        <KeyboardShortcutsModal
          open={state.shortcutsOpen}
          onClose={() => dispatch({ type: "toggleShortcuts", open: false })}
        />
      )}
      {/* detached terminals and widgets: over the app, under the modals (z-40) */}
      <FloatingWindowsHost />
      {/* mounted after the modals: same z-50 tier, so DOM order keeps the
          palette on top when one of them is open underneath */}
      <CommandPalette onOpenChange={setPaletteOpen} onNewConversation={openCompose} />
      <ArtifactsHost />
      <StagedOrgImport />
      <TeamBotFromThreadHost />
      <RetroAssistantHost />
      <AchievementToaster />
      <CallEngineHost />
      {window.ogb?.quickBar && <QuickBarHost showThreads={showThreads} />}
      <FloatingBotsHost />
      <RetroBootSlot />
      {/* The drawer button comes before every header in the DOM, and a later
          drag region wins, so on a narrow window the header's drag region
          swallowed it. This no-drag twin, after the headers, cuts the
          button's corner back out. It paints nothing and takes no clicks. */}
      <span
        aria-hidden
        data-drawer-button-no-drag
        style={captionChrome.noDragStyle}
        className="pointer-events-none absolute left-3 top-2.5 size-9 drawer:hidden"
      />
      </div>
      <RetroChromeSlot slot="status" />
      </DesktopStrip>
      {/* Renderer-drawn caption buttons for the overlay-less frameless
          Windows window. Deliberately the LAST child of the shell: Blink
          resolves -webkit-app-region in DOM-walk order, so these no-drag
          buttons must come after every drag-region header to actually
          subtract from it — earlier placement let the header's drag region
          swallow the buttons (dead clicks, no hover). z-40 keeps true
          modals (z-50, later in DOM) painting above the buttons. */}
      <WindowCaptionButtons
        visible={capabilities.windowChrome === "win-caption" && Boolean(window.ogb?.windowControls)}
      />
    </div>
  );
}
