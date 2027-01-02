import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, LayoutGrid, MoreHorizontal, Plus } from "lucide-react";

import { api, type Bot, type Message } from "@/state/store";
import { taskHiddenFromSidebar } from "@/lib/bot-unread";
import { closedActivityLeftover } from "../SidebarBotActivity";
import { lastSpokenLine } from "@/lib/receipts";
import { plainPreviewText } from "@/lib/plain-preview";
import { SidebarSectionHeader } from "../SidebarSectionHeader";
import { StatusDot } from "../StatusDot";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { TIGHT_ACTION, TIGHT_AVATAR, TIGHT_DOT, TIGHT_ROW, tightActionRoom } from "../Sidebar.tsx-parts/SidebarTightRow";
import { NAME_DATE_COLUMN, nameDateRowPad, RowDateAt, useNameDateRows } from "../Sidebar.tsx-parts/RowMarks";
import { useCustomizeMenu } from "../ui-customize/UiCustomizeMenu";
import { useShowThreads } from "@/lib/thread-preferences";
import { ProjectMenuItems, useProjectActions } from "./ProjectActions";
import { ProjectTile } from "./ProjectTile";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { projectPresentation, projectRosterPresentation } from "@/lib/project-presentation";
import { useProjectsOn } from "@/lib/project-view";
import { projectList, type ProjectEntry } from "@/lib/projects";
import { viewerActorId } from "@/lib/viewer";
import { FolderIcon } from "../BotProjects";
import { NewProjectDialog } from "./NewProjectDialog";
import { ProjectPlaceLine, useProjectPlaceWords } from "./ProjectPlaceLine";

// the thread tree's folder rows take the same line (Sidebar.tsx imports both from here)
export { ProjectFolderPlaceLine } from "./ProjectPlaceLine";

const ROW = "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sidebar-ink transition-colors hover:bg-sidebar-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60";
const ROSTER_ROW = "flex h-[54px] w-full min-w-0 items-center gap-2.5 rounded-[12px] px-2 py-2 text-left text-sidebar-ink outline-none transition-colors duration-fast ease-out-quint focus-visible:ring-1 focus-visible:ring-accent/60";
/** A press on the row is a press, never a text selection or the system's callout. */
const PRESS = "select-none [-webkit-touch-callout:none]";
const ROW_ACTION = "pointer-events-none absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-sidebar-ink-secondary opacity-0 hover:bg-sidebar-hover hover:text-sidebar-ink group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-drawer:pointer-events-auto max-drawer:opacity-70 touch:pointer-events-auto touch:opacity-70";

/** The tile takes the bot portrait's place, at its size in every density. */
function rosterSizing(density: string) {
  if (density === "tight") return { row: cn(ROSTER_ROW, TIGHT_ROW), slot: "size-5", tile: TIGHT_AVATAR };
  // A quiet compact bot is 28px plus 6px on either side. Two lines fit inside that height.
  if (density === "compact") return { row: cn(ROSTER_ROW, "h-10 gap-2 rounded-lg py-0 pr-9"), slot: "size-7", tile: 28 };
  return { row: ROSTER_ROW, slot: "size-9", tile: 36 };
}

const LINK = "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-sidebar-ink-secondary transition-colors hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60";

const HEAD_BUTTON = "flex size-6 items-center justify-center rounded-md text-sidebar-ink-secondary outline-none transition-colors duration-fast hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:bg-sidebar-hover focus-visible:text-sidebar-ink focus-visible:ring-1 focus-visible:ring-accent/60";

function projectRow(entry: ProjectEntry, bot: Bot) {
  const tasks = (bot.tasks ?? []).filter(task => task.projectId === entry.project.id && task.archivedAt === undefined && !taskHiddenFromSidebar(task, bot.id));
  const latest = tasks.reduce<(typeof tasks)[number] | undefined>((best, task) =>
    !best || (task.updatedAt ?? task.createdAt) > (best.updatedAt ?? best.createdAt) ? task : best, undefined);
  return { entry, bot, latest, waiting: tasks.some(task => task.activity === "waiting-on-you" && !closedActivityLeftover(task)) };
}

