// The sidebar's Projects section (D-20261216-053 A): under the pinned tiles,
// one row per project of the person's own bots (its emoji, its name and the
// grey place line), then New project and All projects. Nothing at all while
// the Projects switch is off, nor in the icons rail.
import { useState } from "react";
import { LayoutGrid, Plus } from "lucide-react";

import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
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
const LINK = "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-sidebar-ink-secondary transition-colors hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60";

function SidebarProjectRow({ entry, bot, current, onOpen }: { entry: ProjectEntry; bot: Bot; current: boolean; onOpen: () => void }) {
  const words = useProjectPlaceWords(entry.project, bot);
  return (
    <button type="button" data-sidebar-project-row={entry.project.id} aria-current={current ? "page" : undefined} onClick={onOpen}
      title={`${entry.project.name} · ${entry.bot.name}`} className={cn(ROW, current && "bg-sidebar-hover")}>
      <FolderIcon emoji={entry.project.emoji} size={14} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-semibold leading-[18px]">{entry.project.name}</span>
        <ProjectPlaceLine words={words} tone="sidebar" />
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
      <div className="flex flex-col gap-px">
        {entries.map((entry) => {
          const bot = bots.find((candidate) => candidate.id === entry.bot.id)!;
          const current = activeView === "projects" && projectsFocus?.botId === bot.id && projectsFocus.projectId === entry.project.id;
          return <SidebarProjectRow key={`${bot.id}:${entry.project.id}`} entry={entry} bot={bot} current={current} onOpen={() => open(bot.id, entry.project.id)} />;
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
