// The Claude layout's library (interface layout `toolPages`, #10941): the
// head and the four tabs PublishedPagesPage wears there. Pages are that
// screen's own cards; Recents, Conversations and Scheduled list what the app
// already holds, each row opening it where it opens everywhere else.
import { CalendarClock, ChevronDown, FileText, FolderOpen, LayoutGrid, List, MessagesSquare, Plus, Search, type LucideIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { localChoice } from "@/lib/local-choice";
import { useProjectsOn } from "@/lib/project-view";
import { projectList, type ProjectEntry } from "@/lib/projects";
import { viewerActorId } from "@/lib/viewer";
import { plainPreviewText } from "@/lib/plain-preview";
import { scheduleLabelCompact } from "@/lib/schedule-label";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { zoneComponent } from "@/lib/ui-layout/registry";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import type { LocaleKey } from "@/locales";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { useCreation } from "./PlacesCreation";
import { useRecentDays, OwnerThreadRow } from "./RecentThreads";
import { attentionOwnerName, conversationJump } from "./SidebarBotActivity";
import { SidebarPopoverMenu } from "./SidebarPopoverMenu";
import { threadRecency, useRelativeNow } from "./SidebarThreadRow";
import { UiMovable } from "./ui-customize";
import { libraryTab, useLibraryTabs, useLibraryZone, type LibraryTab } from "./library-tabs";
import { VirtualRow } from "./VirtualRow";

export { libraryTab, useLibraryTabs, type LibraryTab };

const TAB_LABELS: Record<LibraryTab, LocaleKey> = {
  recents: "library.tab.recents", pages: "palette.typed.pages", chats: "sidebar.places.conversations", scheduled: "sidebar.places.scheduled",
};
/** The drawing last chosen, kept on this computer. */
export const libraryLook = localChoice("sagax.libraryLook.v1", ["grid", "list"] as const, "grid");

const day = (at: number) => new Date(at).toLocaleDateString(activeLocale(), { month: "short", day: "numeric" });
export const libraryMatch = (query: string, ...texts: (string | undefined)[]) => !query.trim() || texts.some((text) => text?.toLowerCase().includes(query.trim().toLowerCase()));

const TOOLS = ["search", "view", "create"];
const name = (id: string) => t(zoneComponent("library", id)!.labelKey as LocaleKey);

export function LibraryHead({ query, onQuery, dragProps }: { query: string; onQuery: (next: string) => void; dragProps: object }) {
  const { tabs, tab } = useLibraryTabs();
  const look = libraryLook.use();
  const creation = useCreation("[data-library-new] button");
  const drawn: Partial<Record<string, ReactNode>> = {
    search: <label data-page-search="" className="window-no-drag flex h-7 w-full min-w-0 items-center gap-2 px-2.5">
      <Search size={15} strokeWidth={1.7} aria-hidden="true" className="shrink-0" />
      <input type="search" data-library-search="" value={query} onChange={(event) => onQuery(event.target.value)} placeholder={t("sidebar.search")} aria-label={t("sidebar.search")}
        className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-secondary" />
    </label>,
    view: tab === "pages" && <span role="group" aria-label={t("library.view")} data-library-views="" className="window-no-drag flex h-7 items-center rounded-lg bg-ink/[0.06]">
      {([["grid", LayoutGrid], ["list", List]] as const).map(([id, Icon]) => (
        <button key={id} type="button" data-library-view={id} aria-pressed={look === id} aria-label={t(`library.view.${id}`)} title={t(`library.view.${id}`)} onClick={() => libraryLook.set(id)}
          className={cn("flex size-7 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-focus", look === id && "bg-ink/20")}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /></button>
      ))}
    </span>,
    create: creation.choices.length > 0 && <span data-library-new="" className="window-no-drag flex">
      <SidebarPopoverMenu placement="below-start" restoreOnSelect ariaLabel={t("sidebar.new")}
        items={creation.choices.map((choice) => ({ key: "create-" + choice.key, label: choice.label, icon: <choice.icon size={16} />, onSelect: choice.onSelect }))}
        renderTrigger={() => <span data-page-main-button="" className="flex h-7 items-center justify-center gap-1.5 px-2.5"><Plus size={18} strokeWidth={1.7} aria-hidden="true" className="hidden @max-[560px]/library:block" /><span className="@max-[560px]/library:hidden">{t("sidebar.new")}</span><ChevronDown size={14} strokeWidth={1.7} aria-hidden="true" className="@max-[560px]/library:hidden" /></span>} />
    </span>,
  };
  const tools = orderedOf(useLibraryZone(), TOOLS).filter((id) => drawn[id]);
  const tool = (id: string) => <div key={id} data-library-tool={id} className={cn("flex min-w-0 items-center", id === "search" && "w-[240px] @max-[560px]/library:w-auto @max-[560px]/library:flex-1")}><UiMovable zoneId="library" id={id} label={name(id)} list={tools} inertContent>{drawn[id]}</UiMovable></div>;
  return (
    <header {...dragProps} data-library-head="" data-page-column="" className="shrink-0"><div className="@container/library"><div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 @max-[560px]/library:gap-y-2">
      <h1 data-page-serif="" className="min-w-0 truncate">{t("botPanel.tab.library")}</h1>
      <div data-library-first="" className="flex min-w-0 justify-end @max-[560px]/library:order-2 @max-[560px]/library:col-span-2 @max-[560px]/library:justify-start">{tools.slice(0, 1).map(tool)}</div>
      <div role="tablist" aria-label={t("botPanel.tab.library")} data-native-scrollbar="" className="window-no-drag flex min-w-0 gap-[26px] overflow-x-auto @max-[560px]/library:order-3 @max-[560px]/library:col-span-2 @max-[560px]/library:justify-between @max-[560px]/library:gap-3">
        {tabs.map((each) => (
          <UiMovable key={each} zoneId="library" id={each} label={name(each)} list={tabs} inertContent>
            <button type="button" role="tab" aria-selected={tab === each} data-library-tab={each} tabIndex={tab === each ? 0 : -1} onClick={() => libraryTab.set(each)}
              onKeyDown={(event) => {
                const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                if (!step) return;
                event.preventDefault();
                const next = tabs[(tabs.indexOf(each) + step + tabs.length) % tabs.length]!;
                libraryTab.set(next);
                event.currentTarget.closest("[role=tablist]")!.querySelector<HTMLElement>(`[data-library-tab="${next}"]`)?.focus();
              }}
              className="relative h-8 shrink-0 rounded-md outline-none after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-transparent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus aria-selected:after:bg-ink">
              {t(TAB_LABELS[each])}
            </button>
          </UiMovable>
        ))}
      </div>
      <div data-library-rest="" className="flex min-w-0 items-center justify-end gap-3 @max-[560px]/library:order-1 @max-[560px]/library:gap-2">{tools.slice(1).map(tool)}</div>
      {creation.dialog}
    </div></div></header>
  );
}

/** What the person can start, as tiles: the library's own creation choices
 * (their order and what they hid follow Customize). */
export function LibraryMakeNew() {
  const creation = useCreation("[data-library-make-kind=project]");
  const zone = useLibraryZone();
  const hidden = zone.hidden.includes("make");
  if (!creation.choices.length || hidden) return null;
  return (
    <UiMovable zoneId="library" id="make" label={t("library.makeNew")} list={orderedOf(zone, ["syncEntry", "make"])} inertContent className="w-full rounded-2xl!"><section aria-label={t("library.makeNew")} data-library-make="" className="mb-8 w-full">
      <h2 className="text-[13px] font-normal text-ink-secondary">{t("library.makeNew")}</h2>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,119px)]">
        {creation.choices.map((choice) => (
          <button key={choice.key} type="button" data-library-make-kind={choice.key} onClick={choice.onSelect} className="group/make min-w-0 text-left outline-none">
            <span className="flex h-[84px] items-center justify-center rounded-xl transition-[filter] group-hover/make:brightness-110 group-focus-visible/make:ring-2 group-focus-visible/make:ring-focus"><choice.icon size={34} strokeWidth={1.5} aria-hidden="true" /></span>
            <span className="mt-2 block truncate px-0.5 text-[14px]">{choice.label}</span>
          </button>
        ))}
      </div>
      {creation.dialog}
    </section></UiMovable>
  );
}