function messageLine(messages?: Message[]) {
  const last = lastSpokenLine(messages);
  return last?.kind === "text" ? plainPreviewText(last.text ?? "").trim() : "";
}

// The messages endpoint takes one thread. Expand large lists in groups
// of at most one collapsed roster, dropping queued rows when they unmount.
const RECENT_PROJECTS = 3;
const pending = new Set<() => void>();
let reading = 0;

function schedulePreview(read: () => Promise<void>) {
  const start = () => {
    pending.delete(start);
    reading++;
    void read().finally(() => {
      reading--;
      pending.values().next().value?.();
    });
  };
  if (reading < RECENT_PROJECTS) start();
  else pending.add(start);
  return () => pending.delete(start);
}

// Only the open thread has its transcript in the store. Read the newest
// page of a different project thread without switching the bot to it.
type Preview = { thread: string; updated: number; line: string };
type PreviewCache = Map<string, Preview>;

function useProjectLine(cache: PreviewCache, projectKey: string, bot: Bot, latest: ReturnType<typeof projectRow>["latest"]) {
  const thread = latest?.threadId;
  const remote = thread !== bot.threadId ? thread : undefined;
  const updated = latest?.updatedAt ?? latest?.createdAt ?? 0;
  const [page, setPage] = useState<Preview | undefined>(() => cache.get(projectKey));
  useEffect(() => {
    if (!remote) {
      if (thread) cache.delete(projectKey);
      return;
    }
    const cached = cache.get(projectKey);
    if (cached?.thread === remote && cached.updated === updated) {
      setPage(cached);
      return;
    }
    const controller = new AbortController();
    const cancel = schedulePreview(() => api<{ messages?: Message[] }>(`/api/threads/${encodeURIComponent(remote)}/messages?limit=10`, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        const preview = { thread: remote, updated, line: messageLine(result.messages) };
        cache.set(projectKey, preview);
        setPage(preview);
      }).catch(() => {
        if (!controller.signal.aborted) setPage(undefined);
      }));
    return () => { cancel(); controller.abort(); };
  }, [cache, projectKey, remote, thread, updated]);
  if (!thread) return "";
  if (thread === bot.threadId) return messageLine(bot.messages);
  return page?.thread === thread && page.updated === updated ? page.line : "";
}

function WaitingDot({ sizeClassName }: { sizeClassName?: string }) {
  return <StatusDot tone="warning" hollow label={t("botTasks.waiting")} className="absolute -bottom-0.5 -left-0.5" sizeClassName={sizeClassName} />;
}

