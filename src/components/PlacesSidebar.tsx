// The places column uses the shared project dialog, thread rows and destinations.
import { AppWindow, ArrowLeft, ChevronDown, Code2, Compass, Files, Folder, FolderPlus, Library, MessageSquare, PanelLeft, Plus, SlidersHorizontal, SquarePen } from "lucide-react";
import { SidebarInboxBell } from "./SidebarInboxBell";
import { SidebarRoutinesBadge } from "./SidebarRoutinesBadge";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import { VirtualRow } from "./VirtualRow";
import { isRoutineProblemRun } from "@/lib/routines";
import { ownProfileShown } from "@/state/store/reduce-profile";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { DialogFrame, DialogLayer } from "./SettingsPrimitives";
import { useId, useRef, useEffect, useState, type ReactNode } from "react";
import { useInboxTrayOpen } from "@/lib/inbox-tray";
import { useProjectsOn } from "@/lib/project-view";
import { layOutPlaces, openPlace, PLACES } from "@/lib/places";
import { UiMovable, UiMovableBlock, useUiCustomize } from "./ui-customize";
import { orderedSidebarSections } from "@/lib/ui-layout/sidebar-order";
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
import { PLACE_CONTEXT, placeMenuItem, usePlaceHandlers } from "./PlacesList";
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
  const origin = useRef<string | null>(null);
  const column = useRef<HTMLDivElement>(null);
  const showLibrary = (fromHistory = false) => {
    origin.current = fromHistory ? "[data-show-library]" : '[data-sidebar-place="library"]';
    setLibrary(true);
  };
  const back = () => setLibrary(false);
  useEffect(() => {
    if (library) column.current?.querySelector<HTMLElement>('[data-sidebar-place="back"]')?.focus();
    else if (origin.current) {
      document.querySelector<HTMLElement>(origin.current)?.focus();
      origin.current = null;
    }
  }, [library, rail]);
  const destinations = <Destinations rail={rail} library={library} toggle={library ? back : () => showLibrary()} startNew={startNew} />;
  if (rail) {
    return <>
      <div data-sidebar-head className="window-drag h-12 shrink-0" />
      <div data-places-rail="" className="min-h-0 flex-1 overflow-y-auto">
        <CreationRows rail startNew={startNew} />
        {destinations}
      </div>
      {library && <RailLibrary back={back}>
        <div ref={column} data-virtual-root="" className="max-h-[65vh] overflow-y-auto">
          <LibraryHeader onBack={back} />
          <ConversationHistory library titled showAll={() => showLibrary(true)} />
        </div>
      </RailLibrary>}
    </>;
  }
  return <>
    <div data-sidebar-head data-places-titlebar="" className="window-drag flex h-(--app-topbar-height) shrink-0 items-center gap-3 pl-4 pr-3">
      {capabilities.windowChrome === "mac-inset" && <span aria-hidden="true" className="w-[52px] shrink-0" />}
      {onCollapse && (
        <button type="button" data-places-collapse="" aria-expanded onClick={onCollapse} aria-label={t("sidebar.collapse")} title={t("sidebar.collapse")}
          className="focus-visible:ring-2 focus-visible:ring-focus window-no-drag flex size-7 items-center justify-center rounded-md text-sidebar-ink-secondary hover:bg-sidebar-hover hover:text-sidebar-ink">
          <PanelLeft size={17} aria-hidden="true" />
        </button>
      )}
    </div>
    <div ref={column} data-virtual-root="" className="overscroll-y-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3">
      {library ? <LibraryHeader onBack={back} /> : <>
        <CreationRows startNew={startNew} />
        <PlacesPinned bots={pinnedBots} renderBot={renderBot} fold={fold} />
      </>}
      <ConversationHistory library={library} showAll={() => showLibrary(true)} />
    </div>
    {destinations}
  </>;
}

function RailLibrary({ back, children }: { back: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModalDialog(dialog, back, { popoversOwnEscape: true });
  return <DialogLayer onBackdropMouseDown={back}>
    <DialogFrame frameRef={dialog} titleId={titleId} title={t("botPanel.tab.library")} closeLabel={t("common.close")} onClose={back}>
      <div onClick={(event) => {
        if ((event.target as Element).closest("[data-sidebar-thread-row], [data-sidebar-place]")) back();
      }}>{children}</div>
    </DialogFrame>
  </DialogLayer>;
}

function CreationRows({ startNew, rail = false }: { startNew: () => void; rail?: boolean }) {
  const nav = useRef<HTMLElement>(null);
  const wasCreating = useRef(false);
  const dispatch = useStoreDispatch();
  const projects = useProjectsOn();
  const own = useStoreSelector((state) => projectBots(state.bots, viewerActorId(state.config)).length > 0);
  const [expanded, setExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (wasCreating.current && !creating) nav.current?.querySelector<HTMLElement>('[data-sidebar-place="project"]')?.focus();
    wasCreating.current = creating;
  }, [creating]);
  const available = projects && own;
  return <nav ref={nav} aria-label={t("sidebar.places.creation")} data-places-list="places" className={rail ? "mx-2" : "mb-3"}>
    <SidebarPlaces iconOnly={rail} divider={false} places={[
      { key: "new", label: t("sidebar.places.start"), icon: SquarePen, onSelect: startNew },
      ...(available ? [{ key: "create", label: t("sidebar.places.create"), icon: Plus, expanded, onSelect: () => setExpanded(!expanded) }] : []),
    ]} />
    {available && expanded && <div className={rail ? undefined : "ml-5 border-l border-sidebar-hairline pl-2"}>
      <SidebarPlaces iconOnly={rail} divider={false} places={[{ key: "project", label: t("sidebar.places.project"), icon: FolderPlus, onSelect: () => setCreating(true) }]} />
    </div>}
    {available && creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(botId, projectId) => {
      setCreating(false);
      dispatch({ type: "showProjects", botId, projectId });
    }} />}
  </nav>;
}

