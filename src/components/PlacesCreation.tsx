import { useEffect, useRef, useState } from "react";
import { FileText, FolderPlus, PenTool, Plus, Presentation, SquarePen } from "lucide-react";
import { appendComposerDraft } from "@/lib/drafts";
import { t } from "@/lib/i18n";
import { useProjectsOn } from "@/lib/project-view";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { orderedSidebarSections } from "@/lib/ui-layout/sidebar-order";
import { viewerActorId } from "@/lib/viewer";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { NewProjectDialog, projectBots } from "./projects/NewProjectDialog";
import { SidebarPlaces, type SidebarPlace } from "./SidebarPlaces";
import { UiMovableBlock, useUiCustomize } from "./ui-customize";

export function CreationRows({ startNew, rail = false }: { startNew: () => void; rail?: boolean }) {
  const nav = useRef<HTMLElement>(null);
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
  const [expanded, setExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (wasCreating.current && !creating) nav.current?.querySelector<HTMLElement>('[data-sidebar-place="project"]')?.focus();
    wasCreating.current = creating;
  }, [creating]);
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
        dispatch({ type: "select", id: bot.id });
        dispatch({ type: "newTask", botId: bot.id, onThreadCreated: created => {
          if (created.id === bot.id) appendComposerDraft(`bot:${created.id}:${created.threadId}`, prompt);
        } });
      } });
    }
  }
  const ids = orderedSidebarSections(zone, choices.map(choice => "create-" + choice.key));
  const available = ids.length > 0;
  return <nav ref={nav} aria-label={t("sidebar.places.creation")} data-places-list="places" className={rail ? "mx-2" : "mb-3"}>
    <SidebarPlaces iconOnly={rail} divider={false} places={[
      { key: "new", label: t("sidebar.places.start"), icon: SquarePen, onSelect: startNew },
      ...(available ? [{ key: "create", label: t("sidebar.places.create"), icon: Plus, expanded, onSelect: () => setExpanded(!expanded) }] : []),
    ]} />
    {available && expanded && <div className={rail ? undefined : "ml-5 border-l border-sidebar-hairline pl-2"}>
      <SidebarPlaces iconOnly={rail} divider={false} places={ids.map(id => choices.find(choice => "create-" + choice.key === id)!)}
        wrap={(place, row) => <UiMovableBlock zoneId="sidebar" id={"create-" + place.key} label={place.label} list={ids}>{row}</UiMovableBlock>} />
    </div>}
    {projects && bot && creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(botId, projectId) => {
      setCreating(false);
      dispatch({ type: "showProjects", botId, projectId });
    }} />}
  </nav>;
}
