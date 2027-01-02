import { useEffect, useRef, useState } from "react";
import { FileText, FolderPlus, PenTool, Presentation } from "lucide-react";
import { appendComposerDraft } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { useProjectsOn } from "@/lib/project-view";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { orderedSidebarSections } from "@/lib/ui-layout/sidebar-order";
import { viewerActorId } from "@/lib/viewer";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { NewProjectDialog, projectBots } from "./projects/NewProjectDialog";
import type { SidebarPlace } from "./SidebarPlaces";
import { UiMovable, useUiCustomize } from "./ui-customize";

/** What the person can start from the library's "+": a project, a document, a
 * presentation, a design, in the order they gave them, and the window that
 * makes a project. */
export function useCreation(returnFocus = "[data-places-organize] button", onNavigate?: () => void) {
  const wasCreating = useRef(false);
  const dispatch = useStoreDispatch();
  const projects = useProjectsOn();
  const bot = useStoreSelector(state => {
    const own = projectBots(state.bots, viewerActorId(state.config));
    return own.find(candidate => candidate.id === state.selectedId) ?? own[0];
  });
  const layout = useUiLayout();
  const customize = useUiCustomize();
  const zone = (customize.active ? customize.draft : layout).zones.sidebar;
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (wasCreating.current && !creating) document.querySelector<HTMLElement>(returnFocus)?.focus();
    wasCreating.current = creating;
  }, [creating, returnFocus]);
  const choices: SidebarPlace[] = [];
  if (bot) {
    if (projects) choices.push({ key: "project", label: t("sidebar.places.project"), icon: FolderPlus, onSelect: () => setCreating(true) });
    for (const [kind, label, icon] of [
      ["markdown", "botPanel.library.kind.document", FileText],
      ["presentation", "pages.kind.presentation", Presentation],
      ["design", "pages.kind.design", PenTool],
    ] as const) {
      choices.push({ key: kind, label: t(label), icon, onSelect: () => {
        const prompt = t(`sidebar.places.${kind}`) + " ";
        onNavigate?.();
        dispatch({ type: "select", id: bot.id });
        dispatch({ type: "newTask", botId: bot.id, onThreadCreated: created => {
          if (created.id === bot.id) appendComposerDraft(`bot:${created.id}:${created.threadId}`, prompt);
        } });
      } });
    }
  }
  const ids = orderedSidebarSections(zone, choices.map(choice => "create-" + choice.key));
  const ordered = ids.map(id => choices.find(choice => "create-" + choice.key === id)!);
  const dialog = projects && bot && creating ? <NewProjectDialog onClose={() => setCreating(false)} onCreated={(botId, projectId) => {
    // The drawer leaves with the navigation: focus does not return to a control inside it.
    if (onNavigate) wasCreating.current = false;
    setCreating(false);
    onNavigate?.();
    dispatch({ type: "showProjects", botId, projectId });
  }} /> : null;
  return { choices: ordered, ids, dialog };
}

/** In Customize each choice of the New menu is set from the trays: the column keeps its rows. */
export function CreationRows({ choices, ids }: Pick<ReturnType<typeof useCreation>, "choices" | "ids">) {
  return choices.map(choice => <UiMovable key={choice.key} zoneId="sidebar" id={"create-" + choice.key} label={choice.label} list={ids} />);
}
