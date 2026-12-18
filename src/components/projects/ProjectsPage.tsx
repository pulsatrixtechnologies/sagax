// The Projects page (D-20261216-054 A, E2 A), a full page of the content
// frame (activeView "projects", store action showProjects): the search and
// the sort on top, then one card per project of the person's own bots, with
// its emoji, name, description, bot, the grey place line, its conversations
// and its last activity. A card opens the project's page (ProjectPage.tsx),
// in place of the list. Built on the Tools pages' pieces (content-page.tsx).
import { useMemo, useState } from "react";
import { ArrowUpDown, FolderOpen } from "lucide-react";

import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { projectList, type ProjectEntry } from "@/lib/projects";
import { viewerActorId } from "@/lib/viewer";
import { FolderIcon } from "../BotProjects";
import { PAGE_ACTION_BUTTON, PAGE_PRIMARY_BUTTON, PageBody, PageEmpty, PageHeader, PageSearch, PageTopStrip } from "../content-page";
import { NewProjectDialog } from "./NewProjectDialog";
import { ProjectPage } from "./ProjectPage";
import { ProjectPlaceLine, useProjectPlaceWords } from "./ProjectPlaceLine";

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-3";

/** "4 conversations · 2 h ago": how much and how recent. */
export function projectActivityLine(entry: Pick<ProjectEntry, "conversationCount" | "activity">, now = Date.now()): string {
  const count = t(entry.conversationCount === 1 ? "projects.conversations.one" : "projects.conversations.many", { count: entry.conversationCount });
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

function ProjectsList() {
  const { bots, config } = useStoreFields("bots", "config");
  const dispatch = useStoreDispatch();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"recent" | "name">("recent");
  const [creating, setCreating] = useState(false);
  const entries = useMemo(() => projectList(bots, viewerActorId(config)), [bots, config]);
  const shown = filterProjects(entries, query, sort);
  const open = (botId: string, projectId: string) => dispatch({ type: "showProjects", botId, projectId });
  const newButton = <button type="button" data-projects-new="" onClick={() => setCreating(true)} className={PAGE_PRIMARY_BUTTON}>{t("projects.new")}</button>;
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
      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(botId, projectId) => { setCreating(false); open(botId, projectId); }} />}
    </main>
  );
}

/** The main view: a project's page when one is open, else the list. */
export function ProjectsView() {
  const { projectsFocus } = useStoreFields("projectsFocus");
  return projectsFocus ? <ProjectPage key={`${projectsFocus.botId}:${projectsFocus.projectId}`} botId={projectsFocus.botId} projectId={projectsFocus.projectId} /> : <ProjectsList />;
}
