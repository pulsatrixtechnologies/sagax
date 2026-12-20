// A project's conversation in the chat header (D-20261216-057 A, E6 A):
// "Nimbus ›" before the conversation's title. A click goes back to the
// project's page; the tooltip says where the project lives. Any other
// conversation, or Projects off, keeps the header it has today.
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import type { Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import { threadProject, useProjectsOn } from "@/lib/project-view";
import type { ProjectFolder } from "@/lib/projects";
import { FolderIcon } from "../BotProjects";
import { useProjectPlaceWords } from "./ProjectPlaceLine";

function Crumb({ bot, project }: { bot: Bot; project: ProjectFolder }) {
  const dispatch = useStoreDispatch();
  const words = useProjectPlaceWords(project, bot);
  const title = bot.tasks?.find((task) => task.threadId === bot.threadId)?.title?.trim() || t("projects.conversation.untitled");
  return (
    <span data-project-conversation-title="" className="flex min-w-0 items-center gap-1.5 text-[14px] leading-5 window-no-drag">
      <button type="button" data-project-crumb={project.id} title={t("projects.crumb.tip", { name: project.name, place: words.title })}
        aria-label={t("projects.crumb.back", { name: project.name })}
        onClick={() => dispatch({ type: "showProjects", botId: bot.id, projectId: project.id })}
        className="flex min-w-0 shrink items-center gap-1.5 rounded-md px-1 font-medium text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
        <FolderIcon emoji={project.emoji} size={14} />
        <span className="truncate">{project.name}</span>
      </button>
      <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
      <span className="min-w-0 truncate text-ink-secondary">{title}</span>
    </span>
  );
}

export function ProjectConversationTitle({ bot, children }: { bot: Bot; children: ReactNode }) {
  const on = useProjectsOn();
  const project = on ? threadProject(bot, bot.threadId) : undefined;
  return project ? <Crumb bot={bot} project={project} /> : <>{children}</>;
}
