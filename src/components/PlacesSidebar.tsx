// The places column uses the shared project dialog, thread rows and destinations.
import { AppWindow, ArrowLeft, ChevronDown, Code2, Compass, Files, Folder, Library, MessageSquare, PanelLeft, Plus, SlidersHorizontal, SquarePen } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useProjectsOn } from "@/lib/project-view";
import { layOutPlaces, openPlace, PLACES } from "@/lib/places";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { NewProjectDialog, projectBots } from "./projects/NewProjectDialog";
import { t } from "@/lib/i18n";
import { openPage, useOpenPage } from "@/lib/open-page";
import { PINNED_SECTION_ID } from "@/lib/sidebar-layout";
import { useWebPanels } from "@/lib/web-panel-preferences";
import { startNewTopic, type Bot, type Group } from "@/state/store";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { useShowThreads } from "@/lib/thread-preferences";
import { viewerActorId } from "@/lib/viewer";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { PlacesList, PLACE_CONTEXT, placeMenuItem, usePlaceHandlers } from "./PlacesList";
import { OwnerThreadRow, useRecentDays } from "./RecentThreads";
import { sectionLabel } from "./Sidebar.tsx-parts/helpers";
import type { SidebarPinnedRows } from "./Sidebar.tsx-parts/SidebarTightRow";
import { crossBotPinnedThreads, type AttentionThread } from "./SidebarBotActivity";
import { SidebarPlaces, placeRowClass } from "./SidebarPlaces";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { SidebarProfileMenu } from "./SidebarProfileMenu";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { threadRecency, useRelativeNow } from "./SidebarThreadRow";

/** The sidebar's own fold state, the one its sections use. */
type Fold = Parameters<typeof SidebarPinnedRows>[0]["fold"];

const MODES = [
  { id: "chat", label: () => t("shortcuts.group.chat"), icon: MessageSquare, action: { type: "showChat" } },
  { id: "code", label: () => t("code.title"), icon: Code2, action: { type: "showCode" } },
] as const;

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
  const { capabilities } = useDesktopCapabilities();
  const [library, setLibrary] = useState(false);
  const startNew = useNewConversation(onCompose);
  if (rail) {
    return <>
      <div data-sidebar-head className="window-drag h-12 shrink-0" />
      <div data-places-rail="" className="min-h-0 flex-1 overflow-y-auto px-2"><PlacesList left="places" onCompose={startNew} iconOnly /></div>
    </>;
  }
  return <>
    <div data-sidebar-head data-places-titlebar="" className="window-drag flex h-(--app-topbar-height) shrink-0 items-center gap-3 pl-4 pr-3">
      {capabilities.windowChrome === "mac-inset" && <span aria-hidden="true" className="w-[52px] shrink-0" />}
      {onCollapse && (
        <button type="button" data-places-collapse="" onClick={onCollapse} aria-label={t("sidebar.collapse")} title={t("sidebar.collapse")}
          className="window-no-drag flex size-7 items-center justify-center rounded-md text-sidebar-ink-secondary hover:bg-sidebar-hover hover:text-sidebar-ink">
          <PanelLeft size={17} aria-hidden="true" />
        </button>
      )}
    </div>
    <div key={String(library)} data-virtual-root="" className="overscroll-y-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3">
      {library ? <LibraryHeader onBack={() => setLibrary(false)} /> : <CreationRows startNew={startNew} />}
      <PlacesPinned bots={pinnedBots} renderBot={renderBot} fold={fold} />
      <ConversationHistory library={library} showAll={() => setLibrary(true)} />
    </div>
    <Destinations library={library} toggle={() => setLibrary(!library)} startNew={startNew} />
  </>;
}

function CreationRows({ startNew }: { startNew: () => void }) {
  const dispatch = useStoreDispatch();
  const projects = useProjectsOn();
  const own = useStoreSelector((state) => projectBots(state.bots, viewerActorId(state.config)).length > 0);
  const [expanded, setExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  const available = projects && own;
  return <nav data-places-list="places" className="mb-3">
    <SidebarPlaces divider={false} places={[
      { key: "new", label: t("sidebar.places.start"), icon: SquarePen, onSelect: startNew },
      ...(available ? [{ key: "create", label: t("sidebar.places.create"), icon: Plus, onSelect: () => setExpanded(!expanded) }] : []),
    ]} />
    {available && expanded && <div className="ml-5 border-l border-sidebar-hairline pl-2">
      <SidebarPlaces divider={false} places={[{ key: "project", label: t("triggers.filter.project"), icon: Folder, onSelect: () => setCreating(true) }]} />
    </div>}
    {available && creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(botId, projectId) => {
      setCreating(false);
      dispatch({ type: "showProjects", botId, projectId });
    }} />}
  </nav>;
}

function LibraryHeader({ onBack }: { onBack: () => void }) {
  const handlers = usePlaceHandlers();
  const botId = useStoreSelector((state) => state.bots.find((bot) => bot.id === state.selectedId && !bot.hidden)?.id);
  const openFiles = () => {
    if (!botId) return;
    handlers.dispatch({ type: "toggleSettings", open: true, botId });
    handlers.dispatch({ type: "pickBotPanelTab", botId, tab: "library" });
  };
  return <div className="mb-3">
    <SidebarPlaces divider={false} places={[
      { key: "back", label: t("breadcrumb.back"), icon: ArrowLeft, onSelect: onBack },
      ...(botId ? [{ key: "files", label: t("botPanel.tab.files"), icon: Files, onSelect: openFiles }] : []),
      { key: "pages", label: t(PLACES.pages.label), icon: PLACES.pages.icon, onSelect: () => openPlace(PLACES.pages, handlers, PLACE_CONTEXT) },
    ]} />
  </div>;
}

