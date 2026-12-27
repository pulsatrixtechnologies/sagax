// The places column uses the shared project dialog, thread rows and destinations.
import { ArrowLeft, ChevronDown, Files, ListFilter } from "lucide-react";
import { SidebarInboxBell } from "./SidebarInboxBell";
import { SidebarRoutinesBadge } from "./SidebarRoutinesBadge";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import { VirtualRow } from "./VirtualRow";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { DialogFrame, DialogLayer } from "./SettingsPrimitives";
import { useId, useRef, useEffect, useState, type ReactNode } from "react";
import { useInboxTrayOpen } from "@/lib/inbox-tray";
import { openPlace, PLACES } from "@/lib/places";
import { PlacesNav, PlacesTitleBar } from "./PlacesNav";
import { PlacesOrganizer, useOrganizer, PlacesSections, PlaceItem, conversationKey } from "./PlacesOrganizer";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { cn } from "@/lib/cn";
import { localChoice } from "@/lib/local-choice";
import { t } from "@/lib/i18n";
import { PINNED_SECTION_ID } from "@/lib/sidebar-layout";
import { startNewTopic, type Bot, type Group } from "@/state/store";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { useShowThreads } from "@/lib/thread-preferences";
import { viewerActorId } from "@/lib/viewer";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { PLACE_CONTEXT, usePlaceHandlers } from "./PlacesList";
import { OwnerThreadRow, useRecentDays } from "./RecentThreads";
import { sectionLabel } from "./Sidebar.tsx-parts/helpers";
import type { SidebarPinnedRows } from "./Sidebar.tsx-parts/SidebarTightRow";
import { crossBotPinnedThreads, type AttentionThread } from "./SidebarBotActivity";
import { SidebarPlaces } from "./SidebarPlaces";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { SidebarProfileMenu } from "./SidebarProfileMenu";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import { threadOwnerNames, threadRecency, useRelativeNow } from "./SidebarThreadRow";

/** The sidebar's own fold state, the one its sections use. */
type Fold = Parameters<typeof SidebarPinnedRows>[0]["fold"];

export function PlacesSidebar(props: Parameters<typeof PlacesColumn>[0]) {
  const viewer = useStoreSelector(state => viewerActorId(state.config));
  return <PlacesOrganizer key={viewer} viewer={viewer}><PlacesColumn {...props} /></PlacesOrganizer>;
}

function PlacesColumn({ rail, onCollapse, onCompose, pinnedBots, renderBot, fold }: {
  /** the collapsed sidebar: the places as icons */
  rail: boolean;
  /** Collapse sidebar, where the window has room for the column (null in the drawer and the automatic rail) */
  onCollapse: (() => void) | null;
  onCompose: () => void;
  pinnedBots: Bot[];
  renderBot: (bot: Bot) => ReactNode;
  fold: Fold;
}) {
  const { library, setLibrary } = useOrganizer();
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
  const nav = <PlacesNav rail={rail} library={library} toggleLibrary={library ? back : () => showLibrary()} startNew={startNew} />;
  if (rail) {
    return <>
      <div data-sidebar-head className="window-drag h-12 shrink-0" />
      <div data-places-rail="" className="min-h-0 flex-1 overflow-y-auto">
        {nav}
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
    <PlacesTitleBar onCollapse={onCollapse} />
    <div ref={column} data-virtual-root="" className="overscroll-y-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3">
      {nav}
      {library ? <LibraryHeader onBack={back} /> : <>
        <PlacesPinned bots={pinnedBots} renderBot={renderBot} fold={fold} />
        <PlacesSections renderThread={entry => <SectionThread entry={entry} />} />
      </>}
      <ConversationHistory library={library} showAll={() => showLibrary(true)} />
    </div>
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

function LibraryHeader({ onBack }: { onBack: () => void }) {
  const { shortcuts } = useOrganizer();
  const handlers = usePlaceHandlers();
  const bot = useStoreSelector((state) => state.bots.find((bot) => bot.id === state.selectedId && !bot.hidden));
  const botId = bot?.id;
  const openFiles = () => {
    if (!botId) return;
    handlers.dispatch({ type: "toggleSettings", open: true, botId });
    handlers.dispatch({ type: "pickBotPanelTab", botId, tab: "library" });
  };
  return <div className="mt-4">
    <SidebarPlaces divider={false} places={[
      { key: "back", label: t("sidebar.places.back"), icon: ArrowLeft, onSelect: onBack },
      ...(botId ? [{ key: "files", label: t("sidebar.places.files", { name: bot.name.trim() || bot.title.trim() || t("botWizard.unnamed") }), icon: Files, onSelect: openFiles }] : []),
      { key: "pages", label: t(PLACES.pages.label), icon: PLACES.pages.icon, onSelect: () => openPlace(PLACES.pages, handlers, PLACE_CONTEXT) },
    ]} />
    {shortcuts.filter(item => item.key.startsWith("file:")).map(item => <PlaceItem key={item.key} item={item} />)}
  </div>;
}

/** A conversation New opened that nothing was ever written in: New comes back
 * to it instead of leaving one behind at each click, and the lists skip it. */
const isBlank = (task: AttentionThread["task"] | NonNullable<Bot["tasks"]>[number]) => task.updatedAt === task.createdAt && task.archivedAt === undefined && !task.busy && !task.unread
  && !task.pinned && !task.projectId && !task.openedBy && !task.confidential && threadTitleForDisplay(task.title) === t("task.newShort");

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
    else if (showThreads) {
      const blank = bot.tasks?.find(isBlank);
      if (!blank) dispatch({ type: "newTask", botId: bot.id });
      else if (blank.threadId === bot.threadId) dispatch({ type: "select", id: bot.id });
      else dispatch({ type: "switchTask", botId: bot.id, threadId: blank.threadId });
    }
    else startNewTopic(dispatch, bot);
  };
}

