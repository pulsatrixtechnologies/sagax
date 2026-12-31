// A project's Instructions and Files cards (D-20261216-056 A, E5 A). The
// instructions open in place, in the card, with their size against the
// budget (a rule set's: they load every turn of the project); the files are a
// list with a drop zone and Add. Both read GET .../content and write the
// project's own routes (src/lib/project-view.ts); each change comes back
// with the bot, so the summary on every device follows.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FileText, FolderOpen, Plus, Trash2, Upload, type LucideIcon } from "lucide-react";

import { useStoreDispatch } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { t } from "@/lib/i18n";
import { addProjectFile, loadProjectContent, projectFileUrl, removeProjectFile, saveProjectInstructions, type ProjectContent } from "@/lib/project-view";
import type { ProjectFolder } from "@/lib/projects";
import { readableError } from "@/lib/plain-error";
import { formatBytes } from "../../../shared/format-bytes";
import { activeLocale } from "@/lib/i18n";
import { ProfileCard } from "../profile-card";
import { FIELD, PILL, PRIMARY_PILL } from "../SettingsPrimitives";

const CARD = "rounded-[14px] border-[0.5px] border-border bg-card px-4 py-3.5";
const SMALL = "min-h-[30px] px-2.5 text-[12.5px]";

export function ProjectCard({ id, icon: Icon, title, children }: { id: string; icon: LucideIcon; title: string; children: ReactNode }) {
  // Grok Bot: the bot panel's section, a grey label over a borderless card
  if (useInterfaceLayout().projectPages === "conversation") {
    return (
      // takes the focus when the panel is opened on this section
      <div data-project-card-section={id} role="group" aria-label={title} tabIndex={-1} className="min-w-0 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
        <ProfileCard title={title} groupId={`project.${id}`}><div className="px-4 py-3">{children}</div></ProfileCard>
      </div>
    );
  }
  return (
    <section data-project-card-section={id} aria-label={title} className={CARD}>
      <h2 className="flex items-center gap-2 pb-2 text-[13.5px] font-medium text-ink"><Icon size={14} className="text-ink-secondary" aria-hidden="true" />{title}</h2>
      {children}
    </section>
  );
}

/** "1,2 Ko / 12 Ko" ("1.2 KB / 12 KB"): the instructions' size against what
 * a turn loads, in French units and the decimal comma (#10224). Pure. */
export function instructionsSize(bytes: number, maxBytes: number): string {
  const locale = activeLocale();
  return `${formatBytes(bytes, locale)} / ${formatBytes(maxBytes, locale)}`;
}

/** The project's content, loaded again whenever its summary changes. */
function useProjectContent(botId: string, project: ProjectFolder) {
  const [content, setContent] = useState<ProjectContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stamp = project.project?.updatedAt ?? 0;
  const reload = useCallback(() => {
    loadProjectContent(botId, project.id).then((next) => { setContent(next); setError(null); }, (failure) => setError(readableError(failure)));
  }, [botId, project.id]);
  useEffect(() => { reload(); }, [reload, stamp]);
  return { content, error, reload };
}

/** The instructions being written. A page whose card can close (the Grok Bot layout's panel) holds it, so closing the
 * panel never loses a word. */
export type InstructionsDraft = [draft: string | null, setDraft: (next: string | null) => void];