function LibraryRow({ icon: Icon, title, detail, date, onOpen, ...rest }: { icon: LucideIcon; title: string; detail?: ReactNode; date?: string; onOpen: () => void } & { [key: `data-${string}`]: string }) {
  return (
    <button {...rest} type="button" data-library-row="" onClick={onOpen}
      className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg px-2.5 @max-[560px]/library:py-1.5 text-left text-[14px] outline-none hover:bg-ink/[0.06] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus">
      <Icon size={17} strokeWidth={1.6} aria-hidden="true" className="shrink-0 text-ink-secondary" />
      {/* a phone gives the title its own line: the owner and the day stand under it */}
      <span className="flex min-w-0 flex-1 items-center gap-x-3 @max-[560px]/library:flex-wrap">
        <span className="min-w-0 truncate @max-[560px]/library:w-full">{title}</span>
        {detail && <span className="min-w-0 shrink-[2] truncate text-ink-secondary @max-[560px]/library:text-[13px]">{detail}</span>}
        {date && <span className="ml-auto shrink-0 text-ink-secondary @max-[560px]/library:text-[13px]">{date}</span>}
      </span>
    </button>
  );
}

const Nothing = () => <p data-library-empty="" className="px-2.5 py-6 text-[14px] text-ink-secondary">{t("library.empty")}</p>;

