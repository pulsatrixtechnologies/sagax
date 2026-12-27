// The Claude layout's library (interface layout `toolPages`, #10941): the
// head and the four tabs PublishedPagesPage wears there. Pages are that
// screen's own cards; Recents, Conversations and Scheduled list what the app
// already holds, each row opening it where it opens everywhere else.
import { CalendarClock, ChevronDown, FileText, LayoutGrid, List, MessagesSquare, Search, type LucideIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { localChoice } from "@/lib/local-choice";
import { plainPreviewText } from "@/lib/plain-preview";
import { scheduleLabelCompact } from "@/lib/schedule-label";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import type { LocaleKey } from "@/locales";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { useCreation } from "./PlacesCreation";
import { useRecentDays, OwnerThreadRow } from "./RecentThreads";
import { attentionOwnerName, conversationJump } from "./SidebarBotActivity";
import { SidebarPopoverMenu } from "./SidebarPopoverMenu";
import { threadRecency, useRelativeNow } from "./SidebarThreadRow";
import { VirtualRow } from "./VirtualRow";

const TABS = ["recents", "pages", "chats", "scheduled"] as const;
export type LibraryTab = (typeof TABS)[number];
const TAB_LABELS: Record<LibraryTab, LocaleKey> = {
  recents: "library.tab.recents", pages: "palette.typed.pages", chats: "sidebar.places.conversations", scheduled: "sidebar.places.scheduled",
};
/** The tab and the drawing last chosen, kept on this computer. */
export const libraryTab = localChoice<LibraryTab>("sagax.libraryTab.v1", TABS, "pages");
export const libraryLook = localChoice("sagax.libraryLook.v1", ["grid", "list"] as const, "grid");

const day = (at: number) => new Date(at).toLocaleDateString(activeLocale(), { month: "short", day: "numeric" });
export const libraryMatch = (query: string, ...texts: (string | undefined)[]) => !query.trim() || texts.some((text) => text?.toLowerCase().includes(query.trim().toLowerCase()));

export function LibraryHead({ query, onQuery, dragProps }: { query: string; onQuery: (next: string) => void; dragProps: object }) {
  const tab = libraryTab.use();
  const look = libraryLook.use();
  const creation = useCreation("[data-library-new] button");
  return (
    <header {...dragProps} data-library-head="" data-page-column="" className="shrink-0">
      <div className="flex items-center justify-between gap-4">
        <h1 data-page-serif="" className="shrink-0">{t("botPanel.tab.library")}</h1>
        <label data-page-search="" className="window-no-drag flex h-7 w-[240px] min-w-0 shrink items-center gap-2 px-2.5">
          <Search size={15} strokeWidth={1.7} aria-hidden="true" className="shrink-0" />
          <input type="search" data-library-search="" value={query} onChange={(event) => onQuery(event.target.value)} placeholder={t("sidebar.search")} aria-label={t("sidebar.search")}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-secondary" />
        </label>
      </div>
      <div className="window-no-drag mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div role="tablist" aria-label={t("botPanel.tab.library")} data-native-scrollbar="" className="flex min-w-0 gap-[26px] overflow-x-auto">
          {TABS.map((each) => (
            <button key={each} type="button" role="tab" aria-selected={tab === each} data-library-tab={each} tabIndex={tab === each ? 0 : -1} onClick={() => libraryTab.set(each)}
              onKeyDown={(event) => {
                const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                if (!step) return;
                event.preventDefault();
                const next = TABS[(TABS.indexOf(each) + step + TABS.length) % TABS.length]!;
                libraryTab.set(next);
                event.currentTarget.parentElement!.querySelector<HTMLElement>(`[data-library-tab="${next}"]`)?.focus();
              }}
              className="relative h-8 shrink-0 rounded-md outline-none after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-transparent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus aria-selected:after:bg-ink">
              {t(TAB_LABELS[each])}
            </button>
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {tab === "pages" && <span role="group" aria-label={t("library.view")} className="flex h-7 items-center rounded-lg bg-ink/[0.06]">
            {([["grid", LayoutGrid], ["list", List]] as const).map(([id, Icon]) => (
              <button key={id} type="button" data-library-view={id} aria-pressed={look === id} aria-label={t(`library.view.${id}`)} title={t(`library.view.${id}`)} onClick={() => libraryLook.set(id)}
                className={cn("flex size-7 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-focus", look === id && "bg-ink/20")}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /></button>
            ))}
          </span>}
          {creation.choices.length > 0 && <span data-library-new="" className="flex">
            <SidebarPopoverMenu placement="below-start" restoreOnSelect ariaLabel={t("sidebar.new")}
              items={creation.choices.map((choice) => ({ key: "create-" + choice.key, label: choice.label, icon: <choice.icon size={16} />, onSelect: choice.onSelect }))}
              renderTrigger={() => <span data-page-main-button="" className="flex h-7 items-center gap-1.5 px-2.5">{t("sidebar.new")}<ChevronDown size={14} strokeWidth={1.7} aria-hidden="true" /></span>} />
          </span>}
        </div>
      </div>
      {creation.dialog}
    </header>
  );
}

/** What the person can start, as tiles: the library's own creation choices
 * (their order and what they hid follow Customize). */
export function LibraryMakeNew() {
  const creation = useCreation("[data-library-make-kind=project]");
  if (!creation.choices.length) return null;
  return (
    <section aria-label={t("library.makeNew")} data-library-make="">
      <h2 className="text-[13px] font-normal text-ink-secondary">{t("library.makeNew")}</h2>
      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,119px)]">
        {creation.choices.map((choice) => (
          <button key={choice.key} type="button" data-library-make-kind={choice.key} onClick={choice.onSelect} className="group/make min-w-0 text-left outline-none">
            <span className="flex h-[84px] items-center justify-center rounded-xl transition-[filter] group-hover/make:brightness-110 group-focus-visible/make:ring-2 group-focus-visible/make:ring-focus"><choice.icon size={34} strokeWidth={1.5} aria-hidden="true" /></span>
            <span className="mt-2 block truncate px-0.5 text-[14px]">{choice.label}</span>
          </button>
        ))}
      </div>
      {creation.dialog}
    </section>
  );
}

function LibraryRow({ icon: Icon, title, detail, date, onOpen, ...rest }: { icon: LucideIcon; title: string; detail?: ReactNode; date?: string; onOpen: () => void } & { [key: `data-${string}`]: string }) {
  return (
    <button {...rest} type="button" data-library-row="" onClick={onOpen}
      className="flex h-11 w-full min-w-0 items-center gap-3 rounded-lg px-2.5 text-left text-[14px] outline-none hover:bg-ink/[0.06] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus">
      <Icon size={17} strokeWidth={1.6} aria-hidden="true" className="shrink-0 text-ink-secondary" />
      <span className="min-w-0 truncate">{title}</span>
      {detail && <span className="min-w-0 shrink-[2] truncate text-ink-secondary">{detail}</span>}
      {date && <span className="ml-auto shrink-0 text-ink-secondary">{date}</span>}
    </button>
  );
}

const Nothing = () => <p data-library-empty="" className="px-2.5 py-6 text-[14px] text-ink-secondary">{t("library.empty")}</p>;

export function LibraryRecents({ query, pages, onOpenPage }: { query: string; pages: readonly PublishedPageSummary[]; onOpenPage: (page: PublishedPageSummary) => void }) {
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
    if (!libraryMatch(query, title, owner)) return [];
    return [<LibraryRow key={page?.id ?? entry!.task.threadId} icon={page ? FileText : MessagesSquare} title={title} detail={owner} date={at ? day(at) : undefined}
      onOpen={() => (page ? onOpenPage(page) : dispatch(conversationJump(entry, bots)))} />];
  });
  return shown.length ? <div className="-mx-2.5 flex flex-col">{shown}</div> : <Nothing />;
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
  return rows.length ? <div className="-mx-2.5 flex flex-col">{rows.map(({ routine, bot }) => (
    <LibraryRow key={routine.id} icon={CalendarClock} title={routine.name} detail={bot} date={scheduleLabelCompact(routine.schedule)}
      onOpen={() => dispatch({ type: "showRoutines", routineId: routine.id, botId: routine.botId })} />
  ))}</div> : <Nothing />;
}