function Destinations({ library, toggle, startNew }: { library: boolean; toggle: () => void; startNew: () => void }) {
  const handlers = usePlaceHandlers(startNew);
  const projects = useProjectsOn();
  const view = useStoreSelector((state) => state.activeView);
  const { list, more } = layOutPlaces("places", useUiLayout().zones.places, PLACE_CONTEXT);
  const tools = [...list, ...more].filter(({ id }) => !["new", "search", "pages"].includes(id));
  const explore = t("sidebar.places.explore");
  return <nav className="mx-2 shrink-0 border-t border-sidebar-hairline pt-2">
    <SidebarPlaces divider={false} places={[
      ...(projects ? [{ key: "projects", label: t("projects.title"), icon: Folder, active: view === "projects", onSelect: () => handlers.dispatch({ type: "showProjects" }) }] : []),
      { key: "library", label: t("botPanel.tab.library"), icon: Library, active: library, onSelect: toggle },
    ]} />
    <SidebarPopoverMenu ariaLabel={explore} items={[
      ...tools.map((place) => placeMenuItem(place, { onSelect: () => openPlace(place, handlers, PLACE_CONTEXT) })),
      ...MODES.map(({ id, label, icon: Icon, action }) => ({ key: id, label: label(), icon: <Icon size={18} />, active: view === id, onSelect: () => handlers.dispatch(action) })),
    ]} renderTrigger={({ open }) => <span className={placeRowClass(open, false)}><Compass size={20} /><span className="text-[13px]">{explore}</span></span>} />
    <SidebarPlaces divider={false} places={[{ key: "search", label: t(PLACES.search.label), icon: PLACES.search.icon, onSelect: handlers.palette }]} />
  </nav>;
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
          {threads.map((entry) => <ConversationRow key={`${entry.kind}:${entry.task.threadId}`} entry={entry} bots={allBots} groups={groups} now={now} />)}
        </div>
      )}
    </section>
  );
}

/** A conversation: its recents row, a bot's or a room's or a colleague's, with its own list's actions. */
function ConversationRow({ entry, bots, groups, now }: { entry: AttentionThread; bots: Bot[]; groups: Group[]; now: number }) {
  const current = useStoreSelector((state) => {
    if (state.activeView !== "chat") return false;
    if (entry.kind === "bot") return state.selectedId === entry.botId && state.bots.find((bot) => bot.id === entry.botId)?.threadId === entry.task.threadId;
    return state.selectedId === entry.groupId && state.groups.find((group) => group.id === entry.groupId)?.threadId === entry.task.threadId;
  });
  return <OwnerThreadRow entry={entry} bots={bots} groups={groups} current={current} now={now} />;
}

const DAY = 86_400_000;
const ranges = ["latest", "day", "week", "all"] as const;
type Range = typeof ranges[number];

function ConversationHistory({ library, showAll }: { library: boolean; showAll: () => void }) {
  const bots = useStoreSelector((state) => state.bots);
  const groups = useStoreSelector((state) => state.groups);
  const now = useRelativeNow();
  const [range, setRange] = useState<Range>("latest");
  const [expanded, setExpanded] = useState(false);
  const labels = { latest: t("sidebar.places.latest"), day: t("routines.logs.period.day"), week: t("routines.logs.period.week"), all: t("sidebar.places.all") };
  const entries = useRecentDays().flatMap((day) => day.entries);
  const title = library ? t("botPanel.tab.library") : labels[range];
  const cutoff = now - (range === "week" ? 7 : 1) * DAY;
  const matches = library || range === "all" || range === "latest" ? entries
    : entries.filter((entry) => threadRecency(entry.task) >= cutoff);
  const visible = library ? matches : matches.slice(0, expanded ? 12 : 3);
  const more = !expanded && matches.length > visible.length;
  return <section data-recent-threads="" aria-label={title}>
    <div className="flex h-8 items-center justify-between px-3 text-xs text-sidebar-ink-secondary">
      <h3>{title}</h3>
      {!library && <SidebarPopoverMenu ariaLabel={t("data.filter.button")} placement="below-start"
        items={ranges.map((key) => ({ key, label: labels[key], active: range === key, onSelect: () => { setRange(key); setExpanded(false); } }))}
        renderTrigger={() => <span className="flex size-7 items-center justify-center rounded-md hover:bg-sidebar-hover"><SlidersHorizontal size={14} /></span>} />}
    </div>
    {visible.map((entry) => <ConversationRow key={`${entry.kind === "bot" ? entry.botId : entry.groupId}:${entry.task.threadId}`} entry={entry} bots={bots} groups={groups} now={now} />)}
    {!visible.length && <p className="px-3 py-2 text-sm text-sidebar-ink-secondary">{entries.length ? t("sidebar.places.emptyPeriod") : t("sidebar.places.empty")}</p>}
    {!library && (expanded || entries.length > visible.length) && <button type="button" data-recent-view-all="" className={placeRowClass(false, false)}
      onClick={more ? () => setExpanded(true) : showAll}>
      <ChevronDown size={16} /><span className="text-sm">{more ? t("sidebar.places.more") : t("rich.table.showAll")}</span>
    </button>}
  </section>;
}

export function PlacesSidebarFoot({ places }: { places?: SidebarMenuItem[] }) {
  return (
    <div data-sidebar-account-row="" data-places-foot="" className="-mx-1.5 flex items-center gap-1.5">
      <SidebarProfileMenu avatarOnly withName places={places} noticesInStack />
    </div>
  );
}
