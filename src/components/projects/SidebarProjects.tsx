// The sidebar's Projects section (D-20261216-053 A): under the pinned tiles,
// one row per project of the person's own bots (its emoji, its name and the
// grey place line), then New project and All projects. Nothing at all while
// the Projects switch is off, nor in the icons rail.
import { useState } from "react";
import { LayoutGrid, Plus } from "lucide-react";

import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { ProjectTile } from "./ProjectTile";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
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
const LINK = "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-sidebar-ink-secondary transition-colors hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60";

function SidebarProjectRow({ entry, bot, current, onOpen, roster }: { roster: "sagax" | "grok" | null; entry: ProjectEntry; bot: Bot; current: boolean; onOpen: () => void }) {
  const words = useProjectPlaceWords(entry.project, bot);
  return (
    <button type="button" data-sidebar-project-row={entry.project.id} aria-current={current ? "page" : undefined} onClick={onOpen}
      title={`${entry.project.name} · ${entry.bot.name}`} className={roster
        ? cn(ROSTER_ROW, current ? "bg-sidebar-selected" : "hover:bg-sidebar-hover")
        : cn(ROW, current && "bg-sidebar-hover")}>
      {roster ? (
        <span className="flex size-9 shrink-0 items-center justify-center">
          <ProjectTile project={entry.project} size={32} flat={roster === "grok"} />
        </span>
      ) : <FolderIcon emoji={entry.project.emoji} size={14} />}
      <span className="flex min-w-0 flex-1 flex-col">
        {roster ? (
          <span className="flex min-w-0 items-baseline text-[14px] leading-5">
            <span className="truncate font-medium">{entry.project.name}</span>
            <span className="max-w-[45%] shrink-0 truncate whitespace-pre text-sidebar-ink-secondary"> · {entry.bot.name}</span>
          </span>
        ) : <span className="truncate text-[13px] font-semibold leading-[18px]">{entry.project.name}</span>}
        <ProjectPlaceLine words={words} tone="sidebar" className={roster ? "mt-px text-[13px] leading-[18px]" : undefined} />
      </span>
    </button>
  );
}

export function SidebarProjects({ density, onNavigate }: {
  density: string;
  /** the drawer closes once a row opened a page */
  onNavigate?: () => void;
}) {
  const on = useProjectsOn();
  const { id } = useInterfaceLayout();
  const roster = density === "comfortable" && (id === "sagax" || id === "grok") ? id : null;
  const { bots, config, activeView, projectsFocus } = useStoreFields("bots", "config", "activeView", "projectsFocus");
  const dispatch = useStoreDispatch();
  const [creating, setCreating] = useState(false);
  if (!on || density === "icons") return null;
  const entries = projectList(bots, viewerActorId(config));
  const open = (botId?: string, projectId?: string) => {
    dispatch(botId && projectId ? { type: "showProjects", botId, projectId } : { type: "showProjects" });
    onNavigate?.();
  };
  return (
    <section data-sidebar-projects="" aria-label={t("projects.title")} className="mb-1 mt-2">
      <h2 className="flex h-[30px] items-center px-2 pb-1.5 pt-2 text-[13px] font-normal leading-[18px] text-sidebar-ink-secondary">{t("projects.title")}</h2>
      <div className={cn("flex flex-col", roster ? "gap-1" : "gap-px")}>
        {entries.map((entry) => {
          const bot = bots.find((candidate) => candidate.id === entry.bot.id)!;
          const current = activeView === "projects" && projectsFocus?.botId === bot.id && projectsFocus.projectId === entry.project.id;
          return <SidebarProjectRow roster={roster} key={`${bot.id}:${entry.project.id}`} entry={entry} bot={bot} current={current} onOpen={() => open(bot.id, entry.project.id)} />;
        })}
        <button type="button" data-sidebar-projects-new="" onClick={() => setCreating(true)} className={LINK}>
          <Plus size={14} aria-hidden="true" className="shrink-0" />{t("projects.new")}
        </button>
        <button type="button" data-sidebar-projects-all="" aria-current={activeView === "projects" && !projectsFocus ? "page" : undefined} onClick={() => open()} className={LINK}>
          <LayoutGrid size={14} aria-hidden="true" className="shrink-0" />{t("projects.all")}
        </button>
      </div>
      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(botId, projectId) => { setCreating(false); open(botId, projectId); }} />}
    </section>
  );
}