// Search current membership without fetching files for every keystroke.
// Opening the project loads its Creations with the usual thread access checks.
export function useLibraryProjects(query: string) {
  const enabled = useProjectsOn();
  const { bots, config } = useStoreFields("bots", "config");
  const viewer = viewerActorId(config);
  return useMemo(() => {
    const entries = enabled && query.trim()
      ? projectList(bots, viewer).filter(({ project }) => libraryMatch(query, project.name)) : [];
    const folders = new Map<string, Set<string>>();
    for (const { bot, project } of entries) {
      const ids = folders.get(bot.id) ?? new Set<string>();
      ids.add(project.id);
      folders.set(bot.id, ids);
    }
    const threads = new Map<string, Set<string>>();
    for (const bot of bots) {
      const ids = folders.get(bot.id);
      if (!ids) continue;
      threads.set(bot.id, new Set((bot.tasks ?? []).filter(task => task.projectId && ids.has(task.projectId)
        && task.archivedAt === undefined && !task.hidden).map(task => task.threadId)));
    }
    const includes = (page: PublishedPageSummary) => {
      const source = page.artifact ?? page;
      return page.sharedBy === undefined && !!source.threadId && threads.get(source.botId)?.has(source.threadId) === true;
    };
    return { entries, includes };
  }, [bots, viewer, enabled, query]);
}

export function LibraryProjectRows({ entries }: { entries: ProjectEntry[] }) {
  const dispatch = useStoreDispatch();
  return entries.map(({ bot, project }) => <LibraryRow key={JSON.stringify([bot.id, project.id])}
    data-library-project={project.id} icon={FolderOpen} title={project.name} detail={bot.name}
    onOpen={() => dispatch({ type: "showProjects", botId: bot.id, projectId: project.id })} />);
}

export function LibraryRecents({ query, projects, pages, onOpenPage }: { query: string; projects: ReturnType<typeof useLibraryProjects>; pages: readonly PublishedPageSummary[]; onOpenPage: (page: PublishedPageSummary) => void }) {
  const { bots } = useStoreFields("bots");
  const dispatch = useStoreDispatch();
  const days = useRecentDays();
  const rows = useMemo(() => [
    ...pages.map((page) => ({ at: page.updatedAt, page, entry: null })),
    ...days.flatMap((each) => each.entries).map((entry) => ({ at: threadRecency(entry.task), page: null, entry })),
  ].sort((a, b) => b.at - a.at).slice(0, 60), [pages, days]);
  const shown = rows.flatMap(({ at, page, entry }) => {
    const title = page ? page.title || t("pages.untitled") : plainPreviewText(threadTitleForDisplay(entry.task.title)).trim() || t("task.newShort");
    const owner = page ? page.sharedBy ?? bots.find((bot) => bot.id === page.botId)?.name : attentionOwnerName(entry);
    if (!libraryMatch(query, title, owner) && !(page && projects.includes(page))) return [];
    return [<LibraryRow key={page?.id ?? entry!.task.threadId} icon={page ? FileText : MessagesSquare} title={title} detail={owner} date={at ? day(at) : undefined}
      onOpen={() => (page ? onOpenPage(page) : dispatch(conversationJump(entry, bots)))} />];
  });
  return shown.length || projects.entries.length ? <div className="@container/library -mx-2.5 flex flex-col"><LibraryProjectRows entries={projects.entries} />{shown}</div> : <Nothing />;
}

/** The conversations themselves, each with the row and the actions it has in the column. */
export function LibraryConversations({ query }: { query: string }) {
  const { bots, groups } = useStoreFields("bots", "groups");
  const now = useRelativeNow();
  const entries = useRecentDays().flatMap((each) => each.entries).filter((entry) => libraryMatch(query, entry.task.title, attentionOwnerName(entry)));
  if (!entries.length) return <Nothing />;
  return <div data-library-conversations="" className="-mx-2.5 flex flex-col gap-0.5">
    {entries.map((entry, index) => {
      const key = `${entry.kind === "bot" ? entry.botId : entry.groupId}:${entry.task.threadId}`;
      return <VirtualRow key={key} rowKey={`library:${key}`} eager={index < 24} estimate={32}><OwnerThreadRow bubble entry={entry} bots={bots} groups={groups} current={false} now={now} /></VirtualRow>;
    })}
  </div>;
}

export function LibraryScheduled({ query }: { query: string }) {
  const { bots, routines } = useStoreFields("bots", "routines");
  const dispatch = useStoreDispatch();
  const rows = routines.map((routine) => ({ routine, bot: bots.find((bot) => bot.id === routine.botId)?.name }))
    .filter(({ routine, bot }) => libraryMatch(query, routine.name, bot));
  return rows.length ? <div className="@container/library -mx-2.5 flex flex-col">{rows.map(({ routine, bot }) => (
    <LibraryRow key={routine.id} icon={CalendarClock} title={routine.name} detail={bot} date={scheduleLabelCompact(routine.schedule)}
      onOpen={() => dispatch({ type: "showRoutines", routineId: routine.id, botId: routine.botId })} />
  ))}</div> : <Nothing />;
}