/** Pinned: the bots, the pages, the threads, under one heading that folds. */
function PlacesPinned({ bots, renderBot, fold }: { bots: Bot[]; renderBot: (bot: Bot) => ReactNode; fold: Fold }) {
  const { shortcuts, assigned } = useOrganizer();
  const allBots = useStoreSelector((current) => current.bots);
  const groups = useStoreSelector((current) => current.groups);
  const queued = useStoreSelector((current) => current.pendingQueued);
  const now = useRelativeNow();
  const threads = crossBotPinnedThreads(allBots, groups, queued).filter(entry => !assigned(conversationKey(entry)));
  const pages = shortcuts.filter(item => item.pinned && !assigned(item.key));
  const count = bots.length + pages.length + threads.length;
  if (count === 0) return null;
  const name = sectionLabel(PINNED_SECTION_ID);
  const collapsed = fold.sectionCollapsed(PINNED_SECTION_ID);
  return (
    <section data-places-pinned="" aria-label={name} className="mt-4 flex flex-col gap-0.5">
      <SidebarSectionHeader tight name={name} count={count} collapsed={collapsed} reorderable={false} dragging={false}
        onToggle={fold.layoutInteractive ? () => fold.toggleSection(PINNED_SECTION_ID) : undefined} />
      {!collapsed && (
        <div role="group" aria-label={name} className="flex flex-col gap-0.5">
          {bots.map((bot) => <div key={bot.id}>{renderBot(bot)}</div>)}
          {pages.map(item => <PlaceItem key={item.key} item={item} />)}
          {threads.map((entry) => <ConversationRow key={`${entry.kind}:${entry.task.threadId}`} entry={entry} bots={allBots} groups={groups} now={now} />)}
        </div>
      )}
    </section>
  );
}

/** A conversation: its recents row, a bot's or a room's or a colleague's, with its own list's actions. */
function SectionThread({ entry }: { entry: AttentionThread }) {
  const bots = useStoreSelector(state => state.bots);
  const groups = useStoreSelector(state => state.groups);
  return <ConversationRow entry={entry} bots={bots} groups={groups} now={useRelativeNow()} />;
}

function ConversationRow({ entry, bots, groups, now }: { entry: AttentionThread; bots: Bot[]; groups: Group[]; now: number }) {
  const current = useStoreSelector((state) => {
    if (state.activeView !== "chat") return false;
    if (entry.kind === "bot") return state.selectedId === entry.botId && state.bots.find((bot) => bot.id === entry.botId)?.threadId === entry.task.threadId;
    return state.selectedId === entry.groupId && state.groups.find((group) => group.id === entry.groupId)?.threadId === entry.task.threadId;
  });
  return <PlaceItem id={conversationKey(entry)}><OwnerThreadRow bubble entry={entry} bots={bots} groups={groups} current={current} now={now} /></PlaceItem>;
}

const DAY = 86_400_000;
const ranges = ["latest", "day", "week", "all"] as const;
type Range = typeof ranges[number];

/** "Recents" folded or open, kept on this computer. */
const recentsFold = localChoice("sagax.placesRecents.v1", ["open", "folded"] as const, "open");
/** How many the column lists before "Show all" opens the library. */
const LATEST = 30;

