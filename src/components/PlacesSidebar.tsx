// The Claude layout's left column (interface presets, lot D3a of
// M-20261217-036, #8339; plan section 2.1). The sidebar keeps its own frame
// (its width, its edge, the drawer, the rail, the bots' menus and dialogs)
// and, in the `places` layout, draws these pieces in place of its head, its
// list of bots and its foot's row:
//   - the title bar: the window's lights, Collapse sidebar, then Conversation
//     or Code (the main area's two pages, `showChat` and `showCode`);
//   - the places (PlacesList, lot D1), in Claude's order;
//   - Pinned, an icon on each row: the pinned bots as the tight list's rows
//     (their mascot, name and role), the pinned pages of the chat bar
//     (useWebPanels), the pinned threads of every bot and room
//     (crossBotPinnedThreads);
//   - the recents by day (RecentThreads, lot D2);
//   - the foot: the account menu with the name, the Inbox bell.
// Collapsed, the column is a rail of the places. Back and forward, Meetings
// and Design are left out (plan section 6). Nothing here is a second copy:
// each row is the sidebar's own row for that thing.
import { AppWindow, Code2, MessageSquare, PanelLeft } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { openPage, useOpenPage } from "@/lib/open-page";
import { PINNED_SECTION_ID } from "@/lib/sidebar-layout";
import { navigate } from "@/lib/view-transitions";
import { useWebPanels } from "@/lib/web-panel-preferences";
import { startNewTopic, type Bot } from "@/state/store";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { useShowThreads } from "@/lib/thread-preferences";
import { viewerActorId } from "@/lib/viewer";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { PlacesList } from "./PlacesList";
import { RecentThreadRow, RecentThreads } from "./RecentThreads";
import { sectionLabel } from "./Sidebar.tsx-parts/helpers";
import type { SidebarPinnedRows } from "./Sidebar.tsx-parts/SidebarTightRow";
import { attentionJumpAction, crossBotPinnedThreads, type AttentionThread } from "./SidebarBotActivity";
import { SidebarInboxBell } from "./SidebarInboxBell";
import { SidebarPlaces } from "./SidebarPlaces";
import type { SidebarMenuItem } from "./SidebarPopoverMenu";
import { SidebarProfileMenu } from "./SidebarProfileMenu";
import { SidebarRoutinesBadge } from "./SidebarRoutinesBadge";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { SidebarThreadRow, stampClock, threadRecency, useRelativeNow } from "./SidebarThreadRow";
import { SidebarUpdatePill } from "./SidebarUpdatePill";

/** The sidebar's own fold state, the one its sections use. */
type Fold = Parameters<typeof SidebarPinnedRows>[0]["fold"];

const MODES = [
  { id: "chat", label: () => t("shortcuts.group.chat"), icon: MessageSquare, action: { type: "showChat" } },
  { id: "code", label: () => t("code.title"), icon: Code2, action: { type: "showCode" } },
] as const;

/** The window's lights: the browser draws stand-ins, macOS its own (16px in, inset). */
function WindowLights() {
  const { capabilities } = useDesktopCapabilities();
  if (capabilities.host.label === "Browser") {
    return (
      <span className="flex items-center gap-2 max-drawer:hidden" aria-hidden="true" data-sidebar-window-dots="">
        <span className="size-3 rounded-full bg-[#ff5f57]" />
        <span className="size-3 rounded-full bg-[#febc2e]" />
        <span className="size-3 rounded-full bg-[#28c840]" />
      </span>
    );
  }
  return capabilities.windowChrome === "mac-inset" ? <span aria-hidden="true" className="w-[52px] shrink-0" /> : null;
}

export function PlacesSidebar({ rail, onCollapse, onCompose, pinnedBots, renderBot, fold }: {
  /** the collapsed sidebar: the places as icons */
  rail: boolean;
  /** Collapse sidebar, where the window has room for the column (null in the drawer and the automatic rail) */
  onCollapse: (() => void) | null;
  onCompose: () => void;
  pinnedBots: Bot[];
  renderBot: (bot: Bot) => ReactNode;
  fold: Fold;
}) {
  const dispatch = useStoreDispatch();
  const view = useStoreSelector((current) => current.activeView);
  const startNew = useNewConversation(onCompose);
  if (rail) {
    return <>
      <div data-sidebar-head className="window-drag h-12 shrink-0" />
      <div data-places-rail="" className="min-h-0 flex-1 overflow-y-auto px-2"><PlacesList left="places" onCompose={startNew} iconOnly /></div>
    </>;
  }
  return <>
    <div data-sidebar-head data-places-titlebar="" className="window-drag flex h-(--app-topbar-height) shrink-0 items-center gap-3 pl-4 pr-3">
      <WindowLights />
      {onCollapse && (
        <button type="button" data-places-collapse="" onClick={onCollapse} aria-label={t("sidebar.collapse")} title={t("sidebar.collapse")}
          className="window-no-drag flex size-7 items-center justify-center rounded-md text-sidebar-ink-secondary hover:bg-sidebar-hover hover:text-sidebar-ink">
          <PanelLeft size={17} aria-hidden="true" />
        </button>
      )}
      <span className="window-no-drag ml-auto flex items-center gap-0.5">
        {MODES.map((mode) => {
          const Icon = mode.icon;
          const on = view === mode.id;
          return (
            <button key={mode.id} type="button" data-places-mode={mode.id} aria-pressed={on} aria-label={mode.label()} title={mode.label()}
              onClick={() => dispatch(mode.action)}
              className={cn("flex h-7 w-8 items-center justify-center rounded-md", on ? "bg-sidebar-selected text-sidebar-ink" : "text-sidebar-ink-secondary hover:bg-sidebar-hover hover:text-sidebar-ink")}>
              <Icon size={15} aria-hidden="true" />
            </button>
          );
        })}
      </span>
    </div>
    <div className="shrink-0 px-2 pt-1"><PlacesList left="places" onCompose={startNew} /></div>
    <div data-virtual-root="" className="overscroll-y-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-6 pt-3">
      <PlacesPinned bots={pinnedBots} renderBot={renderBot} fold={fold} />
      <RecentThreads />
    </div>
  </>;
}