function LibraryHeader({ onBack }: { onBack: () => void }) {
  const handlers = usePlaceHandlers();
  const bot = useStoreSelector((state) => state.bots.find((bot) => bot.id === state.selectedId && !bot.hidden));
  const botId = bot?.id;
  const openFiles = () => {
    if (!botId) return;
    handlers.dispatch({ type: "toggleSettings", open: true, botId });
    handlers.dispatch({ type: "pickBotPanelTab", botId, tab: "library" });
  };
  return <div className="mb-3">
    <SidebarPlaces divider={false} places={[
      { key: "back", label: t("sidebar.places.back"), icon: ArrowLeft, onSelect: onBack },
      ...(botId ? [{ key: "files", label: t("sidebar.places.files", { name: bot.name.trim() || bot.title.trim() || t("botWizard.unnamed") }), icon: Files, onSelect: openFiles }] : []),
      { key: "pages", label: t(PLACES.pages.label), icon: PLACES.pages.icon, onSelect: () => openPlace(PLACES.pages, handlers, PLACE_CONTEXT) },
    ]} />
  </div>;
}

function Destinations({ library, toggle, startNew, rail }: { rail: boolean; library: boolean; toggle: () => void; startNew: () => void }) {
  const handlers = usePlaceHandlers(startNew);
  const projects = useProjectsOn();
  const view = useStoreSelector((state) => state.activeView);
  const ownProfile = useStoreSelector(ownProfileShown);
  const failed = useStoreSelector((state) => state.routineRuns.some((run) => isRoutineProblemRun(run) && !run.seenAt));
  const layout = useUiLayout();
  const customize = useUiCustomize();
  const destinations = orderedSidebarSections((customize.active ? customize.draft : layout).zones.sidebar,
    projects ? ["projects", "library"] : ["library"]);
  const { list, more } = layOutPlaces("places", layout.zones.places, PLACE_CONTEXT);
  const tools = [...list, ...more].filter(({ id }) => !["new", "search", "pages"].includes(id));
  const explore = t("sidebar.places.explore");
  const selected = { activeView: view, ownProfile };
  const active = tools.some((place) => place.active?.(selected)) || view === "code";
  return <nav data-places-destinations="" aria-label={t("sidebar.places.destinations")} className="mx-2 shrink-0 border-t border-sidebar-hairline pt-2">
    <SidebarPlaces iconOnly={rail} divider={false} places={destinations.map((id) => id === "projects"
      ? { key: id, label: t("projects.title"), icon: Folder, active: view === "projects", onSelect: () => handlers.dispatch({ type: "showProjects" }) }
      : { key: id, label: t("botPanel.tab.library"), icon: Library, active: library, expanded: library, onSelect: toggle }
    )} wrap={(place, row) => (
      <UiMovableBlock zoneId="sidebar" id={place.key} label={place.label} list={destinations}>
        {row}
      </UiMovableBlock>
    )} />
    <SidebarPopoverMenu restoreOnSelect ariaLabel={explore} placement="below-start" items={[
      ...tools.map((place) => ({ ...placeMenuItem(place, { active: place.active?.(selected), onSelect: () => openPlace(place, handlers, PLACE_CONTEXT) }), attention: place.id === "routines" && failed })),
      ...MODES.map(({ id, label, icon: Icon, action }) => ({ key: id, label: label(), icon: <Icon size={18} />, active: view === id, onSelect: () => handlers.dispatch(action) })),
    ]} renderTrigger={({ open, attention }) => <span className={placeRowClass(open || active, rail)}>
      <Compass size={20} />
      {!rail && <span className="text-[13px]">{explore}</span>}
      {attention && <span data-routine-failure="" className="absolute right-2 top-2 size-2 rounded-full bg-danger" />}
    </span>} />
    <SidebarPlaces iconOnly={rail} divider={false} places={[{ key: "search", label: t(PLACES.search.label), icon: PLACES.search.icon, onSelect: handlers.palette }]} />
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
  return <OwnerThreadRow bubble entry={entry} bots={bots} groups={groups} current={current} now={now} />;
}