function ConversationHistory({ library, titled = false, showAll }: { library: boolean; /** the window around the list already shows its name (#10521) */ titled?: boolean; showAll: () => void }) {
  const bots = useStoreSelector((state) => state.bots);
  const groups = useStoreSelector((state) => state.groups);
  // #10229: before the store is hydrated an empty list is not yet an answer;
  // the column says it is loading instead of "no conversations yet".
  const hydrated = useStoreSelector((state) => state.hydrated === true);
  const now = useRelativeNow();
  const [range, setRange] = useState<Range>("latest");
  const folded = recentsFold.use() === "folded" && !library;
  const names = threadOwnerNames.use() === "on";
  const labels = { latest: t("sidebar.recents.title"), day: t("sidebar.places.day"), week: t("sidebar.places.week"), all: t("sidebar.places.all") };
  const { assigned, move } = useOrganizer();
  const entries = useRecentDays().flatMap((day) => day.entries).filter(entry => library
    || !assigned(conversationKey(entry)) && !isBlank(entry.task));
  const title = library ? t("sidebar.places.conversations") : labels[range];
  const cutoff = now - (range === "week" ? 7 : 1) * DAY;
  const matches = library || range === "all" || range === "latest" ? entries
    : entries.filter((entry) => threadRecency(entry.task) >= cutoff);
  const full = library || range === "all";
  const visible = folded ? [] : full ? matches : matches.slice(0, LATEST);

  return <section data-recent-threads="" aria-label={title} className="group/recents mt-[18px] flex flex-col gap-0.5"
    onDragOver={event => { if (!library && event.dataTransfer.types.includes("application/x-sagax-place")) event.preventDefault(); }}
    onDrop={event => {
      if (library) return;
      const id = event.dataTransfer.getData("application/x-sagax-place");
      if (id && assigned(id)) { event.preventDefault(); move(id, ""); }
    }}>
    {!titled && <div className="flex h-8 items-center justify-between pl-2.5 pr-1 text-[13px] text-sidebar-ink-secondary">
      <h3 className="min-w-0 font-normal">{library ? title
        : <button type="button" data-recents-fold="" aria-expanded={!folded} onClick={() => recentsFold.set(folded ? "open" : "folded")}
          className="flex max-w-full items-center gap-1.5 rounded-md outline-none hover:text-sidebar-ink focus-visible:ring-2 focus-visible:ring-focus">
          <span className="truncate">{title}</span>
          <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" className={cn("shrink-0 transition-transform duration-fast", folded && "-rotate-90")} />
        </button>}</h3>
      {!library && <span data-recents-filter="" className="opacity-0 transition-opacity duration-fast focus-within:opacity-100 group-hover/recents:opacity-100 has-[[aria-expanded=true]]:opacity-100 touch:opacity-100">
        <SidebarPopoverMenu restoreOnSelect ariaLabel={t("sidebar.places.filter")} placement="below-start"
          items={[
            ...ranges.map((key) => ({ key, label: key === "latest" ? t("sidebar.places.latest") : labels[key], active: range === key, onSelect: () => setRange(key) })),
            { key: "owner-names", label: t("sidebar.places.ownerNames"), active: names, separatorBefore: true, onSelect: () => threadOwnerNames.set(names ? "off" : "on") },
          ]}
          renderTrigger={() => <span className="flex size-7 items-center justify-center rounded-md hover:bg-sidebar-hover hover:text-sidebar-ink"><ListFilter size={16} strokeWidth={1.6} /></span>} />
      </span>}
    </div>}
    {visible.map((entry, index) => {
      const key = `${entry.kind === "bot" ? entry.botId : entry.groupId}:${entry.task.threadId}`;
      return <VirtualRow key={key} rowKey={`places:${key}`} eager={index < 24} estimate={32}>
        <ConversationRow entry={entry} bots={bots} groups={groups} now={now} />
      </VirtualRow>;
    })}
    {!folded && !visible.length && !hydrated && <p data-places-loading="" className="px-2.5 py-1.5 text-[13px] text-sidebar-ink-secondary">{t("botPanel.loading")}</p>}
    {!folded && !visible.length && hydrated && <p className="px-2.5 py-1.5 text-[13px] text-sidebar-ink-secondary">{entries.length ? t("sidebar.places.emptyPeriod") : t("sidebar.places.empty")}</p>}
    {!folded && matches.length > visible.length && <button type="button" data-show-library="" onClick={showAll}
      className="flex h-8 w-full items-center rounded-lg px-2.5 text-left text-[14px] text-sidebar-ink-secondary outline-none hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:ring-2 focus-visible:ring-focus">
      {t("sidebar.places.showAll")}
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
    }} className="flex items-center gap-1">
      <SidebarProfileMenu avatarOnly withName line places={[...(places ?? []), {
        key: "previous-layout", label: t("sidebar.places.previous"), icon: <ArrowLeft size={16} />,
        onSelect: () => interfaceLayoutChoice.set("sagax"),
      }]} />
      <SidebarUpdatePill layout="compact" />
      <SidebarInboxBell />
      <SidebarRoutinesBadge />
    </div>
  );
}