function SidebarProjectRow({ cache, entry, bot, latest, waiting, current, onOpen, onDeleted, roster, density }: ReturnType<typeof projectRow> & {
  cache: PreviewCache;
  roster: ReturnType<typeof projectRosterPresentation>;
  density: string;
  current: boolean;
  onOpen: () => void;
  onDeleted: () => void;
}) {
  const rail = density === "icons";
  const compact = density === "compact";
  const tight = roster && density === "tight";
  const sizing = rosterSizing(density);
  const nameDate = useNameDateRows(Boolean(roster) && !rail && !tight);
  const showThreads = useShowThreads();
  const words = useProjectPlaceWords(entry.project, bot);
  const message = useProjectLine(cache, JSON.stringify([bot.id, entry.project.id]), bot, roster === "conversation" && !rail && !nameDate ? latest : undefined);
  const count = entry.conversationCount === 0 ? t("projects.conversations.none") : t(entry.conversationCount === 1 ? "projects.conversations.one" : "projects.conversations.many", { count: entry.conversationCount });
  const name = `${entry.project.name} · ${entry.bot.name}`;
  const title = tight || nameDate ? [name, message || count, words.title].join(" · ") : `${name} · ${words.title}`;
  const label = tight ? title : name;
  // Auto is every project's default and says nothing about this one: the tooltip keeps it.
  const facts = [count, words.icon === "auto" ? null : words.placeOnly ?? words.label].filter(Boolean).join(" · ");
  // A dated row keeps its second line for what happens now, as a bot's does.
  const second = nameDate ? waiting ? t("sidebar.preview.waiting") : null : message || facts;
  const button = useRef<HTMLButtonElement>(null);
  const focusRow = () => button.current?.focus();
  const actions = useProjectActions(bot.id, entry.project, onDeleted, () => button.current);
  const [point, setPoint] = useState<{ left: number; top: number } | null>(null);
  const close = () => setPoint(null);
  const menu = useCustomizeMenu(point && { ...point, target: { zoneId: "sidebar", id: "projects" } }, close, {
    label: t("sidebar.bot.actions", { name: entry.project.name }),
    opener: button.current ?? undefined,
    tabReturns: true,
    actions: <ProjectMenuItems actions={actions} close={() => { close(); focusRow(); }} place />,
  });
  return (
    <div className={cn("group relative", rail && "mx-auto", tight && TIGHT_ACTION)}>
      <button ref={button} type="button" data-sidebar-project-row={entry.project.id} data-long-press-menu="" aria-current={current ? "page" : undefined}
        // A bot's row hands the focus to the composer and shows its date again. A project's
        // page takes no focus: a pressed row lets go of it, a keyboard press keeps its place.
        onClick={(event) => { onOpen(); if (event.detail > 0) event.currentTarget.blur(); }}
        onContextMenu={(event) => { event.preventDefault(); setPoint({ left: event.clientX, top: event.clientY }); }}
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          setPoint({ left: rect.left + rect.width / 2, top: rect.top + rect.height / 2 });
        }}
        aria-label={rail || tight ? waiting ? `${label} · ${t("botTasks.waiting")}` : label : undefined}
        title={title} className={cn(PRESS, roster
          ? cn(sizing.row, rail ? "w-[54px] justify-center p-[9px]"
            : tight ? tightActionRoom(false)
            : nameDate ? nameDateRowPad(showThreads)
            : "group-hover:pr-9 group-focus-within:pr-9 max-drawer:pr-9 touch:pr-9",
            current ? "bg-sidebar-selected [--avatar-wash:var(--color-sidebar-selected)]" : "hover:bg-sidebar-hover hover:[--avatar-wash:var(--color-sidebar-hover)]")
          : cn(ROW, current && "bg-sidebar-hover"))}>
        {roster ? (
          <span className={cn("relative flex shrink-0 items-center justify-center", sizing.slot)}>
            <ProjectTile project={entry.project} size={sizing.tile} flat={roster === "conversation"} />
            {waiting && <WaitingDot sizeClassName={rail ? "size-3" : tight ? TIGHT_DOT : "size-2.5"} />}
          </span>
        ) : <FolderIcon emoji={entry.project.emoji} size={14} />}
        {!rail && <span className={cn("flex min-w-0 flex-1 flex-col", nameDate && NAME_DATE_COLUMN, nameDate && !compact && !latest && "mr-6")}>
          {roster ? (
            <span className={cn("flex min-w-0 items-center text-[14px]", compact ? "leading-4" : "leading-5")}>
              {/* Reserve the date first. Only the bot shrinks until the project fills the remaining width. */}
              <span className={nameDate ? "flex min-w-0 flex-1" : "contents"}>
                <span className={cn("truncate font-medium", nameDate && "max-w-full shrink-0")}>{entry.project.name}</span>
                <span className={cn("truncate whitespace-pre text-sidebar-ink-secondary", !nameDate && "max-w-[45%] shrink-0")}> · {entry.bot.name}</span>
              </span>
              {nameDate && <RowDateAt at={latest && (latest.updatedAt ?? latest.createdAt)} hasActions showThreads={showThreads} />}
            </span>
          ) : <span className="truncate text-[13px] font-semibold leading-[18px]">{entry.project.name}</span>}
          {tight ? null : roster ? second && (
            <span data-project-place-line="" title={words.title} className={cn("truncate text-[13px] text-sidebar-ink-secondary", compact ? "leading-4" : "mt-px leading-[18px]")}>
              {second}
            </span>
          ) : <ProjectPlaceLine words={words} tone="sidebar" />}
        </span>}
      </button>
      {roster && !rail && (
        <button type="button" data-sidebar-project-menu="" aria-label={t("sidebar.bot.actions", { name: entry.project.name })} title={t("sidebar.bot.actions", { name: entry.project.name })}
          aria-haspopup="menu" aria-expanded={point !== null} className={ROW_ACTION}
          onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setPoint({ left: rect.left, top: rect.bottom }); }}>
          <MoreHorizontal size={15} aria-hidden="true" />
        </button>
      )}
      {menu}
      {actions.dialogs}
    </div>
  );
}