/** Told once the card has its content, or knows it cannot have it: until then its height is not the final one. */
function useLoaded(loaded: boolean, onLoaded?: () => void) {
  useEffect(() => { if (loaded) onLoaded?.(); }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function ProjectInstructionsCard({ botId, project, held, write = false, onLoaded }: { botId: string; project: ProjectFolder; held?: InstructionsDraft; /** Opened by "Add instructions": the editor opens as soon as the project is read, when it has none. */ write?: boolean; onLoaded?: () => void }) {
  const dispatch = useStoreDispatch();
  const { content, error } = useProjectContent(botId, project);
  const own = useState<string | null>(null);
  const [draft, setDraft] = held ?? own;
  // the editor takes the focus when the person asks to write, never because a held draft is drawn again
  const [editing, setEditing] = useState(false);
  useLoaded(Boolean(content || error), onLoaded);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const instructions = content?.instructions;
  const blank = instructions ? !instructions.text.trim() : false;
  useEffect(() => { if (write && blank && draft === null) setDraft(""); }, [write, blank]); // eslint-disable-line react-hooks/exhaustive-deps
  const maxBytes = instructions?.maxBytes ?? 12_000;
  const bytes = draft === null ? instructions?.bytes ?? project.project?.instructions?.bytes ?? 0 : new TextEncoder().encode(draft).length;
  const over = bytes > maxBytes;
  const save = async () => {
    if (draft === null || over) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveProjectInstructions(dispatch, botId, project.id, draft);
      setDraft(null);
    } catch (failure) {
      setSaveError(readableError(failure));
    } finally {
      setSaving(false);
    }
  };
  const size = <span data-project-instructions-size="" className={cn("text-[12px]", over ? "text-danger" : "text-ink-tertiary")}>{instructionsSize(bytes, maxBytes)}</span>;
  return (
    <ProjectCard id="instructions" icon={FileText} title={t("projects.instructions")}>
      {draft === null ? (
        <>
          {instructions?.text.trim()
            ? <p data-project-instructions-preview="" className="line-clamp-4 whitespace-pre-line text-[12.5px] leading-5 text-ink-secondary">{instructions.text.trim()}</p>
            : <p className="text-[12.5px] leading-5 text-ink-secondary">{content || error ? t("projects.instructions.empty") : t("projects.loading")}</p>}
          {error && <p role="alert" className="mt-1 text-[12px] text-danger">{error}</p>}
          <div className="mt-2 flex items-center gap-2">
            <button type="button" data-project-instructions-edit="" disabled={!content} onClick={() => { setEditing(true); setDraft(instructions?.text ?? ""); }} className={cn(PILL, SMALL)}>{t("projects.instructions.edit")}</button>
            {size}
          </div>
        </>
      ) : (
        <>
          <textarea data-project-instructions-editor="" autoFocus={write || editing} rows={8} value={draft} disabled={saving} aria-label={t("projects.instructions")}
            placeholder={t("projects.instructions.placeholder")} onChange={(event) => setDraft(event.target.value)}
            className={cn(FIELD, "min-h-[150px] resize-y p-3 font-mono text-[12.5px] leading-5")} />
          {over && <p role="alert" data-project-instructions-over="" className="mt-1 text-[12px] text-danger">{t("projects.instructions.over")}</p>}
          {saveError && <p role="alert" className="mt-1 text-[12px] text-danger">{saveError}</p>}
          <div className="mt-2 flex items-center gap-2">
            <button type="button" data-project-instructions-save="" disabled={saving || over} onClick={() => void save()} className={cn(PRIMARY_PILL, SMALL)}>{t("common.save")}</button>
            <button type="button" disabled={saving} onClick={() => { setDraft(null); setSaveError(null); }} className={cn(PILL, SMALL)}>{t("common.cancel")}</button>
            <span className="ml-auto">{size}</span>
          </div>
        </>
      )}
    </ProjectCard>
  );
}

export function ProjectFilesCard({ botId, project, onLoaded }: { botId: string; project: ProjectFolder; onLoaded?: () => void }) {
  const dispatch = useStoreDispatch();
  const { content, error } = useProjectContent(botId, project);
  useLoaded(Boolean(content || error), onLoaded);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const add = async (files: readonly File[]) => {
    if (!files.length) return;
    setBusy(true);
    setFailure(null);
    try {
      for (const file of files) await addProjectFile(dispatch, botId, project.id, file);
    } catch (problem) {
      setFailure(readableError(problem));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (name: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await removeProjectFile(dispatch, botId, project.id, name);
    } catch (problem) {
      setFailure(readableError(problem));
    } finally {
      setBusy(false);
    }
  };
  const files = content?.files ?? [];
  return (
    <ProjectCard id="files" icon={FolderOpen} title={t("projects.files")}>
      {files.length > 0 && (
        <ul data-project-files="" className="-mx-1 flex flex-col">
          {files.map((file) => (
            <li key={file.name} data-project-file={file.name} className="group flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-[13px] text-ink hover:bg-hover">
              <FileText size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <a href={projectFileUrl(botId, file.path)} download={file.name} className="min-w-0 flex-1 truncate hover:underline" title={file.path}>{file.name}</a>
              <span className="shrink-0 text-[12px] text-ink-tertiary">{formatBytes(file.bytes, activeLocale())}</span>
              <button type="button" disabled={busy} aria-label={t("projects.files.remove", { name: file.name })} title={t("projects.files.remove", { name: file.name })} onClick={() => void remove(file.name)}
                className="flex size-6 shrink-0 items-center justify-center rounded text-ink-tertiary opacity-0 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 touch:opacity-100 disabled:opacity-40"><Trash2 size={13} aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      {failure && <p role="alert" className="text-[12px] text-danger">{failure}</p>}
      <div data-project-files-drop="" data-dragging={dragging ? "" : undefined}
        onDragOver={(event) => { if (!event.dataTransfer.types.includes("Files")) return; event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); void add(Array.from(event.dataTransfer.files)); }}
        className={cn("mt-2 flex items-center justify-center gap-2 rounded-[12px] border border-dashed px-3 py-4 text-[12.5px] text-ink-secondary", dragging ? "border-accent bg-hover" : "border-border")}>
        <Upload size={14} aria-hidden="true" />{t("projects.files.drop")}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" data-project-files-add="" disabled={busy} onClick={() => input.current?.click()} className={cn(PILL, SMALL, "gap-1.5")}><Plus size={13} aria-hidden="true" />{t("common.add")}</button>
        {busy && <span className="text-[12px] text-ink-tertiary">{t("projects.files.busy")}</span>}
      </div>
      <input ref={input} type="file" multiple hidden onChange={(event) => { void add(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
    </ProjectCard>
  );
}
