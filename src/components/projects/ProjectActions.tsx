// What a person can do to a project (#11369): Edit, Change where it lives,
// Delete. The project's page and its row in the left column offer the same
// actions, with the same windows and the same delete confirmation.
import { useState } from "react";
import { MapPin, Pencil, Trash2 } from "lucide-react";

import { useStoreDispatch } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import type { ProjectFolder } from "@/lib/projects";
import { useConfirm } from "../ConfirmProvider";
import { PageMenuItem } from "../content-page";
import { EditProjectDialog, ProjectPlaceDialog } from "./NewProjectDialog";

export function useProjectActions(botId: string, project: ProjectFolder | undefined, onDeleted: () => void, onEditClose?: () => void) {
  const dispatch = useStoreDispatch();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<"edit" | "place" | null>(null);
  // The name field takes focus before the modal records its opener.
  const closeEdit = () => {
    setDialog(null);
    onEditClose?.();
  };
  const remove = async () => {
    if (!project) return;
    const files = project.project?.files ?? 0;
    const ok = await confirm({
      title: t("projects.delete.title", { name: project.name }),
      body: files ? t("projects.delete.bodyFiles", { count: files }) : t("projects.delete.body"),
      confirmLabel: t("common.delete"),
      tone: "danger",
    });
    if (ok) dispatch({ type: "deleteProject", botId, projectId: project.id, onDeleted });
  };
  return {
    edit: () => setDialog("edit"),
    changePlace: () => setDialog("place"),
    remove,
    dialogs: project && dialog === "edit" ? <EditProjectDialog botId={botId} project={project} onClose={closeEdit} />
      : project && dialog === "place" ? <ProjectPlaceDialog botId={botId} project={project} onClose={() => setDialog(null)} /> : null,
  };
}

/** The menu's rows. `place`: the page has its own button for it, the row in the column does not. */
export function ProjectMenuItems({ actions, close, place = false }: {
  actions: ReturnType<typeof useProjectActions>;
  close: () => void;
  place?: boolean;
}) {
  return (
    <>
      <PageMenuItem icon={Pencil} data-project-edit="" onClick={() => { close(); actions.edit(); }}>{t("projects.edit")}</PageMenuItem>
      {place && <PageMenuItem icon={MapPin} data-project-place="" onClick={() => { close(); actions.changePlace(); }}>{t("projects.place.change")}</PageMenuItem>}
      <PageMenuItem icon={Trash2} danger data-project-delete="" onClick={() => { close(); void actions.remove(); }}>{t("projects.delete")}</PageMenuItem>
    </>
  );
}