/** The section's id in the column's list of folded sections, the id Customize already gives it. */
const SECTION_ID = "projects";

export function SidebarProjects({ density, fold, onNavigate }: {
  density: string;
  /** the column's one fold state: remembered, as every other section's */
  fold: { layoutInteractive: boolean; sectionCollapsed: (id: string) => boolean; toggleSection: (id: string) => void };
  /** the drawer closes once a row opened a page */
  onNavigate?: () => void;
}) {
  const on = useProjectsOn();
  const { id } = useInterfaceLayout();
  const rail = density === "icons";
  const roster = projectRosterPresentation(id, projectPresentation.use(), density);
  const sizing = rosterSizing(density);
  const { bots, config, activeView, projectsFocus } = useStoreFields("bots", "config", "activeView", "projectsFocus");
  const dispatch = useStoreDispatch();
  const [creating, setCreating] = useState(false);
  const folded = fold.sectionCollapsed(SECTION_ID);
  const [more, setMore] = useState(false);
  const viewer = viewerActorId(config);
  // Keep one successful read per project across folds, never across viewers.
  const cache = useMemo<PreviewCache>(() => new Map(), [viewer, on]);
  const section = useRef<HTMLElement>(null);
  const [deletedIndex, setDeletedIndex] = useState<number | null>(null);
  // Wait for the updated roster to commit. The next row now occupies the
  // deleted slot, unless the last row went away.
  useEffect(() => {
    if (deletedIndex === null) return;
    const list = section.current;
    if (!list) return;
    const buttons = list.querySelectorAll<HTMLButtonElement>("[data-sidebar-project-row]");
    // The empty icon rail normally has no Projects section. Keep its
    // New project control mounted while it holds focus after deletion.
    if (!rail || buttons.length) setDeletedIndex(null);
    const target = buttons[Math.min(deletedIndex, buttons.length - 1)] ?? list.querySelector<HTMLButtonElement>("[data-sidebar-projects-new]");
    target?.focus();
  }, [deletedIndex, rail]);
  if (!on || (rail && !roster)) return null;
  const entries = projectList(bots, viewer);
  const open = (botId?: string, projectId?: string) => {
    dispatch(botId && projectId ? { type: "showProjects", botId, projectId } : { type: "showProjects" });
    onNavigate?.();
  };
  const rows = entries.map(entry => projectRow(entry, bots.find(candidate => candidate.id === entry.bot.id)!));
  const shown = roster && (rail || !more) ? rows.slice(0, RECENT_PROJECTS) : rows;
  const waiting = rows.filter(row => row.waiting).length;
  const hiddenWaiting = rows.slice(shown.length).some(row => row.waiting);
  const all = (
    <button type="button" data-sidebar-projects-all="" title={t("projects.all")} aria-label={rail && hiddenWaiting ? `${t("projects.all")} · ${t("botTasks.waiting")}` : t("projects.all")}
      aria-current={activeView === "projects" && !projectsFocus ? "page" : undefined} onClick={() => open()}
      className={roster ? cn(HEAD_BUTTON, rail && "relative h-7 w-[54px]") : LINK}>
      <LayoutGrid size={roster && !rail ? 13 : 14} aria-hidden="true" />
      {!roster && t("projects.all")}
      {rail && hiddenWaiting && <WaitingDot />}
    </button>
  );
  const add = (
    <button type="button" data-sidebar-projects-new="" title={t("projects.new")} aria-label={t("projects.new")}
      onBlur={rail ? () => setDeletedIndex(null) : undefined} onClick={() => setCreating(true)} className={roster ? HEAD_BUTTON : LINK}>
      <Plus size={roster ? 15 : 14} aria-hidden="true" />{!roster && t("projects.new")}
    </button>
  );
  if (rail && !rows.length && deletedIndex === null && !creating) return null;
  return (
    <section ref={section} data-sidebar-projects="" aria-label={t("projects.title")} className={rail ? "flex flex-col items-center gap-1 py-1" : roster ? "flex flex-col pb-1 pt-2.5" : "mb-1 mt-2"}>
      {!rail && (roster ? (
        // The two controls belong to the heading: they show with its chevron, on the
        // heading only, and the heading stays lit while the pointer is on them.
        <div className="group/projects relative [&:hover_[data-section-count]]:opacity-0 [&:hover_[data-section-chevron]]:opacity-100 [&:hover_[data-sidebar-section-header]]:bg-sidebar-hover [&:hover_[data-sidebar-section-header]]:text-sidebar-ink">
          <SidebarSectionHeader tight={density === "tight"} name={t("projects.title")} count={rows.length} collapsed={folded}
            attentionText={folded && waiting ? t(waiting === 1 ? "routinesOverview.trend.waitingOne" : "routinesOverview.trend.waiting", { count: waiting }) : undefined}
            attention={folded && waiting ? { waiting, unread: 0, working: 0 } : undefined}
            onToggle={fold.layoutInteractive ? () => { fold.toggleSection(SECTION_ID); setMore(false); } : undefined} reorderable={false} dragging={false} />
          <span data-sidebar-projects-actions="" className={cn("absolute flex items-center gap-0.5 opacity-0 transition-opacity duration-fast group-focus-within/projects:opacity-100 group-hover/projects:opacity-100 touch:opacity-100", density === "tight" ? "top-0" : "top-[3px]", folded && waiting ? "right-14" : "right-7")}>
            {all}{add}
          </span>
        </div>
      ) : <h2 className="flex h-[30px] items-center px-2 pb-1.5 pt-2 text-[13px] font-normal leading-[18px] text-sidebar-ink-secondary">{t("projects.title")}</h2>)}
      {(!roster || rail || !folded) && (
        <div className={cn("flex flex-col", roster ? density === "tight" ? "gap-0.5" : "gap-1" : "gap-px")}>
          {shown.map((row, index) => {
            const { bot, entry } = row;
            const current = activeView === "projects" && projectsFocus?.botId === bot.id && projectsFocus.projectId === entry.project.id;
            return <SidebarProjectRow key={JSON.stringify([viewer, bot.id, entry.project.id])} cache={cache} {...row} roster={roster} density={density} current={current} onOpen={() => open(bot.id, entry.project.id)} onDeleted={() => current ? open() : setDeletedIndex(index)} />;
          })}
          {!roster && <>{add}{all}</>}
          {roster && rows.length > RECENT_PROJECTS && (rail ? all : (
            <button type="button" data-sidebar-projects-more="" aria-expanded={more} onClick={() => setMore(!more)} className={cn(LINK, "h-7", density === "comfortable" && "gap-2.5")}>
              <span className={cn("relative flex shrink-0 items-center justify-center", sizing.slot, "h-4")}><ChevronDown className={more ? "rotate-180" : undefined} size={14} aria-hidden="true" />{hiddenWaiting && <WaitingDot />}</span>
              {more ? t("fold.showLess") : t("sidebar.notices.remaining", { count: rows.length - shown.length })}
            </button>
          ))}
          {roster && !rows.length && (rail ? add :
            <button type="button" className={cn(sizing.row, "text-[14px] text-sidebar-ink-secondary hover:bg-sidebar-hover")} onClick={() => setCreating(true)}>
              <span className={cn("flex items-center justify-center", sizing.slot)}><Plus size={20} aria-hidden="true" /></span>{t("projects.new")}
            </button>
          )}
        </div>
      )}
      {rail && <span aria-hidden="true" className="my-1 h-px w-7 bg-sidebar-ink/15" />}
      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(botId, projectId) => { setCreating(false); open(botId, projectId); }} />}
    </section>
  );
}