/** New, as Claude's: a new conversation with the bot on screen (else the
 * person's Primary Bot), whose home greets them and offers "To:" to choose
 * another bot (lot D3d, GreetingHome). Threads shown: a new thread; one
 * conversation: a fresh topic. No bot yet: the compose picker. */
function useNewConversation(onCompose: () => void): () => void {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const bot = useStoreSelector((state) => {
    const viewer = viewerActorId(state.config);
    return state.bots.find((candidate) => candidate.id === state.selectedId && !candidate.hidden)
      ?? state.bots.find((candidate) => !candidate.hidden && isViewersPrimaryBot(candidate, viewer));
  });
  return () => {
    if (!bot) onCompose();
    else if (showThreads) dispatch({ type: "newTask", botId: bot.id });
    else startNewTopic(dispatch, bot);
  };
}

/** Pinned: the bots, the pages, the threads, under one heading that folds. */
function PlacesPinned({ bots, renderBot, fold }: { bots: Bot[]; renderBot: (bot: Bot) => ReactNode; fold: Fold }) {
  const panels = useWebPanels();
  const open = useOpenPage();
  const allBots = useStoreSelector((current) => current.bots);
  const groups = useStoreSelector((current) => current.groups);
  const queued = useStoreSelector((current) => current.pendingQueued);
  const now = useRelativeNow();
  const threads = crossBotPinnedThreads(allBots, groups, queued);
  const count = bots.length + panels.length + threads.length;
  if (count === 0) return null;
  const name = sectionLabel(PINNED_SECTION_ID);
  const collapsed = fold.sectionCollapsed(PINNED_SECTION_ID);
  const pages = panels.map((panel) => ({
    key: `page:${panel.id}`,
    label: panel.name,
    icon: AppWindow,
    active: open?.pageId === panel.page.pageId,
    onSelect: () => void openPage({ pageId: panel.page.pageId, botId: panel.page.botId, threadId: panel.page.threadId, title: panel.name }),
  }));
  return (
    <section data-places-pinned="" aria-label={name} className="mb-2 flex flex-col gap-0.5">
      <SidebarSectionHeader tight name={name} count={count} collapsed={collapsed} reorderable={false} dragging={false}
        onToggle={fold.layoutInteractive ? () => fold.toggleSection(PINNED_SECTION_ID) : undefined} />
      {!collapsed && (
        <div role="group" aria-label={name} className="flex flex-col gap-0.5">
          {bots.map((bot) => <div key={bot.id}>{renderBot(bot)}</div>)}
          <SidebarPlaces places={pages} divider={false} />
          {threads.map((entry) => <PinnedThread key={`${entry.kind}:${entry.task.threadId}`} entry={entry} bots={allBots} now={now} />)}
        </div>
      )}
    </section>
  );
}

/** A pinned thread: a bot's is its recents row; a room's is its room's own row, with the room's actions. */
function PinnedThread({ entry, bots, now }: { entry: AttentionThread; bots: Bot[]; now: number }) {
  const dispatch = useStoreDispatch();
  const current = useStoreSelector((state) => {
    if (state.activeView !== "chat") return false;
    if (entry.kind === "bot") return state.selectedId === entry.botId && state.bots.find((bot) => bot.id === entry.botId)?.threadId === entry.task.threadId;
    return state.selectedId === entry.groupId && state.groups.find((group) => group.id === entry.groupId)?.threadId === entry.task.threadId;
  });
  if (entry.kind === "bot") {
    const bot = bots.find((candidate) => candidate.id === entry.botId);
    return bot ? <RecentThreadRow bot={bot} task={entry.task} current={current} now={now} /> : null;
  }
  const { groupId } = entry;
  return (
    // the room's row stands on its own here, as a bot's does (no tree indent)
    <div className="[&_[data-sidebar-thread-row]]:pl-2.5">
      <SidebarThreadRow task={entry.task} ownerId={groupId} current={current} now={stampClock(threadRecency(entry.task), now)} locale={activeLocale()}
        onSelect={() => navigate(() => dispatch(attentionJumpAction(entry)))}
        onRename={(task, title) => dispatch({ type: "renameGroupTask", groupId, threadId: task.threadId, title })}
        onDelete={(task) => dispatch({ type: "deleteGroupTask", groupId, threadId: task.threadId })}
        onPin={(task, pinned) => dispatch({ type: "pinGroupTask", groupId, threadId: task.threadId, pinned, title: task.title })} />
    </div>
  );
}

/** The foot's row: the account menu with the name, an update in progress, the Inbox bell. */
export function PlacesSidebarFoot({ places }: { places?: SidebarMenuItem[] }) {
  return (
    <div data-sidebar-account-row="" data-places-foot="" className="-mx-1.5 flex items-center gap-1.5">
      <SidebarProfileMenu avatarOnly withName places={places} noticesInStack />
      <SidebarUpdatePill layout="compact" />
      <SidebarRoutinesBadge noticesInStack />
      <SidebarInboxBell />
    </div>
  );
}
