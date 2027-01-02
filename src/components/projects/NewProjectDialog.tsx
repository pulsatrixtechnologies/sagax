// New project (D-20261216-055 A, E3 A): one window, the name, a short
// description, the bot (the person's own bots, the Primary Bot first), then
// "Where this project lives" and its folder (ProjectPlaceChooser). The same
// window edits a project's name and description, and changes its place.
// A project is a folder of the bot's threads that carries a project: the
// folder is made first, then its project (a project made on Auto keeps
// { where: "auto" }, so it is a project from the start).
import { useId, useRef, useState } from "react";

import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import type { Bot } from "@/state/store";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { placeForWire, type ProjectPlaceChoice } from "@/lib/project-view";
import type { ProjectFolder } from "@/lib/projects";
import { viewerActorId } from "@/lib/viewer";
import { DialogFrame, DialogLayer, FIELD, PILL, PRIMARY_PILL } from "../SettingsPrimitives";
import { ProjectPlaceChooser } from "./ProjectPlaceChooser";

const LABEL = "block pb-1.5 text-[12.5px] text-ink-secondary";

/** The person's own live bots, the Primary Bot first: a project is one of
 * their bots' (another person's bot never takes one). */
export function projectBots(bots: readonly Bot[], viewerId: string): Bot[] {
  return bots
    .filter((bot) => bot.hidden !== true && !bot.publicProfile && (bot.ownerUserId == null || bot.ownerUserId.toLowerCase() === viewerId.toLowerCase()))
    .sort((a, b) => Number(b.chiefOfStaff === true) - Number(a.chiefOfStaff === true));
}

type Mode =
  | { kind: "new"; botId?: string }
  | { kind: "edit"; botId: string; project: ProjectFolder }
  | { kind: "place"; botId: string; project: ProjectFolder };

function ProjectDialog({ mode, onClose, onCreated }: {
  mode: Mode;
  onClose: () => void;
  onCreated?: (botId: string, projectId: string) => void;
}) {
  const dispatch = useStoreDispatch();
  const { bots, config } = useStoreFields("bots", "config");
  const own = projectBots(bots, viewerActorId(config));
  const existing = mode.kind === "new" ? undefined : mode.project;
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.project?.description ?? "");
  const [botId, setBotId] = useState(mode.botId ?? own[0]?.id ?? "");
  const stored = existing?.project?.place;
  const [place, setPlace] = useState<ProjectPlaceChoice>(stored ? { where: stored.where, ...(stored.device ? { device: stored.device } : {}), ...(stored.folder ? { folder: stored.folder } : {}) } : { where: "auto" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const nameId = useId();
  const descriptionId = useId();
  const botFieldId = useId();
  const close = () => { if (!saving) onClose(); };
  useModalDialog(dialogRef, close);

  const fail = (message: string) => { setSaving(false); setError(message); };
  const projectPatch = () => ({
    ...(mode.kind !== "place" ? { description: description.trim() || null } : {}),
    ...(mode.kind !== "edit" ? { place: placeForWire(place) } : {}),
  });
  const submit = () => {
    if (saving || (mode.kind !== "place" && !name.trim()) || !botId) return;
    setSaving(true);
    setError(null);
    if (mode.kind === "new") {
      dispatch({
        type: "createProject", botId, name: name.trim(),
        onCreated: (created) => dispatch({
          type: "updateProject", botId, projectId: created.id, patch: { project: projectPatch() },
          onSaved: () => { setSaving(false); onCreated?.(botId, created.id); },
          onError: fail,
        }),
        onError: fail,
      });
      return;
    }
    dispatch({
      type: "updateProject", botId, projectId: mode.project.id,
      patch: { ...(mode.kind === "edit" ? { name: name.trim() } : {}), project: projectPatch() },
      onSaved: () => { setSaving(false); onClose(); },
      onError: fail,
    });
  };

  const title = mode.kind === "new" ? t("projects.new") : mode.kind === "edit" ? t("projects.edit") : t("projects.place.change");
  return (
    <DialogLayer onBackdropMouseDown={close}>
      <DialogFrame
        frameRef={dialogRef}
        titleId={titleId}
        title={title}
        subtitle={mode.kind === "new" ? t("projects.new.subtitle") : <span className="wrap-anywhere">{mode.project.name}</span>}
        width="lg"
        closeLabel={t("common.close")}
        onClose={close}
        frameProps={{ "data-project-dialog": mode.kind, "aria-busy": saving || undefined }}
        footer={(
          <>
            {error && <p role="alert" className="mr-auto text-[12.5px] text-danger">{error}</p>}
            <button type="button" disabled={saving} onClick={close} className={PILL}>{t("common.cancel")}</button>
            <button type="button" data-project-dialog-submit="" disabled={saving || (mode.kind !== "place" && !name.trim()) || !botId} onClick={submit} className={PRIMARY_PILL}>
              {mode.kind === "new" ? t("projects.create") : t("common.save")}
            </button>
          </>
        )}
      >
        <form className="flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          {mode.kind !== "place" && (
            <>
              <div>
                <label htmlFor={nameId} className={LABEL}>{t("projects.field.name")}</label>
                <input id={nameId} data-project-name-field="" autoFocus value={name} maxLength={80} disabled={saving} onChange={(event) => setName(event.target.value)} className={FIELD} />
              </div>
              <div>
                <label htmlFor={descriptionId} className={LABEL}>{t("projects.field.description")}</label>
                <textarea id={descriptionId} data-project-description-field="" rows={2} maxLength={300} value={description} disabled={saving} onChange={(event) => setDescription(event.target.value)} className={cn(FIELD, "resize-none")} />
              </div>
            </>
          )}
          {mode.kind === "new" && (
            <div>
              <label htmlFor={botFieldId} className={LABEL}>{t("projects.field.bot")}</label>
              <select id={botFieldId} data-project-bot-field="" value={botId} disabled={saving} onChange={(event) => setBotId(event.target.value)} className={FIELD}>
                {own.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
              </select>
            </div>
          )}
          {mode.kind !== "edit" && <ProjectPlaceChooser value={place} onChange={setPlace} disabled={saving} />}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
      </DialogFrame>
    </DialogLayer>
  );
}

export function NewProjectDialog({ botId, onClose, onCreated }: { botId?: string; onClose: () => void; onCreated?: (botId: string, projectId: string) => void }) {
  return <ProjectDialog mode={{ kind: "new", botId }} onClose={onClose} onCreated={onCreated} />;
}

export function EditProjectDialog({ botId, project, onClose }: { botId: string; project: ProjectFolder; onClose: () => void }) {
  return <ProjectDialog mode={{ kind: "edit", botId, project }} onClose={onClose} />;
}

export function ProjectPlaceDialog({ botId, project, onClose }: { botId: string; project: ProjectFolder; onClose: () => void }) {
  return <ProjectDialog mode={{ kind: "place", botId, project }} onClose={onClose} />;
}
