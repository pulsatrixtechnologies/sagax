// The Projects page (D-20261216-054 A, E2 A), a full page of the content
// frame (activeView "projects", store action showProjects): the search and
// the sort on top, then one card per project of the person's own bots, with
// its emoji, name, description, bot, the grey place line, its conversations
// and its last activity. A card opens the project's page (ProjectPage.tsx),
// in place of the list. Built on the Tools pages' pieces (content-page.tsx).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpDown, FolderOpen, Plus, Search } from "lucide-react";

import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import { useChatColumnClass } from "@/lib/chat-bubble-width";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON, CIRCLE_LABEL_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { relativeTime } from "@/lib/memory";
import { projectList, type ProjectEntry } from "@/lib/projects";
import { viewerActorId } from "@/lib/viewer";
import { BotAvatar } from "../Avatar";
import { FolderIcon } from "../BotProjects";
import { PAGE_ACTION_BUTTON, PAGE_PRIMARY_BUTTON, PageBody, PageEmpty, PageHeader, PageSearch, PageTopStrip } from "../content-page";
import { PillTabCount } from "../PillTabs";
import { PRIMARY_PILL } from "../SettingsPrimitives";
import { NewProjectDialog } from "./NewProjectDialog";
import { ProjectHead } from "./ProjectConversationPage";
import { useProjectControls } from "./ProjectCreations";
import { ProjectPage } from "./ProjectPage";
import { ProjectPlaceLine, useProjectPlaceWords } from "./ProjectPlaceLine";
import { ProjectTile } from "./ProjectTile";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-3";

/** "4 conversations · 2 h ago": how much and how recent. `none` words an empty project, still dated by its last change. */
export function projectActivityLine(entry: Pick<ProjectEntry, "conversationCount" | "activity">, now = Date.now(), none?: string): string {
  const count = !entry.conversationCount && none ? none : t(entry.conversationCount === 1 ? "projects.conversations.one" : "projects.conversations.many", { count: entry.conversationCount });
  return entry.activity > 0 ? `${count} · ${relativeTime(entry.activity, now)}` : count;
}

/** The search (name, description or bot) and the sort (recent, or by name). Pure. */
export function filterProjects(entries: readonly ProjectEntry[], query: string, sort: "recent" | "name"): ProjectEntry[] {
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? entries.filter((entry) => [entry.project.name, entry.project.project?.description ?? "", entry.bot.name].some((text) => text.toLowerCase().includes(needle)))
    : [...entries];
  return sort === "name" ? shown.sort((a, b) => a.project.name.localeCompare(b.project.name)) : shown;
}

function ProjectCard({ entry, bot, onOpen }: { entry: ProjectEntry; bot: Bot; onOpen: () => void }) {
  const words = useProjectPlaceWords(entry.project, bot);
  return (
    <button type="button" data-project-card={entry.project.id} onClick={onOpen}
      className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border-[0.5px] border-border bg-card px-4 py-3.5 text-left transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
      <span className="flex min-w-0 items-center gap-2">
        <FolderIcon emoji={entry.project.emoji} size={18} />
        <span className="min-w-0 truncate text-[15px] font-semibold text-ink">{entry.project.name}</span>
      </span>
      {entry.project.project?.description && <span className="line-clamp-2 text-[13px] leading-5 text-ink-secondary">{entry.project.project.description}</span>}
      <span className="truncate text-[12.5px] text-ink-tertiary">{entry.bot.name}</span>
      <ProjectPlaceLine words={words} />
      <span data-project-card-activity="" className="mt-1 text-[12.5px] text-ink-secondary">{projectActivityLine(entry)}</span>
    </button>
  );
}

/** A project in the Grok Bot layout's list: its tile, its name over where it works and what it is, its bot, its activity. */
function ProjectRow({ entry, bot, onOpen }: { entry: ProjectEntry; bot: Bot; onOpen: () => void }) {
  const words = useProjectPlaceWords(entry.project, bot);
  const description = entry.project.project?.description;
  const activity = projectActivityLine(entry, Date.now(), t("projects.conversations.none"));
  return (
    <button type="button" data-project-card={entry.project.id} onClick={onOpen}
      className="flex min-h-[68px] w-full min-w-0 items-center gap-3.5 rounded-[14px] px-3 py-2.5 text-left transition-colors duration-micro ease-out-quint hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 motion-reduce:transition-none">
      <ProjectTile project={entry.project} size={44} flat />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[15px] font-medium leading-[22px] text-ink">{entry.project.name}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px] text-ink-secondary">
          <ProjectPlaceLine words={words} className="shrink-[2] text-[13px] leading-[18px]" />
          {description && <span className="min-w-[4em] flex-1 truncate" title={description}>· {description}</span>}
        </span>
        {/* no room for the columns: the bot and the activity take a line of their own */}
        <span data-project-card-line="" className="flex min-w-0 whitespace-pre text-[12px] leading-4 text-ink-tertiary @min-[640px]/projects:hidden"><span className="min-w-0 truncate" title={entry.bot.name}>{entry.bot.name}</span><span className="shrink-0"> · {activity}</span></span>
      </span>
      <span className="hidden w-[140px] shrink-0 items-center gap-1.5 text-[13px] leading-[18px] text-ink-secondary @min-[640px]/projects:flex"><BotAvatar bot={bot} size={22} motion="none" motionKey={0} animated={false} /><span className="truncate" title={entry.bot.name}>{entry.bot.name}</span></span>
      <span data-project-card-activity="" className="hidden w-[200px] shrink-0 truncate text-right text-[12px] leading-4 text-ink-tertiary @min-[640px]/projects:block">{activity}</span>
    </button>
  );
}

