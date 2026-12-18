// The grey second line of a project (D-20261216-037): the place's icon and
// "This computer · ~/projets/nimbus", the whole path in the tooltip. One
// piece wherever a project shows: the sidebar's Projects section, the
// Projects page's cards, a project's page, the thread tree's folder rows and
// the thread picker's folder headers (the last two only while Projects is on
// and only for a folder that carries a project).
import type { Bot } from "@/state/store";
import { useStoreFields } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { projectPlaceWords, useProjectPlaceContext, useProjectsOn, type ProjectPlaceWords } from "@/lib/project-view";
import type { ProjectFolder } from "@/lib/projects";
import { viewerActorId } from "@/lib/viewer";
import { useDesktopCapabilities } from "../DesktopCapabilities";
import { PlaceIcon } from "../PlaceIcon";

export function ProjectPlaceLine({ words, tone = "page", className }: {
  words: ProjectPlaceWords;
  /** the sidebar's own grey, or the page's */
  tone?: "sidebar" | "page" | "popover";
  className?: string;
}) {
  return (
    <span data-project-place-line="" title={words.title}
      className={cn("flex min-w-0 items-center gap-1 text-[11.5px] font-normal leading-4",
        tone === "sidebar" ? "text-sidebar-ink-secondary" : tone === "popover" ? "text-popover-ink-secondary" : "text-ink-secondary", className)}>
      <PlaceIcon place={words.icon} size={11} className="shrink-0" aria-hidden="true" />
      <span className="truncate">{words.label}</span>
    </span>
  );
}

/** The words for one project of one bot, for this person on this device. */
export function useProjectPlaceWords(folder: ProjectFolder, bot: Pick<Bot, "computer" | "cwd" | "host">): ProjectPlaceWords {
  const { config } = useStoreFields("config");
  const context = useProjectPlaceContext(viewerActorId(config));
  const { capabilities } = useDesktopCapabilities();
  return projectPlaceWords(folder, bot, context, capabilities.host.homeDir);
}

function FolderLine({ folder, bot, tone }: { folder: ProjectFolder; bot: Pick<Bot, "computer" | "cwd" | "host">; tone: "sidebar" | "popover" }) {
  const words = useProjectPlaceWords(folder, bot);
  return <ProjectPlaceLine words={words} tone={tone} />;
}

/** The line under a folder row of the thread tree or a thread picker
 * header: nothing while Projects is off or for a plain folder, so today's
 * rows stay exactly as they are. */
export function ProjectFolderPlaceLine({ folder, bot, tone = "sidebar", className }: {
  folder: { id: string; project?: unknown } | undefined;
  /** the folders' bot (a person conversation's folders carry no project) */
  bot: Partial<Pick<Bot, "computer" | "cwd" | "host">> | object | undefined;
  tone?: "sidebar" | "popover";
  className?: string;
}) {
  const on = useProjectsOn();
  if (!on || !bot || !folder?.project) return null;
  return <div data-folder-place={folder.id} className={cn("min-w-0 pb-1", className)}><FolderLine folder={folder as ProjectFolder} bot={bot as Pick<Bot, "computer" | "cwd" | "host">} tone={tone} /></div>;
}