const DAY = 86_400_000;
const ranges = ["latest", "day", "week", "all"] as const;
type Range = typeof ranges[number];

function ConversationHistory({ library, titled = false, showAll }: { library: boolean; /** the window around the list already shows its name (#10521) */ titled?: boolean; showAll: () => void }) {
  const bots = useStoreSelector((state) => state.bots);
  const groups = useStoreSelector((state) => state.groups);
  // #10229: before the store is hydrated an empty list is not yet an answer;
  // the column says it is loading instead of "no conversations yet".
  const hydrated = useStoreSelector((state) => state.hydrated === true);
  const now = useRelativeNow();
  const [range, setRange] = useState<Range>("latest");
  const [expanded, setExpanded] = useState(false);
  const customizing = useUiCustomize().active;
  const labels = { latest: t("sidebar.places.latest"), day: t("sidebar.places.day"), week: t("sidebar.places.week"), all: t("sidebar.places.all") };
  const entries = useRecentDays().flatMap((day) => day.entries);
  const title = library ? t("botPanel.tab.library") : labels[range];
  const cutoff = now - (range === "week" ? 7 : 1) * DAY;
  const matches = library || range === "all" || range === "latest" ? entries
    : entries.filter((entry) => threadRecency(entry.task) >= cutoff);
  const full = library || range === "all";
  const visible = full ? matches : matches.slice(0, expanded ? 12 : 3);

  return <section data-recent-threads="" aria-label={title}>
    {(!titled || customizing) && <div className="flex h-8 items-center justify-between px-3 text-xs text-sidebar-ink-secondary">
      <h3 className="min-w-0 truncate">{titled ? null : title}</h3>
      {/* One control for the names on every row: they repeat, so each row carries none. */}
      {customizing && <UiMovable zoneId="sidebar" id="threadOwner" className="min-w-0" list={["threadOwner"]} label={t("ui.customize.item.threadOwner")}>
        <span className="max-w-24 truncate px-1">{t("ui.customize.item.threadOwner")}</span>
      </UiMovable>}
      {!library && <SidebarPopoverMenu restoreOnSelect ariaLabel={t("sidebar.places.filter")} placement="below-start"
        items={ranges.map((key) => ({ key, label: labels[key], active: range === key, onSelect: () => { setRange(key); setExpanded(false); } }))}
        renderTrigger={() => <span className="flex size-7 items-center justify-center rounded-md hover:bg-sidebar-hover"><SlidersHorizontal size={14} /></span>} />}
    </div>}
    {visible.map((entry, index) => {
      const key = `${entry.kind === "bot" ? entry.botId : entry.groupId}:${entry.task.threadId}`;
      return <VirtualRow key={key} rowKey={`places:${key}`} eager={index < 24} estimate={32}>
        <ConversationRow entry={entry} bots={bots} groups={groups} now={now} />
      </VirtualRow>;
    })}
    {!visible.length && !hydrated && <p data-places-loading="" className="px-3 py-2 text-sm text-sidebar-ink-secondary">{t("botPanel.loading")}</p>}
    {!visible.length && hydrated && <p className="px-3 py-2 text-sm text-sidebar-ink-secondary">{entries.length ? t("sidebar.places.emptyPeriod") : t("sidebar.places.empty")}</p>}
    {!full && matches.length > 3 && <button type="button" data-recent-view-all="" aria-expanded={expanded} className={placeRowClass(false, false)}
      onClick={() => setExpanded(!expanded)}>
      <ChevronDown size={16} className={expanded ? "rotate-180" : undefined} /><span className="text-sm">{expanded ? t("sidebar.places.less") : t("sidebar.places.more")}</span>
    </button>}
    {!full && expanded && matches.length > visible.length && <button type="button" data-show-library="" className={placeRowClass(false, false)} onClick={showAll}>
      <Library size={16} /><span className="text-sm">{t("sidebar.places.showAll")}</span>
    </button>}
  </section>;
}

export function PlacesSidebarFoot({ places }: { places?: SidebarMenuItem[] }) {
  const tray = useInboxTrayOpen();
  const approval = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!tray && approval.current) {
      if (document.activeElement?.matches("[data-sidebar-inbox-bell]")) approval.current.focus();
      approval.current = null;
    }
  }, [tray]);
  return (
    <div data-sidebar-account-row="" data-places-foot="" onClickCapture={(event) => {
      approval.current = (event.target as Element).closest("[data-avatar-approvals]");
    }} className="-mx-1.5 flex flex-wrap items-center gap-1.5">
      <SidebarProfileMenu avatarOnly withName places={places} />
      <SidebarUpdatePill layout="compact" />
      <SidebarInboxBell />
      <SidebarRoutinesBadge />
    </div>
  );
}