type Sort = "recent" | "name";
/** The title heads the column, the controls stand in the head. */
const LIST_SLOTS = [["title"], ["search", "sort", "new"]];
/** A head control with its word, down to the round icon in a narrow window. */
const HEAD_CONTROL = cn(CIRCLE_LABEL_BUTTON, "@max-[640px]/chathead:w-9 @max-[640px]/chathead:justify-center @max-[640px]/chathead:px-0");

/** The list of projects in the Grok Bot layout (D-20261220-109, #11368): the layout's floating head with round
 * controls, the title once, then one row per project in the message column. */
function ProjectsConversationList({ total, shown, bots, query, onQuery, sort, onSort, onNew, onOpen, dialog }: {
  total: number; shown: ProjectEntry[]; bots: Bot[]; query: string; onQuery: (next: string) => void; sort: Sort; onSort: (next: Sort) => void;
  onNew: () => void; onOpen: (botId: string, projectId: string) => void; dialog: ReactNode;
}) {
  const controls = useProjectControls("projectList", LIST_SLOTS);
  const column = useChatColumnClass();
  const [searching, setSearching] = useState(false);
  const field = searching || query !== "";
  // Escape gives the focus back to the round button that opened the field, once it is drawn again
  const refocus = useRef(false);
  const opener = useCallback((button: HTMLButtonElement | null) => { if (button && refocus.current) { refocus.current = false; button.focus(); } }, []);
  const drawn = controls.render((id, label) => {
    if (id === "title") return <h1 className="m-0 text-[26px] font-medium leading-8 tracking-[-0.015em] text-ink">{label}{total > 0 && <>{" "}<PillTabCount count={total} /></>}</h1>;
    if (id === "new" && !total) return <button type="button" data-projects-new="" onClick={onNew} className={PRIMARY_PILL}>{label}</button>;
    if (id === "new") return <button type="button" data-projects-new="" aria-label={label} title={label} onClick={onNew} className={HEAD_CONTROL}><Plus size={15} aria-hidden="true" /><span className="@max-[640px]/chathead:hidden">{label}</span></button>;
    if (!total) return null;
    if (id === "sort") {
      const by = t(sort === "recent" ? "projects.sort.recent" : "projects.sort.name");
      return <button type="button" data-projects-sort={sort} aria-label={`${label}: ${by}`} title={`${label}: ${by}`} onClick={() => onSort(sort === "recent" ? "name" : "recent")} className={HEAD_CONTROL}><ArrowUpDown size={15} aria-hidden="true" /><span className="@max-[640px]/chathead:hidden">{by}</span></button>;
    }
    if (!field) return <button ref={opener} type="button" data-projects-search-open="" aria-label={label} title={label} onClick={() => setSearching(true)} className={CIRCLE_CLOSE_BUTTON}><Search {...CIRCLE_ICON} aria-hidden="true" /></button>;
    return (
      <span className="flex w-[220px] min-w-0 shrink" onBlur={() => setSearching(false)}
        onKeyDown={(event) => { if (event.key !== "Escape" || event.nativeEvent.isComposing) return; event.preventDefault(); event.stopPropagation(); refocus.current = true; onQuery(""); setSearching(false); }}>
        <PageSearch data-projects-search="" autoFocus={searching} value={query} onChange={onQuery} placeholder={label} label={label} />
      </span>
    );
  });
  const title = drawn.filter((control) => control.key === "title");
  const others = drawn.filter((control) => control.key !== "title");
  return (
    <main data-projects-page="" data-project-look="conversation" className="relative flex h-full min-w-0 flex-1 flex-col bg-app text-ink">
      <PageTopStrip />
      <div {...controls.props} className="content-card-body relative flex min-h-0 flex-1 flex-col">
        <ProjectHead>{total > 0 && others}</ProjectHead>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-4 pb-6 pt-[72px]">
          <div className={cn(column, "@container/projects shrink-0", !total && "my-auto")}>
            {title.length > 0 && <div>{title}</div>}
            {total === 0 ? (
              <>
                <p className="m-0 max-w-[560px] text-[14px] leading-5 text-ink-secondary">{t("projects.empty.body")}</p>
                <div className="pt-1">{others}</div>
              </>
            ) : shown.length === 0 ? (
              <p role="status" className="m-0 py-6 text-[14px] leading-5 text-ink-secondary">{t("projects.noMatch")}</p>
            ) : (
              <ul data-projects-grid="" className="-mx-3 my-0 flex list-none flex-col p-0">
                {shown.map((entry) => (
                  <li key={`${entry.bot.id}:${entry.project.id}`} className="[&:not(:first-child)]:before:mx-3 [&:not(:first-child)]:before:block [&:not(:first-child)]:before:h-px [&:not(:first-child)]:before:bg-hairline/40">
                    <ProjectRow entry={entry} bot={bots.find((candidate) => candidate.id === entry.bot.id)!} onOpen={() => onOpen(entry.bot.id, entry.project.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
      {dialog}
    </main>
  );
}

function ProjectsList() {
  const talk = useInterfaceLayout().projectPages === "conversation";
  const { bots, config } = useStoreFields("bots", "config");
  const dispatch = useStoreDispatch();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"recent" | "name">("recent");
  const [creating, setCreating] = useState(false);
  const entries = useMemo(() => projectList(bots, viewerActorId(config)), [bots, config]);
  const shown = filterProjects(entries, query, sort);
  const open = (botId: string, projectId: string) => dispatch({ type: "showProjects", botId, projectId });
  const newButton = <button type="button" data-projects-new="" onClick={() => setCreating(true)} className={PAGE_PRIMARY_BUTTON}>{t("projects.new")}</button>;
  const dialog = creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(botId, projectId) => { setCreating(false); open(botId, projectId); }} />;
  if (talk) return <ProjectsConversationList total={entries.length} shown={shown} bots={bots} query={query} onQuery={setQuery} sort={sort} onSort={setSort} onNew={() => setCreating(true)} onOpen={open} dialog={dialog} />;
  return (
    <main data-projects-page="" className="relative flex h-full min-w-0 flex-1 flex-col bg-app text-ink">
      <PageTopStrip />
      <PageHeader name="projects" icon={FolderOpen} title={t("projects.title")} count={entries.length || null} subtitle={t("projects.subtitle")} topbar
        actions={newButton}
        primary={entries.length ? (
          <>
            <PageSearch data-projects-search="" value={query} onChange={setQuery} placeholder={t("projects.search")} label={t("projects.search")} />
            <button type="button" data-projects-sort={sort} onClick={() => setSort(sort === "recent" ? "name" : "recent")} className={PAGE_ACTION_BUTTON}>
              <ArrowUpDown size={14} aria-hidden="true" />{t(sort === "recent" ? "projects.sort.recent" : "projects.sort.name")}
            </button>
          </>
        ) : undefined} />
      <PageBody>
        {entries.length === 0 ? (
          <PageEmpty icon={FolderOpen} title={t("projects.empty.title")} action={newButton}>{t("projects.empty.body")}</PageEmpty>
        ) : shown.length === 0 ? (
          <PageEmpty>{t("projects.noMatch")}</PageEmpty>
        ) : (
          <div data-projects-grid="" className={GRID}>
            {shown.map((entry) => {
              const bot = bots.find((candidate) => candidate.id === entry.bot.id)!;
              return <ProjectCard key={`${bot.id}:${entry.project.id}`} entry={entry} bot={bot} onOpen={() => open(bot.id, entry.project.id)} />;
            })}
          </div>
        )}
      </PageBody>
      {dialog}
    </main>
  );
}

/** The main view: a project's page when one is open, else the list. */
export function ProjectsView() {
  const { projectsFocus, bots } = useStoreFields("projectsFocus", "bots");
  // A deleted project takes its page, its row and the focus with it, wherever it was deleted
  // from: the list's first project gets the focus, else New project.
  const open = useRef(projectsFocus);
  useEffect(() => {
    const left = open.current;
    open.current = projectsFocus;
    if (projectsFocus || !left) return;
    if (bots.find((bot) => bot.id === left.botId)?.projects?.some((folder) => folder.id === left.projectId)) return;
    // The phone's drawer closes with it and hands the focus to its own button.
    const focused = document.activeElement;
    if (focused && focused !== document.body && !focused.matches("[data-drawer-button]")) return;
    const list = document.querySelector("[data-projects-page]");
    (list?.querySelector<HTMLElement>("[data-project-card]") ?? list?.querySelector<HTMLElement>("[data-projects-new]"))?.focus();
  }, [projectsFocus]); // eslint-disable-line react-hooks/exhaustive-deps
  return projectsFocus
    ? <ProjectPage key={`${projectsFocus.botId}:${projectsFocus.projectId}`} botId={projectsFocus.botId} projectId={projectsFocus.projectId} />
    : <ProjectsList />;
}
